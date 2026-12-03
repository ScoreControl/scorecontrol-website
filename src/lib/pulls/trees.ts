import "server-only";
import type { FileFormat, FileRole, Prisma, PrismaClient } from "@/generated/prisma/client";
import type { MergeResolution, PullConflict } from "@/lib/api/contract";
import type { Snapshot } from "@/lib/suggestions/llm";

/**
 * Commit trees for merging: the common ancestor of two commits, each commit's files, and the
 * file-level 3-way plan. Score files (the PRIMARY and the NATIVE .mscz) are merged as one unit by the
 * score engine; every other file is merged by path.
 */

type Db = PrismaClient | Prisma.TransactionClient;
export type TreeFile = { path: string; blobId: string; sha256: string; role: FileRole; format: FileFormat; storagePath: string };
export type Head = { id: string; hash: string; message: string };
export type BranchHead = { id: string; name: string; archivedAt: Date | null; head: Head | null };

/** A pull request's branch with its head commit; null if the branch was deleted. */
export async function branchHead(db: Db, id: string | null): Promise<BranchHead | null> {
  if (!id) return null;
  const row = await db.branch.findUnique({
    where: { id }, select: { id: true, name: true, archivedAt: true, headCommit: { select: { id: true, hash: true, message: true } } },
  });
  return row && { id: row.id, name: row.name, archivedAt: row.archivedAt, head: row.headCommit };
}

/**
 * The common ancestor of two commits, through every parent. With several (criss-cross merges), the
 * most recent one. Null when the histories are unrelated.
 */
export async function mergeBase(db: Pick<Db, "$queryRaw">, a: string, b: string): Promise<string | null> {
  const [row] = await db.$queryRaw<{ id: string }[]>`
    WITH RECURSIVE
      from_a(id) AS (
        SELECT ${a}::uuid
        UNION
        SELECT cp.parent_id FROM commit_parents cp JOIN from_a x ON cp.commit_id = x.id
      ),
      from_b(id) AS (
        SELECT ${b}::uuid
        UNION
        SELECT cp.parent_id FROM commit_parents cp JOIN from_b x ON cp.commit_id = x.id
      )
    SELECT c.id FROM commits c
    WHERE c.id IN (SELECT id FROM from_a) AND c.id IN (SELECT id FROM from_b)
    ORDER BY c.created_at DESC, c.id
    LIMIT 1`;
  return row?.id ?? null;
}

export async function treeOf(db: Db, commitId: string | null): Promise<TreeFile[]> {
  if (!commitId) return [];
  const rows = await db.commitFile.findMany({
    where: { commitId },
    select: { path: true, role: true, blob: { select: { id: true, sha256: true, format: true, storagePath: true } } },
    orderBy: { path: "asc" },
  });
  return rows.map((r) => ({ path: r.path, role: r.role, blobId: r.blob.id, sha256: r.blob.sha256, format: r.blob.format, storagePath: r.blob.storagePath }));
}

export const primaryOf = (tree: TreeFile[]) => tree.find((f) => f.role === "PRIMARY") ?? null;
const isNativeFormat = (format: FileFormat) => format === "MSCZ" || format === "MSCX";
/**
 * The version's MuseScore file (.mscz or .mscx): a NATIVE one from the plugin, or the PRIMARY one of an
 * engine merge commit (which has no MusicXML). Without the second case, a merge whose common ancestor is
 * an engine merge commit would find no base MuseScore file and fall back to a manual merge.
 */
export const nativeOf = (tree: TreeFile[]) =>
  tree.find((f) => f.role === "NATIVE" && isNativeFormat(f.format)) ?? tree.find((f) => f.role === "PRIMARY" && isNativeFormat(f.format)) ?? null;
const isScore = (f: TreeFile) => f.role === "PRIMARY" || (f.role === "NATIVE" && isNativeFormat(f.format));
/** Equal signatures mean the same score files with the same content. */
const scoreSignature = (tree: TreeFile[]) => JSON.stringify(tree.filter(isScore).map((f) => [f.path, f.sha256, f.role]));

