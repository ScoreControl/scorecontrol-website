import { describe, expect, it } from "vitest";
import type { ScoreChange } from "@/lib/ui/api";
import {
  clusterSemanticDiffs,
  formatPitchShort,
  groupSemanticDiffs,
  parsePitchMidi,
} from "@/lib/ui/semanticDiff";
import {
  formatDiffAsText,
  groupChangesByMeasureRange,
} from "@/lib/ui/diffRanges";
import engineDiffFixtures from "./fixtures/semantic-engine-diffs.json";

describe("semanticDiff pitch parsing", () => {
  it("parses musicdiff and MusicXML pitch formats accurately", () => {
    expect(parsePitchMidi("C4 (quarter note)")).toBe(60);
    expect(parsePitchMidi("F4 sharp (quarter note)")).toBe(66);
    expect(parsePitchMidi("B3 flat (half note)")).toBe(58);
    expect(parsePitchMidi("E-4")).toBe(63);
    expect(parsePitchMidi("C#5")).toBe(73);
    expect(parsePitchMidi("G4 natural (eighth note)")).toBe(67);
    expect(parsePitchMidi("measure 2")).toBeNull();

    expect(formatPitchShort("F4 sharp (quarter note)")).toBe("F#4");
    expect(formatPitchShort("B3 flat (half note)")).toBe("Bb3");
    expect(formatPitchShort("C5 (whole note)")).toBe("C5");
  });
});

describe("semanticDiff clustering against real Python engine fixtures", () => {
  it("detects uniform transposition (+2 semitones) from real musicdiff output", () => {
    const changes = engineDiffFixtures.transposition as ScoreChange[];
    const { semanticGroups, ungrouped } = clusterSemanticDiffs(changes);

    expect(semanticGroups).toHaveLength(1);
    expect(semanticGroups[0].kind).toBe("transposition");
    expect(semanticGroups[0].meta?.semitones).toBe(2);
    expect(semanticGroups[0].meta?.noteCount).toBe(7);
    expect(semanticGroups[0].fromMeasure).toBe(1);
    expect(semanticGroups[0].toMeasure).toBe(2);
    expect(semanticGroups[0].parts).toEqual(["Soprano"]);
    expect(semanticGroups[0].title).toContain("Soprano");
    expect(semanticGroups[0].title).toContain("major 2nd");
    expect(semanticGroups[0].changes).toHaveLength(changes.length);
    expect(ungrouped).toEqual([]);
  });

  it("detects simultaneous multi-part chord re-voicing from real musicdiff output", () => {
    const changes = engineDiffFixtures.chordRevoicing as ScoreChange[];
    const { semanticGroups, ungrouped } = clusterSemanticDiffs(changes);

    expect(semanticGroups).toHaveLength(1);
    expect(semanticGroups[0].kind).toBe("chord_revoicing");
    expect(semanticGroups[0].fromMeasure).toBe(2);
    expect(semanticGroups[0].toMeasure).toBe(2);
    expect(semanticGroups[0].meta?.noteCount).toBe(3);
    expect(semanticGroups[0].parts).toEqual(["Soprano", "Alto", "Tenor"]);
    expect(semanticGroups[0].detail).toContain("C5 → E5");
    expect(semanticGroups[0].detail).toContain("G4 → C5");
    expect(semanticGroups[0].detail).toContain("E4 → G4");
    expect(ungrouped).toEqual([]);
  });

  it("detects contiguous lyric passes from real musicdiff output", () => {
    const changes = engineDiffFixtures.lyricPass as ScoreChange[];
    const { semanticGroups, ungrouped } = clusterSemanticDiffs(changes);

    expect(semanticGroups).toHaveLength(1);
    expect(semanticGroups[0].kind).toBe("lyric_pass");
    expect(semanticGroups[0].meta?.lyricAction).toBe("edited");
    expect(semanticGroups[0].fromMeasure).toBe(1);
    expect(semanticGroups[0].toMeasure).toBe(2);
    expect(semanticGroups[0].changes).toHaveLength(7);
    expect(semanticGroups[0].detail).toContain("la da di da");
    expect(semanticGroups[0].detail).toContain("rise up to the");
    expect(ungrouped).toEqual([]);
  });

  it("detects dynamic & articulation passes from real musicdiff output", () => {
    const changes = engineDiffFixtures.dynamicArticulationPass as ScoreChange[];
    const { semanticGroups, ungrouped } = clusterSemanticDiffs(changes);

    expect(semanticGroups).toHaveLength(1);
    expect(semanticGroups[0].kind).toBe("dynamic_articulation_pass");
    expect(semanticGroups[0].fromMeasure).toBe(1);
    expect(semanticGroups[0].toMeasure).toBe(3);
    expect(semanticGroups[0].changes).toHaveLength(11);
    expect(semanticGroups[0].detail).toContain("p → f");
    expect(semanticGroups[0].detail).toContain("staccato");
    expect(semanticGroups[0].detail).toContain("accent");
    expect(ungrouped).toEqual([]);
  });

  it("detects added and removed parts from real musicdiff output", () => {
    const added = clusterSemanticDiffs(engineDiffFixtures.addedPart as ScoreChange[]);
    expect(added.semanticGroups).toHaveLength(1);
    expect(added.semanticGroups[0].kind).toBe("part_added");
    expect(added.semanticGroups[0].title).toBe("Added Tenor part");

    const removed = clusterSemanticDiffs(engineDiffFixtures.removedPart as ScoreChange[]);
    expect(removed.semanticGroups).toHaveLength(1);
    expect(removed.semanticGroups[0].kind).toBe("part_removed");
    expect(removed.semanticGroups[0].title).toBe("Removed Tenor part");
  });
});

