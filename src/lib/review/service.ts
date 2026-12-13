import "server-only";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/lib/db";
import { apiError, notFound } from "@/lib/api/errors";
import { requireProjectRole } from "@/lib/api/roles";
import { branchNameSchema, fullHashSchema } from "@/lib/api/contract";
import { downloadBlob } from "@/lib/storage";
import {
  computeCommitDiffForProject,
  type CommitDiffDeps,
  type CommitDiffResponse,
} from "@/lib/projects/commit-diff";
import { primaryOf, treeOf } from "@/lib/pulls/trees";

export const createReviewLinkSchema = z.object({
  branchName: branchNameSchema.optional(),
  commitHash: fullHashSchema.optional(),
  baseCommitHash: fullHashSchema.optional(),
  label: z
    .string()
    .trim()
    .max(160, "Label must be 160 characters or fewer.")
    .optional(),
  expiresInDays: z.number().int().min(1).max(365).optional(),
});

export type CreateReviewLinkInput = z.infer<typeof createReviewLinkSchema>;

export type ReviewLinkSummary = {
  id: string;
  token: string;
  branchName: string | null;
  commitHash: string | null;
  baseCommitHash: string | null;
  label: string | null;
  expiresAt: string | null;
  createdAt: string;
  createdBy: { username: string; displayName: string | null } | null;
};

export type PublicReviewFile = {
  path: string;
  sha256: string;
  format: string;
};

export type PublicReviewPayload = {
  link: {
    label: string | null;
    createdAt: string;
    expiresAt: string | null;
    branchName: string;
  };
  project: {
    name: string;
    description: string | null;
  };
  commit: {
    hash: string;
    shortHash: string;
    message: string;
    aiSummary: string | null;
    createdAt: string;
    author: { username: string; displayName: string | null } | null;
    primaryFile: PublicReviewFile | null;
  };
  baseCommit: {
    hash: string;
    shortHash: string;
    message: string;
    createdAt: string;
    primaryFile: PublicReviewFile | null;
  } | null;
  diff: CommitDiffResponse;
};

export type ReviewServiceDeps = CommitDiffDeps & {
  db?: PrismaClient;
  download?: typeof downloadBlob;
};

const TOKEN_RE = /^[A-Za-z0-9_-]{16,128}$/;

function assertValidToken(token: string) {
  if (!TOKEN_RE.test(token)) throw notFound("Review link");
}

function toSummary(row: {
  id: string;
  token: string;
  branchName: string | null;
  commitHash: string | null;
  baseCommitHash: string | null;
  label: string | null;
  expiresAt: Date | null;
  createdAt: Date;
  createdBy: { username: string; displayName: string | null } | null;
}): ReviewLinkSummary {
  return {
    id: row.id,
    token: row.token,
    branchName: row.branchName,
    commitHash: row.commitHash,
    baseCommitHash: row.baseCommitHash,
    label: row.label,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    createdBy: row.createdBy,
  };
}

export async function listReviewLinks(
  userId: string,
  projectId: string,
  deps: { db?: PrismaClient } = {},
): Promise<{ reviewLinks: ReviewLinkSummary[] }> {
  const db = deps.db ?? getDb();
  await requireProjectRole(userId, projectId, "viewer", db);
  const now = new Date();
  const rows = await db.reviewLink.findMany({
    where: {
      projectId,
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    },
    orderBy: { createdAt: "desc" },
    take: 50,
    select: {
      id: true,
      token: true,
      branchName: true,
      commitHash: true,
      baseCommitHash: true,
      label: true,
      expiresAt: true,
      createdAt: true,
      createdBy: { select: { username: true, displayName: true } },
    },
  });
  return { reviewLinks: rows.map(toSummary) };
}

