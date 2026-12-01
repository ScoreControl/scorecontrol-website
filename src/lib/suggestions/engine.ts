import type { EngineChange } from "@/lib/engine/schema";
import { cut } from "./text";

/**
 * The score engine's changes, shaped for the suggestion writers. Staff numbers are 1-based in score order
 * and count each staff of a multi-staff part (piano) separately, so `names` must come from staffNames
 * (suggestions/musicxml.ts), not the part list. A staff beyond the list is labelled "staff N". Staff 0 is
 * score-level (metadata) and not a part.
 */

export const staffName = (staff: number, names: string[]) => names[staff - 1] ?? `staff ${staff}`;

/** Changed bars per part, in score order, for the rule-based draft. */
export function editedFromEngine(changes: EngineChange[], names: string[]): { name: string; measures: string[] }[] {
  const byStaff = new Map<number, Set<string>>();
  for (const change of changes) {
    if (!change.staff || change.measure === null || change.measure === "0") continue;
    const measures = byStaff.get(change.staff) ?? new Set<string>();
    measures.add(change.measure);
    byStaff.set(change.staff, measures);
  }
  return [...byStaff].sort(([a], [b]) => a - b).map(([staff, measures]) => ({ name: staffName(staff, names), measures: [...measures] }));
}

/** One line per change for Claude's prompt, within `budget` characters. */
export function engineLines(changes: EngineChange[], names: string[], budget: number, truncated = false): string[] {
  const lines: string[] = [];
  let used = 0;
  let skipped = 0;
  for (const change of changes) {
    const where = !change.staff ? "Score" : `${staffName(change.staff, names)}, bar ${change.measure ?? "?"}${change.beat ? `, beat ${change.beat}` : ""}`;
    const what = change.before && change.after ? `${change.before} -> ${change.after}`
      : change.after ? `added ${change.after}` : `removed ${change.before ?? ""}`;
    const line = cut(`${where}: ${change.kind} ${what}`, 400);
    if (used + line.length > budget) { skipped++; continue; }
    lines.push(line);
    used += line.length;
  }
  if (skipped || truncated) lines.push(`(${skipped ? `${skipped} more` : "more"} changes not shown)`);
  return lines;
}
