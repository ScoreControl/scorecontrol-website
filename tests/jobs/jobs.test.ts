import { readdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";

// The background job queue and the COMMIT_SUMMARY job against embedded Postgres with every migration,
// plus the sweep route through its real route module. Storage is an in-memory map and the LLM is faked.
const state = vi.hoisted(() => ({ db: undefined as unknown, objects: new Map<string, Uint8Array>() }));
vi.mock("@/lib/db", () => ({ getDb: () => state.db }));
vi.mock("@/lib/storage", () => ({
  blobPath: (projectId: string, sha: string) => `${projectId}/${sha}`,
  uploadBlob: async (path: string, bytes: Uint8Array) => { state.objects.set(path, bytes); },
  downloadBlob: async (path: string) => state.objects.get(path)!,
}));
import { createProject } from "@/lib/projects/service";
import { createCommit } from "@/lib/projects/commit";
import { suggestCommitMessage } from "@/lib/projects/suggest";
import { commitMetadataSchema, suggestionMetadataSchema } from "@/lib/api/contract";
import { MAX_ATTEMPTS, runJobs, type JobHandlers } from "@/lib/jobs/runner";
import { summarizeCommit } from "@/lib/jobs/commit-summary";
import { extractScoreMetadata } from "@/lib/jobs/score-metadata";
import type { Generate } from "@/lib/llm/generate";
import type { EngineDeps } from "@/lib/engine/scores";
import type { EngineResult } from "@/lib/engine/client";
import type { EngineDiff } from "@/lib/engine/schema";
import * as jobsRoute from "@/app/api/internal/jobs/route";

const pg = new PGlite();
const server = new PGLiteSocketServer({ db: pg, port: 0, host: "127.0.0.1" });
let db: PrismaClient;
let author: string;

const xml = (bars: string[]) => new TextEncoder().encode(
  `<score-partwise><work><work-title>Etude</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>` +
  `<part id="P1">${bars.map((b, i) => `<measure number="${i + 1}">${b}</measure>`).join("")}</part></score-partwise>`);
const files = [{ field: "f0", path: "etude.musicxml" }];
const download = async (path: string) => state.objects.get(path)!;
const upload = async (path: string, bytes: Uint8Array) => { state.objects.set(path, bytes); };

async function commit(projectId: string, parentHash: string | null, bars: string[], extra: Record<string, unknown> = {}) {
  const metadata = commitMetadataSchema.parse({ branch: "main", parentHash, message: "Update", files, ...extra });
  return (await createCommit(author, projectId, metadata, new Map([["f0", { bytes: xml(bars), contentType: "" }]]), null, db, upload)).commit;
}
const summaryOf = async (hash: string) => (await db.commit.findFirstOrThrow({ where: { hash } })).aiSummary;
const jobsFor = (hash: string) => pg.query<{ status: string; attempts: number; last_error: string | null; run_after: Date }>(
  "select j.status, j.attempts, j.last_error, j.run_after from jobs j join commits c on c.id::text = j.dedupe_key where c.hash = $1", [hash]).then((r) => r.rows);
const handlersWith = (generate: Generate): JobHandlers => ({
  COMMIT_SUMMARY: (payload, context) => summarizeCommit(payload, context, download, generate),
  SCORE_METADATA: (payload, context) => extractScoreMetadata(payload, context, download),
  CONFLICT_NOTES: async () => "Not under test here.",
});
const llm = (output: { message: string; summary: string }) => vi.fn(async () => ({ ok: true, output })) as unknown as Generate;
const failing = (reason: string) => vi.fn(async () => ({ ok: false, reason })) as unknown as Generate;
/** A fake score engine: `diff` answers with `result`; links are fake Storage URLs. */
function fakeEngine(result: EngineResult<EngineDiff>) {
  const diff = vi.fn(async () => result);
  const deps: EngineDeps = { engine: { enabled: true, diff, merge: vi.fn() }, link: async (path) => `https://storage.test/${path}` };
  return { diff, deps };
}
const engineDiff = (changes: EngineDiff["changes"]): EngineResult<EngineDiff> =>
  ({ ok: true, value: { engine: "test", cost: changes.length, truncated: false, changes, audio: null, metadata: null } });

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
  author = randomUUID();
  await pg.query("insert into users (id, username) values ($1, 'jamie')", [author]);
}, 60_000);
afterAll(async () => { await db?.$disconnect(); await server.stop(); await pg.close(); });

