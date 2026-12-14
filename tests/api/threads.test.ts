import { readdirSync, readFileSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";

const state = vi.hoisted(() => ({
  db: undefined as unknown,
  users: new Map<string, string>(),
  capturedEvents: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/db", () => ({ getDb: () => state.db }));
vi.mock("@/lib/api/auth", async (original) => {
  const { unauthenticated } = await import("@/lib/auth/errors");
  return {
    ...(await original<typeof import("@/lib/api/auth")>()),
    verifyAccessToken: async (token: string) => {
      const id = state.users.get(token);
      if (!id) throw unauthenticated();
      return { id, email: `${id}@example.com`, emailVerified: true };
    },
  };
});
vi.mock("@/lib/posthog-server", () => ({
  captureServerEvent: vi.fn(async (evt: Record<string, unknown>) => {
    state.capturedEvents.push(evt);
  }),
}));

import * as threadsRoute from "@/app/api/projects/[id]/threads/route";
import * as threadDetailRoute from "@/app/api/projects/[id]/threads/[threadId]/route";

const pg = new PGlite();
const server = new PGLiteSocketServer({ db: pg, port: 0, host: "127.0.0.1" });
let prisma: PrismaClient;

const ORIGIN = "http://localhost:3000";
const jwt = (name: string) =>
  ["e30", Buffer.from(JSON.stringify({ sub: name, exp: 4_000_000_000 })).toString("base64url"), name].join(".");
const ctx = <T,>(params: T) => ({ params: Promise.resolve(params) });
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

function req(method: string, path: string, opts: { token?: string; json?: unknown } = {}) {
  return new NextRequest(`${ORIGIN}${path}`, {
    method,
    headers: {
      ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      ...(opts.json !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: opts.json !== undefined ? JSON.stringify(opts.json) : undefined,
  });
}

async function parse(res: Response) {
  return { status: res.status, json: await res.json() };
}

let ownerId: string;
let editorId: string;
let viewerId: string;
let outsiderId: string;
const ownerTok = jwt("owner");
const editorTok = jwt("editor");
const viewerTok = jwt("viewer");
const outsiderTok = jwt("outsider");

let projectId: string;
let otherProjectId: string;
let commitHash: string;
let pullNumber: number;

beforeAll(async () => {
  await pg.exec("alter database postgres set timezone to 'UTC'; set timezone to 'UTC';");
  await pg.exec("create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;");
  for (const dir of readdirSync(new URL("../../prisma/migrations", import.meta.url))
    .filter((d) => /^\d/.test(d))
    .sort()) {
    await pg.exec(read(`prisma/migrations/${dir}/migration.sql`));
  }
  await server.start();
  const port = server.getServerConn().split(":").pop();
  prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: `postgresql://postgres@127.0.0.1:${port}/postgres`, max: 1 }),
  });
  state.db = prisma;

  const mkUser = async (username: string, displayName: string, token: string) => {
    const id = randomUUID();
    await pg.query("insert into users (id, username, display_name) values ($1, $2, $3)", [
      id,
      username,
      displayName,
    ]);
    state.users.set(token, id);
    return id;
  };

  ownerId = await mkUser("maya_arranger", "Maya", ownerTok);
  editorId = await mkUser("leo_tenor", "Leo", editorTok);
  viewerId = await mkUser("nina_singer", "Nina", viewerTok);
  outsiderId = await mkUser("oscar_other", "Oscar", outsiderTok);

  // Seed main project + branches + commit + pull request
  projectId = randomUUID();
  const mainBranchId = randomUUID();
  const featBranchId = randomUUID();
  await pg.query("insert into projects (id, owner_id, slug, name) values ($1, $2, 'midnight-chorus', 'Midnight Chorus')", [
    projectId,
    ownerId,
  ]);
  await pg.query("insert into branches (id, project_id, name) values ($1, $2, 'main')", [mainBranchId, projectId]);
  await pg.query("insert into branches (id, project_id, name) values ($1, $2, 'alto-lift')", [featBranchId, projectId]);
  await pg.query("update projects set default_branch_id = $1 where id = $2", [mainBranchId, projectId]);
  await pg.query("insert into project_members (project_id, user_id, role) values ($1, $2, 'EDITOR')", [
    projectId,
    editorId,
  ]);
  await pg.query("insert into project_members (project_id, user_id, role) values ($1, $2, 'VIEWER')", [
    projectId,
    viewerId,
  ]);

  commitHash = createHash("sha256").update("v1-commit").digest("hex");
  const [{ id: commitId }] = (
    await pg.query<{ id: string }>(
      "insert into commits (project_id, author_id, hash, message) values ($1, $2, $3, 'Chorus v1') returning id",
      [projectId, ownerId, commitHash],
    )
  ).rows;
  await pg.query("update branches set head_commit_id = $1 where id = $2", [commitId, mainBranchId]);

  pullNumber = 1;
  await pg.query(
    "insert into pull_requests (project_id, number, title, source_branch_id, target_branch_id, author_id) values ($1, $2, 'Lift alto harmony', $3, $4, $5)",
    [projectId, pullNumber, featBranchId, mainBranchId, editorId],
  );

  // Seed second project owned by outsider to verify cross-project isolation
  otherProjectId = randomUUID();
  await pg.query("insert into projects (id, owner_id, slug, name) values ($1, $2, 'other-chart', 'Other Chart')", [
    otherProjectId,
    outsiderId,
  ]);
}, 60_000);

beforeEach(() => {
  state.capturedEvents.length = 0;
});

afterAll(async () => {
  await prisma?.$disconnect();
  await server.stop();
  await pg.close();
});

describe("comment_threads & comments schema + RLS", () => {
  it("enables Row Level Security on comment_threads and comments", async () => {
    const rows = await pg.query<{ tablename: string }>(
      "select tablename from pg_tables where schemaname = 'public' and tablename in ('comment_threads', 'comments') and not rowsecurity",
    );
    expect(rows.rows).toEqual([]);
  });
});

describe("Bar-pinned threaded review API", () => {
  let createdThreadId: string;

  it("forbids viewers from creating threads and hides projects from outsiders", async () => {
    const viewerAttempt = await parse(
      await threadsRoute.POST(
        req("POST", `/api/projects/${projectId}/threads`, {
          token: viewerTok,
          json: { commitHash, measure: 3, staff: "Soprano", body: "Too high here?" },
        }),
        ctx({ id: projectId }),
      ),
    );
    expect(viewerAttempt.status).toBe(403);
    expect(viewerAttempt.json.error.code).toBe("FORBIDDEN");

    const outsiderRead = await parse(
      await threadsRoute.GET(
        req("GET", `/api/projects/${projectId}/threads?commitHash=${commitHash}`, { token: outsiderTok }),
        ctx({ id: projectId }),
      ),
    );
    expect(outsiderRead.status).toBe(404);
    expect(outsiderRead.json.error.code).toBe("NOT_FOUND");
  });

  it("creates a bar-pinned thread, validates @mentions against project members, and emits comment_created", async () => {
    const res = await parse(
      await threadsRoute.POST(
        req("POST", `/api/projects/${projectId}/threads`, {
          token: editorTok,
          json: {
            commitHash,
            measure: 3,
            staff: "Soprano",
            body: "Hey @MAYA_ARRANGER and @nina_singer, should we drop this a step? Ignoring @oscar_other and foo@example.com.",
          },
        }),
        ctx({ id: projectId }),
      ),
    );

    expect(res.status).toBe(201);
    const { thread, comment } = res.json.data;
    createdThreadId = thread.id;
    expect(thread.measure).toBe(3);
    expect(thread.staff).toBe("Soprano");
    expect(thread.status).toBe("open");
    expect(thread.commitHash).toBe(commitHash);
    expect(thread.comments).toHaveLength(1);
    // Only project owner + members are validated into mentions; outsider & email ignored
    expect(comment.mentions).toEqual(["maya_arranger", "nina_singer"]);

    expect(state.capturedEvents).toHaveLength(1);
    expect(state.capturedEvents[0]).toMatchObject({
      event: "comment_created",
      distinctId: editorId,
      properties: {
        project_id: projectId,
        thread_id: createdThreadId,
        comment_id: comment.id,
        is_reply: false,
        measure: 3,
        has_staff: true,
        has_commit: true,
        has_pull: false,
        mention_count: 2,
      },
    });
  });

  it("allows viewers to read threads and openCountByMeasure", async () => {
    const res = await parse(
      await threadsRoute.GET(
        req("GET", `/api/projects/${projectId}/threads?commitHash=${commitHash}`, { token: viewerTok }),
        ctx({ id: projectId }),
      ),
    );
    expect(res.status).toBe(200);
    expect(res.json.data.threads).toHaveLength(1);
    expect(res.json.data.threads[0].id).toBe(createdThreadId);
    expect(res.json.data.openCountByMeasure).toEqual({ "3": 1 });
  });

  it("replies to a thread with validated @mentions and emits comment_created (is_reply=true)", async () => {
    const viewerReply = await parse(
      await threadDetailRoute.POST(
        req("POST", `/api/projects/${projectId}/threads/${createdThreadId}`, {
          token: viewerTok,
          json: { body: "Viewer cannot reply" },
        }),
        ctx({ id: projectId, threadId: createdThreadId }),
      ),
    );
    expect(viewerReply.status).toBe(403);

    const ownerReply = await parse(
      await threadDetailRoute.POST(
        req("POST", `/api/projects/${projectId}/threads/${createdThreadId}`, {
          token: ownerTok,
          json: { body: "Good catch @leo_tenor — let's keep the D5!" },
        }),
        ctx({ id: projectId, threadId: createdThreadId }),
      ),
    );
    expect(ownerReply.status).toBe(201);
    expect(ownerReply.json.data.thread.comments).toHaveLength(2);
    expect(ownerReply.json.data.comment.mentions).toEqual(["leo_tenor"]);

    expect(state.capturedEvents).toHaveLength(1);
    expect(state.capturedEvents[0]).toMatchObject({
      event: "comment_created",
      distinctId: ownerId,
      properties: {
        project_id: projectId,
        thread_id: createdThreadId,
        is_reply: true,
        mention_count: 1,
      },
    });
  });

  it("resolves and reopens threads, updating status, resolvedBy, and openCountByMeasure", async () => {
    // Viewer cannot resolve
    const viewerPatch = await parse(
      await threadDetailRoute.PATCH(
        req("PATCH", `/api/projects/${projectId}/threads/${createdThreadId}`, {
          token: viewerTok,
          json: { status: "resolved" },
        }),
        ctx({ id: projectId, threadId: createdThreadId }),
      ),
    );
    expect(viewerPatch.status).toBe(403);

    // Owner resolves
    const resolved = await parse(
      await threadDetailRoute.PATCH(
        req("PATCH", `/api/projects/${projectId}/threads/${createdThreadId}`, {
          token: ownerTok,
          json: { status: "resolved" },
        }),
        ctx({ id: projectId, threadId: createdThreadId }),
      ),
    );
    expect(resolved.status).toBe(200);
    expect(resolved.json.data.thread.status).toBe("resolved");
    expect(resolved.json.data.thread.resolvedBy?.username).toBe("maya_arranger");
    expect(resolved.json.data.thread.resolvedAt).toBeTruthy();

    // Open filter returns 0, resolved filter returns 1, openCountByMeasure is empty
    const openList = await parse(
      await threadsRoute.GET(
        req("GET", `/api/projects/${projectId}/threads?commitHash=${commitHash}&status=open`, { token: ownerTok }),
        ctx({ id: projectId }),
      ),
    );
    expect(openList.json.data.threads).toHaveLength(0);
    expect(openList.json.data.openCountByMeasure).toEqual({});

    const resolvedList = await parse(
      await threadsRoute.GET(
        req("GET", `/api/projects/${projectId}/threads?commitHash=${commitHash}&status=resolved`, { token: ownerTok }),
        ctx({ id: projectId }),
      ),
    );
    expect(resolvedList.json.data.threads).toHaveLength(1);

    // Editor reopens
    const reopened = await parse(
      await threadDetailRoute.PATCH(
        req("PATCH", `/api/projects/${projectId}/threads/${createdThreadId}`, {
          token: editorTok,
          json: { status: "open" },
        }),
        ctx({ id: projectId, threadId: createdThreadId }),
      ),
    );
    expect(reopened.status).toBe(200);
    expect(reopened.json.data.thread.status).toBe("open");
    expect(reopened.json.data.thread.resolvedBy).toBeNull();
    expect(reopened.json.data.thread.resolvedAt).toBeNull();
  });

  it("supports PR-pinned threads and enforces validation & cross-project isolation", async () => {
    const prThread = await parse(
      await threadsRoute.POST(
        req("POST", `/api/projects/${projectId}/threads`, {
          token: ownerTok,
          json: { pullNumber, measure: 7, staff: "Alto", body: "Check voice crossing in bar 7." },
        }),
        ctx({ id: projectId }),
      ),
    );
    expect(prThread.status).toBe(201);
    expect(prThread.json.data.thread.pullNumber).toBe(pullNumber);

    const prList = await parse(
      await threadsRoute.GET(
        req("GET", `/api/projects/${projectId}/threads?pullNumber=${pullNumber}`, { token: editorTok }),
        ctx({ id: projectId }),
      ),
    );
    expect(prList.status).toBe(200);
    expect(prList.json.data.threads).toHaveLength(1);
    expect(prList.json.data.openCountByMeasure).toEqual({ "7": 1 });

    // Missing both commitHash and pullNumber -> 400 INVALID_REQUEST
    const missingTarget = await parse(
      await threadsRoute.POST(
        req("POST", `/api/projects/${projectId}/threads`, {
          token: ownerTok,
          json: { measure: 1, body: "No target" },
        }),
        ctx({ id: projectId }),
      ),
    );
    expect(missingTarget.status).toBe(400);
    expect(missingTarget.json.error.code).toBe("INVALID_REQUEST");

    // Empty body -> 400 INVALID_REQUEST
    const emptyBody = await parse(
      await threadsRoute.POST(
        req("POST", `/api/projects/${projectId}/threads`, {
          token: ownerTok,
          json: { commitHash, measure: 1, body: "   " },
        }),
        ctx({ id: projectId }),
      ),
    );
    expect(emptyBody.status).toBe(400);
    expect(emptyBody.json.error.code).toBe("INVALID_REQUEST");

    // Unknown commit hash -> 404
    const badCommit = await parse(
      await threadsRoute.POST(
        req("POST", `/api/projects/${projectId}/threads`, {
          token: ownerTok,
          json: { commitHash: "f".repeat(64), measure: 1, body: "Ghost commit" },
        }),
        ctx({ id: projectId }),
      ),
    );
    expect(badCommit.status).toBe(404);

    // Cross-project isolation: outsider cannot reply to projectId's thread via otherProjectId
    const crossProject = await parse(
      await threadDetailRoute.POST(
        req("POST", `/api/projects/${otherProjectId}/threads/${createdThreadId}`, {
          token: outsiderTok,
          json: { body: "Cross project hijack attempt" },
        }),
        ctx({ id: otherProjectId, threadId: createdThreadId }),
      ),
    );
    expect(crossProject.status).toBe(404);
  });
});
