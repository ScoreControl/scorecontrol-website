import { readdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";

// Pull requests on embedded Postgres with every migration: opening and closing, fast-forwards, merge
// commits, the engine's 3-way merge and conflicts (engine faked), and the CONFLICT_NOTES job (LLM faked).
const state = vi.hoisted(() => ({ db: undefined as unknown, objects: new Map<string, Uint8Array>() }));
vi.mock("@/lib/db", () => ({ getDb: () => state.db }));
vi.mock("@/lib/storage", () => ({
  blobPath: (projectId: string, sha: string) => `${projectId}/${sha}`,
  uploadBlob: async (path: string, bytes: Uint8Array) => { state.objects.set(path, bytes); },
  downloadBlob: async (path: string) => state.objects.get(path)!,
  signedDownloadUrl: async (path: string) => `https://storage.test/${path}`,
  signedUploadUrl: async (path: string) => `https://storage.test/upload/${path}`,
  moveBlob: async () => {},
  removeObjects: async (paths: string[]) => { for (const path of paths) state.objects.delete(path); },
}));
import { createProject, setBranchArchived } from "@/lib/projects/service";
import { createCommit } from "@/lib/projects/commit";
import { commitMetadataSchema, createPullRequestSchema, mergeResponseSchema, pullChangesResponseSchema, pullRequestResponseSchema } from "@/lib/api/contract";
import { createPullRequest, getPullRequest, listPullRequests, updatePullRequest } from "@/lib/pulls/service";
import { mergePullRequest, overlappingChanges, withUniqueKeys } from "@/lib/pulls/merge";
import { pullChanges } from "@/lib/pulls/changes";
import { planMerge, type TreeFile } from "@/lib/pulls/trees";
import { explainConflicts } from "@/lib/jobs/conflict-notes";
import type { EngineDeps } from "@/lib/engine/scores";
import type { Engine, EngineResult } from "@/lib/engine/client";
import type { EngineChange, EngineDiff, EngineMerge } from "@/lib/engine/schema";
import type { Generate } from "@/lib/llm/generate";

const pg = new PGlite();
const server = new PGLiteSocketServer({ db: pg, port: 0, host: "127.0.0.1" });
let db: PrismaClient;
let owner: string;
let viewer: string;

const text = (s: string) => new TextEncoder().encode(s);
const xml = (bars: string[]) => text(
  `<score-partwise><work><work-title>Etude</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>` +
  `<part id="P1">${bars.map((b, i) => `<measure number="${i + 1}">${b}</measure>`).join("")}</part></score-partwise>`);
type FileSpec = { path: string; bytes: Uint8Array; role?: "primary" | "native" | "attachment"; format?: "MUSICXML" | "MSCZ" | "MSCX" | "OTHER" };
const score = (bars: string[], mscz?: string): FileSpec[] => [
  { path: "etude.musicxml", bytes: xml(bars) },
  ...(mscz ? [{ path: "etude.mscz", bytes: text(`mscz:${mscz}`), role: "native" as const, format: "MSCZ" as const }] : []),
];

async function commit(projectId: string, branch: string, parentHash: string | null, files: FileSpec[], newBranch?: string) {
  const metadata = commitMetadataSchema.parse({
    branch, parentHash, message: "Edit", ...(newBranch ? { newBranch: { name: newBranch } } : {}),
    files: files.map((f, i) => ({ field: `f${i}`, path: f.path, role: f.role ?? "primary", format: f.format ?? "MUSICXML" })),
  });
  const parts = new Map(files.map((f, i) => [`f${i}`, { bytes: f.bytes, contentType: "" }]));
  return (await createCommit(owner, projectId, metadata, parts, null, db, async (path, bytes) => { state.objects.set(path, bytes); })).commit;
}
const open = (projectId: string, source: string, target = "main") =>
  createPullRequest(owner, projectId, createPullRequestSchema.parse({ title: `Merge ${source}`, source, target }), db);
const failure = (promise: Promise<unknown>) => promise.then(() => "resolved", (e: { status?: number; code?: string; details?: unknown }) => `${e.status} ${e.code}`);
const errorOf = (promise: Promise<unknown>) => promise.then(() => null, (e: { status?: number; code?: string; details?: Record<string, unknown> }) => e);
const headHash = async (projectId: string, name: string) =>
  (await db.branch.findUniqueOrThrow({ where: { projectId_name: { projectId, name } }, select: { headCommit: { select: { hash: true } } } })).headCommit?.hash;

const down = <T,>(): EngineResult<T> => ({ ok: false, reason: "unavailable" });
function fakeEngine(over: { diff?: (r: { beforeUrl: string; afterUrl: string }) => EngineResult<EngineDiff>; merge?: () => EngineResult<EngineMerge>; enabled?: boolean } = {}) {
  const engine: Engine = {
    enabled: over.enabled ?? true,
    diff: vi.fn(async (request: { beforeUrl: string; afterUrl: string }) => over.diff?.(request) ?? down<EngineDiff>()),
    merge: vi.fn(async () => over.merge?.() ?? down<EngineMerge>()),
  };
  const deps: EngineDeps = { engine, link: async (path) => `https://storage.test/${path}` };
  return { engine, deps };
}
const diffOf = (changes: EngineChange[]): EngineResult<EngineDiff> =>
  ({ ok: true, value: { engine: "test", cost: changes.length, truncated: false, changes, audio: null, metadata: null } });
const note = (measure: string, after: string): EngineChange => ({ measure, staff: 1, beat: "1.0", kind: "Note", before: "C4", after });

beforeAll(async () => {
  await pg.exec("alter database postgres set timezone to 'UTC'; set timezone to 'UTC';");
  await pg.exec("create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;");
  for (const dir of readdirSync(new URL("../../prisma/migrations", import.meta.url)).filter((d) => /^\d/.test(d)).sort()) {
    await pg.exec(readFileSync(new URL(`../../prisma/migrations/${dir}/migration.sql`, import.meta.url), "utf8"));
  }
  await server.start();
  const port = server.getServerConn().split(":").pop();
  db = new PrismaClient({ adapter: new PrismaPg({ connectionString: `postgresql://postgres@127.0.0.1:${port}/postgres`, max: 1 }) });
  state.db = db;
  [owner, viewer] = [randomUUID(), randomUUID()];
  await pg.query("insert into users (id, username) values ($1, 'olive'), ($2, 'vic')", [owner, viewer]);
}, 60_000);
afterAll(async () => { await db?.$disconnect(); await server.stop(); await pg.close(); });

async function project() {
  const { project: p } = await createProject(owner, { name: `Pulls ${randomUUID()}`, format: "MUSICXML" }, db);
  await pg.query("insert into project_members (project_id, user_id, role) values ($1, $2, 'VIEWER')", [p.id, viewer]);
  return p.id;
}

describe("planning a merge", () => {
  const file = (path: string, sha: string, role: TreeFile["role"] = "ATTACHMENT"): TreeFile =>
    ({ path, sha256: sha, role, format: role === "PRIMARY" ? "MUSICXML" : "OTHER", blobId: `${path}:${sha}`, storagePath: `p/${sha}` });
  it("merges other files by path and flags only true clashes", () => {
    const base = [file("s.xml", "s0", "PRIMARY"), file("a", "a0"), file("b", "b0"), file("c", "c0"), file("d", "d0")];
    const ours = [file("s.xml", "s0", "PRIMARY"), file("a", "a1"), file("b", "b0"), file("c", "c1"), file("e", "e1")];
    const theirs = [file("s.xml", "s1", "PRIMARY"), file("a", "a0"), file("b", "b2"), file("c", "c2"), file("d", "d0")];
    const plan = planMerge(base, ours, theirs);
    expect(plan.files.map((f) => `${f.path}=${f.sha256}`).sort()).toEqual(["a=a1", "b=b2", "e=e1", "s.xml=s1"]);
    expect(plan.conflicts.map((c) => c.key)).toEqual(["file:c"]);
    expect(plan.scoreConflict).toBe(false);
    expect(planMerge(base, [file("s.xml", "s2", "PRIMARY")], theirs).scoreConflict).toBe(true);
  });

  it("flags a path that is the score on one side and an ordinary file on the other, instead of keeping it twice", () => {
    const mscz = (sha: string, role: TreeFile["role"]): TreeFile =>
      ({ path: "x.mscz", sha256: sha, role, format: role === "ATTACHMENT" ? "OTHER" : "MSCZ", blobId: `x:${sha}`, storagePath: `p/${sha}` });
    const base = [file("s.xml", "s0", "PRIMARY")];
    const plan = planMerge(base, [file("s.xml", "s0", "PRIMARY"), mscz("n1", "NATIVE")], [file("s.xml", "s0", "PRIMARY"), mscz("a1", "ATTACHMENT")]);
    expect(plan.conflicts).toEqual([expect.objectContaining({ key: "file:x.mscz", layer: "file", ours: "score file", theirs: "added" })]);
    expect(new Set(plan.files.map((f) => f.path)).size).toBe(plan.files.length);
  });

  it("makes conflict keys unique when several share a bar", () => {
    const c = overlappingChanges([note("3", "E4")], [note("3", "F4")])[0];
    expect(withUniqueKeys([c, c, { ...c, key: "file:x" }, c]).map((x) => x.key)).toEqual(["notation:1:3", "notation:1:3#2", "file:x", "notation:1:3#3"]);
  });

  it("finds bars both sides changed", () => {
    const conflicts = overlappingChanges([note("2", "D4"), note("3", "E4")], [note("3", "F4"), note("5", "G4")]);
    expect(conflicts).toEqual([expect.objectContaining({ key: "notation:1:3", measure: 3, ours: "Note C4 -> E4", theirs: "Note C4 -> F4" })]);
  });
});

describe("pull requests", () => {
  it("open, list, view, edit, close, and reopen, with roles and one open request per pair", async () => {
    const id = await project();
    const c1 = await commit(id, "main", null, score(["a"]));
    await commit(id, "main", c1.hash, score(["b"]), "feature");
    expect(await failure(createPullRequest(viewer, id, createPullRequestSchema.parse({ title: "x", source: "feature", target: "main" }), db))).toBe("403 FORBIDDEN");
    expect(await failure(open(id, "missing"))).toBe("404 NOT_FOUND");
    expect(() => createPullRequestSchema.parse({ title: "x", source: "main", target: "main" })).toThrow();

    const { pullRequest } = await open(id, "feature");
    expect(pullRequestResponseSchema.parse({ pullRequest })).toBeTruthy();
    expect(pullRequest).toMatchObject({ number: 1, status: "open", source: "feature", target: "main", author: { username: "olive" }, conflicts: null });
    expect(await failure(open(id, "feature"))).toBe("409 PR_EXISTS");
    expect((await listPullRequests(viewer, id, { status: "open" }, db)).pullRequests.map((p) => p.number)).toEqual([1]);
    expect((await getPullRequest(viewer, id, 1, db)).pullRequest.title).toBe("Merge feature");
    expect(await failure(getPullRequest(viewer, id, 99, db))).toBe("404 NOT_FOUND");

    expect((await updatePullRequest(owner, id, 1, { status: "closed", title: "Renamed" }, db)).pullRequest).toMatchObject({ status: "closed", title: "Renamed" });
    expect((await open(id, "feature")).pullRequest.number).toBe(2);
    expect(await failure(updatePullRequest(owner, id, 1, { status: "open" }, db))).toBe("409 PR_EXISTS");
    await updatePullRequest(owner, id, 2, { status: "closed" }, db);
    expect((await updatePullRequest(owner, id, 1, { status: "open" }, db)).pullRequest.status).toBe("open");
    expect((await listPullRequests(viewer, id, { status: "all" }, db)).pullRequests.map((p) => p.number)).toEqual([2, 1]);

    await setBranchArchived(owner, id, "feature", true, db);
    await updatePullRequest(owner, id, 1, { status: "closed" }, db);
    expect(await failure(open(id, "feature"))).toBe("409 BRANCH_ARCHIVED");
  });

  it("fast-forward when the target hasn't moved, and refuse what's already merged", async () => {
    const id = await project();
    const c1 = await commit(id, "main", null, score(["a"]));
    const c2 = await commit(id, "main", c1.hash, score(["b"]), "feature");
    await open(id, "feature");
    const engine = fakeEngine();
    const result = await mergePullRequest(owner, id, 1, { db, engine: engine.deps });
    expect(mergeResponseSchema.parse(result)).toBeTruthy();
    expect(result).toMatchObject({ fastForward: true, commit: { hash: c2.hash }, pullRequest: { status: "merged", mergeCommitHash: c2.hash, mergedBy: { username: "olive" } } });
    expect(await headHash(id, "main")).toBe(c2.hash);
    expect(engine.engine.diff).not.toHaveBeenCalled();
    expect(await failure(mergePullRequest(owner, id, 1, { db }))).toBe("422 VALIDATION_FAILED");

    await open(id, "feature");
    expect(await failure(mergePullRequest(owner, id, 2, { db }))).toBe("422 NO_CHANGES");
    expect(await failure(mergePullRequest(viewer, id, 2, { db }))).toBe("403 FORBIDDEN");
  });

  it("refuse a fast-forward when the target moved after the merge was planned", async () => {
    const id = await project();
    const c1 = await commit(id, "main", null, score(["a"]));
    await commit(id, "main", c1.hash, score(["b"]), "feature");
    await open(id, "feature");
    const real = db.$transaction.bind(db);
    let late: string | undefined;
    const spy = vi.spyOn(db, "$transaction").mockImplementationOnce((async (fn: (tx: unknown) => Promise<unknown>) => {
      late = (await commit(id, "main", c1.hash, score(["z"]))).hash;
      return real(fn as never);
    }) as never);
    try {
      expect(await errorOf(mergePullRequest(owner, id, 1, { db }))).toMatchObject({ code: "STALE_PARENT", details: { branch: "main" } });
    } finally {
      spy.mockRestore();
    }
    expect(await headHash(id, "main")).toBe(late);
    expect((await getPullRequest(owner, id, 1, db)).pullRequest.status).toBe("open");
  });

  it("merge other files by path without the engine when only one side changed the score", async () => {
    const id = await project();
    const notes = (s: string): FileSpec => ({ path: "notes.txt", bytes: text(s), role: "attachment", format: "OTHER" });
    const c1 = await commit(id, "main", null, [...score(["a"]), notes("v1")]);
    const f1 = await commit(id, "main", c1.hash, [...score(["b"]), notes("v1")], "feature");
    const m1 = await commit(id, "main", c1.hash, [...score(["a"]), notes("v2"), { path: "cover.txt", bytes: text("cover"), role: "attachment", format: "OTHER" }]);
    await open(id, "feature");
    const engine = fakeEngine();
    const result = await mergePullRequest(owner, id, 1, { db, engine: engine.deps });
    expect(result).toMatchObject({ fastForward: false, commit: { message: "Merge feature into main (#1)", parents: [m1.hash, f1.hash] } });
    expect(engine.engine.merge).not.toHaveBeenCalled();
    const detail = await db.commit.findFirstOrThrow({ where: { hash: result.commit.hash }, select: { files: { select: { path: true, blob: { select: { sha256: true } } } } } });
    const tree = Object.fromEntries(detail.files.map((f) => [f.path, f.blob.sha256]));
    expect(Object.keys(tree).sort()).toEqual(["cover.txt", "etude.musicxml", "notes.txt"]);
    const shaOf = async (hash: string, path: string) => (await db.commitFile.findFirstOrThrow({ where: { commit: { hash }, path }, select: { blob: { select: { sha256: true } } } })).blob.sha256;
    expect(tree["etude.musicxml"]).toBe(await shaOf(f1.hash, "etude.musicxml"));
    expect(tree["notes.txt"]).toBe(await shaOf(m1.hash, "notes.txt"));
    expect(await headHash(id, "main")).toBe(result.commit.hash);
  });

  it("let the engine merge the .mscz when both sides changed the score", async () => {
    const id = await project();
    const c1 = await commit(id, "main", null, score(["a", "b"], "base"));
    const f1 = await commit(id, "main", c1.hash, score(["A", "b"], "theirs"), "feature");
    const m1 = await commit(id, "main", c1.hash, score(["a", "B"], "ours"));
    await open(id, "feature");
    const mergedSha = "f".repeat(64);
    const engine = fakeEngine({ merge: () => ({ ok: true, value: { engine: "test", success: true, stats: {}, conflicts: [], merged: { sha256: mergedSha, size: 1234 } } }) });
    const move = vi.fn(async () => {});
    const result = await mergePullRequest(owner, id, 1, { db, engine: engine.deps, move, uploadLink: async (p) => `https://storage.test/upload/${p}` });
    expect(result.commit.parents).toEqual([m1.hash, f1.hash]);
    expect(engine.engine.merge).toHaveBeenCalledWith(expect.objectContaining({
      baseUrl: expect.stringContaining("https://storage.test/"), uploadUrl: expect.stringMatching(new RegExp(`/upload/${id}/tmp/merge-`)),
    }), { timeoutMs: 45_000 });
    expect(move).toHaveBeenCalledWith(expect.stringContaining(`${id}/tmp/merge-`), `${id}/${mergedSha}`);
    const files = await db.commitFile.findMany({ where: { commit: { hash: result.commit.hash } }, select: { path: true, role: true, blob: { select: { sha256: true, format: true, sizeBytes: true } } } });
    // The merged .mscz is the score now; the stale MusicXML is gone.
    expect(files).toEqual([{ path: "etude.mscz", role: "PRIMARY", blob: { sha256: mergedSha, format: "MSCZ", sizeBytes: 1234 } }]);
  });

  it("let the engine merge again when the common ancestor is an engine merge commit (its .mscz is the primary)", async () => {
    const id = await project();
    const c1 = await commit(id, "main", null, score(["a", "b"], "base"));
    await commit(id, "main", c1.hash, score(["A", "b"], "theirs"), "feature");
    await commit(id, "main", c1.hash, score(["a", "B"], "ours"));
    await open(id, "feature");
    const firstSha = "e".repeat(64);
    const ok = (sha: string) => fakeEngine({ merge: () => ({ ok: true, value: { engine: "test", success: true, stats: {}, conflicts: [], merged: { sha256: sha, size: 10 } } }) });
    const first = await mergePullRequest(owner, id, 1, { db, engine: ok(firstSha).deps, move: async () => {}, uploadLink: async (p) => p });

    // Both sides build on the merge commit before the plugin has committed a fresh MusicXML.
    await commit(id, "main", first.commit.hash, score(["x", "B"], "theirs2"), "feature2");
    await commit(id, "main", first.commit.hash, score(["A", "y"], "ours2"));
    await open(id, "feature2");
    const second = ok("d".repeat(64));
    const result = await mergePullRequest(owner, id, 2, { db, engine: second.deps, move: async () => {}, uploadLink: async (p) => p });
    expect(result.fastForward).toBe(false);
    expect(second.engine.merge).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: `https://storage.test/${id}/${firstSha}` }), expect.anything());
  });

  it("store the engine's conflicts, answer 409, and get Claude's notes from the background job", async () => {
    const id = await project();
    const c1 = await commit(id, "main", null, score(["a"], "base"));
    await commit(id, "main", c1.hash, score(["A"], "theirs"), "feature");
    await commit(id, "main", c1.hash, score(["B"], "ours"));
    await open(id, "feature");
    const conflict = { layer: "notation", location: "staff 1, measure 1", description: "Conflicting edits in staff 1, measure 1", base_summary: "1 chord",
      ours_summary: "1 chord, 1 rest", theirs_summary: "2 chords", staff_id: "1", measure_number: 1, resolution: "unresolved" };
    const engine = fakeEngine({ merge: () => ({ ok: true, value: { engine: "test", success: false, stats: {}, conflicts: [conflict], merged: null } }) });
    const error = await errorOf(mergePullRequest(owner, id, 1, { db, engine: engine.deps, uploadLink: async (p) => p }));
    expect(error).toMatchObject({ status: 409, code: "MERGE_CONFLICTS" });
    expect((error!.details as { conflicts: unknown[] }).conflicts).toEqual([expect.objectContaining({ key: "notation:1:1", ours: "1 chord, 1 rest", note: null })]);
    expect(await headHash(id, "main")).not.toBe(null);
    expect((await getPullRequest(viewer, id, 1, db)).pullRequest).toMatchObject({ status: "open", conflicts: [{ key: "notation:1:1", note: null }] });

    const { rows: [job] } = await pg.query<{ payload: { pullRequestId: string; userId: string } }>("select payload from jobs where kind = 'CONFLICT_NOTES' and status = 'PENDING' order by created_at desc limit 1");
    expect(job.payload.userId).toBe(owner);
    const generate = vi.fn(async () => ({ ok: true, output: { notes: [{ key: "notation:1:1", note: "  You rewrote bar 1 as a chord and rest;  they doubled the chord. " }, { key: "bogus", note: "x" }] } })) as unknown as Generate;
    const context = { db, attempt: 1, lastAttempt: false };
    expect(await explainConflicts(job.payload, context, generate)).toBeUndefined();
    expect((await getPullRequest(viewer, id, 1, db)).pullRequest.conflicts).toEqual([
      expect.objectContaining({ key: "notation:1:1", note: "You rewrote bar 1 as a chord and rest; they doubled the chord." }),
    ]);
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ userId: owner, prompt: expect.stringContaining("key: notation:1:1") }));
    // A rerun has nothing left to explain; an unavailable LLM is retried.
    expect(await explainConflicts(job.payload, context, generate)).toBeUndefined();
    expect(generate).toHaveBeenCalledOnce();
    await pg.query("update pull_requests set ai_conflict_notes = jsonb_set(ai_conflict_notes, '{conflicts,0,note}', 'null') where project_id = $1", [id]);
    const down = vi.fn(async () => ({ ok: false, reason: "unavailable" })) as unknown as Generate;
    await expect(explainConflicts(job.payload, context, down)).rejects.toThrow("retrying later");
    expect(await explainConflicts(job.payload, { ...context, lastAttempt: true }, down)).toBe("No notes: LLM unavailable.");
  });

  it("without .mscz, only check for overlapping bars; report engine trouble clearly", async () => {
    const id = await project();
    const c1 = await commit(id, "main", null, score(["a", "b", "c"]));
    await commit(id, "main", c1.hash, score(["a", "B", "C"]), "feature");
    await commit(id, "main", c1.hash, score(["a", "X", "c"]));
    await open(id, "feature");
    const ours = [note("2", "X")];
    const theirs = [note("2", "B"), note("3", "C")];
    // The engine diffs base->ours and base->theirs; tell them apart by the after link.
    let calls = 0;
    const overlap = fakeEngine({ diff: () => diffOf(calls++ % 2 === 0 ? ours : theirs) });
    const error = await errorOf(mergePullRequest(owner, id, 1, { db, engine: overlap.deps }));
    expect(error).toMatchObject({ code: "MERGE_CONFLICTS" });
    expect((error!.details as { conflicts: { key: string }[] }).conflicts.map((c) => c.key)).toEqual(["notation:1:2"]);

    const apart = fakeEngine({ diff: () => diffOf(calls++ % 2 === 0 ? [note("1", "Z")] : theirs) });
    expect(await failure(mergePullRequest(owner, id, 1, { db, engine: apart.deps }))).toBe("409 NEEDS_MANUAL_MERGE");
    expect(await failure(mergePullRequest(owner, id, 1, { db, engine: fakeEngine({ enabled: false }).deps }))).toBe("409 NEEDS_MANUAL_MERGE");
    expect(await failure(mergePullRequest(owner, id, 1, { db, engine: fakeEngine().deps }))).toBe("503 SERVICE_UNAVAILABLE");
  });

  it("refuse to commit when a branch moved while the engine worked", async () => {
    const id = await project();
    const c1 = await commit(id, "main", null, score(["a"], "base"));
    await commit(id, "main", c1.hash, score(["A"], "theirs"), "feature");
    const m1 = await commit(id, "main", c1.hash, score(["B"], "ours"));
    await open(id, "feature");
    const engine = fakeEngine({ merge: () => ({ ok: true, value: { engine: "test", success: true, stats: {}, conflicts: [], merged: { sha256: "e".repeat(64), size: 10 } } }) });
    const move = vi.fn(async () => { await commit(id, "main", m1.hash, score(["C"], "later")); });
    const error = await errorOf(mergePullRequest(owner, id, 1, { db, engine: engine.deps, move, uploadLink: async (p) => p }));
    expect(error).toMatchObject({ code: "STALE_PARENT", details: { branch: "main", yourParent: m1.hash } });
    expect((await getPullRequest(owner, id, 1, db)).pullRequest.status).toBe("open");
  });

  it("show what the source branch changed since it split off", async () => {
    const id = await project();
    const c1 = await commit(id, "main", null, score(["a", "b"]));
    const f1 = await commit(id, "main", c1.hash, [...score(["a", "B"]), { path: "parts.txt", bytes: text("p"), role: "attachment", format: "OTHER" }], "feature");
    await commit(id, "main", c1.hash, score(["x", "b"]));
    await open(id, "feature");
    const engine = fakeEngine({ diff: () => diffOf([note("2", "B")]) });
    const changes = await pullChanges(viewer, id, 1, { db, engine: engine.deps, download: async (path) => state.objects.get(path)! });
    expect(pullChangesResponseSchema.parse(changes)).toEqual(changes);
    expect(changes).toMatchObject({
      baseHash: c1.hash, headHash: f1.hash, files: { added: ["parts.txt"], removed: [], changed: ["etude.musicxml"] },
      score: { basis: "structural_diff", changes: [{ measure: "2", staff: 1, partName: "Piano", after: "B" }] },
    });
    expect((await pullChanges(viewer, id, 1, { db, engine: fakeEngine().deps })).score.basis).toBe("unavailable");
  });

  const engineConflict = (measure: number) => ({ layer: "notation", location: `staff 1, measure ${measure}`, description: `Conflicting edits in staff 1, measure ${measure}`,
    base_summary: "a", ours_summary: "b", theirs_summary: "c", staff_id: "1", measure_number: measure, resolution: "unresolved" });
  const conflicted = (conflicts: ReturnType<typeof engineConflict>[]) =>
    fakeEngine({ merge: () => ({ ok: true, value: { engine: "test", success: false, stats: {}, conflicts, merged: null } }) });
  const notesJobs = (id: string) => pg.query("select j.id from jobs j join pull_requests p on j.payload->>'pullRequestId' = p.id::text where p.project_id = $1 and j.kind = 'CONFLICT_NOTES'", [id]).then((r) => r.rows.length);
  async function divergedWithNatives() {
    const id = await project();
    const c1 = await commit(id, "main", null, score(["a"], "base"));
    await commit(id, "main", c1.hash, score(["A"], "theirs"), "feature");
    const m1 = await commit(id, "main", c1.hash, score(["B"], "ours"));
    await open(id, "feature");
    return { id, c1, m1 };
  }

  it("keep Claude's notes when the same conflicts come back, and queue notes only when some are missing", async () => {
    const { id } = await divergedWithNatives();
    const engine = conflicted([engineConflict(1), engineConflict(1)]);
    const first = await errorOf(mergePullRequest(owner, id, 1, { db, engine: engine.deps, uploadLink: async (p) => p }));
    expect((first!.details as { conflicts: { key: string }[] }).conflicts.map((c) => c.key)).toEqual(["notation:1:1", "notation:1:1#2"]);
    expect(await notesJobs(id)).toBe(1);
    // Retrying before the notes job has run doesn't queue (and pay for) a second one.
    await errorOf(mergePullRequest(owner, id, 1, { db, engine: engine.deps, uploadLink: async (p) => p }));
    expect(await notesJobs(id)).toBe(1);
    const { rows: [job] } = await pg.query<{ payload: unknown }>("select payload from jobs where kind = 'CONFLICT_NOTES' order by created_at desc limit 1");
    const generate = vi.fn(async () => ({ ok: true, output: { notes: [{ key: "notation:1:1", note: "One." }, { key: "notation:1:1#2", note: "Two." }] } })) as unknown as Generate;
    await explainConflicts(job.payload, { db, attempt: 1, lastAttempt: false }, generate);
    await pg.query("update jobs set status = 'DONE' where kind = 'CONFLICT_NOTES'");

    // Trying again with the same heads keeps both notes and queues nothing new.
    const again = await errorOf(mergePullRequest(owner, id, 1, { db, engine: engine.deps, uploadLink: async (p) => p }));
    expect((again!.details as { conflicts: { note: string | null }[] }).conflicts.map((c) => c.note)).toEqual(["One.", "Two."]);
    expect((await getPullRequest(owner, id, 1, db)).pullRequest.conflicts?.map((c) => c.note)).toEqual(["One.", "Two."]);
    expect(await notesJobs(id)).toBe(1);
  });

  it("drop notes when the heads change, and let a pending notes job cover the new set", async () => {
    const { id } = await divergedWithNatives();
    const engine = conflicted([engineConflict(1)]);
    const merge = () => errorOf(mergePullRequest(owner, id, 1, { db, engine: engine.deps, uploadLink: async (p) => p }));
    await merge();
    const { rows: [job] } = await pg.query<{ payload: unknown }>("select j.payload from jobs j join pull_requests p on j.payload->>'pullRequestId' = p.id::text where p.project_id = $1 and j.kind = 'CONFLICT_NOTES'", [id]);
    const generate = vi.fn(async () => ({ ok: true, output: { notes: [{ key: "notation:1:1", note: "Old." }] } })) as unknown as Generate;
    await explainConflicts(job.payload, { db, attempt: 1, lastAttempt: false }, generate);
    await pg.query("update jobs j set status = 'DONE' from pull_requests p where j.payload->>'pullRequestId' = p.id::text and p.project_id = $1", [id]);

    // A new source commit: the same key may now name a different clash, so the old note must not stick.
    const h1 = await headHash(id, "feature");
    const h2 = (await commit(id, "feature", h1!, score(["Z"], "later"))).hash;
    const again = await merge();
    expect((again!.details as { conflicts: { note: string | null }[] }).conflicts.map((c) => c.note)).toEqual([null]);
    expect(await notesJobs(id)).toBe(2);
    // While that job is still pending, newer heads don't queue a third: it explains whatever set is stored when it runs.
    await commit(id, "feature", h2, score(["Y"], "later2"));
    await merge();
    expect(await notesJobs(id)).toBe(2);
  });

  it("report file conflicts together with score conflicts, and even when the score can't be merged", async () => {
    const id = await project();
    const txt = (s: string): FileSpec => ({ path: "notes.txt", bytes: text(s), role: "attachment", format: "OTHER" });
    const c1 = await commit(id, "main", null, [...score(["a"], "base"), txt("v1")]);
    await commit(id, "main", c1.hash, [...score(["A"], "theirs"), txt("theirs")], "feature");
    await commit(id, "main", c1.hash, [...score(["B"], "ours"), txt("ours")]);
    await open(id, "feature");
    const keys = (e: Awaited<ReturnType<typeof errorOf>>) => (e!.details as { conflicts: { key: string }[] }).conflicts.map((c) => c.key);
    const both = await errorOf(mergePullRequest(owner, id, 1, { db, engine: conflicted([engineConflict(1)]).deps, uploadLink: async (p) => p }));
    expect(both).toMatchObject({ code: "MERGE_CONFLICTS" });
    expect(keys(both)).toEqual(["file:notes.txt", "notation:1:1"]);
    const off = await errorOf(mergePullRequest(owner, id, 1, { db, engine: fakeEngine({ enabled: false }).deps }));
    expect(off).toMatchObject({ code: "MERGE_CONFLICTS" });
    expect(keys(off)).toEqual(["file:notes.txt", "score"]);
    // Engine trouble is still an error, not a partial list.
    expect(await failure(mergePullRequest(owner, id, 1, { db, engine: fakeEngine().deps, uploadLink: async (p) => p }))).toBe("503 SERVICE_UNAVAILABLE");
  });

  it("treat a failed engine merge without conflicts as an engine error, with its message", async () => {
    const { id } = await divergedWithNatives();
    const silent = fakeEngine({ merge: () => ({ ok: true, value: { engine: "test", success: false, stats: {}, conflicts: [], merged: null } }) });
    expect(await errorOf(mergePullRequest(owner, id, 1, { db, engine: silent.deps, uploadLink: async (p) => p })))
      .toMatchObject({ status: 500, code: "INTERNAL_ERROR", details: { engine: "It reported a failed merge without any conflicts." } });
    const rejected = fakeEngine({ merge: () => ({ ok: false, reason: "invalid", message: "Storage refused the download of base.mscz: HTTP 400" }) });
    expect(await errorOf(mergePullRequest(owner, id, 1, { db, engine: rejected.deps, uploadLink: async (p) => p })))
      .toMatchObject({ status: 500, details: { engine: "Storage refused the download of base.mscz: HTTP 400" } });

    // Python internals stay in details for developers; the message is for musicians.
    const crashed = fakeEngine({ merge: () => ({ ok: false, reason: "unavailable", message: "FileNotFoundError: /tmp/tmpk3j2/merged.mscz" }) });
    const crash = await errorOf(mergePullRequest(owner, id, 1, { db, engine: crashed.deps, uploadLink: async (p) => p }));
    expect(crash).toMatchObject({ status: 503, code: "SERVICE_UNAVAILABLE", details: { engine: "FileNotFoundError: /tmp/tmpk3j2/merged.mscz" } });
    expect((crash as unknown as Error).message).not.toContain("/tmp/");

    // A corrupt file won't merge on a retry, so it's a manual merge, not "try again"; the unused upload is discarded.
    const unreadable = fakeEngine({ merge: () => ({ ok: false, reason: "invalid", code: "UNREADABLE_SCORE", message: "The target's .mscz has no score inside." }) });
    const discard = vi.fn(async () => {});
    expect(await errorOf(mergePullRequest(owner, id, 1, { db, engine: unreadable.deps, uploadLink: async (p) => p, discard })))
      .toMatchObject({ status: 409, code: "NEEDS_MANUAL_MERGE", details: { engine: "The target's .mscz has no score inside." } });
    expect(discard).toHaveBeenCalledWith([expect.stringMatching(new RegExp(`^${id}/tmp/merge-`))]);
  });

  it("refuse to merge when the source branch moved while the engine worked", async () => {
    const { id } = await divergedWithNatives();
    const sourceHead = await headHash(id, "feature");
    const engine = fakeEngine({ merge: () => ({ ok: true, value: { engine: "test", success: true, stats: {}, conflicts: [], merged: { sha256: "d".repeat(64), size: 5 } } }) });
    const move = vi.fn(async () => { await commit(id, "feature", sourceHead!, score(["Z"], "later")); });
    expect(await errorOf(mergePullRequest(owner, id, 1, { db, engine: engine.deps, move, uploadLink: async (p) => p })))
      .toMatchObject({ code: "STALE_PARENT", details: { branch: "feature", yourParent: sourceHead } });
  });

  it("explain more than 20 conflicts in batches, and skip notes for a replaced conflict set", async () => {
    const { id } = await divergedWithNatives();
    const many = Array.from({ length: 25 }, (_, i) => engineConflict(i + 1));
    await errorOf(mergePullRequest(owner, id, 1, { db, engine: conflicted(many).deps, uploadLink: async (p) => p }));
    const { rows: [job] } = await pg.query<{ payload: unknown }>("select payload from jobs where kind = 'CONFLICT_NOTES' order by created_at desc limit 1");
    const answer = vi.fn(async (request: { prompt: string }) => ({ ok: true, output: { notes: [...request.prompt.matchAll(/key: (\S+)/g)].map((m) => ({ key: m[1], note: `Note for ${m[1]}` })) } }));
    expect(await explainConflicts(job.payload, { db, attempt: 1, lastAttempt: false }, answer as unknown as Generate)).toBeUndefined();
    expect(answer).toHaveBeenCalledTimes(2);
    expect((await getPullRequest(owner, id, 1, db)).pullRequest.conflicts?.every((c) => c.note?.startsWith("Note for"))).toBe(true);

    // A newer attempt with different heads replaces the set while Claude is writing: nothing is saved.
    await pg.query("update pull_requests set ai_conflict_notes = jsonb_set(jsonb_set(ai_conflict_notes, '{conflicts,0,note}', 'null'), '{targetHead}', '\"old\"') where project_id = $1", [id]);
    const replacing = vi.fn(async () => {
      await pg.query("update pull_requests set ai_conflict_notes = jsonb_set(ai_conflict_notes, '{targetHead}', '\"newer\"') where project_id = $1", [id]);
      return { ok: true, output: { notes: [{ key: "notation:1:1", note: "Stale." }] } };
    }) as unknown as Generate;
    expect(await explainConflicts(job.payload, { db, attempt: 1, lastAttempt: false }, replacing)).toBe("Skipped: a newer merge attempt replaced these conflicts.");
    expect((await getPullRequest(owner, id, 1, db)).pullRequest.conflicts?.[0].note).toBeNull();
  });

  it("never close a pull request that merged in the meantime, and allow one open request per pair in the database", async () => {
    const id = await project();
    const c1 = await commit(id, "main", null, score(["a"]));
    await commit(id, "main", c1.hash, score(["b"]), "feature");
    await open(id, "feature");
    // A merge lands between the service reading the row (still open) and writing "closed".
    await pg.query("update pull_requests set status = 'MERGED' where project_id = $1", [id]);
    const real = db.pullRequest.findUnique.bind(db.pullRequest);
    const read = vi.spyOn(db.pullRequest, "findUnique").mockImplementationOnce((async (args: Parameters<typeof real>[0]) =>
      ({ ...(await real(args)), status: "OPEN" })) as never);
    const error = await errorOf(updatePullRequest(owner, id, 1, { status: "closed" }, db));
    read.mockRestore();
    expect(error).toMatchObject({ code: "VALIDATION_FAILED", message: expect.stringContaining("changed while you were editing") });
    expect((await pg.query<{ status: string }>("select status from pull_requests where project_id = $1", [id])).rows[0].status).toBe("MERGED");

    await pg.query("update pull_requests set status = 'OPEN' where project_id = $1", [id]);
    const { rows: [pr] } = await pg.query<{ source_branch_id: string; target_branch_id: string }>("select source_branch_id, target_branch_id from pull_requests where project_id = $1", [id]);
    await expect(pg.query("insert into pull_requests (project_id, number, title, source_branch_id, target_branch_id, status) values ($1, 99, 'dup', $2, $3, 'OPEN')",
      [id, pr.source_branch_id, pr.target_branch_id])).rejects.toThrow(/pull_requests_open_pair_key/);
  });

  it("merge diverged commits with .mscx native files and preserve MSCX format on the merge commit", async () => {
    const id = await project();
    const withMscx = (notes: string[], nativeText: string): FileSpec[] => [
      ...score(notes),
      { path: "piece.mscx", bytes: text(nativeText), role: "native", format: "MSCX" },
    ];
    const c1 = await commit(id, "main", null, withMscx(["a"], "<museScore>base</museScore>"));
    await commit(id, "main", c1.hash, withMscx(["A"], "<museScore>theirs</museScore>"), "feature");
    await commit(id, "main", c1.hash, withMscx(["B"], "<museScore>ours</museScore>"));
    await open(id, "feature");

    const mergedSha = "e".repeat(64);
    const engine = fakeEngine({ merge: () => ({ ok: true, value: { engine: "test", success: true, stats: {}, conflicts: [], merged: { sha256: mergedSha, size: 42 } } }) });
    const move = vi.fn(async () => {});
    const merged = await mergePullRequest(owner, id, 1, { db, engine: engine.deps, move, uploadLink: async (p) => p });
    expect(merged.fastForward).toBe(false);
    expect(move).toHaveBeenCalledTimes(1);
    const { rows: [blob] } = await pg.query<{ format: string; content_type: string }>("select format, content_type from blobs where project_id = $1 and sha256 = $2", [id, mergedSha]);
    expect(blob).toEqual({ format: "MSCX", content_type: "application/xml" });
  });

  it("resolve file and score conflicts when per-conflict resolutions are provided", async () => {
    const id = await project();
    const txt = (s: string): FileSpec => ({ path: "notes.txt", bytes: text(s), role: "attachment", format: "OTHER" });
    const c1 = await commit(id, "main", null, [...score(["a"], "base"), txt("v1")]);
    await commit(id, "main", c1.hash, [...score(["A"], "theirs"), txt("from-feature")], "feature");
    await commit(id, "main", c1.hash, [...score(["B"], "ours"), txt("from-main")]);
    await open(id, "feature");

    const mergedSha = "f".repeat(64);
    const engine = fakeEngine({
      merge: () => ({ ok: true, value: { engine: "test", success: true, stats: {}, conflicts: [], merged: { sha256: mergedSha, size: 12 } } }),
    });
    const move = vi.fn(async () => {});
    const resolutions = { "file:notes.txt": "theirs" as const, "notation:1:1": "ours" as const };
    const merged = await mergePullRequest(owner, id, 1, { db, engine: engine.deps, move, uploadLink: async (p) => p, resolutions });
    expect(merged.fastForward).toBe(false);
    expect(engine.engine.merge).toHaveBeenCalledWith(expect.objectContaining({ resolutions }), expect.anything());
    expect(move).toHaveBeenCalledTimes(1);
  });
});