/** A tree as the suggestion writers and diffSnapshots read it (no bytes). */
export function toSnapshot(tree: TreeFile[]): Snapshot | null {
  const primary = primaryOf(tree);
  if (!primary) return null;
  const files = tree.map((f) => ({ path: f.path, sha256: f.sha256, storagePath: f.storagePath, role: f.role, format: f.format }));
  return { primary: files.find((f) => f.path === primary.path)!, files };
}

export type MergePlan = {
  /** The merged non-score files, plus the score files when only one side changed the score. */
  files: TreeFile[];
  /** File-level conflicts: both sides changed the same non-score file differently. */
  conflicts: PullConflict[];
  /** True when both sides changed the score, so the engine has to merge it. */
  scoreConflict: boolean;
};

const describe = (file: TreeFile | undefined, base: TreeFile | undefined) =>
  !file ? (base ? "deleted" : null) : !base ? "added" : file.sha256 === base.sha256 ? "unchanged" : "changed";

/** The 3-way plan for merging `theirs` (source head) into `ours` (target head) from `base`. */
export function planMerge(base: TreeFile[], ours: TreeFile[], theirs: TreeFile[], resolutions?: Record<string, MergeResolution>): MergePlan {
  const byPath = (tree: TreeFile[]) => new Map(tree.filter((f) => !isScore(f)).map((f) => [f.path, f]));
  const [b, o, t] = [byPath(base), byPath(ours), byPath(theirs)];
  // A path that is a score file in one version and an ordinary file in another would land in the merged
  // tree twice (once with the score, once by path); flag it instead.
  const scorePaths = new Set([base, ours, theirs].flatMap((tree) => tree.filter(isScore).map((f) => f.path)));
  const files: TreeFile[] = [];
  const conflicts: PullConflict[] = [];
  for (const path of [...new Set([...b.keys(), ...o.keys(), ...t.keys()])].sort()) {
    const [fb, fo, ft] = [b.get(path), o.get(path), t.get(path)];
    if (scorePaths.has(path)) {
      const side = (tree: TreeFile[], file: TreeFile | undefined) =>
        file ? describe(file, fb) : tree.some((f) => f.path === path) ? "score file" : describe(undefined, fb);
      conflicts.push({
        key: `file:${path}`, layer: "file", location: path, staff: null, measure: null,
        description: `${path} is the score in one version and an ordinary file in another.`,
        base: fb ? "present" : base.some((f) => f.path === path) ? "score file" : null,
        ours: side(ours, fo), theirs: side(theirs, ft), note: null,
      });
      continue;
    }
    const [sb, so, st] = [fb?.sha256 ?? null, fo?.sha256 ?? null, ft?.sha256 ?? null];
    // A missing file (null) is a deletion, so "taking" a side can also mean dropping the path.
    if (so === st || sb === st) { if (fo) files.push(fo); continue; } // same on both, or only ours changed
    if (sb === so) { if (ft) files.push(ft); continue; } // only theirs changed
    const choice = resolutions?.[`file:${path}`];
    if (choice) {
      const picked = choice === "ours" ? fo : choice === "theirs" ? ft : fb;
      if (picked) files.push(picked);
      continue;
    }
    conflicts.push({
      key: `file:${path}`, layer: "file", location: path, staff: null, measure: null,
      description: `Both branches changed ${path} differently.`,
      base: fb ? "present" : null, ours: describe(fo, fb), theirs: describe(ft, fb), note: null,
    });
  }

  const [sb, so, st] = [scoreSignature(base), scoreSignature(ours), scoreSignature(theirs)];
  const scoreFrom = so === st || sb === st ? ours : sb === so ? theirs : null;
  if (scoreFrom) files.push(...scoreFrom.filter(isScore));
  return { files, conflicts, scoreConflict: scoreFrom === null };
}
