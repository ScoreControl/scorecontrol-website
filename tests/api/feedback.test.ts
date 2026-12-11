import { readdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { PrismaPg } from "@prisma/adapter-pg";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PrismaClient } from "@/generated/prisma/client";

const state: { db: PrismaClient | null; user: { id: string; email: string } | null } = {
  db: null,
  user: null,
};

const captureMock = vi.fn<(...args: unknown[]) => Promise<void>>(async () => {});

vi.mock("@/lib/db", () => ({
  getDb: () => {
    if (!state.db) throw new Error("test db not initialized");
    return state.db;
  },
}));
vi.mock("@/lib/auth/user", () => ({
  getCurrentUser: async () => state.user,
}));
vi.mock("@/lib/posthog-server", () => ({
  captureServerEvent: (input: unknown) => captureMock(input),
}));

import { handleSubmitFeedback } from "@/lib/feedback/route";

const pg = new PGlite();
const server = new PGLiteSocketServer({ db: pg, port: 0, host: "127.0.0.1" });
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

function makeRequest(body: unknown) {
  return new NextRequest("http://localhost:3000/api/feedback", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify(body),
  });
}

beforeAll(async () => {
  process.env.APP_ORIGIN = "http://localhost:3000";
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  const migrationsDir = new URL("../../prisma/migrations", import.meta.url);
  for (const entry of readdirSync(migrationsDir).sort()) {
    if (entry.endsWith(".toml")) continue;
    await pg.exec(read(`prisma/migrations/${entry}/migration.sql`));
  }
  await server.start();
  const port = Number(server.getServerConn().split(":").pop());
  state.db = new PrismaClient({
    adapter: new PrismaPg({ host: "127.0.0.1", port, user: "postgres", database: "postgres" }),
  });
});

afterAll(async () => {
  await state.db?.$disconnect();
  await server.stop();
  await pg.close();
});

beforeEach(() => {
  state.user = null;
  captureMock.mockClear();
});

describe("POST /api/feedback", () => {
  it("stores anonymous site feedback and emits feedback_submitted", async () => {
    const res = await handleSubmitFeedback(
      makeRequest({
        kind: "FEEDBACK",
        category: "friction",
        message: "The plugin download link was slightly hard to spot on mobile.",
        pageUrl: "/docs",
      }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { feedback: { id: string; kind: string } };
    expect(body.feedback.kind).toBe("FEEDBACK");

    const row = await state.db!.feedbackReport.findUnique({ where: { id: body.feedback.id } });
    expect(row).toMatchObject({
      userId: null,
      kind: "FEEDBACK",
      category: "friction",
      pageUrl: "/docs",
    });
    expect(captureMock).toHaveBeenCalledWith(
      expect.objectContaining({ event: "feedback_submitted", distinctId: undefined }),
    );
  });

  it("stores authenticated merge issue reports with bar/staff context and emits merge_issue_reported", async () => {
    const userId = randomUUID();
    const projectId = randomUUID();
    await pg.query("insert into users (id, username) values ($1, $2)", [userId, "arranger1"]);
    state.user = { id: userId, email: "arranger1@example.com" };

    const res = await handleSubmitFeedback(
      makeRequest({
        kind: "MERGE_ISSUE",
        message: "Bar 12 alto tie got dropped when accepting theirs.",
        pageUrl: `/projects/${projectId}`,
        projectId,
        pullNumber: 4,
        measure: "12",
        staff: "2",
        context: { conflictKey: "notation:2:12", layer: "notation" },
      }),
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { feedback: { id: string; kind: string } };
    expect(body.feedback.kind).toBe("MERGE_ISSUE");

    const row = await state.db!.feedbackReport.findUnique({ where: { id: body.feedback.id } });
    expect(row).toMatchObject({
      userId,
      kind: "MERGE_ISSUE",
      projectId,
      pullNumber: 4,
      measure: "12",
      staff: "2",
    });
    expect(captureMock).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "merge_issue_reported",
        distinctId: userId,
        properties: expect.objectContaining({ project_id: projectId, pull_number: 4, measure: "12", staff: "2" }),
      }),
    );
  });

  it("rejects empty or too-short messages with 400 VALIDATION_ERROR", async () => {
    const res = await handleSubmitFeedback(makeRequest({ kind: "FEEDBACK", message: "no" }));
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: { code: string } };
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(captureMock).not.toHaveBeenCalled();
  });
});
