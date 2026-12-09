import { describe, expect, it } from "vitest";
import {
  displayBranch,
  formatBarRange,
  formatBasis,
  formatFileFormat,
  formatFileRole,
  formatLayer,
  formatPullStatus,
  formatRole,
  formatSuggestionSource,
  friendlyApiError,
  roleDescription,
} from "@/lib/ui/copy";
import {
  formatConflictsAsText,
  formatDiffAsText,
  groupChangesByMeasureRange,
} from "@/lib/ui/diffRanges";

describe("composer-first copy layer", () => {
  it("formats branch, role, status, basis, layer, and file labels without Git jargon", () => {
    expect(displayBranch("main")).toBe("Main Score");
    expect(displayBranch("brass-arrangement")).toBe("brass-arrangement");
    expect(displayBranch(null)).toBe("Removed draft");

    expect(formatRole("owner")).toBe("Owner");
    expect(formatRole("admin")).toBe("Manager");
    expect(formatRole("editor")).toBe("Collaborator");
    expect(formatRole("viewer")).toBe("Viewer");
    expect(roleDescription("editor")).toMatch(/drafts/i);

    expect(formatPullStatus("merged")).toBe("Combined");
    expect(formatPullStatus("open")).toBe("Open");
    expect(formatBasis("structural_diff")).toBe("Measure-by-measure comparison");
    expect(formatBasis("unavailable")).toBe("Comparison unavailable");
    expect(formatLayer("audio")).toBe("Playback & mixer");
    expect(formatLayer("style")).toBe("Page layout & engraving");
    expect(formatFileRole("primary")).toBe("Sheet music preview");
    expect(formatFileRole("native")).toBe("MuseScore project");
    expect(formatFileFormat("MXL")).toBe("Compressed MusicXML");
    expect(formatBarRange(4, 4)).toBe("Bar 4");
    expect(formatBarRange(4, 8)).toBe("Bars 4–8");
  });

  it("hides raw AI model IDs and internal basis tokens in suggestion labels", () => {
    const ai = formatSuggestionSource("anthropic/claude-haiku-5-5", "structural_diff");
    const rules = formatSuggestionSource("scorecontrol/rules-v1", "simple_diff");
    expect(ai).not.toContain("claude-haiku");
    expect(ai).not.toContain("structural_diff");
    expect(rules).not.toContain("rules-v1");
    expect(rules).not.toContain("simple_diff");
  });

  it("translates backend API error codes into plain musical messages", () => {
    expect(
      friendlyApiError("STALE_PARENT", "Branch main has moved.", 409, { branch: "main" }),
    ).toContain("Main Score");
    expect(
      friendlyApiError("PR_EXISTS", "Pull request #2 is already open.", 409, { number: 2 }),
    ).toBe("A merge proposal #2 is already open between these two drafts.");
    expect(friendlyApiError("NO_CHANGES", "Nothing changed since the parent commit.", 422)).not.toContain(
      "parent commit",
    );
    expect(friendlyApiError("UNAUTHENTICATED", "Refresh your token.", 401)).not.toContain("token");
    expect(friendlyApiError("UNKNOWN_CODE", undefined, 503)).not.toContain("503");
  });

  it("formats plain-text bar changes and overlaps with draft names instead of Ours/Theirs/@@", () => {
    const groups = groupChangesByMeasureRange([
      { measure: "2", staff: 1, partName: "Violin", beat: "1.0", kind: "Note", before: "C4", after: "D4" },
      { measure: "3", staff: 1, partName: "Violin", beat: "2.0", kind: "Note", before: null, after: "E4" },
    ]);
    expect(groups[0]?.label).toBe("Bars 2–3");
    expect(groups[0]?.shortLabel).toBe("Bars 2–3");

    const diffText = formatDiffAsText(groups, { fromLabel: "Previous", toLabel: "Updated" });
    expect(diffText).toContain("Bars 2–3 · Violin");
    expect(diffText).toContain("Removed: C4");
    expect(diffText).toContain("Added:   D4");
    expect(diffText).not.toContain("@@");
    expect(diffText).not.toContain("--- ");

    const conflictText = formatConflictsAsText(
      [
        {
          key: "notation:1:4",
          layer: "notation",
          location: "Staff 1, measure 4",
          staff: "1",
          measure: 4,
          description: "Both drafts changed bar 4.",
          base: "C4",
          ours: "D4",
          theirs: "E4",
          note: "Different melody notes in bar 4.",
        },
      ],
      { target: "main", source: "brass-arrangement" },
    );
    expect(conflictText).toContain("Main Score");
    expect(conflictText).toContain("brass-arrangement");
    expect(conflictText).toContain("Original:");
    expect(conflictText).not.toContain("Ours:");
    expect(conflictText).not.toContain("Theirs:");
    expect(conflictText).not.toContain("@@");
  });
});