// Each test drains the queue so jobs from earlier tests don't leak in.
const drain = () => runJobs(db, handlersWith(failing("disabled")), { limit: 100 });

describe("COMMIT_SUMMARY jobs", () => {
  it("are queued with the commit and write Claude's summary, charged to the author", async () => {
    await drain();
    const { project } = await createProject(author, { name: `Summaries ${randomUUID()}`, format: "MUSICXML" }, db);
    const c1 = await commit(project.id, null, ["a", "b"]);
    const c2 = await commit(project.id, c1.hash, ["a", "B", "c"]);
    expect(await jobsFor(c2.hash)).toMatchObject([{ status: "PENDING", attempts: 0 }]);

    const generate = llm({ message: "Raise bar 2", summary: "Bar 2 now rises; bar 3 is new." });
    expect(await runJobs(db, handlersWith(generate))).toMatchObject({ retrying: 0, failed: 0 });
    expect(await summaryOf(c2.hash)).toBe("Bar 2 now rises; bar 3 is new.");
    expect(await jobsFor(c1.hash)).toMatchObject([{ status: "DONE", attempts: 1, last_error: null }]);
    expect(await jobsFor(c2.hash)).toMatchObject([{ status: "DONE", attempts: 1, last_error: null }]);
    const metadataJobs = await pg.query<{ status: string }>("select j.status from jobs j join commit_files f on f.blob_id::text = j.dedupe_key join commits c on c.id = f.commit_id where j.kind = 'SCORE_METADATA' and c.project_id = $1", [project.id]);
    expect(metadataJobs.rows.map((r) => r.status)).toEqual(["DONE", "DONE"]);
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({
      userId: author, prompt: expect.stringMatching(/Author's message: Update[\s\S]*Piano, bar 2/),
    }));
  });

  it("fall back to the rule-based summary when the LLM is off, and skip commits that sent one", async () => {
    await drain();
    const { project } = await createProject(author, { name: `Rules ${randomUUID()}`, format: "MUSICXML" }, db);
    const c1 = await commit(project.id, null, ["a"]);
    const c2 = await commit(project.id, c1.hash, ["b", "c"]);
    const kept = await commit(project.id, c2.hash, ["x", "c"], { aiSummary: "The author's own summary." });
    await runJobs(db, handlersWith(failing("disabled")));
    expect(await summaryOf(c1.hash)).toBe("1 measure across 1 part.");
    expect(await summaryOf(c2.hash)).toBe("Piano: bars 1–2.");
    expect(await summaryOf(kept.hash)).toBe("The author's own summary.");
    expect(await jobsFor(kept.hash)).toEqual([]);
    // The job records why the rules were used.
    expect(await jobsFor(c2.hash)).toMatchObject([{ status: "DONE", last_error: "Used the rules: LLM disabled." }]);
  });

  it("call Claude once even when a job runs twice, and keep the first summary", async () => {
    await drain();
    const { project } = await createProject(author, { name: `Twice ${randomUUID()}`, format: "MUSICXML" }, db);
    const c1 = await commit(project.id, null, ["a"]);
    const { id } = await db.commit.findFirstOrThrow({ where: { hash: c1.hash } });
    const first = llm({ message: "Add the etude", summary: "First." });
    const context = { db, attempt: 1, lastAttempt: false };
    await summarizeCommit({ commitId: id }, context, download, first);
    const second = llm({ message: "Add the etude", summary: "Second." });
    await summarizeCommit({ commitId: id }, context, download, second);
    expect(second).not.toHaveBeenCalled();
    expect(await summaryOf(c1.hash)).toBe("First.");
  });

  it("retry a Storage error, then finish with what they can read on the last attempt", async () => {
    await drain();
    const { project } = await createProject(author, { name: `Storage ${randomUUID()}`, format: "MUSICXML" }, db);
    const c1 = await commit(project.id, null, ["a"]);
    const generate = llm({ message: "Add the etude", summary: "Claude's summary." });
    const storageDown: JobHandlers = {
      ...handlersWith(generate),
      COMMIT_SUMMARY: (payload, context) => summarizeCommit(payload, context, async () => { throw new Error("Storage is down"); }, generate),
    };
    expect(await runJobs(db, storageDown)).toMatchObject({ retrying: 1 });
    expect(await jobsFor(c1.hash)).toMatchObject([{ status: "PENDING", last_error: "Storage is down" }]);

    await pg.query("update jobs set run_after = now(), attempts = $1 - 1 where dedupe_key = (select id::text from commits where hash = $2)", [MAX_ATTEMPTS, c1.hash]);
    await runJobs(db, storageDown);
    // The job finishes instead of failing. A first commit with no readable score has nothing to
    // describe, so no summary is written and last_error says why; Claude is never asked.
    expect(await jobsFor(c1.hash)).toMatchObject([{ status: "DONE", last_error: "Used the rules: LLM skipped. No summary: nothing readable to describe." }]);
    expect(await summaryOf(c1.hash)).toBeNull();
    expect(generate).not.toHaveBeenCalled();
  });

  it("fail a job with an invalid payload at once instead of retrying it", async () => {
    await drain();
    await pg.query("insert into jobs (kind, dedupe_key, payload) values ('COMMIT_SUMMARY', $1, '{\"commitId\": \"not-a-uuid\"}')", [`bad-${randomUUID()}`]);
    expect(await runJobs(db, handlersWith(failing("disabled")))).toEqual({ done: 0, retrying: 0, failed: 1 });
    const { rows } = await pg.query<{ status: string; attempts: number; last_error: string }>("select status, attempts, last_error from jobs where dedupe_key like 'bad-%'");
    expect(rows).toMatchObject([{ status: "FAILED", attempts: 1 }]);
    expect(rows[0].last_error).toMatch(/^Invalid payload/);
  });

  it("retry a transient LLM error with backoff, then use the rules on the last attempt", async () => {
    await drain();
    const { project } = await createProject(author, { name: `Retry ${randomUUID()}`, format: "MUSICXML" }, db);
    const c1 = await commit(project.id, null, ["a"]);
    const down = failing("unavailable");
    expect(await runJobs(db, handlersWith(down))).toEqual({ done: 1, retrying: 1, failed: 0 });
    const [job] = await jobsFor(c1.hash);
    expect(job).toMatchObject({ status: "PENDING", attempts: 1, last_error: "The LLM was unavailable; retrying later." });
    expect(job.run_after.getTime()).toBeGreaterThan(Date.now() + 50_000);
    expect(await summaryOf(c1.hash)).toBeNull();

    await pg.query("update jobs set run_after = now(), attempts = $1 - 1 where dedupe_key = (select id::text from commits where hash = $2)", [MAX_ATTEMPTS, c1.hash]);
    expect(await runJobs(db, handlersWith(down))).toEqual({ done: 1, retrying: 0, failed: 0 });
    expect(await summaryOf(c1.hash)).toBe("1 measure across 1 part.");
  });

  it("mark a job FAILED after the last attempt, and take over a crashed run once its claim lapses", async () => {
    await drain();
    const { project } = await createProject(author, { name: `Fail ${randomUUID()}`, format: "MUSICXML" }, db);
    const c1 = await commit(project.id, null, ["a"]);
    const broken: JobHandlers = { ...handlersWith(failing("disabled")), COMMIT_SUMMARY: async () => { throw new Error("Storage is down"); } };
    await pg.query("update jobs set attempts = $1 - 1 where dedupe_key = (select id::text from commits where hash = $2)", [MAX_ATTEMPTS, c1.hash]);
    expect(await runJobs(db, broken)).toEqual({ done: 1, retrying: 0, failed: 1 });
    expect(await jobsFor(c1.hash)).toMatchObject([{ status: "FAILED", attempts: MAX_ATTEMPTS, last_error: "Storage is down" }]);

    const c2 = await commit(project.id, c1.hash, ["b"]);
    const key = "(select id::text from commits where hash = $1)";
    await drain(); // c2's metadata job
    await pg.query(`update jobs set status = 'RUNNING', attempts = 1, locked_until = now() + interval '1 minute' where dedupe_key = ${key}`, [c2.hash]);
    expect(await runJobs(db, handlersWith(failing("disabled")))).toEqual({ done: 0, retrying: 0, failed: 0 });
    await pg.query(`update jobs set locked_until = now() - interval '1 second' where dedupe_key = ${key}`, [c2.hash]);
    expect(await runJobs(db, handlersWith(failing("disabled")))).toEqual({ done: 1, retrying: 0, failed: 0 });
    expect(await jobsFor(c2.hash)).toMatchObject([{ status: "DONE", attempts: 2 }]);

    // A crashed run on its last attempt isn't reclaimed: it is marked FAILED without running again.
    const c3 = await commit(project.id, c2.hash, ["c"]);
    await drain(); // c3's metadata job
    await pg.query(`update jobs set status = 'RUNNING', attempts = $2, locked_until = now() - interval '1 second' where dedupe_key = ${key}`, [c3.hash, MAX_ATTEMPTS]);
    const never = vi.fn(async () => undefined);
    expect(await runJobs(db, { ...handlersWith(failing("disabled")), COMMIT_SUMMARY: never })).toEqual({ done: 0, retrying: 0, failed: 1 });
    expect(never).not.toHaveBeenCalled();
    expect(await jobsFor(c3.hash)).toMatchObject([{ status: "FAILED", attempts: MAX_ATTEMPTS, last_error: "The last attempt stopped without finishing." }]);
  });
});

