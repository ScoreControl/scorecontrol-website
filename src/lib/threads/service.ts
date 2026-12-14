import "server-only";
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/lib/db";
import { notFound } from "@/lib/api/errors";
import { requireProjectRole } from "@/lib/api/roles";
import {
  extractMentionCandidates,
  type CommentThreadItem,
  type CreateThreadInput,
  type ListThreadsResponse,
  type ReplyThreadInput,
  type ThreadAuthor,
  type ThreadComment,
  type ThreadListQuery,
  type UpdateThreadInput,
} from "./schemas";

const uuidSchema = z.uuid();

const authorSelect = {
  id: true,
  username: true,
  displayName: true,
} as const;

const threadInclude = {
  createdBy: { select: authorSelect },
  resolvedBy: { select: authorSelect },
  comments: {
    orderBy: { createdAt: "asc" as const },
    select: {
      id: true,
      body: true,
      mentions: true,
      createdAt: true,
      updatedAt: true,
      author: { select: authorSelect },
    },
  },
} as const;

type RawThreadRow = {
  id: string;
  projectId: string;
  commitHash: string | null;
  pullNumber: number | null;
  measure: number;
  staff: string | null;
  status: "OPEN" | "RESOLVED";
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  createdBy: ThreadAuthor | null;
  resolvedBy: ThreadAuthor | null;
  comments: Array<{
    id: string;
    body: string;
    mentions: string[];
    createdAt: Date;
    updatedAt: Date;
    author: ThreadAuthor | null;
  }>;
};

function toThreadItem(row: RawThreadRow): CommentThreadItem {
  return {
    id: row.id,
    projectId: row.projectId,
    commitHash: row.commitHash,
    pullNumber: row.pullNumber,
    measure: row.measure,
    staff: row.staff,
    status: row.status === "RESOLVED" ? "resolved" : "open",
    createdBy: row.createdBy,
    resolvedBy: row.resolvedBy,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    comments: row.comments.map((c) => ({
      id: c.id,
      body: c.body,
      mentions: c.mentions,
      createdAt: c.createdAt.toISOString(),
      updatedAt: c.updatedAt.toISOString(),
      author: c.author,
    })),
  };
}

/**
 * Validates extracted `@username` mentions against the project's owner and collaborators.
 * Returns deduplicated canonical usernames belonging to the project.
 */
async function resolveValidMentions(
  projectId: string,
  body: string,
  db: PrismaClient,
): Promise<string[]> {
  const candidates = extractMentionCandidates(body);
  if (candidates.length === 0) return [];

  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      owner: { select: { username: true } },
      members: { select: { user: { select: { username: true } } } },
    },
  });
  if (!project) return [];

  const allowedByLower = new Map<string, string>();
  if (project.owner?.username) {
    allowedByLower.set(project.owner.username.toLowerCase(), project.owner.username);
  }
  for (const m of project.members) {
    if (m.user?.username) {
      allowedByLower.set(m.user.username.toLowerCase(), m.user.username);
    }
  }

  const resolved: string[] = [];
  for (const cand of candidates) {
    const canonical = allowedByLower.get(cand);
    if (canonical) resolved.push(canonical);
  }
  return resolved;
}

export async function listThreads(
  userId: string,
  projectId: string,
  query: Partial<ThreadListQuery> = {},
  db: PrismaClient = getDb(),
): Promise<ListThreadsResponse> {
  await requireProjectRole(userId, projectId, "viewer", db);

  const statusFilter: "OPEN" | "RESOLVED" | undefined =
    query.status === "open"
      ? "OPEN"
      : query.status === "resolved"
        ? "RESOLVED"
        : undefined;

  const where = {
    projectId,
    ...(query.commitHash !== undefined ? { commitHash: query.commitHash } : {}),
    ...(query.pullNumber !== undefined ? { pullNumber: query.pullNumber } : {}),
    ...(query.measure !== undefined ? { measure: query.measure } : {}),
    ...(statusFilter ? { status: statusFilter } : {}),
  };

  const rows = await db.commentThread.findMany({
    where,
    orderBy: [{ measure: "asc" }, { createdAt: "asc" }],
    include: threadInclude,
    take: 200,
  });

  // Compute open pin counts per measure for the target commit/PR scope (regardless of status filter).
  const openCountRows = await db.commentThread.groupBy({
    by: ["measure"],
    where: {
      projectId,
      status: "OPEN",
      ...(query.commitHash !== undefined ? { commitHash: query.commitHash } : {}),
      ...(query.pullNumber !== undefined ? { pullNumber: query.pullNumber } : {}),
    },
    _count: { _all: true },
  });

  const openCountByMeasure: Record<string, number> = {};
  for (const r of openCountRows) {
    openCountByMeasure[String(r.measure)] = r._count._all;
  }

  return {
    threads: rows.map(toThreadItem),
    openCountByMeasure,
  };
}