export async function createReviewLink(
  userId: string,
  projectId: string,
  input: CreateReviewLinkInput,
  deps: { db?: PrismaClient } = {},
): Promise<{ reviewLink: ReviewLinkSummary }> {
  const db = deps.db ?? getDb();
  await requireProjectRole(userId, projectId, "editor", db);

  if (input.branchName) {
    const branch = await db.branch.findUnique({
      where: { projectId_name: { projectId, name: input.branchName } },
      select: { id: true },
    });
    if (!branch) throw notFound("Branch");
  }
  if (input.commitHash) {
    const commit = await db.commit.findUnique({
      where: { projectId_hash: { projectId, hash: input.commitHash } },
      select: { id: true },
    });
    if (!commit) throw notFound("Commit");
  }
  if (input.baseCommitHash) {
    const base = await db.commit.findUnique({
      where: { projectId_hash: { projectId, hash: input.baseCommitHash } },
      select: { id: true },
    });
    if (!base) throw notFound("Base commit");
  }

  const token = randomBytes(24).toString("base64url");
  const expiresAt = input.expiresInDays
    ? new Date(Date.now() + input.expiresInDays * 24 * 60 * 60 * 1000)
    : null;

  const created = await db.reviewLink.create({
    data: {
      projectId,
      createdById: userId,
      token,
      branchName: input.branchName ?? null,
      commitHash: input.commitHash ?? null,
      baseCommitHash: input.baseCommitHash ?? null,
      label: input.label?.trim() || null,
      expiresAt,
    },
    select: {
      id: true,
      token: true,
      branchName: true,
      commitHash: true,
      baseCommitHash: true,
      label: true,
      expiresAt: true,
      createdAt: true,
      createdBy: { select: { username: true, displayName: true } },
    },
  });

  return { reviewLink: toSummary(created) };
}

export async function revokeReviewLink(
  userId: string,
  projectId: string,
  linkId: string,
  deps: { db?: PrismaClient } = {},
): Promise<{ revoked: true }> {
  const db = deps.db ?? getDb();
  await requireProjectRole(userId, projectId, "editor", db);

  const existing = await db.reviewLink.findFirst({
    where: { id: linkId, projectId, revokedAt: null },
    select: { id: true },
  });
  if (!existing) throw notFound("Review link");

  await db.reviewLink.update({
    where: { id: existing.id },
    data: { revokedAt: new Date() },
  });
  return { revoked: true };
}

async function loadActiveReviewLink(db: PrismaClient, token: string) {
  assertValidToken(token);
  const link = await db.reviewLink.findUnique({
    where: { token },
    select: {
      id: true,
      projectId: true,
      token: true,
      branchName: true,
      commitHash: true,
      baseCommitHash: true,
      label: true,
      revokedAt: true,
      expiresAt: true,
      createdAt: true,
      project: {
        select: {
          id: true,
          name: true,
          description: true,
          archivedAt: true,
          defaultBranch: {
            select: { name: true, headCommitId: true },
          },
        },
      },
    },
  });
  if (!link || link.revokedAt || link.project.archivedAt) {
    throw notFound("Review link");
  }
  if (link.expiresAt && link.expiresAt.getTime() <= Date.now()) {
    throw notFound("Review link");
  }
  return link;
}

async function resolveTargetCommits(
  db: PrismaClient,
  link: Awaited<ReturnType<typeof loadActiveReviewLink>>,
) {
  let effectiveBranchName =
    link.branchName ?? link.project.defaultBranch?.name ?? "main";
  let targetCommitId: string | null = null;

  if (link.commitHash) {
    const pinned = await db.commit.findUnique({
      where: {
        projectId_hash: { projectId: link.projectId, hash: link.commitHash },
      },
      select: { id: true },
    });
    targetCommitId = pinned?.id ?? null;
  } else if (link.branchName) {
    const branch = await db.branch.findUnique({
      where: {
        projectId_name: { projectId: link.projectId, name: link.branchName },
      },
      select: { name: true, headCommitId: true },
    });
    if (branch) {
      effectiveBranchName = branch.name;
      targetCommitId = branch.headCommitId;
    }
  } else {
    targetCommitId = link.project.defaultBranch?.headCommitId ?? null;
  }

  if (!targetCommitId) {
    throw apiError(
      "NOT_FOUND",
      "This review link points to a draft with no saved versions yet.",
    );
  }

  const commit = await db.commit.findUnique({
    where: { id: targetCommitId },
    select: {
      id: true,
      hash: true,
      message: true,
      aiSummary: true,
      createdAt: true,
      author: { select: { username: true, displayName: true } },
      parents: {
        orderBy: { position: "asc" },
        take: 1,
        select: {
          parent: {
            select: { id: true, hash: true, message: true, createdAt: true },
          },
        },
      },
    },
  });
  if (!commit) throw notFound("Commit");

  let baseCommit: {
    id: string;
    hash: string;
    message: string;
    createdAt: Date;
  } | null = commit.parents[0]?.parent ?? null;

  if (link.baseCommitHash) {
    const explicitBase = await db.commit.findUnique({
      where: {
        projectId_hash: {
          projectId: link.projectId,
          hash: link.baseCommitHash,
        },
      },
      select: { id: true, hash: true, message: true, createdAt: true },
    });
    if (explicitBase) baseCommit = explicitBase;
  }

  return { effectiveBranchName, commit, baseCommit };
}

