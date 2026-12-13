import type { ScoreChange } from "@/lib/ui/api";

export type DemoResolution = "maya" | "liam";

type NoteSpec = {
  step: "C" | "D" | "E" | "F" | "G" | "A" | "B";
  octave: number;
  duration: number; // in divisions (divisions = 2 -> 2 = quarter, 4 = half, 8 = whole, 1 = eighth)
  type: "eighth" | "quarter" | "half" | "whole";
  lyric?: string;
};

type PartMeasures = [NoteSpec[], NoteSpec[], NoteSpec[], NoteSpec[]];

type ScoreParts = {
  soprano: PartMeasures;
  alto: PartMeasures;
  tenor: PartMeasures;
  bass: PartMeasures;
};

function renderNote(n: NoteSpec): string {
  const lyricXml = n.lyric
    ? `\n        <lyric number="1"><syllabic>single</syllabic><text>${n.lyric}</text></lyric>`
    : "";
  return `      <note>
        <pitch><step>${n.step}</step><octave>${n.octave}</octave></pitch>
        <duration>${n.duration}</duration>
        <type>${n.type}</type>${lyricXml}
      </note>`;
}

function renderPart(
  id: string,
  clefSign: "G" | "F",
  clefLine: number,
  measures: PartMeasures,
  includeTempo: boolean,
): string {
  const measureXml = measures
    .map((notes, idx) => {
      const mNum = idx + 1;
      const attrs =
        mNum === 1
          ? `      <attributes>
        <divisions>2</divisions>
        <key><fifths>0</fifths></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>${clefSign}</sign><line>${clefLine}</line></clef>
      </attributes>\n`
          : "";
      const tempo =
        mNum === 1 && includeTempo
          ? `      <direction placement="above">
        <direction-type>
          <metronome><beat-unit>quarter</beat-unit><per-minute>96</per-minute></metronome>
        </direction-type>
        <sound tempo="96"/>
      </direction>\n`
          : "";
      return `    <measure number="${mNum}">\n${attrs}${tempo}${notes.map(renderNote).join("\n")}\n    </measure>`;
    })
    .join("\n");
  return `  <part id="${id}">\n${measureXml}\n  </part>`;
}

function buildMusicXml(title: string, parts: ScoreParts): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">
  <work>
    <work-title>${title}</work-title>
  </work>
  <part-list>
    <score-part id="P1"><part-name>Soprano</part-name></score-part>
    <score-part id="P2"><part-name>Alto</part-name></score-part>
    <score-part id="P3"><part-name>Tenor</part-name></score-part>
    <score-part id="P4"><part-name>Bass</part-name></score-part>
  </part-list>
