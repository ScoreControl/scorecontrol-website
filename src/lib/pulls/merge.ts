import "server-only";
import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/lib/db";
import { apiError } from "@/lib/api/errors";
import { requireProjectRole } from "@/lib/api/roles";
import type { MergeResponse, PullConflict } from "@/lib/api/contract";
import { blobPath, moveBlob, signedUploadUrl } from "@/lib/storage";
import { commitHash } from "@/lib/projects/commit";
import { summarySelect, toCommitSummary } from "@/lib/projects/service";
import { enqueueJob } from "@/lib/jobs/runner";
import { diffSnapshots, engineDeps, type EngineDeps } from "@/lib/engine/scores";
import type { EngineChange, EngineConflict } from "@/lib/engine/schema";
import { loadPull, pullSelect, toPullRequest, type PullRow, type StoredConflicts } from "./service";
import { branchHead, mergeBase, nativeOf, planMerge, primaryOf, toSnapshot, treeOf, type BranchHead, type Head, type TreeFile } from "./trees";

/**
 * POST /api/projects/:id/pulls/:number/merge (contract section 9b). Editor and up. In order:
 * 1. The target already contains the source: 422 NO_CHANGES.
 * 2. The target hasn't moved since the branches split: fast-forward it to the source head.
 * 3. Otherwise a merge commit with two parents. Non-score files merge by path. If both sides changed
 *    the score, the engine merges it when every version has a .mscz (the merged .mscz becomes the
 *    commit's primary, since there's no MuseScore program here to export MusicXML); without them it
 *    can only check for overlapping bars. Conflicts are stored on the pull request, a CONFLICT_NOTES job
 *    is queued for Claude's explanations, and the answer is 409 MERGE_CONFLICTS.
 * The engine runs outside the transaction; the transaction re-checks both heads under a row lock.
 */

type Db = PrismaClient;
export type MergeDeps = {
  db?: Db;
  engine?: EngineDeps;
  uploadLink?: (storagePath: string) => Promise<string>;
  move?: (from: string, to: string) => Promise<void>;
};

const ENGINE_MERGE_TIMEOUT_MS = 45_000;
const ENGINE_DIFF_TIMEOUT_MS = 20_000;
const MAX_CONFLICTS = 100;


function engineFailure(reason: string, message?: string): never {
  if (reason === "unavailable") throw apiError("SERVICE_UNAVAILABLE", "The score engine is unavailable. Try the merge again shortly.");
  throw apiError("INTERNAL_ERROR", `The score engine couldn't merge these versions${message ? `: ${message}` : "."}`);
}

const conflictKey = (layer: string, staff: string | null, measure: number | null, location: string) =>
  `${layer}:${staff ?? ""}:${measure ?? location}`;

function fromEngineConflict(c: EngineConflict): PullConflict {
  return {
    key: conflictKey(c.layer, c.staff_id, c.measure_number, c.location), layer: c.layer, location: c.location,
    staff: c.staff_id, measure: c.measure_number, description: c.description,
    base: c.base_summary, ours: c.ours_summary, theirs: c.theirs_summary, note: null,
  };
}

/** Bars both sides changed, from two engine diffs against the base: an approximate conflict check. */
export function overlappingChanges(ours: EngineChange[], theirs: EngineChange[]): PullConflict[] {
  const group = (changes: EngineChange[]) => {
    const map = new Map<string, EngineChange[]>();
    for (const c of changes) {
      if (!c.staff || c.measure === null || c.measure === "0") continue;
      const key = `${c.staff}:${c.measure}`;
      map.set(key, [...(map.get(key) ?? []), c]);
    }
    return map;
  };
  const describeAll = (list: EngineChange[]) => list.slice(0, 3)
    .map((c) => `${c.kind} ${c.before && c.after ? `${c.before} -> ${c.after}` : c.after ? `added ${c.after}` : `removed ${c.before}`}`)
    .join("; ") + (list.length > 3 ? `; and ${list.length - 3} more` : "");
  const [o, t] = [group(ours), group(theirs)];
  return [...o.keys()].filter((key) => t.has(key)).map((key) => {
    const [staff, measure] = key.split(":");
    const location = `staff ${staff}, measure ${measure}`;
    return {
      key: conflictKey("notation", staff, Number.isInteger(Number(measure)) ? Number(measure) : null, location),
      layer: "notation", location, staff, measure: Number.isInteger(Number(measure)) ? Number(measure) : null,
      description: `Both branches changed staff ${staff}, measure ${measure}.`,
      base: null, ours: describeAll(o.get(key)!), theirs: describeAll(t.get(key)!), note: null,
    };
  });
}