/**
 * Resolve a public, no-login review link into safe score + diff metadata.
 */
export async function resolveReviewLink(
  token: string,
  deps: ReviewServiceDeps = {},
): Promise<PublicReviewPayload & { projectId: string; linkId: string }> {
  const db = deps.db ?? getDb();
  const link = await loadActiveReviewLink(db, token);
  const { effectiveBranchName, commit, baseCommit } = await resolveTargetCommits(
    db,
    link,
  );

  const [headTree, baseTree, diff] = await Promise.all([
    treeOf(db, commit.id),
    treeOf(db, baseCommit?.id ?? null),
    computeCommitDiffForProject(
      link.projectId,
      commit.hash,
      deps,
      link.baseCommitHash ?? undefined,
    ),
  ]);

  const headPrimary = primaryOf(headTree);
  const basePrimary = primaryOf(baseTree);

  return {
    projectId: link.projectId,
    linkId: link.id,
    link: {
      label: link.label,
      createdAt: link.createdAt.toISOString(),
      expiresAt: link.expiresAt?.toISOString() ?? null,
      branchName: effectiveBranchName,
    },
    project: {
      name: link.project.name,
      description: link.project.description,
    },
    commit: {
      hash: commit.hash,
      shortHash: commit.hash.slice(0, 7),
      message: commit.message,
      aiSummary: commit.aiSummary,
      createdAt: commit.createdAt.toISOString(),
      author: commit.author,
      primaryFile: headPrimary
        ? {
            path: headPrimary.path,
            sha256: headPrimary.sha256,
            format: headPrimary.format,
          }
        : null,
    },
    baseCommit: baseCommit
      ? {
          hash: baseCommit.hash,
          shortHash: baseCommit.hash.slice(0, 7),
          message: baseCommit.message,
          createdAt: baseCommit.createdAt.toISOString(),
          primaryFile: basePrimary
            ? {
                path: basePrimary.path,
                sha256: basePrimary.sha256,
                format: basePrimary.format,
              }
            : null,
        }
      : null,
    diff,
  };
}

/**
 * Download a score blob strictly scoped to the head or base commit of an active review link.
 */
export async function getReviewBlob(
  token: string,
  sha256: string,
  deps: { db?: PrismaClient; download?: typeof downloadBlob } = {},
): Promise<{ bytes: Uint8Array; contentType: string; path: string }> {
  const db = deps.db ?? getDb();
  const download = deps.download ?? downloadBlob;

  if (!fullHashSchema.safeParse(sha256).success) {
    throw notFound("Score file");
  }

  const link = await loadActiveReviewLink(db, token);
  const { commit, baseCommit } = await resolveTargetCommits(db, link);

  const [headTree, baseTree] = await Promise.all([
    treeOf(db, commit.id),
    treeOf(db, baseCommit?.id ?? null),
  ]);

  const match =
    headTree.find((f) => f.sha256 === sha256) ??
    baseTree.find((f) => f.sha256 === sha256);

  if (!match) {
    throw notFound("Score file");
  }

  const blob = await db.blob.findUnique({
    where: { projectId_sha256: { projectId: link.projectId, sha256 } },
    select: { contentType: true, storagePath: true },
  });
  if (!blob) throw notFound("Score file");

  const bytes = await download(blob.storagePath);
  return {
    bytes,
    contentType: blob.contentType || "application/octet-stream",
    path: match.path,
  };
}