export async function createThread(
  userId: string,
  projectId: string,
  input: CreateThreadInput,
  db: PrismaClient = getDb(),
): Promise<{ thread: CommentThreadItem; comment: ThreadComment }> {
  await requireProjectRole(userId, projectId, "editor", db);

  if (input.commitHash) {
    const commit = await db.commit.findUnique({
      where: { projectId_hash: { projectId, hash: input.commitHash } },
      select: { id: true },
    });
    if (!commit) throw notFound("Commit");
  }

  if (input.pullNumber !== undefined) {
    const pr = await db.pullRequest.findUnique({
      where: { projectId_number: { projectId, number: input.pullNumber } },
      select: { id: true },
    });
    if (!pr) throw notFound("Pull request");
  }

  const mentions = await resolveValidMentions(projectId, input.body, db);

  const created = await db.commentThread.create({
    data: {
      projectId,
      commitHash: input.commitHash ?? null,
      pullNumber: input.pullNumber ?? null,
      measure: input.measure,
      staff: input.staff?.trim() || null,
      status: "OPEN",
      createdById: userId,
      comments: {
        create: {
          authorId: userId,
          body: input.body.trim(),
          mentions,
        },
      },
    },
    include: threadInclude,
  });

  const thread = toThreadItem(created);
  return { thread, comment: thread.comments[0] };
}

export async function replyToThread(
  userId: string,
  projectId: string,
  threadId: string,
  input: ReplyThreadInput,
  db: PrismaClient = getDb(),
): Promise<{ thread: CommentThreadItem; comment: ThreadComment }> {
  await requireProjectRole(userId, projectId, "editor", db);
  if (!uuidSchema.safeParse(threadId).success) throw notFound("Thread");

  const existing = await db.commentThread.findFirst({
    where: { id: threadId, projectId },
    select: { id: true },
  });
  if (!existing) throw notFound("Thread");

  const mentions = await resolveValidMentions(projectId, input.body, db);

  const [createdComment, updatedThread] = await db.$transaction([
    db.comment.create({
      data: {
        threadId: existing.id,
        authorId: userId,
        body: input.body.trim(),
        mentions,
      },
      select: {
        id: true,
        body: true,
        mentions: true,
        createdAt: true,
        updatedAt: true,
        author: { select: authorSelect },
      },
    }),
    db.commentThread.update({
      where: { id: existing.id },
      data: { updatedAt: new Date() },
      include: threadInclude,
    }),
  ]);

  const thread = toThreadItem(updatedThread);
  const comment: ThreadComment = {
    id: createdComment.id,
    body: createdComment.body,
    mentions: createdComment.mentions,
    createdAt: createdComment.createdAt.toISOString(),
    updatedAt: createdComment.updatedAt.toISOString(),
    author: createdComment.author,
  };
  return { thread, comment };
}

export async function updateThreadStatus(
  userId: string,
  projectId: string,
  threadId: string,
  input: UpdateThreadInput,
  db: PrismaClient = getDb(),
): Promise<{ thread: CommentThreadItem }> {
  await requireProjectRole(userId, projectId, "editor", db);
  if (!uuidSchema.safeParse(threadId).success) throw notFound("Thread");

  const existing = await db.commentThread.findFirst({
    where: { id: threadId, projectId },
    select: { id: true },
  });
  if (!existing) throw notFound("Thread");

  const nextStatus = input.status === "resolved" ? "RESOLVED" : "OPEN";
  const updated = await db.commentThread.update({
    where: { id: existing.id },
    data: {
      status: nextStatus,
      resolvedById: nextStatus === "RESOLVED" ? userId : null,
      resolvedAt: nextStatus === "RESOLVED" ? new Date() : null,
    },
    include: threadInclude,
  });

  return { thread: toThreadItem(updated) };
}
