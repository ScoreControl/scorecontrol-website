import "server-only";
import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/lib/db";
import { requireProjectRole } from "@/lib/api/roles";
import type { PullChangesResponse } from "@/lib/api/contract";
import { downloadBlob } from "@/lib/storage";
import { diffSnapshots, engineDeps, type EngineDeps } from "@/lib/engine/scores";
import { staffName } from "@/lib/suggestions/engine";
import { readMusicXml, staffNames } from "@/lib/suggestions/musicxml";
import { loadPull } from "./service";
import { branchHead, mergeBase, primaryOf, toSnapshot, treeOf } from "./trees";

/**
 * GET /api/projects/:id/pulls/:number/changes (contract section 9b). Viewer and up. What the source
 * branch changed since it split from the target: files by path, and the score's notation changes from
 * the engine. The engine is optional here: without it the score part says "unavailable".
 */

const ENGINE_TIMEOUT_MS = 45_000;
export type ChangesDeps = { db?: PrismaClient; engine?: EngineDeps; download?: typeof downloadBlob };

export async function pullChanges(userId: string, projectId: string, number: number, deps: ChangesDeps = {}): Promise<PullChangesResponse> {
  const { db = getDb(), engine = engineDeps(), download = downloadBlob } = deps;
  await requireProjectRole(userId, projectId, "viewer", db);
  const pull = await loadPull(db, projectId, number);
  const [source, target] = await Promise.all([branchHead(db, pull.sourceBranchId), branchHead(db, pull.targetBranchId)]);
  const head = source?.head ?? null;
  const baseId = head && target?.head ? await mergeBase(db, target.head.id, head.id) : null;
  const [baseTree, headTree] = await Promise.all([treeOf(db, baseId), treeOf(db, head?.id ?? null)]);
  const baseHash = baseId ? (await db.commit.findUnique({ where: { id: baseId }, select: { hash: true } }))?.hash ?? null : null;

  const before = new Map(baseTree.map((f) => [f.path, f.sha256]));
  const after = new Map(headTree.map((f) => [f.path, f.sha256]));
  const files = {
    added: [...after.keys()].filter((p) => !before.has(p)),
    removed: [...before.keys()].filter((p) => !after.has(p)),
    changed: [...after.keys()].filter((p) => before.has(p) && before.get(p) !== after.get(p)),
  };

  const response = (
    basis: PullChangesResponse["score"]["basis"],
    changes: PullChangesResponse["score"]["changes"] = [],
    truncated = false,
    audio?: Record<string, unknown> | null,
    metadata?: Record<string, unknown> | null,
  ): PullChangesResponse => ({
    baseHash,
    headHash: head?.hash ?? null,
    files,
    score: {
      basis,
      changes,
      truncated,
      ...(audio !== undefined ? { audio } : {}),
      ...(metadata !== undefined ? { metadata } : {}),
    },
  });
  const [sb, sh] = [toSnapshot(baseTree), toSnapshot(headTree)];
  const nativeSha = (tree: typeof baseTree) => tree.find((f) => f.role === "NATIVE" && (f.format === "MSCZ" || f.format === "MSCX"))?.sha256;
  if (!sh || (sb?.primary.sha256 === sh.primary.sha256 && nativeSha(baseTree) === nativeSha(headTree))) return response("unchanged");
  if (!sb) return response("unavailable");
  const diff = await diffSnapshots(engine, sb, sh, ENGINE_TIMEOUT_MS);
  if (!diff?.ok) {
    if (diff) console.warn("[pullChanges] engine diff failed:", { projectId, number, reason: diff.reason, code: diff.code, message: diff.message });
    return response("unavailable");
  }

  // Part names come from the head's MusicXML (falling back to base when head is compressed .mxl).
  const primary = primaryOf(headTree)!;
  const basePrimary = primaryOf(baseTree);
  const readOutline = async (file: typeof primary | null) => {
    if (!file || file.format !== "MUSICXML") return null;
    const bytes = await download(file.storagePath).catch(() => undefined);
    return bytes ? readMusicXml(bytes) : null;
  };
  const outline = (await readOutline(primary)) ?? (await readOutline(basePrimary));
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
  return response("structural_diff", changes, diff.value.truncated, diff.value.audio, diff.value.metadata);
}
