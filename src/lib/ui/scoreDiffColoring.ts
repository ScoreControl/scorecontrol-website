import type { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import type { ScoreChange } from "@/lib/ui/api";

export type DiffHighlightTone = "changed" | "removed" | "added" | "conflict";
export type DiffSide = "before" | "after" | "conflict";

export const ENGRAVING_COLORS: Record<DiffHighlightTone, string> = {
  added: "#15803d",
  removed: "#dc2626",
  conflict: "#b45309",
  changed: "#3E537E",
};

const SVG_NS = "http://www.w3.org/2000/svg";

export type ChangeCategory =
  | "measure"
  | "note"
  | "tie"
  | "slur"
  | "beam"
  | "glissando"
  | "modifier"
  | "lyrics"
  | "stave_modifier"
  | "expression";

export interface PitchHint {
  /** Fundamental note name A-G (uppercase) */
  step: string;
  /** Semitone alteration: -2..2 (flat = -1, sharp = +1) */
  alter: number;
  /** Scientific pitch octave (e.g. 4 for middle C) */
  octave: number;
}

export interface NoteColoringOptions {
  applyToBeams?: boolean;
  applyToFlag?: boolean;
  applyToGlissandi?: boolean;
  applyToLedgerLines?: boolean;
  applyToLyrics?: boolean;
  applyToModifiers?: boolean;
  applyToNoteheads?: boolean;
  applyToSlurs?: boolean;
  applyToStem?: boolean;
  applyToTies?: boolean;
  applyToMultiRestMeasure?: boolean;
  applyToMultiRestMeasureNumber?: boolean;
  applyToMultiRestMeasureRestBar?: boolean;
}

const ALL_NOTE_COLORING: NoteColoringOptions = {
  applyToNoteheads: true,
  applyToStem: true,
  applyToFlag: true,
  applyToBeams: true,
  applyToLedgerLines: true,
  applyToModifiers: true,
  applyToTies: true,
  applyToSlurs: true,
  applyToGlissandi: true,
  applyToLyrics: true,
  applyToMultiRestMeasure: true,
  applyToMultiRestMeasureNumber: true,
  applyToMultiRestMeasureRestBar: true,
};

/**
 * Parses a musicdiff measure string (e.g. "12", "3b") into its numeric bar number.
 */
export function parseMeasureNumber(measure: string | null | undefined): number | null {
  if (!measure) return null;
  const m = /^\s*(\d+)/.exec(measure);
  if (!m) return null;
  const n = Number.parseInt(m[1], 10);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parses a beat string from musicdiff (e.g. "1", "2.5", "4/3", "1+1/3") into a 1-based float.
 */
export function parseBeatNumber(beat: string | null | undefined): number | null {
  if (!beat) return null;
  const cleaned = beat.trim();
  if (!cleaned) return null;

  // Mixed fraction like "1+1/3" or "2 1/2"
  const mixed = /^(\d+)\s*[+\s]\s*(\d+)\s*\/\s*(\d+)$/.exec(cleaned);
  if (mixed) {
    const whole = Number.parseFloat(mixed[1]);
    const num = Number.parseFloat(mixed[2]);
    const den = Number.parseFloat(mixed[3]);
    if (den > 0) return whole + num / den;
  }

  // Simple fraction like "4/3"
  const frac = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(cleaned);
  if (frac) {
    const num = Number.parseFloat(frac[1]);
    const den = Number.parseFloat(frac[2]);
    if (den > 0) return num / den;
  }

  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? num : null;
}

/**
 * Extracts a pitch hint (e.g. "C#4", "E-4", "Bb3", "F##5") from musicdiff's before/after text.
 */
export function parsePitchHint(text: string | null | undefined): PitchHint | null {
  if (!text) return null;
  const m = /\b([A-G])(##|#|bb|b|--|-)?(\d)\b/.exec(text);
  if (!m) return null;
  const step = m[1].toUpperCase();
  const acc = m[2] ?? "";
  let alter = 0;
  if (acc === "#") alter = 1;
  else if (acc === "##") alter = 2;
  else if (acc === "b" || acc === "-") alter = -1;
  else if (acc === "bb" || acc === "--") alter = -2;
  const octave = Number.parseInt(m[3], 10);
  if (!Number.isFinite(octave)) return null;
  return { step, alter, octave };
}

/**
 * Classifies a musicdiff change `kind` into the OSMD engraving category it affects.
 */
export function classifyChangeCategory(kind: string | null | undefined): ChangeCategory {
  const k = (kind ?? "").trim().toLowerCase();
  if (k === "measure" || k === "bar") return "measure";
  if (k.includes("tie")) return "tie";
  if (k.includes("slur")) return "slur";
  if (k.includes("beam")) return "beam";
  if (k.includes("gliss") || k.includes("slide")) return "glissando";
  if (k.includes("lyric")) return "lyrics";
  if (
    k.includes("accidental") ||
    k.includes("articulation") ||
    k.includes("ornament") ||
    k.includes("fermata") ||
    k.includes("fingering") ||
    k.includes("staccato") ||
    k.includes("accent") ||
    k.includes("trill") ||
    k.includes("mordent") ||
    k.includes("turn") ||
    k.includes("arpeggio") ||
    k.includes("tremolo")
  ) {
    return "modifier";
  }
  if (
    k.includes("clef") ||
    k.includes("key") ||
    k.includes("time") ||
    k.includes("meter")
  ) {
    return "stave_modifier";
  }
  if (
    k.includes("dynamic") ||
    k.includes("wedge") ||
    k.includes("cresc") ||
    k.includes("dimin") ||
    k.includes("hairpin") ||
    k.includes("tempo") ||
    k.includes("metronome") ||
    k.includes("expression") ||
    k.includes("rehearsal") ||
    k.includes("text") ||
    k.includes("direction") ||
    k.includes("pedal") ||
    k.includes("octave")
  ) {
    return "expression";
  }
  return "note";
}

export function resolveNoteColoringOptions(kind: string | null | undefined): NoteColoringOptions {
  const cat = classifyChangeCategory(kind);
  switch (cat) {
    case "tie":
      return {
        applyToNoteheads: false,
        applyToStem: false,
        applyToFlag: false,
        applyToModifiers: false,
        applyToTies: true,
      };
    case "slur":
      return {
        applyToNoteheads: false,
        applyToStem: false,
        applyToFlag: false,
        applyToModifiers: false,
        applyToSlurs: true,
      };
    case "beam":
      return {
        applyToNoteheads: false,
        applyToStem: true,
        applyToFlag: true,
        applyToBeams: true,
        applyToModifiers: false,
      };
    case "glissando":
      return {
        applyToNoteheads: false,
        applyToStem: false,
        applyToFlag: false,
        applyToModifiers: false,
        applyToGlissandi: true,
      };
    case "lyrics":
      return {
        applyToNoteheads: false,
        applyToStem: false,
        applyToFlag: false,
        applyToModifiers: false,
        applyToLyrics: true,
      };
    case "modifier":
      return {
        applyToNoteheads: false,
        applyToStem: false,
        applyToFlag: false,
        applyToModifiers: true,
      };
    default:
      return {
        applyToNoteheads: true,
        applyToStem: true,
        applyToFlag: true,
        applyToBeams: true,
        applyToLedgerLines: true,
        applyToModifiers: true,
        applyToMultiRestMeasure: true,
        applyToMultiRestMeasureNumber: true,
        applyToMultiRestMeasureRestBar: true,
      };
  }
}

/**
 * Selects only the changes that belong on the currently viewed score side.
 * - "before" (red): removed items and old state of edited items (`before !== null`).
 * - "after" (green): added items and new state of edited items (`after !== null`).
 * - "conflict" (amber): all changes.
 */
export function selectChangesForSide(
  changes: ScoreChange[],
  side: DiffSide,
): ScoreChange[] {
  if (side === "conflict") return changes;
  return changes.filter((c) => {
    if (side === "before") return c.before !== null || c.after === null;
    return c.after !== null || c.before === null;
  });
}

/**
 * Checks whether a 1-based musicdiff beat matches an OSMD staffEntry relative timestamp
 * (fraction of a whole note from the start of the measure), supporting both simple
 * meters (e.g. 4/4, 3/4, 3/8) and compound meters (e.g. 6/8, 9/8, 12/8).
 */
export function beatMatchesEntry(
  targetBeat: number,
  relTimestampRealValue: number,
  numerator: number,
  denominator: number,
  tolerance = 0.09,
): boolean {
  const simpleBeat = 1 + relTimestampRealValue * denominator;
  if (Math.abs(simpleBeat - targetBeat) <= tolerance) return true;

  // Compound meter (6/8, 9/8, 12/8): music21 counts dotted-quarter beats (denominator / 3)
  if (denominator === 8 && numerator > 3 && numerator % 3 === 0) {
    const compoundBeat = 1 + relTimestampRealValue * (denominator / 3);
    if (Math.abs(compoundBeat - targetBeat) <= tolerance) return true;
  }

  // Quarter-note fallback (music21 sometimes reports beat in quarter-note offsets)
  if (denominator !== 4) {
    const quarterBeat = 1 + relTimestampRealValue * 4;
    if (Math.abs(quarterBeat - targetBeat) <= tolerance) return true;
  }

  return false;
}

/**
 * Determines whether a measure (for a given side) should be treated as a whole
 * added or deleted measure (turning the entire measure engraving green/red).
 */
export function isWholeMeasureAddedOrDeleted({
  measureNumber,
  side,
  sideChanges,
  allMeasureChanges,
  peerMeasureCount,
  totalAudibleEntries,
  matchedPureEntries,
}: {
  measureNumber: number;
  side: DiffSide;
  sideChanges: ScoreChange[];
  allMeasureChanges: ScoreChange[];
  peerMeasureCount?: number | null;
  totalAudibleEntries: number;
  matchedPureEntries: number;
}): boolean {
  if (side === "conflict") return false;

  // 1. Measure exists beyond the peer score's length (appended or deleted tail bar).
  if (
    typeof peerMeasureCount === "number" &&
    peerMeasureCount > 0 &&
    measureNumber > peerMeasureCount
  ) {
    return true;
  }

  // 2. Explicit Measure-level add/remove op (either kind === "Measure" or op_list wholeMeasure flag).
  const hasExplicitMeasureOp = sideChanges.some((c) => {
    if (c.wholeMeasure) return true;
    if (classifyChangeCategory(c.kind) !== "measure") return false;
    return side === "after"
      ? c.before === null && c.after !== null
      : c.after === null && c.before !== null;
  });
  if (hasExplicitMeasureOp) return true;

  // 3. Every change in this measure is purely added (on "after") or purely deleted
  //    (on "before") AND every audible note/rest entry in the measure is covered.
  if (allMeasureChanges.length === 0 || totalAudibleEntries === 0) return false;
  const allPureForSide = allMeasureChanges.every((c) =>
    side === "after"
      ? c.before === null && c.after !== null
      : c.after === null && c.before !== null,
  );
  return allPureForSide && matchedPureEntries >= totalAudibleEntries;
}

// --- OSMD runtime duck-typed helpers (avoids brittle private imports) ---

const OSMD_FUNDAMENTAL_TO_STEP: Record<number, string> = {
  0: "C",
  2: "D",
  4: "E",
  5: "F",
  7: "G",
  9: "A",
  11: "B",
};

interface OsmdPitchLike {
  FundamentalNote?: number;
  Accidental?: number;
  Octave?: number;
}

interface OsmdGraphicalNoteLike {
  sourceNote?: {
    Pitch?: OsmdPitchLike;
    isRest?: () => boolean;
  };
  setColor?: (color: string, options?: NoteColoringOptions) => void;
  getModifierSVGs?: () => Element[];
  getTieSVGs?: () => Element[];
  getSlurSVGs?: () => Element[];
  getGlissandoSVGs?: () => Element[];
}

interface OsmdVoiceEntryLike {
  notes?: OsmdGraphicalNoteLike[];
}

interface OsmdStaffEntryLike {
  relVoiceTimestamp?: { RealValue?: number };
  graphicalVoiceEntries?: OsmdVoiceEntryLike[];
  PositionAndShape?: {
    AbsolutePosition?: { x: number; y: number };
    BorderLeft?: number;
    BorderRight?: number;
  };
}

interface OsmdExpressionLike {
  PositionAndShape?: {
    AbsolutePosition?: { x: number; y: number };
    BorderLeft?: number;
    BorderRight?: number;
    BorderTop?: number;
    BorderBottom?: number;
  };
}

interface OsmdMeasureLike {
  MeasureNumber: number;
  svgGElement?: SVGGElement | null;
  stave?: {
    getX?: () => number;
    getWidth?: () => number;
    getYForLine?: (line: number) => number;
  };
  PositionAndShape?: {
    AbsolutePosition: { x: number; y: number };
    BorderLeft: number;
    BorderRight: number;
    BorderTop: number;
    BorderBottom: number;
  };
  parentSourceMeasure?: {
    ActiveTimeSignature?: { Numerator?: number; Denominator?: number };
  };
  ParentMusicSystem?: {
    Parent?: unknown;
  };
  ParentStaffLine?: {
    AbstractExpressions?: OsmdExpressionLike[];
  };
  staffEntries?: OsmdStaffEntryLike[];
}

function pitchMatchesHint(
  pitch: OsmdPitchLike | undefined,
  hint: PitchHint,
): boolean {
  if (!pitch || typeof pitch.FundamentalNote !== "number") return false;
  const step = OSMD_FUNDAMENTAL_TO_STEP[pitch.FundamentalNote];
  if (step !== hint.step) return false;
  // OSMD Pitch.Octave is shifted by -3 relative to scientific pitch notation (C4 => Octave 1 in OSMD).
  // Check both raw and +3 so we are resilient across OSMD versions.
  const oct = pitch.Octave;
  const octaveMatches =
    typeof oct === "number" && (oct === hint.octave || oct + 3 === hint.octave);
  if (!octaveMatches) return false;
  const alter = typeof pitch.Accidental === "number" ? pitch.Accidental : 0;
  return alter === hint.alter;
}

function colorSvgShape(el: Element, color: string) {
  const tag = el.tagName.toLowerCase();
  if (tag === "g") {
    el.querySelectorAll("path, line, rect, polygon, circle, ellipse, text").forEach(
      (child) => colorSvgShape(child, color),
    );
    return;
  }
  const fill = el.getAttribute("fill");
  const stroke = el.getAttribute("stroke");
  if (fill && fill !== "none" && fill !== "transparent") {
    el.setAttribute("fill", color);
  }
  if (stroke && stroke !== "none" && stroke !== "transparent") {
    el.setAttribute("stroke", color);
  }
  // SVG paths/text without explicit fill default to black; color them unless they are stroke-only.
  if (
    !fill &&
    (!stroke || stroke === "none") &&
    (tag === "path" || tag === "text" || tag === "rect" || tag === "ellipse" || tag === "circle" || tag === "polygon")
  ) {
    el.setAttribute("fill", color);
  }
}

function safeGetBBox(el: Element): DOMRect | null {
  try {
    const gfx = el as unknown as SVGGraphicsElement;
    if (typeof gfx.getBBox === "function") {
      const box = gfx.getBBox();
      if (Number.isFinite(box.x) && Number.isFinite(box.y)) return box;
    }
  } catch {
    // getBBox can throw if element is not rendered
  }
  return null;
}

function measureBounds(gm: OsmdMeasureLike): {
  x1: number;
  x2: number;
  y1: number;
  y2: number;
} | null {
  const unit = 10;
  if (
    gm.stave &&
    typeof gm.stave.getX === "function" &&
    typeof gm.stave.getWidth === "function" &&
    typeof gm.stave.getYForLine === "function"
  ) {
    const x1 = gm.stave.getX();
    const x2 = x1 + gm.stave.getWidth();
    const y1 = gm.stave.getYForLine(0);
    const y2 = gm.stave.getYForLine(4);
    if (Number.isFinite(x1) && Number.isFinite(y1) && x2 > x1 && y2 > y1) {
      return { x1, x2, y1, y2 };
    }
  }
  if (gm.PositionAndShape) {
    const pos = gm.PositionAndShape;
    const x1 = (pos.AbsolutePosition.x + pos.BorderLeft) * unit;
    const x2 = (pos.AbsolutePosition.x + pos.BorderRight) * unit;
    const y1 = (pos.AbsolutePosition.y + pos.BorderTop) * unit;
    const y2 = (pos.AbsolutePosition.y + pos.BorderBottom) * unit;
    if (Number.isFinite(x1) && Number.isFinite(y1) && x2 > x1 && y2 > y1) {
      return { x1, x2, y1, y2 };
    }
  }
  return null;
}

/**
 * Turns an entire measure engraving (staff lines, barlines, clefs, key/time sigs,
 * all notes/rests/beams/ties/slurs, and attached expressions) directly green/red.
 */
function colorWholeMeasureEngraving(
  gm: OsmdMeasureLike,
  svg: SVGElement | undefined,
  color: string,
) {
  if (gm.svgGElement) {
    colorSvgShape(gm.svgGElement, color);
  }
  for (const entry of gm.staffEntries ?? []) {
    for (const ve of entry.graphicalVoiceEntries ?? []) {
      for (const gn of ve.notes ?? []) {
        gn.setColor?.(color, ALL_NOTE_COLORING);
      }
    }
  }
  if (svg) {
    colorExpressionsInMeasure(gm, svg, color, null);
  }
}

/**
 * Colors clef / key signature / time signature shapes in the left header region of a measure.
 */
function colorStaveModifiersInMeasure(gm: OsmdMeasureLike, color: string): boolean {
  const g = gm.svgGElement;
  const bounds = measureBounds(gm);
  if (!g || !bounds) return false;

  const measureWidth = bounds.x2 - bounds.x1;
  // Find x coordinate of the first note in this measure to bound the stave-modifier header zone.
  let firstNoteX = bounds.x1 + measureWidth * 0.45;
  const firstNoteEl = g.querySelector(".vf-note, .vf-notehead");
  if (firstNoteEl) {
    const nb = safeGetBBox(firstNoteEl);
    if (nb && nb.x > bounds.x1) {
      firstNoteX = Math.min(firstNoteX, nb.x - 1);
    }
  }

  let colored = false;
  for (const child of Array.from(g.children)) {
    if (
      child.classList.contains("vf-note") ||
      child.classList.contains("vf-notehead") ||
      child.classList.contains("vf-measure-repeat")
    ) {
      continue;
    }
    const box = safeGetBBox(child);
    if (!box) continue;
    // Skip full-width horizontal staff lines and thin outer barlines.
    const isStaffLine = box.width >= measureWidth * 0.75 && box.height <= 4;
    const isEdgeBarline =
      box.width <= 4 &&
      (Math.abs(box.x - bounds.x1) <= 4 || Math.abs(box.x + box.width - bounds.x2) <= 4);
    if (isStaffLine || isEdgeBarline) continue;

    if (box.x >= bounds.x1 - 4 && box.x < firstNoteX) {
      colorSvgShape(child, color);
      colored = true;
    }
  }
  return colored;
}

/**
 * Colors measure-level expressions (dynamics, hairpins/wedges, tempo, words, rehearsal marks)
 * belonging to a measure by matching OSMD's `AbstractExpressions` bounding boxes against
 * non-measure SVG elements on the same page.
 */
function colorExpressionsInMeasure(
  gm: OsmdMeasureLike,
  svg: SVGElement,
  color: string,
  targetBeatX: number | null,
  expressionText?: string | null,
): boolean {
  const bounds = measureBounds(gm);
  if (!bounds) return false;

  const normalizedExpr = expressionText?.trim().toLowerCase() || "";
  if (normalizedExpr) {
    let textMatched = false;
    const textEls = svg.querySelectorAll("text");
    for (const el of Array.from(textEls)) {
      if (
        el.closest(".vf-measure") ||
        el.getAttribute("data-sc-overlay") === "true" ||
        el.getAttribute("data-sc-diff-accent") === "true" ||
        el.getAttribute("data-sc-playhead") === "true"
      ) {
        continue;
      }
      const txt = (el.textContent ?? "").trim().toLowerCase();
      if (!txt || (txt !== normalizedExpr && !txt.includes(normalizedExpr))) {
        continue;
      }
      const box = safeGetBBox(el);
      if (!box) continue;
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      if (
        cx >= bounds.x1 - 16 &&
        cx <= bounds.x2 + 16 &&
        cy >= bounds.y1 - 65 &&
        cy <= bounds.y2 + 65
      ) {
        colorSvgShape(el, color);
        textMatched = true;
      }
    }
    if (textMatched) return true;
  }

  const unit = 10;
  const expressions = gm.ParentStaffLine?.AbstractExpressions ?? [];
  const candidateBoxes: Array<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    cx: number;
  }> = [];

  for (const expr of expressions) {
    const ps = expr.PositionAndShape;
    if (!ps?.AbsolutePosition) continue;
    const ex1 = (ps.AbsolutePosition.x + (ps.BorderLeft ?? 0)) * unit;
    const ex2 = (ps.AbsolutePosition.x + (ps.BorderRight ?? 0)) * unit;
    const ey1 = (ps.AbsolutePosition.y + (ps.BorderTop ?? 0)) * unit;
    const ey2 = (ps.AbsolutePosition.y + (ps.BorderBottom ?? 0)) * unit;
    if (!Number.isFinite(ex1) || !Number.isFinite(ey1)) continue;
    // Expression overlaps this measure horizontally.
    if (ex2 >= bounds.x1 - 8 && ex1 <= bounds.x2 + 8) {
      candidateBoxes.push({
        x1: Math.min(ex1, ex2) - 4,
        y1: Math.min(ey1, ey2) - 4,
        x2: Math.max(ex1, ex2) + 4,
        y2: Math.max(ey1, ey2) + 4,
        cx: (ex1 + ex2) / 2,
      });
    }
  }

  if (candidateBoxes.length === 0) return false;

  // If we have a specific beat X coordinate, prioritize the expression closest to it.
  const boxesToColor =
    targetBeatX !== null && candidateBoxes.length > 1
      ? [
          candidateBoxes.reduce((best, cur) =>
            Math.abs(cur.cx - targetBeatX) < Math.abs(best.cx - targetBeatX)
              ? cur
              : best,
          ),
        ]
      : candidateBoxes;

  let colored = false;
  const candidates = svg.querySelectorAll("text, path, line, polygon");
  for (const el of Array.from(candidates)) {
    // Never touch elements inside a vf-measure group (those are staff lines/notes) or our own overlays.
    if (
      el.closest(".vf-measure") ||
      el.getAttribute("data-sc-overlay") === "true" ||
      el.getAttribute("data-sc-diff-accent") === "true" ||
      el.getAttribute("data-sc-playhead") === "true"
    ) {
      continue;
    }
    const box = safeGetBBox(el);
    if (!box || (box.width === 0 && box.height === 0)) continue;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    for (const eb of boxesToColor) {
      if (cx >= eb.x1 && cx <= eb.x2 && cy >= eb.y1 && cy <= eb.y2) {
        colorSvgShape(el, color);
        colored = true;
        break;
      }
    }
  }
  return colored;
}

/**
 * Draws a subtle 2.5px colored accent bar just above a measure's top staff line
 * when a measure-level change could not be uniquely matched to an SVG shape.
 */
function addSubtleMeasureAccent(
  svg: SVGElement,
  bounds: { x1: number; x2: number; y1: number; y2: number },
  color: string,
  tooltip: string,
) {
  const bar = document.createElementNS(SVG_NS, "line");
  bar.setAttribute("data-sc-diff-accent", "true");
  bar.setAttribute("x1", (bounds.x1 + 2).toFixed(1));
  bar.setAttribute("x2", (bounds.x2 - 2).toFixed(1));
  bar.setAttribute("y1", Math.max(2, bounds.y1 - 7).toFixed(1));
  bar.setAttribute("y2", Math.max(2, bounds.y1 - 7).toFixed(1));
  bar.setAttribute("stroke", color);
  bar.setAttribute("stroke-width", "2.5");
  bar.setAttribute("stroke-linecap", "round");
  bar.style.pointerEvents = "none";
  const title = document.createElementNS(SVG_NS, "title");
  title.textContent = tooltip;
  bar.appendChild(title);
  svg.appendChild(bar);
}

/**
 * Applies granular per-engraving diff coloring (and whole-measure coloring for
 * added/deleted measures) directly to OSMD's rendered SVG.
 *
 * Returns the set of measure numbers that were handled via granular or whole-measure
 * engraving coloring (so callers can skip legacy highlight boxes on those measures).
 */
export function applyGranularDiffColoring({
  osmd,
  container,
  changes,
  side,
  tone,
  peerMeasureCount,
}: {
  osmd: OpenSheetMusicDisplay;
  container: HTMLElement;
  changes: ScoreChange[];
  side: DiffSide;
  tone: DiffHighlightTone;
  peerMeasureCount?: number | null;
}): Set<number> {
  const coloredMeasures = new Set<number>();
  const svgs = Array.from(container.querySelectorAll("svg"));
  for (const svg of svgs) {
    svg
      .querySelectorAll("[data-sc-diff-accent='true']")
      .forEach((el) => el.remove());
  }

  const graphic = osmd.GraphicSheet;
  if (!graphic?.MeasureList?.length || !svgs.length) return coloredMeasures;

  const color = ENGRAVING_COLORS[tone];
  const pages = graphic.MusicPages ?? [];
  const sideChanges = selectChangesForSide(changes, side);

  // Index all changes and side-filtered changes by measure number.
  const allByMeasure = new Map<number, ScoreChange[]>();
  const sideByMeasure = new Map<number, ScoreChange[]>();

  for (const c of changes) {
    const mNum = parseMeasureNumber(c.measure);
    if (mNum === null) continue;
    const list = allByMeasure.get(mNum) ?? [];
    list.push(c);
    allByMeasure.set(mNum, list);
  }
  for (const c of sideChanges) {
    const mNum = parseMeasureNumber(c.measure);
    if (mNum === null) continue;
    const list = sideByMeasure.get(mNum) ?? [];
    list.push(c);
    sideByMeasure.set(mNum, list);
  }

  for (const measureRow of graphic.MeasureList) {
    if (!measureRow?.length) continue;

    for (let staffIdx = 0; staffIdx < measureRow.length; staffIdx++) {
      const gm = measureRow[staffIdx] as unknown as OsmdMeasureLike | undefined;
      if (!gm || !gm.ParentMusicSystem) continue;

      const mNum = gm.MeasureNumber;
      const page = gm.ParentMusicSystem.Parent;
      const pageIdx = page ? Math.max(0, pages.indexOf(page as never)) : 0;
      const svg = svgs[pageIdx];

      const rowAllChanges = (allByMeasure.get(mNum) ?? []).filter(
        (c) => c.staff === null || c.staff === 0 || c.staff - 1 === staffIdx,
      );
      const rowSideChanges = (sideByMeasure.get(mNum) ?? []).filter(
        (c) => c.staff === null || c.staff === 0 || c.staff - 1 === staffIdx,
      );

      const isTailAddedOrDeleted =
        typeof peerMeasureCount === "number" &&
        peerMeasureCount > 0 &&
        mNum > peerMeasureCount &&
        side !== "conflict";

      if (rowSideChanges.length === 0 && !isTailAddedOrDeleted) {
        continue;
      }

      const ts = gm.parentSourceMeasure?.ActiveTimeSignature;
      const numerator = ts?.Numerator ?? 4;
      const denominator = ts?.Denominator ?? 4;
      const entries = gm.staffEntries ?? [];

      // Count how many audible/visible staffEntries are covered by pure add/remove changes.
      const pureEntriesMatched = new Set<number>();
      for (const c of rowSideChanges) {
        const isPure =
          side === "after"
            ? c.before === null && c.after !== null
            : c.after === null && c.before !== null;
        if (!isPure) continue;
        const beat = parseBeatNumber(c.beat);
        if (beat === null) continue;
        entries.forEach((entry, eIdx) => {
          const rel = entry.relVoiceTimestamp?.RealValue;
          if (
            typeof rel === "number" &&
            beatMatchesEntry(beat, rel, numerator, denominator)
          ) {
            pureEntriesMatched.add(eIdx);
          }
        });
      }

      // 1. Whole added or deleted measure -> color the entire measure engraving directly.
      if (
        isWholeMeasureAddedOrDeleted({
          measureNumber: mNum,
          side,
          sideChanges: rowSideChanges,
          allMeasureChanges: rowAllChanges,
          peerMeasureCount,
          totalAudibleEntries: entries.length,
          matchedPureEntries: pureEntriesMatched.size,
        })
      ) {
        colorWholeMeasureEngraving(gm, svg, color);
        coloredMeasures.add(mNum);
        continue;
      }

      // 2. Granular per-engraving coloring for edited measures.
      const unmatchedLabels: string[] = [];

      for (const change of rowSideChanges) {
        const cat = classifyChangeCategory(change.kind);
        const beat = parseBeatNumber(change.beat);
        const sideText =
          side === "before"
            ? change.before
            : side === "after"
              ? change.after
              : (change.after ?? change.before);

        if (cat === "stave_modifier") {
          const ok = colorStaveModifiersInMeasure(gm, color);
          if (ok) {
            coloredMeasures.add(mNum);
          } else {
            unmatchedLabels.push(`${change.kind}${sideText ? `: ${sideText}` : ""}`);
          }
          continue;
        }

        if (cat === "expression") {
          let targetBeatX: number | null = null;
          if (beat !== null) {
            const matchedEntry = entries.find((e) => {
              const rel = e.relVoiceTimestamp?.RealValue;
              return (
                typeof rel === "number" &&
                beatMatchesEntry(beat, rel, numerator, denominator)
              );
            });
            const absX = matchedEntry?.PositionAndShape?.AbsolutePosition?.x;
            if (typeof absX === "number") targetBeatX = absX * 10;
          }
          const exprText =
            side === "before"
              ? change.expressionBefore
              : side === "after"
                ? change.expressionAfter
                : (change.expressionAfter ?? change.expressionBefore);
          const ok = svg
            ? colorExpressionsInMeasure(gm, svg, color, targetBeatX, exprText)
            : false;
          if (ok) {
            coloredMeasures.add(mNum);
          } else {
            unmatchedLabels.push(`${change.kind}${sideText ? `: ${sideText}` : ""}`);
          }
          continue;
        }

        // Note / rest / chord / tie / slur / beam / glissando / articulation / accidental / lyrics
        const matchedEntries =
          beat !== null
            ? entries.filter((e) => {
                const rel = e.relVoiceTimestamp?.RealValue;
                return (
                  typeof rel === "number" &&
                  beatMatchesEntry(beat, rel, numerator, denominator)
                );
              })
            : entries;

        if (matchedEntries.length === 0) {
          unmatchedLabels.push(`${change.kind}${sideText ? `: ${sideText}` : ""}`);
          continue;
        }

        const pitchHint = parsePitchHint(sideText);
        const noteIndexHint =
          side === "before"
            ? change.noteIndexBefore
            : side === "after"
              ? change.noteIndexAfter
              : (change.noteIndexAfter ?? change.noteIndexBefore);
        const opts = resolveNoteColoringOptions(change.kind);
        let didColorNote = false;

        for (const entry of matchedEntries) {
          for (const ve of entry.graphicalVoiceEntries ?? []) {
            const notes = ve.notes ?? [];
            if (notes.length === 0) continue;

            // If this is a chord, prefer exact op_list noteIndex when available, else pitch hint.
            let targetNotes = notes;
            if (notes.length > 1) {
              if (
                typeof noteIndexHint === "number" &&
                noteIndexHint >= 0 &&
                noteIndexHint < notes.length
              ) {
                targetNotes = [notes[noteIndexHint]];
              } else if (pitchHint) {
                const pitchMatched = notes.filter((n) =>
                  pitchMatchesHint(n.sourceNote?.Pitch, pitchHint),
                );
                if (pitchMatched.length > 0) {
                  targetNotes = pitchMatched;
                }
              }
            }

            for (const gn of targetNotes) {
              if (typeof gn.setColor !== "function") continue;
              gn.setColor(color, opts);
              // If a modifier/tie/slur/glissando had no dedicated SVG shapes, fall back to
              // coloring the notehead + stem so the change is still clearly visible.
              if (
                cat === "modifier" &&
                (!gn.getModifierSVGs || gn.getModifierSVGs().length === 0)
              ) {
                gn.setColor(color, {
                  applyToNoteheads: true,
                  applyToStem: true,
                  applyToModifiers: true,
                });
              } else if (
                cat === "tie" &&
                (!gn.getTieSVGs || gn.getTieSVGs().length === 0)
              ) {
                gn.setColor(color, { applyToNoteheads: true, applyToTies: true });
              } else if (
                cat === "slur" &&
                (!gn.getSlurSVGs || gn.getSlurSVGs().length === 0)
              ) {
                gn.setColor(color, { applyToNoteheads: true, applyToSlurs: true });
              }
              didColorNote = true;
            }
          }
        }

        if (didColorNote) {
          coloredMeasures.add(mNum);
        } else {
          unmatchedLabels.push(`${change.kind}${sideText ? `: ${sideText}` : ""}`);
        }
      }

      // 3. Subtle top accent bar for any unmatched expression/metadata change so nothing is missed.
      if (unmatchedLabels.length > 0 && svg) {
        const bounds = measureBounds(gm);
        if (bounds) {
          addSubtleMeasureAccent(svg, bounds, color, unmatchedLabels.join(" · "));
          coloredMeasures.add(mNum);
        }
      }
    }
  }

  return coloredMeasures;
}
