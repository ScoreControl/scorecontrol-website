import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/lib/db";
import { notFound } from "@/lib/api/errors";
import { requireProjectRole } from "@/lib/api/roles";
import type { PullChangesResponse } from "@/lib/api/contract";
import { downloadBlob } from "@/lib/storage";
import { diffSnapshots, engineDeps, type EngineDeps } from "@/lib/engine/scores";
import { staffName } from "@/lib/suggestions/engine";
import { readMusicXml, staffNames } from "@/lib/suggestions/musicxml";
import { primaryOf, toSnapshot, treeOf } from "@/lib/pulls/trees";

export type CommitDiffResponse = {
  parentHash: string | null;
  commitHash: string;
  files: PullChangesResponse["files"];
  score: PullChangesResponse["score"];
};

const ENGINE_TIMEOUT_MS = 45_000;
export type CommitDiffDeps = { db?: PrismaClient; engine?: EngineDeps; download?: typeof downloadBlob };

/**
 * Compute a commit's diff relative to its first parent or an explicit `baseHash`.
 * Callers MUST authorize access to `projectId` (via `requireProjectRole` or an active review link)
 * before invoking this helper.
 */
export async function computeCommitDiffForProject(
  projectId: string,
  hash: string,
  deps: CommitDiffDeps = {},
  baseHash?: string,
): Promise<CommitDiffResponse> {
  const { db = getDb(), engine = engineDeps(), download = downloadBlob } = deps;

  const commit = await db.commit.findUnique({
    where: { projectId_hash: { projectId, hash } },
    select: {
      id: true,
      hash: true,
      parents: {
        orderBy: { position: "asc" },
        take: 1,
        select: { parent: { select: { id: true, hash: true } } },
      },
    },
  });
  if (!commit) throw notFound("Commit");

  let parent: { id: string; hash: string } | null =
    commit.parents[0]?.parent ?? null;
  if (baseHash) {
    const explicitBase = await db.commit.findUnique({
      where: { projectId_hash: { projectId, hash: baseHash } },
      select: { id: true, hash: true },
    });
    if (!explicitBase) throw notFound("Base commit");
    parent = explicitBase;
  }
  const [parentTree, headTree] = await Promise.all([
    treeOf(db, parent?.id ?? null),
    treeOf(db, commit.id),
  ]);

  const before = new Map(parentTree.map((f) => [f.path, f.sha256]));
  const after = new Map(headTree.map((f) => [f.path, f.sha256]));
  const files = {
    added: [...after.keys()].filter((p) => !before.has(p)),
    removed: [...before.keys()].filter((p) => !after.has(p)),
    changed: [...after.keys()].filter((p) => before.has(p) && before.get(p) !== after.get(p)),
  };

  const reply = (
    basis: PullChangesResponse["score"]["basis"],
    changes: PullChangesResponse["score"]["changes"] = [],
    truncated = false,
    audio?: Record<string, unknown> | null,
    metadata?: Record<string, unknown> | null,
  ): CommitDiffResponse => ({
    parentHash: parent?.hash ?? null,
    commitHash: commit.hash,
    files,
    score: {
      basis,
      changes,
      truncated,
      ...(audio !== undefined ? { audio } : {}),
      ...(metadata !== undefined ? { metadata } : {}),
    },
  });

  if (!parent) return reply("unavailable");
  const [sb, sh] = [toSnapshot(parentTree), toSnapshot(headTree)];
  const nativeSha = (tree: typeof parentTree) =>
    tree.find((f) => f.role === "NATIVE" && (f.format === "MSCZ" || f.format === "MSCX"))?.sha256;
  if (!sh || (sb?.primary.sha256 === sh.primary.sha256 && nativeSha(parentTree) === nativeSha(headTree))) {
    return reply("unchanged");
  }
  if (!sb) return reply("unavailable");

  const diff = await diffSnapshots(engine, sb, sh, ENGINE_TIMEOUT_MS);
  if (!diff?.ok) {
    if (diff) console.warn("[commitDiff] engine diff failed:", { projectId, hash, reason: diff.reason, code: diff.code, message: diff.message });
    return reply("unavailable");
  }

  const primary = primaryOf(headTree)!;
  const parentPrimary = primaryOf(parentTree);
  const readOutline = async (file: typeof primary | null) => {
    if (!file || file.format !== "MUSICXML") return null;
    const bytes = await download(file.storagePath).catch(() => undefined);
    return bytes ? readMusicXml(bytes) : null;
  };
  const outline = (await readOutline(primary)) ?? (await readOutline(parentPrimary));
  const names = outline ? staffNames(outline) : [];
  const changes = diff.value.changes.map((c) => ({
    measure: c.measure,
    staff: c.staff,
    beat: c.beat,
    kind: c.kind,
    before: c.before,
    after: c.after,
    partName: c.staff && names.length ? staffName(c.staff, names) : null,
    ...(c.whole_measure ? { wholeMeasure: true } : {}),
    ...(c.note_index_before != null ? { noteIndexBefore: c.note_index_before } : {}),
    ...(c.note_index_after != null ? { noteIndexAfter: c.note_index_after } : {}),
    ...(c.voice != null ? { voice: c.voice } : {}),
    ...(c.expression_before != null ? { expressionBefore: c.expression_before } : {}),
    ...(c.expression_after != null ? { expressionAfter: c.expression_after } : {}),
  }));
  return reply("structural_diff", changes, diff.value.truncated, diff.value.audio, diff.value.metadata);
}

/**
 * GET /api/projects/:id/commits/:hash/diff — what this commit changed relative to its first parent,
 * or relative to an explicit `baseHash` when `?base=<hash>` is provided.
 * Returns the same notation/audio/metadata diff shape as GET /pulls/:number/changes.
 */
export async function commitDiff(
  userId: string,
  projectId: string,
  hash: string,
  deps: CommitDiffDeps = {},
  baseHash?: string,
): Promise<CommitDiffResponse> {
  const { db = getDb() } = deps;
  await requireProjectRole(userId, projectId, "viewer", db);
  return computeCommitDiffForProject(projectId, hash, deps, baseHash);
}
