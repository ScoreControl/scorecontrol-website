import "server-only";
import type { z } from "zod";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/lib/db";
import { apiError, notFound } from "@/lib/api/errors";
import { requireProjectRole } from "@/lib/api/roles";
import {
  pullConflictSchema, type createPullRequestSchema, type PullConflict, type PullRequest, type pullListQuerySchema, type updatePullRequestSchema,
} from "@/lib/api/contract";

// Section 10 of docs/api-contract.md: open, list, view, edit, close, and reopen pull requests.
// Merging is in ./merge.ts.

type Db = PrismaClient;
type Tx = Prisma.TransactionClient;
const isUniqueViolation = (error: unknown) => (error as { code?: string } | null)?.code === "P2002";

export const pullSelect = {
  id: true, projectId: true, number: true, title: true, description: true, status: true, aiConflictNotes: true,
  createdAt: true, updatedAt: true, mergedAt: true, closedAt: true, sourceBranchId: true, targetBranchId: true,
  sourceBranch: { select: { name: true } },
  targetBranch: { select: { name: true } },
  author: { select: { id: true, username: true } },
  mergedBy: { select: { id: true, username: true } },
  mergeCommit: { select: { hash: true } },
} as const;
export type PullRow = Prisma.PullRequestGetPayload<{ select: typeof pullSelect }>;

/**
 * What ai_conflict_notes holds: the conflicts of the last failed merge, for the two heads it compared,
 * with Claude's notes filled in by the CONFLICT_NOTES job. Cleared by a successful merge.
 */
export type StoredConflicts = { sourceHead: string; targetHead: string; conflicts: PullConflict[] };

export function storedConflicts(value: unknown): StoredConflicts | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Partial<StoredConflicts>;
  const parsed = pullConflictSchema.array().safeParse(raw.conflicts);
  if (!parsed.success || typeof raw.sourceHead !== "string" || typeof raw.targetHead !== "string") return null;
  return { sourceHead: raw.sourceHead, targetHead: raw.targetHead, conflicts: parsed.data };
}

export function toPullRequest(row: PullRow): PullRequest {
  return {
    number: row.number, title: row.title, description: row.description,
    status: row.status.toLowerCase() as PullRequest["status"],
    source: row.sourceBranch?.name ?? null, target: row.targetBranch?.name ?? null,
    author: row.author, mergedBy: row.mergedBy, mergeCommitHash: row.mergeCommit?.hash ?? null,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    mergedAt: row.mergedAt?.toISOString() ?? null, closedAt: row.closedAt?.toISOString() ?? null,
    conflicts: row.status === "OPEN" ? storedConflicts(row.aiConflictNotes)?.conflicts ?? null : null,
  };
}

/** Viewer and up can read; the row must belong to the project. */
export async function loadPull(db: Db | Tx, projectId: string, number: number): Promise<PullRow> {
  const row = await db.pullRequest.findUnique({ where: { projectId_number: { projectId, number } }, select: pullSelect });
  if (!row) throw notFound("Pull request");
  return row;
}

/** The open pull request for a branch pair, as the PR_EXISTS error. */
async function openPairError(db: Db | Tx, projectId: string, sourceBranchId: string, targetBranchId: string) {
  const open = await db.pullRequest.findFirst({ where: { projectId, sourceBranchId, targetBranchId, status: "OPEN" }, select: { number: true } });
  return open ? apiError("PR_EXISTS", `Pull request #${open.number} is already open for these branches.`, { number: open.number }) : null;
}

async function branchId(db: Db | Tx, projectId: string, name: string, role: "source" | "target") {
  const branch = await db.branch.findUnique({ where: { projectId_name: { projectId, name } }, select: { id: true, archivedAt: true } });
  if (!branch) throw notFound(`Branch ${name}`);
  if (branch.archivedAt) throw apiError("BRANCH_ARCHIVED", `The ${role} branch ${name} is archived.`);
  return branch.id;
}