describe("semanticDiff edge cases & plain-text summary integration", () => {
  it("handles downward paired transposition and preserves ungrouped edits without loss", () => {
    const mixed: ScoreChange[] = [
      // Down a perfect 5th (-7 st) in Bar 1-2
      { measure: "1", staff: 1, partName: "Violin", beat: "1", kind: "Note", before: "G4 (half note)", after: "C4 (half note)" },
      { measure: "1", staff: 1, partName: "Violin", beat: "3", kind: "Note", before: "A4 (half note)", after: "D4 (half note)" },
      { measure: "2", staff: 1, partName: "Violin", beat: "1", kind: "Note", before: "B4 (whole note)", after: "E4 (whole note)" },
      // Unrelated single note edit in Bar 8
      { measure: "8", staff: 2, partName: "Cello", beat: "1", kind: "Note", before: "C3 (whole note)", after: "D3 (whole note)" },
    ];

    const groups = groupSemanticDiffs(mixed);
    expect(groups.some((g) => g.kind === "transposition" && g.meta?.semitones === -7)).toBe(true);
    expect(groups.some((g) => g.kind === "other" && g.fromMeasure === 8)).toBe(true);
    const totalPreserved = groups.reduce((acc, g) => acc + g.changes.length, 0);
    expect(totalPreserved).toBe(mixed.length);
  });

  it("formats plain-text diffs with a Musical Summary header plus exact bar detail", () => {
    const changes = [
      ...(engineDiffFixtures.transposition as ScoreChange[]),
      ...(engineDiffFixtures.lyricPass as ScoreChange[]).map((c) => ({
        ...c,
        measure: String(Number(c.measure) + 4),
      })),
    ];
    const ranges = groupChangesByMeasureRange(changes);
    const text = formatDiffAsText(ranges, {
      fromLabel: "Previous: Draft 1",
      toLabel: "Updated: Draft 2",
    });

    expect(text).toContain("Musical Summary:");
    expect(text).toContain("[Transposition (+2 st)]");
    expect(text).toContain("[Lyrics]");
    expect(text).toContain("Bar 1");
    expect(text).toContain("Removed: C4 (quarter note)");
    expect(text).toContain("Added:   D4 (quarter note)");
  });
});