type MergedScore = Omit<TreeFile, "blobId"> & { sizeBytes: number };
type ScoreResult = { files: MergedScore[]; conflicts: PullConflict[] };

/** Both sides changed the score: let the engine merge it, or at least find the overlapping bars. */
async function mergeScore(projectId: string, base: TreeFile[], ours: TreeFile[], theirs: TreeFile[], deps: Required<Omit<MergeDeps, "db">>): Promise<ScoreResult> {
  const { engine } = deps;
  if (!engine.engine.enabled) {
    throw apiError("NEEDS_MANUAL_MERGE", "Both branches changed the score, and automatic score merging isn't configured on this server. Merge the target into the source branch in MuseScore, commit, and try again.");
  }
  const [nb, no, nt] = [nativeOf(base), nativeOf(ours), nativeOf(theirs)];
  if (nb && no && nt) {
    const temp = `${projectId}/tmp/merge-${randomUUID()}`;
    let links: string[];
    try {
      links = await Promise.all([engine.link(nb.storagePath), engine.link(no.storagePath), engine.link(nt.storagePath), deps.uploadLink(temp)]);
    } catch {
      engineFailure("unavailable");
    }
    const [baseUrl, oursUrl, theirsUrl, uploadUrl] = links;
    const result = await engine.engine.merge({ baseUrl, oursUrl, theirsUrl, uploadUrl }, { timeoutMs: ENGINE_MERGE_TIMEOUT_MS });
    if (!result.ok) engineFailure(result.reason, result.message);
    const merged = result.value.merged;
    if (!result.value.success || !merged) return { files: [], conflicts: result.value.conflicts.map(fromEngineConflict) };
    const storagePath = blobPath(projectId, merged.sha256);
    await deps.move(temp, storagePath);
    // The merged .mscz is the commit's score; the MusicXML from either side would be stale.
    return { files: [{ path: no.path, sha256: merged.sha256, role: "PRIMARY", format: "MSCZ", storagePath, sizeBytes: merged.size }], conflicts: [] };
  }

  const [sb, so, st] = [toSnapshot(base), toSnapshot(ours), toSnapshot(theirs)];
  if (!sb || !so || !st || [sb, so, st].some((s) => s.primary.format !== "MUSICXML")) {
    throw apiError("NEEDS_MANUAL_MERGE", "Both branches changed the score, and these versions can't be compared automatically. Merge by hand in MuseScore.");
  }
  const [toOurs, toTheirs] = await Promise.all([
    diffSnapshots(engine, sb, so, ENGINE_DIFF_TIMEOUT_MS), diffSnapshots(engine, sb, st, ENGINE_DIFF_TIMEOUT_MS),
  ]);
  for (const diff of [toOurs, toTheirs]) if (diff && !diff.ok) engineFailure(diff.reason, diff.message);
  const changes = (diff: typeof toOurs) => (diff?.ok ? diff.value.changes : []);
  const conflicts = overlappingChanges(changes(toOurs), changes(toTheirs));
  if (conflicts.length) return { files: [], conflicts };
  throw apiError("NEEDS_MANUAL_MERGE", "Both branches changed the score in different bars. Merging them automatically needs the MuseScore file (.mscz) in every version; merge by hand in MuseScore, or have the plugin include the .mscz with each commit.");
}

