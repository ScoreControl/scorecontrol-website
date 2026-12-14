"use client";

import { useMemo, useState } from "react";
import type { ScoreChange } from "@/lib/ui/api";
import {
  clusterSemanticDiffs,
  type SemanticDiffGroup,
  type SemanticGroupKind,
} from "@/lib/ui/semanticDiff";
import HelpTip from "@/components/ui/HelpTip";

const BADGE_STYLES: Record<SemanticGroupKind, string> = {
  transposition: "bg-[var(--accent-soft)] text-secondary border-secondary/25",
  chord_revoicing: "bg-indigo-50 text-indigo-800 border-indigo-200",
  lyric_pass: "bg-amber-50 text-amber-800 border-amber-200",
  dynamic_articulation_pass: "bg-sky-50 text-sky-800 border-sky-200",
  part_added: "bg-[var(--add-bg)] text-[var(--add)] border-[var(--add)]/25",
  part_removed: "bg-[var(--del-bg)] text-[var(--del)] border-[var(--del)]/25",
  other: "bg-[var(--surface-2)] text-[var(--ink-2)] border-[var(--line)]",
};

export default function SemanticDiffSummary({
  changes,
  onJumpToMeasureRange,
  compact = false,
}: {
  changes: ScoreChange[];
  onJumpToMeasureRange?: (from: number, to: number) => void;
  compact?: boolean;
}) {
  const { semanticGroups } = useMemo(
    () => clusterSemanticDiffs(changes),
    [changes],
  );
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  if (semanticGroups.length === 0) return null;

  const toggle = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="rounded-xl border border-[var(--line)] bg-white p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="eyebrow">Musical Summary</span>
          <HelpTip
            label="How Musical Summary groups edits"
            title="Semantic musical grouping"
            content="Automatically clusters related bar-by-bar changes into transpositions, chord re-voicings, lyric passes, dynamic/articulation passes, and added or removed parts. Expand any card for exact bar details."
          />
          <span className="rounded-full bg-[var(--surface-2)] px-2 py-0.5 font-mono text-[10px] font-semibold text-[var(--ink-2)]">
            {semanticGroups.length} edit{" "}
            {semanticGroups.length === 1 ? "group" : "groups"}
          </span>
        </div>
        <span className="text-[11px] text-[var(--ink-3)]">
          Expand any group for exact bar-level edits
        </span>
      </div>

      <div
        className={`mt-2.5 grid gap-2 ${
          compact ? "grid-cols-1" : "grid-cols-1 md:grid-cols-2"
        }`}
      >
        {semanticGroups.map((group: SemanticDiffGroup) => {
          const isOpen = expandedIds.has(group.id);
          return (
            <div
              key={group.id}
              className="rounded-lg border border-[var(--line-2)] bg-[var(--surface-2)]/55 p-2.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${BADGE_STYLES[group.kind]}`}
                    >
                      {group.badge}
                    </span>
                    <span className="font-mono text-[10px] text-[var(--ink-3)]">
                      {group.changes.length} raw{" "}
                      {group.changes.length === 1 ? "edit" : "edits"}
                    </span>
                  </div>
                  <div className="mt-1 text-xs font-semibold text-[var(--ink)]">
                    {group.title}
                  </div>
                  {group.detail && (
                    <div className="mt-0.5 truncate text-[11px] text-[var(--ink-2)]">
                      {group.detail}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {onJumpToMeasureRange &&
                    group.fromMeasure !== null &&
                    group.toMeasure !== null && (
                      <button
                        type="button"
                        onClick={() =>
                          onJumpToMeasureRange(
                            group.fromMeasure!,
                            group.toMeasure!,
                          )
                        }
                        className="rounded border border-[var(--line)] bg-white px-2 py-0.5 font-mono text-[10px] font-medium text-secondary hover:border-secondary"
                      >
                        View
                      </button>
                    )}
                  <button
                    type="button"
                    onClick={() => toggle(group.id)}
                    aria-expanded={isOpen}
                    className="rounded border border-[var(--line)] bg-white px-2 py-0.5 text-[10px] font-medium text-[var(--ink-2)] hover:border-secondary hover:text-secondary"
                  >
                    {isOpen ? "Hide bars" : "Bar detail"}
                  </button>
                </div>
              </div>

              {isOpen && (
                <div className="mt-2 max-h-52 divide-y divide-[var(--line-2)] overflow-y-auto rounded-md border border-[var(--line-2)] bg-white text-[11px]">
                  {group.changes.map((ch, idx) => (
                    <div key={idx} className="px-2.5 py-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--ink-3)]">
                        <span>
                          {ch.measure && ch.measure !== "0"
                            ? `Bar ${ch.measure} · `
                            : ""}
                          {ch.partName ??
                            (ch.staff && ch.staff > 0
                              ? `Staff ${ch.staff}`
                              : "Score")}{" "}
                          · <strong className="text-[var(--ink)]">{ch.kind}</strong>
                        </span>
                        {ch.beat && <span>beat {ch.beat}</span>}
                      </div>
                      {ch.before && (
                        <div className="mt-0.5 font-mono text-[11px] text-[var(--del)]">
                          − {ch.before}
                        </div>
                      )}
                      {ch.after && (
                        <div className="font-mono text-[11px] text-[var(--add)]">
                          + {ch.after}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
