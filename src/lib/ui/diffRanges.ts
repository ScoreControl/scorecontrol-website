import type { PullConflict, ScoreChange } from "./api";

export type MeasureRangeGroup = {
  id: string;
  from: number | null;
  to: number | null;
  label: string;
  shortLabel: string;
  parts: string[];
  changes: ScoreChange[];
};

function parseMeasureNum(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Groups score changes into contiguous measure ranges (e.g. m.15–16, m.27–36)
 * instead of one card/pill per measure. Score-level changes (measure null/0) go first.
 */
export function groupChangesByMeasureRange(
  changes: ScoreChange[],
): MeasureRangeGroup[] {
  const scoreLevel: ScoreChange[] = [];
  const byMeasure = new Map<number, ScoreChange[]>();

  for (const ch of changes) {
    const m = parseMeasureNum(ch.measure);
    if (m === null) {
      scoreLevel.push(ch);
    } else {
      const list = byMeasure.get(m) ?? [];
      list.push(ch);
      byMeasure.set(m, list);
    }
  }

  const groups: MeasureRangeGroup[] = [];
  if (scoreLevel.length > 0) {
    groups.push({
      id: "score-level",
      from: null,
      to: null,
      label: "Score-level",
      shortLabel: "Score",
      parts: Array.from(
        new Set(scoreLevel.map((c) => c.partName).filter((p): p is string => Boolean(p))),
      ),
      changes: scoreLevel,
    });
  }

  const sortedMeasures = Array.from(byMeasure.keys()).sort((a, b) => a - b);
  let rangeStart: number | null = null;
  let rangeEnd: number | null = null;
  let bucket: ScoreChange[] = [];

  const flush = () => {
    if (rangeStart === null || rangeEnd === null) return;
    const parts = Array.from(
      new Set(
        bucket.map(
          (c) => c.partName ?? (c.staff && c.staff > 0 ? `Staff ${c.staff}` : "All"),
        ),
      ),
    );
    const same = rangeStart === rangeEnd;
    groups.push({
      id: same ? `m-${rangeStart}` : `m-${rangeStart}-${rangeEnd}`,
      from: rangeStart,
      to: rangeEnd,
      label: same ? `Measure ${rangeStart}` : `Measures ${rangeStart}–${rangeEnd}`,
      shortLabel: same ? `m.${rangeStart}` : `m.${rangeStart}–${rangeEnd}`,
      parts,
      changes: bucket,
    });
  };

  for (const m of sortedMeasures) {
    const items = byMeasure.get(m)!;
    if (rangeStart === null) {
      rangeStart = m;
      rangeEnd = m;
      bucket = [...items];
    } else if (m <= (rangeEnd as number) + 1) {
      rangeEnd = m;
      bucket.push(...items);
    } else {
      flush();
      rangeStart = m;
      rangeEnd = m;
      bucket = [...items];
    }
  }
  flush();

  return groups;
}

/** Formats grouped score changes into a unified-diff plain text block. */
export function formatDiffAsText(
  groups: MeasureRangeGroup[],
  header?: { fromLabel: string; toLabel: string },
): string {
  const lines: string[] = [];
  if (header) {
    lines.push(`--- ${header.fromLabel}`);
    lines.push(`+++ ${header.toLabel}`);
    lines.push("");
  }
  if (groups.length === 0) {
    lines.push("(No structural musical differences)");
    return lines.join("\n");
  }
  for (const g of groups) {
    const partSuffix = g.parts.length > 0 ? ` · ${g.parts.join(", ")}` : "";
    lines.push(`@@ ${g.label}${partSuffix} @@`);
    for (const ch of g.changes) {
      const m = ch.measure ? `m.${ch.measure}` : "score";
      const part =
        ch.partName ?? (ch.staff && ch.staff > 0 ? `Staff ${ch.staff}` : "All");
      const beat = ch.beat ? ` beat ${ch.beat}` : "";
      lines.push(`  [${m} · ${part}${beat}] ${ch.kind}`);
      if (ch.before) lines.push(`    - ${ch.before}`);
      if (ch.after) lines.push(`    + ${ch.after}`);
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

/** Finds the contiguous measure range containing a conflict's measure across all conflicts. */
export function conflictMeasureRange(
  conflicts: PullConflict[],
  activeMeasure: number | null,
): { from: number; to: number; measures: Set<number> } | null {
  if (activeMeasure === null) return null;
  const nums = Array.from(
    new Set(
      conflicts
        .map((c) => c.measure)
        .filter((m): m is number => m !== null && m > 0),
    ),
  ).sort((a, b) => a - b);

  let from = activeMeasure;
  let to = activeMeasure;
  for (const m of nums) {
    if (m < from && from - m === 1) from = m;
  }
  // Expand left/right across contiguous conflicting measures
  const numSet = new Set(nums);
  while (numSet.has(from - 1)) from -= 1;
  while (numSet.has(to + 1)) to += 1;

  const measures = new Set<number>();
  for (let m = from; m <= to; m += 1) {
    if (numSet.has(m)) measures.add(m);
  }
  return { from, to, measures };
}

/** Formats merge conflicts into a plain text report. */
export function formatConflictsAsText(
  conflicts: PullConflict[],
  labels: { target: string; source: string },
): string {
  const lines: string[] = [
    `# Merge Conflicts (${conflicts.length})`,
    `# Ours: ${labels.target}  |  Theirs: ${labels.source}`,
    "",
  ];
  for (const cf of conflicts) {
    const loc = cf.measure !== null ? `m.${cf.measure} · ${cf.location}` : cf.location;
    lines.push(`@@ ${cf.layer} · ${loc} @@`);
    lines.push(`  ${cf.description}`);
    if (cf.base !== null) lines.push(`  base:   ${cf.base}`);
    if (cf.ours !== null) lines.push(`  - ours:   ${cf.ours}`);
    if (cf.theirs !== null) lines.push(`  + theirs: ${cf.theirs}`);
    if (cf.note) lines.push(`  note:   ${cf.note}`);
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}