/** Saves the conflicts on the pull request and queues Claude's notes for them. */
async function recordConflicts(db: Db, pull: PullRow, userId: string, stored: StoredConflicts) {
  await db.$transaction(async (tx) => {
    await tx.pullRequest.update({ where: { id: pull.id }, data: { aiConflictNotes: stored as unknown as Prisma.InputJsonValue } });
    await enqueueJob(tx, "CONFLICT_NOTES", `${pull.id}:${stored.sourceHead}:${stored.targetHead}`, { pullRequestId: pull.id, userId });
  });
}

function stale(branch: BranchHead, expected: string | null, current: Head | null): never {
  throw apiError("STALE_PARENT", `Branch ${branch.name} moved during the merge. Try again.`, {
    branch: branch.name, headHash: current?.hash ?? null, headMessage: current?.message ?? null, yourParent: expected, commitsAhead: null,
  });
}

/** Locks both branch rows and checks they still point where the merge was computed from. */
async function lockHeads(tx: Prisma.TransactionClient, target: BranchHead, source: BranchHead, ours: Head | null, theirs: Head) {
  const rows = await tx.$queryRaw<{ id: string; head_commit_id: string | null }[]>`
    SELECT id, head_commit_id FROM branches WHERE id IN (${target.id}::uuid, ${source.id}::uuid) ORDER BY id FOR UPDATE`;
  const head = (id: string) => rows.find((r) => r.id === id)?.head_commit_id ?? null;
  const current = async (id: string | null) => (id ? tx.commit.findUnique({ where: { id }, select: { id: true, hash: true, message: true } }) : null);
  if (head(target.id) !== (ours?.id ?? null)) stale(target, ours?.hash ?? null, await current(head(target.id)));
  if (head(source.id) !== theirs.id) stale(source, theirs.hash, await current(head(source.id)));
}

async function markMerged(tx: Prisma.TransactionClient, pull: PullRow, userId: string, mergeCommitId: string, mergedAt: Date) {
  const { count } = await tx.pullRequest.updateMany({
    where: { id: pull.id, status: "OPEN" },
    data: { status: "MERGED", mergeCommitId, mergedById: userId, mergedAt, aiConflictNotes: Prisma.DbNull },
  });
  if (!count) throw apiError("VALIDATION_FAILED", `Pull request #${pull.number} is no longer open.`);
}

