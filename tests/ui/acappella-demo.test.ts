import { describe, expect, it } from "vitest";
import {
  buildMergedDemo,
  DEMO_BASE_XML,
  DEMO_LIAM_CHANGES,
  DEMO_LIAM_XML,
  DEMO_MAYA_CHANGES,
  DEMO_MAYA_XML,
} from "@/lib/demo/acappellaDemo";

describe("homepage interactive a cappella diff-and-merge demo", () => {
  it("produces valid 4-part SATB 4-measure MusicXML for Base, Maya, and Liam", () => {
    for (const xml of [DEMO_BASE_XML, DEMO_MAYA_XML, DEMO_LIAM_XML]) {
      expect(xml).toContain("<score-partwise version=\"3.1\">");
      expect(xml).toContain("<part-name>Soprano</part-name>");
      expect(xml).toContain("<part-name>Alto</part-name>");
      expect(xml).toContain("<part-name>Tenor</part-name>");
      expect(xml).toContain("<part-name>Bass</part-name>");
      expect(xml.match(/<measure number="4">/g)).toHaveLength(4);
    }
  });

  it("models non-overlapping auto-merge bars (2 & 4) plus one overlapping conflict in Bar 3", () => {
    const mayaMeasures = new Set(DEMO_MAYA_CHANGES.map((c) => c.measure));
    const liamMeasures = new Set(DEMO_LIAM_CHANGES.map((c) => c.measure));

    expect(mayaMeasures).toEqual(new Set(["2", "3"]));
    expect(liamMeasures).toEqual(new Set(["3", "4"]));
  });

  it("builds merged SATB scores keeping Maya's Bar 2 and Liam's Bar 4 while switching Bar 3 by choice", () => {
    const mayaMerged = buildMergedDemo("maya");
    const liamMerged = buildMergedDemo("liam");

    expect(mayaMerged.highlightMeasures).toEqual(new Set([2, 3, 4]));
    expect(liamMerged.highlightMeasures).toEqual(new Set([2, 3, 4]));

    // Both merged results preserve Liam's Bar 4 walking Bass turnaround (G2-A2-B2-D3).
    for (const merged of [mayaMerged, liamMerged]) {
      expect(merged.musicXml).toContain("<step>D</step><octave>3</octave>");
      expect(merged.changes.some((c) => c.measure === "2" && c.partName === "Soprano")).toBe(true);
      expect(merged.changes.some((c) => c.measure === "4" && c.partName === "Bass")).toBe(true);
    }

    // Bar 3 differs according to the selected conflict resolution.
    expect(mayaMerged.musicXml).not.toBe(liamMerged.musicXml);
    expect(mayaMerged.resolutionLabel).toContain("Maya");
    expect(liamMerged.resolutionLabel).toContain("Liam");
    expect(mayaMerged.musicXml).toContain("<text>ah</text>");
    expect(liamMerged.musicXml).toContain("<text>dum</text>");
  });
});
