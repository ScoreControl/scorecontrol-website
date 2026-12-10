import { describe, expect, it } from "vitest";
import type { ScoreChange } from "@/lib/ui/api";
import {
  beatMatchesEntry,
  classifyChangeCategory,
  isWholeMeasureAddedOrDeleted,
  parseBeatNumber,
  parseMeasureNumber,
  parsePitchHint,
  resolveNoteColoringOptions,
  selectChangesForSide,
} from "@/lib/ui/scoreDiffColoring";

function makeChange(partial: Partial<ScoreChange>): ScoreChange {
  return {
    measure: "1",
    staff: 1,
    partName: null,
    beat: "1",
    kind: "Note",
    before: null,
    after: null,
    ...partial,
  };
}

describe("scoreDiffColoring helpers", () => {
  it("parses measure and beat strings including decimals and fractions", () => {
    expect(parseMeasureNumber("12")).toBe(12);
    expect(parseMeasureNumber("3b")).toBe(3);
    expect(parseMeasureNumber(null)).toBeNull();

    expect(parseBeatNumber("1")).toBe(1);
    expect(parseBeatNumber("2.5")).toBe(2.5);
    expect(parseBeatNumber("4/3")).toBeCloseTo(1.3333, 3);
    expect(parseBeatNumber("1+1/3")).toBeCloseTo(1.3333, 3);
    expect(parseBeatNumber("")).toBeNull();
  });

  it("parses music21 and standard pitch hints", () => {
    expect(parsePitchHint("C#4 quarter")).toEqual({
      step: "C",
      alter: 1,
      octave: 4,
    });
    expect(parsePitchHint("E-4 eighth")).toEqual({
      step: "E",
      alter: -1,
      octave: 4,
    });
    expect(parsePitchHint("Bb3 half")).toEqual({
      step: "B",
      alter: -1,
      octave: 3,
    });
    expect(parsePitchHint("F##5")).toEqual({
      step: "F",
      alter: 2,
      octave: 5,
    });
    expect(parsePitchHint("Rest quarter")).toBeNull();
  });

  it("classifies engraving change categories accurately", () => {
    expect(classifyChangeCategory("Measure")).toBe("measure");
    expect(classifyChangeCategory("Note")).toBe("note");
    expect(classifyChangeCategory("Tie")).toBe("tie");
    expect(classifyChangeCategory("Slur")).toBe("slur");
    expect(classifyChangeCategory("Beam")).toBe("beam");
    expect(classifyChangeCategory("Glissando")).toBe("glissando");
    expect(classifyChangeCategory("Articulation")).toBe("modifier");
    expect(classifyChangeCategory("Accidental")).toBe("modifier");
    expect(classifyChangeCategory("Clef")).toBe("stave_modifier");
    expect(classifyChangeCategory("KeySignature")).toBe("stave_modifier");
    expect(classifyChangeCategory("TimeSignature")).toBe("stave_modifier");
    expect(classifyChangeCategory("Dynamic")).toBe("expression");
    expect(classifyChangeCategory("Crescendo")).toBe("expression");
    expect(classifyChangeCategory("Wedge")).toBe("expression");
    expect(classifyChangeCategory("TempoIndication")).toBe("expression");
  });

  it("returns targeted ColoringOptions for ties, slurs, beams, and notes", () => {
    const tieOpts = resolveNoteColoringOptions("Tie");
    expect(tieOpts.applyToTies).toBe(true);
    expect(tieOpts.applyToNoteheads).toBe(false);

    const slurOpts = resolveNoteColoringOptions("Slur");
    expect(slurOpts.applyToSlurs).toBe(true);
    expect(slurOpts.applyToNoteheads).toBe(false);

    const noteOpts = resolveNoteColoringOptions("Note");
    expect(noteOpts.applyToNoteheads).toBe(true);
    expect(noteOpts.applyToStem).toBe(true);
    expect(noteOpts.applyToBeams).toBe(true);
    expect(noteOpts.applyToModifiers).toBe(true);
  });

  it("filters changes appropriately for before, after, and conflict sides", () => {
    const added = makeChange({ after: "E4 quarter" });
    const removed = makeChange({ before: "C4 quarter" });
    const edited = makeChange({ before: "C4 quarter", after: "D4 quarter" });

    expect(selectChangesForSide([added, removed, edited], "before")).toEqual([
      removed,
      edited,
    ]);
    expect(selectChangesForSide([added, removed, edited], "after")).toEqual([
      added,
      edited,
    ]);
    expect(selectChangesForSide([added, removed, edited], "conflict")).toHaveLength(
      3,
    );
  });

  it("matches beats in simple and compound meters", () => {
    // 4/4: beat 2.5 is 1.5 quarter notes = 3/8 of a whole note
    expect(beatMatchesEntry(2.5, 0.375, 4, 4)).toBe(true);
    expect(beatMatchesEntry(3.0, 0.375, 4, 4)).toBe(false);

    // 6/8: dotted-quarter beat 2 starts at 3/8 of a whole note (0.375)
    expect(beatMatchesEntry(2, 0.375, 6, 8)).toBe(true);
    // 6/8: eighth-note beat 4 also starts at 0.375
    expect(beatMatchesEntry(4, 0.375, 6, 8)).toBe(true);
  });

  it("detects whole added/deleted measures without misclassifying partial edits", () => {
    const added1 = makeChange({ measure: "5", beat: "1", after: "C4 quarter" });
    const added2 = makeChange({ measure: "5", beat: "2", after: "D4 quarter" });
    const edited = makeChange({
      measure: "5",
      beat: "1",
      before: "C4 quarter",
      after: "E4 quarter",
    });

    // Tail measure past peerMeasureCount
    expect(
      isWholeMeasureAddedOrDeleted({
        measureNumber: 17,
        side: "after",
        sideChanges: [],
        allMeasureChanges: [],
        peerMeasureCount: 16,
        totalAudibleEntries: 4,
        matchedPureEntries: 0,
      }),
    ).toBe(true);

    // Explicit Measure op
    expect(
      isWholeMeasureAddedOrDeleted({
        measureNumber: 5,
        side: "before",
        sideChanges: [makeChange({ kind: "Measure", before: "m.5" })],
        allMeasureChanges: [makeChange({ kind: "Measure", before: "m.5" })],
        totalAudibleEntries: 4,
        matchedPureEntries: 0,
      }),
    ).toBe(true);

    // All entries purely added on "after"
    expect(
      isWholeMeasureAddedOrDeleted({
        measureNumber: 5,
        side: "after",
        sideChanges: [added1, added2],
        allMeasureChanges: [added1, added2],
        totalAudibleEntries: 2,
        matchedPureEntries: 2,
      }),
    ).toBe(true);

    // Partial addition (only 2 of 4 entries added) -> per-engraving, NOT whole measure
    expect(
      isWholeMeasureAddedOrDeleted({
        measureNumber: 5,
        side: "after",
        sideChanges: [added1, added2],
        allMeasureChanges: [added1, added2],
        totalAudibleEntries: 4,
        matchedPureEntries: 2,
      }),
    ).toBe(false);

    // Authoritative op_list wholeMeasure flag
    expect(
      isWholeMeasureAddedOrDeleted({
        measureNumber: 5,
        side: "after",
        sideChanges: [makeChange({ wholeMeasure: true, after: "C4 quarter" })],
        allMeasureChanges: [makeChange({ wholeMeasure: true, after: "C4 quarter" })],
        totalAudibleEntries: 4,
        matchedPureEntries: 1,
      }),
    ).toBe(true);

    // Edited measure -> per-engraving, NOT whole measure
    expect(
      isWholeMeasureAddedOrDeleted({
        measureNumber: 5,
        side: "after",
        sideChanges: [edited],
        allMeasureChanges: [edited],
        totalAudibleEntries: 1,
        matchedPureEntries: 0,
      }),
    ).toBe(false);
  });
});