export async function mergePullRequest(userId: string, projectId: string, number: number, deps: MergeDeps = {}): Promise<MergeResponse> {
  const db = deps.db ?? getDb();
  const resolved = {
    engine: deps.engine ?? engineDeps(),
    uploadLink: deps.uploadLink ?? ((path: string) => signedUploadUrl(path)),
    move: deps.move ?? ((from: string, to: string) => moveBlob(from, to)),
  };
  await requireProjectRole(userId, projectId, "editor", db);
  const pull = await loadPull(db, projectId, number);
  if (pull.status !== "OPEN") throw apiError("VALIDATION_FAILED", `Pull request #${number} is ${pull.status.toLowerCase()}.`);
  const [source, target] = await Promise.all([branchHead(db, pull.sourceBranchId), branchHead(db, pull.targetBranchId)]);
  if (!source || !target) throw apiError("VALIDATION_FAILED", "A branch of this pull request was deleted.");
  if (target.archivedAt) throw apiError("BRANCH_ARCHIVED", `The target branch ${target.name} is archived.`);
  const theirs = source.head;
  if (!theirs) throw apiError("NO_CHANGES", `Branch ${source.name} has no commits to merge.`);
  const ours = target.head;
  const base = ours ? await mergeBase(db, ours.id, theirs.id) : null;
  if (ours && base === theirs.id) throw apiError("NO_CHANGES", `Branch ${target.name} already contains everything in ${source.name}.`);

  if (!ours || base === ours.id) {
    const mergedAt = new Date();
    await db.$transaction(async (tx) => {
      await lockHeads(tx, target, source, ours, theirs);
      await tx.branch.update({ where: { id: target.id }, data: { headCommitId: theirs.id } });
      await tx.project.update({ where: { id: projectId }, data: { updatedAt: mergedAt } });
      await markMerged(tx, pull, userId, theirs.id, mergedAt);
    });
    const [row, commit] = await Promise.all([
      loadPull(db, projectId, number), db.commit.findUniqueOrThrow({ where: { id: theirs.id }, select: summarySelect }),
    ]);
    return { pullRequest: toPullRequest(row), commit: toCommitSummary(commit), fastForward: true };
  }
  if (!base) throw apiError("NEEDS_MANUAL_MERGE", `Branches ${source.name} and ${target.name} share no history.`);

  const [baseTree, oursTree, theirsTree] = await Promise.all([treeOf(db, base), treeOf(db, ours.id), treeOf(db, theirs.id)]);
  const plan = planMerge(baseTree, oursTree, theirsTree);
  const score = plan.scoreConflict ? await mergeScore(projectId, baseTree, oursTree, theirsTree, resolved) : { files: [], conflicts: [] };
  const conflicts = [...plan.conflicts, ...score.conflicts].slice(0, MAX_CONFLICTS);
  if (conflicts.length) {
    await recordConflicts(db, pull, userId, { sourceHead: theirs.hash, targetHead: ours.hash, conflicts });
    throw apiError("MERGE_CONFLICTS", `${conflicts.length} conflict${conflicts.length === 1 ? "" : "s"} between ${source.name} and ${target.name}.`, { conflicts });
  }

  const message = `Merge ${source.name} into ${target.name} (#${number})`;
  const commitId = await db.$transaction(async (tx) => {
    await lockHeads(tx, target, source, ours, theirs);
    const mergedScore = score.files[0];
    const blobIds = new Map<string, string>();
    if (mergedScore) {
      await tx.blob.createMany({
        data: [{ projectId, sha256: mergedScore.sha256, sizeBytes: mergedScore.sizeBytes, format: "MSCZ", contentType: "application/x-musescore", storagePath: mergedScore.storagePath }],
        skipDuplicates: true,
      });
      const blob = await tx.blob.findUniqueOrThrow({ where: { projectId_sha256: { projectId, sha256: mergedScore.sha256 } }, select: { id: true } });
      blobIds.set(mergedScore.path, blob.id);
    }
    // With an engine merge, plan.files holds no score files; the merged .mscz takes the native's path.
    const tree: TreeFile[] = [
      ...plan.files.filter((f) => f.path !== mergedScore?.path),
      ...(mergedScore ? [{ path: mergedScore.path, sha256: mergedScore.sha256, role: mergedScore.role, format: mergedScore.format,
        storagePath: mergedScore.storagePath, blobId: blobIds.get(mergedScore.path)! }] : []),
    ];
    if (!primaryOf(tree)) throw apiError("NEEDS_MANUAL_MERGE", "The merged version would have no score file. Merge by hand in MuseScore.");
    const createdAt = new Date();
    const hash = commitHash({ parents: [ours.hash, theirs.hash], tree: tree.map((f) => [f.path, f.sha256]), message, authorId: userId, createdAt });
    const commit = await tx.commit.create({
      data: {
        projectId, authorId: userId, message, hash, createdAt,
        parents: { create: [{ parentId: ours.id, position: 0 }, { parentId: theirs.id, position: 1 }] },
        files: { create: tree.map((f) => ({ path: f.path, blobId: f.blobId, role: f.role })) },
      },
      select: { id: true },
    });
    await tx.branch.update({ where: { id: target.id }, data: { headCommitId: commit.id } });
    await tx.project.update({ where: { id: projectId }, data: { updatedAt: createdAt } });
    await markMerged(tx, pull, userId, commit.id, createdAt);
    return commit.id;
  });
  const [row, commit] = await Promise.all([
    db.pullRequest.findUniqueOrThrow({ where: { id: pull.id }, select: pullSelect }),
    db.commit.findUniqueOrThrow({ where: { id: commitId }, select: summarySelect }),
  ]);
  return { pullRequest: toPullRequest(row), commit: toCommitSummary(commit), fastForward: false };
}

