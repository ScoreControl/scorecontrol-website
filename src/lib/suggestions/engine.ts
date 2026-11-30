import type { EngineChange } from "@/lib/engine/schema";
import { cut } from "./text";

/**
 * The score engine's changes, shaped for the suggestion writers. Staff numbers are 1-based part indexes
 * in score order, so they map onto the MusicXML part list; a staff beyond it (a multi-staff part such as
 * piano split into staves) is labelled "staff N". Staff 0 is score-level (metadata) and not a part.
 */

export const staffName = (staff: number, partNames: string[]) => partNames[staff - 1] ?? `staff ${staff}`;

/** Changed bars per part, in score order, for the rule-based draft. */
export function editedFromEngine(changes: EngineChange[], partNames: string[]): { name: string; measures: string[] }[] {
  const byStaff = new Map<number, Set<string>>();
  for (const change of changes) {
    if (!change.staff || change.measure === null || change.measure === "0") continue;
    const measures = byStaff.get(change.staff) ?? new Set<string>();
    measures.add(change.measure);
    byStaff.set(change.staff, measures);
  }
  return [...byStaff].sort(([a], [b]) => a - b).map(([staff, measures]) => ({ name: staffName(staff, partNames), measures: [...measures] }));
}

/** One line per change for Claude's prompt, within `budget` characters. */
export function engineLines(changes: EngineChange[], partNames: string[], budget: number, truncated = false): string[] {
  const lines: string[] = [];
  let used = 0;
  let skipped = 0;
  for (const change of changes) {
    const where = !change.staff ? "Score" : `${staffName(change.staff, partNames)}, bar ${change.measure ?? "?"}${change.beat ? `, beat ${change.beat}` : ""}`;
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
