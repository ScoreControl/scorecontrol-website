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
}));
import { createProject, setBranchArchived } from "@/lib/projects/service";
import { createCommit } from "@/lib/projects/commit";
import { commitMetadataSchema, createPullRequestSchema, mergeResponseSchema, pullChangesResponseSchema, pullRequestResponseSchema } from "@/lib/api/contract";
import { createPullRequest, getPullRequest, listPullRequests, updatePullRequest } from "@/lib/pulls/service";
import { mergePullRequest, overlappingChanges } from "@/lib/pulls/merge";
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
type FileSpec = { path: string; bytes: Uint8Array; role?: "primary" | "native" | "attachment"; format?: "MUSICXML" | "MSCZ" | "OTHER" };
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
});