/** Editor and up. One open pull request per source and target pair. */
export async function createPullRequest(userId: string, projectId: string, input: z.output<typeof createPullRequestSchema>, db: Db = getDb()): Promise<{ pullRequest: PullRequest }> {
  await requireProjectRole(userId, projectId, "editor", db);
  const sourceBranchId = await branchId(db, projectId, input.source, "source");
  const targetBranchId = await branchId(db, projectId, input.target, "target");
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const row = await db.$transaction(async (tx) => {
        const exists = await openPairError(tx, projectId, sourceBranchId, targetBranchId);
        if (exists) throw exists;
        const { _max } = await tx.pullRequest.aggregate({ where: { projectId }, _max: { number: true } });
        return tx.pullRequest.create({
          data: {
            projectId, number: (_max.number ?? 0) + 1, title: input.title, description: input.description ?? null,
            sourceBranchId, targetBranchId, authorId: userId,
          },
          select: pullSelect,
        });
      });
      return { pullRequest: toPullRequest(row) };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      // Either another request opened the same pair first (the open-pair index), or took the same number.
      const exists = await openPairError(db, projectId, sourceBranchId, targetBranchId);
      if (exists) throw exists;
      if (attempt === 2) throw error;
    }
  }
  throw apiError("INTERNAL_ERROR", "Couldn't number the pull request.");
}

/** Viewer and up. Newest first. */
export async function listPullRequests(userId: string, projectId: string, query: z.output<typeof pullListQuerySchema>, db: Db = getDb()): Promise<{ pullRequests: PullRequest[] }> {
  await requireProjectRole(userId, projectId, "viewer", db);
  const rows = await db.pullRequest.findMany({
    where: { projectId, ...(query.status === "all" ? {} : { status: query.status.toUpperCase() as "OPEN" }) },
    select: pullSelect, orderBy: { number: "desc" }, take: 200,
  });
  return { pullRequests: rows.map(toPullRequest) };
}

/** Viewer and up. */
export async function getPullRequest(userId: string, projectId: string, number: number, db: Db = getDb()): Promise<{ pullRequest: PullRequest }> {
  await requireProjectRole(userId, projectId, "viewer", db);
  return { pullRequest: toPullRequest(await loadPull(db, projectId, number)) };
}

/**
 * Editor and up. A merged pull request can't be edited, closed, or reopened. The write only applies if
 * the status is still what was read, so a close can't overwrite a merge that landed in between.
 */
export async function updatePullRequest(userId: string, projectId: string, number: number, input: z.output<typeof updatePullRequestSchema>, db: Db = getDb()): Promise<{ pullRequest: PullRequest }> {
  await requireProjectRole(userId, projectId, "editor", db);
  const row = await loadPull(db, projectId, number);
  if (row.status === "MERGED") throw apiError("VALIDATION_FAILED", `Pull request #${number} is already merged.`);
  const data: Prisma.PullRequestUpdateInput = {};
  if (input.title !== undefined) data.title = input.title;
  if (input.description !== undefined) data.description = input.description;
  if (input.status === "closed" && row.status === "OPEN") Object.assign(data, { status: "CLOSED", closedAt: new Date() });
  if (input.status === "open" && row.status === "CLOSED") {
    if (!row.sourceBranchId || !row.targetBranchId) throw apiError("VALIDATION_FAILED", "A branch of this pull request was deleted.");
    const exists = await openPairError(db, projectId, row.sourceBranchId, row.targetBranchId);
    if (exists) throw exists;
    Object.assign(data, { status: "OPEN", closedAt: null });
  }
  let count: number;
  try {
    ({ count } = await db.pullRequest.updateMany({ where: { id: row.id, status: row.status }, data }));
  } catch (error) {
    // A reopen raced another request opening the same pair.
    if (isUniqueViolation(error) && row.sourceBranchId && row.targetBranchId) throw (await openPairError(db, projectId, row.sourceBranchId, row.targetBranchId)) ?? error;
    throw error;
  }
  if (!count) throw apiError("VALIDATION_FAILED", `Pull request #${number} changed while you were editing it. Reload and try again.`);
  return { pullRequest: toPullRequest(await loadPull(db, projectId, number)) };
}