${renderPart("P1", "G", 2, parts.soprano, true)}
${renderPart("P2", "G", 2, parts.alto, false)}
${renderPart("P3", "F", 4, parts.tenor, false)}
${renderPart("P4", "F", 4, parts.bass, false)}
</score-partwise>`;
}

const q = (
  step: NoteSpec["step"],
  octave: number,
  lyric?: string,
): NoteSpec => ({ step, octave, duration: 2, type: "quarter", lyric });
const h = (
  step: NoteSpec["step"],
  octave: number,
  lyric?: string,
): NoteSpec => ({ step, octave, duration: 4, type: "half", lyric });
const w = (
  step: NoteSpec["step"],
  octave: number,
  lyric?: string,
): NoteSpec => ({ step, octave, duration: 8, type: "whole", lyric });

const BASE_PARTS: ScoreParts = {
  soprano: [
    [q("E", 5, "Hold"), q("G", 5, "the"), q("E", 5, "mid-"), q("C", 5, "night")],
    [q("C", 5, "close"), q("D", 5, "to"), h("C", 5, "me")],
    [q("A", 4, "ooh"), q("A", 4), q("G", 4), q("F", 4)],
    [h("G", 4, "home"), h("G", 4)],
  ],
  alto: [
    [h("C", 5, "Ooh"), h("G", 4)],
    [h("A", 4, "ooh"), h("A", 4)],
    [h("F", 4, "ooh"), h("E", 4)],
    [h("D", 4, "home"), h("D", 4)],
  ],
  tenor: [
    [h("G", 3, "Ooh"), h("E", 3)],
    [h("E", 3, "ooh"), h("E", 3)],
    [h("C", 4, "ooh"), h("C", 4)],
    [h("B", 3, "home"), h("B", 3)],
  ],
  bass: [
    [w("C", 3, "Ooh")],
    [w("A", 2, "ooh")],
    [w("F", 2, "ooh")],
    [h("G", 2, "home"), h("G", 2)],
  ],
};

// Maya's draft:
// - Bar 2 (non-overlapping -> auto-merges): lifts Soprano melody up a 3rd into a bright descant.
// - Bar 3 (CONFLICT): bright Fadd9 suspended voicing in Soprano + Tenor.
const MAYA_BAR2_SOPRANO: NoteSpec[] = [
  q("E", 5, "close"),
  q("G", 5, "to"),
  h("E", 5, "me"),
];

const MAYA_BAR3: {
  soprano: NoteSpec[];
  alto: NoteSpec[];
  tenor: NoteSpec[];
  bass: NoteSpec[];
} = {
  soprano: [q("G", 4, "ah"), q("A", 4), q("C", 5), q("A", 4)],
  alto: [h("E", 4, "ah"), h("F", 4)],
  tenor: [h("C", 4, "ah"), h("G", 3)],
  bass: [w("F", 2, "ah")],
};

// Liam's draft:
// - Bar 3 (CONFLICT): warm Dm7/F rhythmic pickup in Tenor + Bass.
// - Bar 4 (non-overlapping -> auto-merges): walking quarter-note Bass turnaround into the cadence.
const LIAM_BAR3: {
  soprano: NoteSpec[];
  alto: NoteSpec[];
  tenor: NoteSpec[];
  bass: NoteSpec[];
} = {
  soprano: [q("A", 4, "ooh"), q("F", 4), q("G", 4), q("A", 4)],
  alto: [h("F", 4, "ooh"), h("D", 4)],
  tenor: [q("D", 4, "ooh"), q("C", 4), q("A", 3), q("C", 4)],
  bass: [q("F", 2, "dum"), q("F", 2, "dum"), q("G", 2, "da"), q("A", 2, "da")],
};

const LIAM_BAR4_BASS: NoteSpec[] = [
  q("G", 2, "home"),
  q("A", 2),
  q("B", 2),
  q("D", 3),
];

export const DEMO_BASE_XML = buildMusicXml(
  "Midnight Harmony — Main Score",
  BASE_PARTS,
);

export const DEMO_MAYA_XML = buildMusicXml(
  "Midnight Harmony — Maya's Draft (soprano-lift)",
  {
    soprano: [
      BASE_PARTS.soprano[0],
      MAYA_BAR2_SOPRANO,
      MAYA_BAR3.soprano,
      BASE_PARTS.soprano[3],
    ],
    alto: [
      BASE_PARTS.alto[0],
      BASE_PARTS.alto[1],
      MAYA_BAR3.alto,
      BASE_PARTS.alto[3],
    ],
    tenor: [
      BASE_PARTS.tenor[0],
      BASE_PARTS.tenor[1],
      MAYA_BAR3.tenor,
      BASE_PARTS.tenor[3],
    ],
    bass: [
      BASE_PARTS.bass[0],
      BASE_PARTS.bass[1],
      MAYA_BAR3.bass,
      BASE_PARTS.bass[3],
    ],
  },
);

export const DEMO_LIAM_XML = buildMusicXml(
  "Midnight Harmony — Liam's Draft (bass-groove)",
  {
    soprano: [
      BASE_PARTS.soprano[0],
      BASE_PARTS.soprano[1],
      LIAM_BAR3.soprano,
      BASE_PARTS.soprano[3],
    ],
    alto: [
      BASE_PARTS.alto[0],
      BASE_PARTS.alto[1],
      LIAM_BAR3.alto,
      BASE_PARTS.alto[3],
    ],
    tenor: [
      BASE_PARTS.tenor[0],
      BASE_PARTS.tenor[1],
      LIAM_BAR3.tenor,
      BASE_PARTS.tenor[3],
    ],
    bass: [
      BASE_PARTS.bass[0],
      BASE_PARTS.bass[1],
      LIAM_BAR3.bass,
      LIAM_BAR4_BASS,
    ],
  },
);

export const DEMO_MAYA_CHANGES: ScoreChange[] = [
  {
    measure: "2",
    staff: 1,
    beat: "1",
    kind: "pitch changed",
    before: "C5–D5–C5",
    after: "E5–G5–E5 (soaring soprano descant)",
    partName: "Soprano",
  },
  {
    measure: "3",
    staff: 1,
    beat: "1",
    kind: "re-voiced",
    before: "A4–A4–G4–F4",
    after: "G4–A4–C5–A4 (Fadd9 lift)",
    partName: "Soprano",
  },
  {
    measure: "3",
    staff: 2,
    beat: "1",
    kind: "pitch changed",
    before: "F4–E4",
    after: "E4–F4",
    partName: "Alto",
  },
  {
    measure: "3",
    staff: 3,
    beat: "3",
    kind: "pitch changed",
    before: "C4",
    after: "G3",
    partName: "Tenor",
  },
];

export const DEMO_LIAM_CHANGES: ScoreChange[] = [
  {
    measure: "3",
    staff: 3,
    beat: "1",
    kind: "re-voiced",
    before: "C4–C4",
    after: "D4–C4–A3–C4 (Dm7/F pickup)",
    partName: "Tenor",
  },
  {
    measure: "3",
    staff: 4,
    beat: "1",
    kind: "rhythm & pitch",
    before: "F2 (whole)",
    after: "F2–F2–G2–A2 (quarter groove)",
    partName: "Bass",
  },
  {
    measure: "4",
    staff: 4,
    beat: "1",
    kind: "added walking bass",
    before: "G2–G2 (half notes)",
    after: "G2–A2–B2–D3 (walking turnaround)",
    partName: "Bass",
  },
];

export function buildMergedDemo(choice: DemoResolution): {
  musicXml: string;
  changes: ScoreChange[];
  highlightMeasures: Set<number>;
  resolutionLabel: string;
} {
  const bar3 = choice === "maya" ? MAYA_BAR3 : LIAM_BAR3;
  const musicXml = buildMusicXml(
    `Midnight Harmony — Merged (${choice === "maya" ? "Maya's Bar 3" : "Liam's Bar 3"})`,
    {
      soprano: [
        BASE_PARTS.soprano[0],
        MAYA_BAR2_SOPRANO,
        bar3.soprano,
        BASE_PARTS.soprano[3],
      ],
      alto: [
        BASE_PARTS.alto[0],
        BASE_PARTS.alto[1],
        bar3.alto,
        BASE_PARTS.alto[3],
      ],
      tenor: [
        BASE_PARTS.tenor[0],
        BASE_PARTS.tenor[1],
        bar3.tenor,
        BASE_PARTS.tenor[3],
      ],
      bass: [
        BASE_PARTS.bass[0],
        BASE_PARTS.bass[1],
        bar3.bass,
        LIAM_BAR4_BASS,
      ],
    },
  );

  const bar3Changes =
    choice === "maya"
      ? DEMO_MAYA_CHANGES.filter((c) => c.measure === "3")
      : DEMO_LIAM_CHANGES.filter((c) => c.measure === "3");

  const changes: ScoreChange[] = [
    ...DEMO_MAYA_CHANGES.filter((c) => c.measure === "2"),
    ...bar3Changes,
    ...DEMO_LIAM_CHANGES.filter((c) => c.measure === "4"),
  ];

  return {
    musicXml,
    changes,
    highlightMeasures: new Set([2, 3, 4]),
    resolutionLabel:
      choice === "maya"
        ? "Maya's Bar 3 (Fadd9 suspended lift)"
        : "Liam's Bar 3 (Dm7/F rhythmic pickup)",
  };
}