describe("SCORE_METADATA jobs", () => {
  it("are queued once per new MusicXML file and store its header facts", async () => {
    await drain();
    const { project } = await createProject(author, { name: `Metadata ${randomUUID()}`, format: "MUSICXML" }, db);
    const c1 = await commit(project.id, null, ["<attributes><key><fifths>2</fifths></key><time><beats>3</beats><beat-type>4</beat-type></time></attributes>", "b"]);
    const queued = await pg.query<{ dedupe_key: string }>("select dedupe_key from jobs where kind = 'SCORE_METADATA' and status = 'PENDING'");
    expect(queued.rows).toHaveLength(1);
    await runJobs(db, handlersWith(failing("disabled")));
    const row = await db.scoreMetadata.findUniqueOrThrow({ where: { blobId: queued.rows[0].dedupe_key } });
    expect(row).toMatchObject({ title: "Etude", keySignature: "D major", timeSignature: "3/4", measureCount: 2, parserVersion: 1, parts: [{ id: "P1", name: "Piano", instrument: null }] });

    // Reverting to identical bytes reuses the blob, so nothing new is queued for it.
    const c2 = await commit(project.id, c1.hash, ["x"]);
    await commit(project.id, c2.hash, ["<attributes><key><fifths>2</fifths></key><time><beats>3</beats><beat-type>4</beat-type></time></attributes>", "b"]);
    expect((await pg.query("select 1 from jobs where kind = 'SCORE_METADATA' and status = 'PENDING'")).rows).toHaveLength(1);
  });
});

describe("suggestions with the LLM", () => {
  it("return Claude's text with the rules' basis, and the rules when the LLM fails", async () => {
    const { project } = await createProject(author, { name: `Suggest ${randomUUID()}`, format: "MUSICXML" }, db);
    const c1 = await commit(project.id, null, ["a", "b"]);
    const metadata = suggestionMetadataSchema.parse({ branch: "main", parentHash: c1.hash, files });
    const parts = new Map([["f0", { bytes: xml(["a", "B"]), contentType: "" }]]);
    await expect(suggestCommitMessage(author, project.id, metadata, parts, { db, download, generate: llm({ message: "Change the second bar's pitch", summary: "" }) }))
      .resolves.toEqual({ suggestion: "Change the second bar's pitch", summary: null, basis: "simple_diff", model: "anthropic/claude-haiku-5-5" });
    await expect(suggestCommitMessage(author, project.id, metadata, parts, { db, download, generate: failing("unavailable") }))
      .resolves.toMatchObject({ suggestion: "Edit bar 2 in Piano", basis: "simple_diff", model: "scorecontrol/rules-v1" });
  });
});

describe("the score engine", () => {
  it("decides the bars in suggestions when it answers, after storing the new primary", async () => {
    const { project } = await createProject(author, { name: `Engine ${randomUUID()}`, format: "MUSICXML" }, db);
    const c1 = await commit(project.id, null, ["a", "b", "c"]);
    const metadata = suggestionMetadataSchema.parse({ branch: "main", parentHash: c1.hash, files });
    // Inserting bar 2: the regex comparison would say bars 2-4.
    const parts = new Map([["f0", { bytes: xml(["a", "NEW", "b", "c"]), contentType: "" }]]);
    const { diff, deps } = fakeEngine(engineDiff([{ measure: "2", staff: 1, beat: "1.0", kind: "Note", before: null, after: "E4" }]));
    const upload = vi.fn(async () => {});
    await expect(suggestCommitMessage(author, project.id, metadata, parts, { db, download, generate: failing("disabled"), engine: deps, upload }))
      .resolves.toMatchObject({ suggestion: "Edit bar 2 in Piano; add 1 measure", basis: "structural_diff", model: "scorecontrol/rules-v1" });
    expect(upload).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^${project.id}/[0-9a-f]{64}$`)), expect.any(Uint8Array), expect.any(String));
    expect(diff).toHaveBeenCalledWith(expect.objectContaining({ beforeUrl: expect.stringContaining("https://storage.test/"), afterUrl: expect.stringContaining("https://storage.test/") }), { timeoutMs: 2500 });

    // An engine failure is invisible to the user: the regex comparison answers.
    const down = fakeEngine({ ok: false, reason: "unavailable" });
    await expect(suggestCommitMessage(author, project.id, metadata, parts, { db, download, generate: failing("disabled"), engine: down.deps, upload }))
      .resolves.toMatchObject({ suggestion: "Edit bars 2–4 in Piano; add 1 measure", basis: "simple_diff" });
  });

  it("feeds the summary job, retries while it's down, and records why it fell back", async () => {
    await drain();
    const { project } = await createProject(author, { name: `Engine jobs ${randomUUID()}`, format: "MUSICXML" }, db);
    const c1 = await commit(project.id, null, ["a", "b"]);
    await drain(); // c1's own jobs
    const c2 = await commit(project.id, c1.hash, ["a", "NEW", "b"]);
    const withEngine = (deps: EngineDeps, generate: Generate): JobHandlers => ({
      ...handlersWith(generate),
      COMMIT_SUMMARY: (payload, context) => summarizeCommit(payload, context, download, generate, deps),
    });

    const down = fakeEngine({ ok: false, reason: "unavailable" });
    expect(await runJobs(db, withEngine(down.deps, failing("disabled")))).toMatchObject({ retrying: 1 });
    expect(await jobsFor(c2.hash)).toMatchObject([{ status: "PENDING", last_error: "The score engine was unavailable; retrying later." }]);

    const generate = llm({ message: "Insert a bar", summary: "A new bar 2 in the piano." });
    const up = fakeEngine(engineDiff([{ measure: "2", staff: 1, beat: "1.0", kind: "Note", before: null, after: "E4" }]));
    await pg.query("update jobs set run_after = now() where dedupe_key = (select id::text from commits where hash = $1)", [c2.hash]);
    await runJobs(db, withEngine(up.deps, generate));
    expect(await summaryOf(c2.hash)).toBe("A new bar 2 in the piano.");
    expect(generate).toHaveBeenCalledWith(expect.objectContaining({ prompt: expect.stringContaining("Piano, bar 2, beat 1.0: Note added E4") }));

    const c3 = await commit(project.id, c2.hash, ["a", "NEW", "c"]);
    const invalid = fakeEngine({ ok: false, reason: "invalid" });
    await runJobs(db, withEngine(invalid.deps, failing("disabled")));
    expect(await summaryOf(c3.hash)).toBe("Piano: bars 3.");
    expect(await jobsFor(c3.hash)).toMatchObject([{ status: "DONE", last_error: "Engine invalid; used the regex comparison. Used the rules: LLM disabled." }]);
  });
});

describe("GET/POST /api/internal/jobs", () => {
  const call = (method: "GET" | "POST", authorization?: string) =>
    jobsRoute[method](new Request("http://localhost:3000/api/internal/jobs", { method, headers: authorization ? { authorization } : {} }));

  it("is a 404 without CRON_SECRET or with the wrong one, and runs due jobs with it", async () => {
    await drain();
    vi.stubEnv("CRON_SECRET", "");
    expect((await call("GET", "Bearer ")).status).toBe(404);
    vi.stubEnv("CRON_SECRET", "s3cret-value");
    expect((await call("POST")).status).toBe(404);
    expect((await call("POST", "Bearer wrong")).status).toBe(404);

    const { project } = await createProject(author, { name: `Cron ${randomUUID()}`, format: "MUSICXML" }, db);
    const c1 = await commit(project.id, null, ["a"]);
    const response = await call("GET", "Bearer s3cret-value");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { done: 2, retrying: 0, failed: 0 } });
    // No API key in tests, so the real handler stored the rule-based summary.
    expect(await summaryOf(c1.hash)).toBe("1 measure across 1 part.");
    vi.unstubAllEnvs();
  });
});
