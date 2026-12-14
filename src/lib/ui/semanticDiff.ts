import type { ScoreChange } from "./api";

export type SemanticGroupKind =
  | "transposition"
  | "chord_revoicing"
  | "lyric_pass"
  | "dynamic_articulation_pass"
  | "part_added"
  | "part_removed"
  | "other";

export type SemanticDiffGroup = {
  id: string;
  kind: SemanticGroupKind;
  badge: string;
  title: string;
  detail?: string;
  fromMeasure: number | null;
  toMeasure: number | null;
  parts: string[];
  changes: ScoreChange[];
  meta?: {
    semitones?: number;
    noteCount?: number;
    beat?: string | null;
    lyricAction?: "added" | "edited" | "removed" | "mixed";
  };
};

const STEP_SEMITONES: Record<string, number> = {
  C: 0,
  D: 2,
  E: 4,
  F: 5,
  G: 7,
  A: 9,
  B: 11,
};

const INTERVAL_NAMES: Record<number, string> = {
  1: "minor 2nd",
  2: "major 2nd",
  3: "minor 3rd",
  4: "major 3rd",
  5: "perfect 4th",
  6: "tritone",
  7: "perfect 5th",
  8: "minor 6th",
  9: "major 6th",
  10: "minor 7th",
  11: "major 7th",
  12: "octave",
};

const DYNAMIC_ARTICULATION_KINDS = new Set([
  "dynamic",
  "dynamics",
  "wedge",
  "hairpin",
  "crescendo",
  "diminuendo",
  "slur",
  "articulation",
  "articulations",
  "expression",
  "expressions",
  "ornament",
  "ornaments",
  "fermata",
  "accent",
  "staccato",
  "tenuto",
  "marcato",
  "direction",
  "spanner",
]);

function parseMeasureNum(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function parseBeatNum(raw: string | null | undefined): number {
  if (!raw) return 0;
  const trimmed = raw.trim();
  // Handle mixed fractions like "1 1/2" or simple fractions like "3/2"
  const mixed = /^(\d+)\s+(\d+)\/(\d+)$/.exec(trimmed);
  if (mixed) {
    return Number(mixed[1]) + Number(mixed[2]) / Math.max(1, Number(mixed[3]));
  }
  const frac = /^(\d+)\/(\d+)$/.exec(trimmed);
  if (frac) {
    return Number(frac[1]) / Math.max(1, Number(frac[2]));
  }
  const n = Number.parseFloat(trimmed);
  return Number.isFinite(n) ? n : 0;
}

function normalizeBeatKey(raw: string | null | undefined): string {
  if (!raw) return "1";
  const n = parseBeatNum(raw);
  return Number.isFinite(n) && n > 0 ? String(Number(n.toFixed(3))) : raw.trim();
}

function partLabelOf(ch: ScoreChange): string {
  if (ch.partName && ch.partName.trim()) return ch.partName.trim();
  if (ch.staff && ch.staff > 0) return `Staff ${ch.staff}`;
  return "Score";
}

function formatRangeLabel(from: number | null, to: number | null): string {
  if (from === null || to === null) return "Score-level";
  return from === to ? `Bar ${from}` : `Bars ${from}–${to}`;
}

/**
 * Parses a pitch token from musicdiff/MusicXML strings into a MIDI note number.
 * Supports:
 *   - "C4 (quarter note)"
 *   - "F4 sharp (quarter note)", "B3 flat (half note)", "E4 natural (eighth note)"
 *   - "F#4", "Bb3", "C##5", "E-4" (music21 flat), "D4"
 */
export function parsePitchMidi(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const text = raw.trim();
  if (!text) return null;

  // Format 1: Step + optional accidental symbols + octave + optional word accidental
  // e.g. "F4 sharp (quarter note)", "B3 flat", "C#4 (quarter note)", "E-4"
  const m =
    /^([A-Ga-g])(#{1,2}|b{1,2}|-{1,2}|♯|♭)?(\d)(?:\s+(double[- ]?sharp|double[- ]?flat|sharp|flat|natural))?\b/i.exec(
      text,
    );
  if (!m) return null;

  const step = m[1].toUpperCase();
  const symAcc = m[2] ?? "";
  const octave = Number.parseInt(m[3], 10);
  const wordAcc = (m[4] ?? "").toLowerCase();

  const base = STEP_SEMITONES[step];
  if (base === undefined || !Number.isFinite(octave)) return null;

  let alter = 0;
  if (symAcc === "##") alter = 2;
  else if (symAcc === "#" || symAcc === "♯") alter = 1;
  else if (symAcc === "bb" || symAcc === "--") alter = -2;
  else if (symAcc === "b" || symAcc === "-" || symAcc === "♭") alter = -1;

  if (wordAcc.includes("double") && wordAcc.includes("sharp")) alter = 2;
  else if (wordAcc.includes("double") && wordAcc.includes("flat")) alter = -2;
  else if (wordAcc === "sharp") alter = 1;
  else if (wordAcc === "flat") alter = -1;
  else if (wordAcc === "natural") alter = 0;

  return (octave + 1) * 12 + base + alter;
}

/** Extracts a clean short pitch display label like "F#4" or "Bb3" for summaries. */
export function formatPitchShort(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m =
    /^([A-Ga-g])(#{1,2}|b{1,2}|-{1,2}|♯|♭)?(\d)(?:\s+(double[- ]?sharp|double[- ]?flat|sharp|flat|natural))?\b/i.exec(
      raw.trim(),
    );
  if (!m) return null;
  const step = m[1].toUpperCase();
  const symAcc = m[2] ?? "";
  const octave = m[3];
  const wordAcc = (m[4] ?? "").toLowerCase();

  let acc = "";
  if (symAcc === "##" || (wordAcc.includes("double") && wordAcc.includes("sharp"))) acc = "##";
  else if (symAcc === "#" || symAcc === "♯" || wordAcc === "sharp") acc = "#";
  else if (symAcc === "bb" || symAcc === "--" || (wordAcc.includes("double") && wordAcc.includes("flat"))) acc = "bb";
  else if (symAcc === "b" || symAcc === "-" || symAcc === "♭" || wordAcc === "flat") acc = "b";

  return `${step}${acc}${octave}`;
}

export function formatSemitoneShift(semitones: number): string {
  const dir = semitones > 0 ? "up" : "down";
  const abs = Math.abs(semitones);
  const signed = semitones > 0 ? `+${semitones}` : `−${abs}`;
  const interval = INTERVAL_NAMES[abs];
  if (interval) {
    const article = interval === "octave" ? "an" : "a";
    return `${dir} ${article} ${interval} (${signed} semitone${abs === 1 ? "" : "s"})`;
  }
  return `${dir} ${abs} semitones (${signed} st)`;
}

function isArticulationOrExpressionNoteEdit(ch: ScoreChange): boolean {
  if (ch.kind.toLowerCase() !== "note") return false;
  if (!ch.before || !ch.after) return false;
  const pBefore = parsePitchMidi(ch.before);
  const pAfter = parsePitchMidi(ch.after);
  if (pBefore === null || pAfter === null || pBefore !== pAfter) return false;
  const combined = `${ch.before} ${ch.after}`.toLowerCase();
  return (
    combined.includes("articulation") ||
    combined.includes("expression") ||
    combined.includes("staccato") ||
    combined.includes("accent") ||
    combined.includes("tenuto") ||
    combined.includes("marcato") ||
    combined.includes("fermata") ||
    combined.includes("slur") ||
    combined.includes("ornament")
  );
}

function isDynamicOrArticulationChange(ch: ScoreChange): boolean {
  const kind = ch.kind.toLowerCase();
  if (DYNAMIC_ARTICULATION_KINDS.has(kind)) return true;
  if (
    kind.includes("dynamic") ||
    kind.includes("articulation") ||
    kind.includes("hairpin") ||
    kind.includes("wedge") ||
    kind.includes("slur") ||
    kind.includes("expression")
  ) {
    return true;
  }
  return isArticulationOrExpressionNoteEdit(ch);
}

function extractMarkingTokens(changes: ScoreChange[]): string[] {
  const tokens: string[] = [];
  const seen = new Set<string>();
  const add = (tok: string) => {
    const clean = tok.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    tokens.push(clean);
  };

  for (const ch of changes) {
    const kind = ch.kind.toLowerCase();
    if (kind.includes("dynamic")) {
      if (ch.before && ch.after) add(`${ch.before} → ${ch.after}`);
      else if (ch.after) add(`+${ch.after}`);
      else if (ch.before) add(`−${ch.before}`);
      continue;
    }
    const artMatch = /articulations=\[([^\]]*)\]/i.exec(ch.after ?? "");
    if (artMatch && artMatch[1].trim()) {
      for (const a of artMatch[1].split(",")) add(a.trim());
      continue;
    }
    if (kind.includes("hairpin") || kind.includes("wedge") || kind.includes("cresc") || kind.includes("dim")) {
      add(ch.after || ch.before || ch.kind);
    } else if (kind.includes("slur")) {
      add("slur");
    }
  }
  return tokens;
}

type PitchEdit = {
  indices: number[];
  changes: ScoreChange[];
  measure: number;
  staff: number;
  partName: string;
  beatKey: string;
  beatNum: number;
  midiBefore: number;
  midiAfter: number;
  delta: number;
  shortBefore: string;
  shortAfter: string;
};

function extractPairedPitchEdits(
  changes: ScoreChange[],
  consumed: Set<number>,
): PitchEdit[] {
  const edits: PitchEdit[] = [];

  // Pass 1: single-row Note/Pitch changes carrying both before & after pitches.
  const unmatchedRemovals: Array<{ idx: number; ch: ScoreChange; midi: number; short: string }> = [];
  const unmatchedAdditions: Array<{ idx: number; ch: ScoreChange; midi: number; short: string }> = [];

  for (let i = 0; i < changes.length; i += 1) {
    if (consumed.has(i)) continue;
    const ch = changes[i];
    const k = ch.kind.toLowerCase();
    if (k !== "note" && k !== "pitch" && k !== "pitch changed" && k !== "chord") {
      continue;
    }
    const m = parseMeasureNum(ch.measure);
    if (m === null) continue;
    const staff = ch.staff ?? 0;

    const mBefore = parsePitchMidi(ch.before);
    const mAfter = parsePitchMidi(ch.after);

    if (mBefore !== null && mAfter !== null && mBefore !== mAfter) {
      edits.push({
        indices: [i],
        changes: [ch],
        measure: m,
        staff,
        partName: partLabelOf(ch),
        beatKey: normalizeBeatKey(ch.beat),
        beatNum: parseBeatNum(ch.beat),
        midiBefore: mBefore,
        midiAfter: mAfter,
        delta: mAfter - mBefore,
        shortBefore: formatPitchShort(ch.before) ?? ch.before ?? "",
        shortAfter: formatPitchShort(ch.after) ?? ch.after ?? "",
      });
    } else if (mBefore !== null && !ch.after) {
      unmatchedRemovals.push({
        idx: i,
        ch,
        midi: mBefore,
        short: formatPitchShort(ch.before) ?? ch.before ?? "",
      });
    } else if (!ch.before && mAfter !== null) {
      unmatchedAdditions.push({
        idx: i,
        ch,
        midi: mAfter,
        short: formatPitchShort(ch.after) ?? ch.after ?? "",
      });
    }
  }

  // Pass 2: pair split remove + add Note ops at the exact same (measure, staff, beat).
  const addBySlot = new Map<
    string,
    Array<{ idx: number; ch: ScoreChange; midi: number; short: string }>
  >();
  for (const add of unmatchedAdditions) {
    const key = `${parseMeasureNum(add.ch.measure)}|${add.ch.staff ?? 0}|${normalizeBeatKey(add.ch.beat)}`;
    const list = addBySlot.get(key) ?? [];
    list.push(add);
    addBySlot.set(key, list);
  }

  for (const rem of unmatchedRemovals) {
    const m = parseMeasureNum(rem.ch.measure);
    if (m === null) continue;
    const key = `${m}|${rem.ch.staff ?? 0}|${normalizeBeatKey(rem.ch.beat)}`;
    const candidates = addBySlot.get(key);
    if (!candidates || candidates.length === 0) continue;

    // Pick the first candidate with a different pitch (preserves voice/chord order).
    const candIdx = candidates.findIndex((c) => c.midi !== rem.midi);
    if (candIdx === -1) continue;
    const [matched] = candidates.splice(candIdx, 1);

    edits.push({
      indices: [rem.idx, matched.idx],
      changes: [rem.ch, matched.ch],
      measure: m,
      staff: rem.ch.staff ?? 0,
      partName: partLabelOf(matched.ch.partName ? matched.ch : rem.ch),
      beatKey: normalizeBeatKey(rem.ch.beat),
      beatNum: parseBeatNum(rem.ch.beat),
      midiBefore: rem.midi,
      midiAfter: matched.midi,
      delta: matched.midi - rem.midi,
      shortBefore: rem.short,
      shortAfter: matched.short,
    });
  }

  return edits;
}

function uniqueParts(changes: ScoreChange[]): string[] {
  return Array.from(new Set(changes.map(partLabelOf)));
}

function measureBounds(changes: ScoreChange[]): { from: number | null; to: number | null } {
  let minM: number | null = null;
  let maxM: number | null = null;
  for (const ch of changes) {
    const m = parseMeasureNum(ch.measure);
    if (m === null) continue;
    minM = minM === null ? m : Math.min(minM, m);
    maxM = maxM === null ? m : Math.max(maxM, m);
  }
  return { from: minM, to: maxM };
}

function stripQuotes(s: string | null | undefined): string {
  if (!s) return "";
  return s.trim().replace(/^["']|["']$/g, "");
}

/**
 * Clusters raw measure-level `ScoreChange[]` items into musically meaningful edit groups:
 *   1. New / removed parts
 *   2. Uniform transpositions
 *   3. Simultaneous chord re-voicings
 *   4. Contiguous lyric passes
 *   5. Dynamic & articulation passes
 *
 * Returns both the detected `semanticGroups` (strictly the 5 musical categories)
 * and `ungrouped` changes, plus `allGroups` (semantic + measure-range fallback groups
 * so every raw change remains inspectable).
 */
export function clusterSemanticDiffs(changes: ScoreChange[]): {
  semanticGroups: SemanticDiffGroup[];
  ungrouped: ScoreChange[];
  allGroups: SemanticDiffGroup[];
} {
  if (changes.length === 0) {
    return { semanticGroups: [], ungrouped: [], allGroups: [] };
  }

  const consumed = new Set<number>();
  const semanticGroups: SemanticDiffGroup[] = [];
  let seq = 0;
  const nextId = (prefix: string) => `${prefix}-${++seq}`;

  // ── 1. New / removed parts ────────────────────────────────────────────────
  for (let i = 0; i < changes.length; i += 1) {
    if (consumed.has(i)) continue;
    const ch = changes[i];
    const k = ch.kind.toLowerCase();
    const isPartOp = k === "part" || k === "staff";
    const isInstrumentAddRemove =
      k === "instrument" && ((ch.before === null && ch.after !== null) || (ch.before !== null && ch.after === null));

    if (!isPartOp && !isInstrumentAddRemove) continue;

    if (!ch.before && ch.after) {
      const staff = ch.staff;
      const bucket: ScoreChange[] = [ch];
      consumed.add(i);
      // Absorb companion pure-addition ops belonging to this newly added staff
      if (staff && staff > 0) {
        for (let j = 0; j < changes.length; j += 1) {
          if (consumed.has(j)) continue;
          const other = changes[j];
          if (other.staff === staff && !other.before && other.after) {
            bucket.push(other);
            consumed.add(j);
          }
        }
      }
      const partName = partLabelOf(ch);
      semanticGroups.push({
        id: nextId("part-add"),
        kind: "part_added",
        badge: "New part",
        title: `Added ${partName} part`,
        detail:
          bucket.length > 1
            ? `${bucket.length} added elements in ${partName}`
            : undefined,
        fromMeasure: null,
        toMeasure: null,
        parts: [partName],
        changes: bucket,
      });
    } else if (ch.before && !ch.after) {
      const staff = ch.staff;
      const bucket: ScoreChange[] = [ch];
      consumed.add(i);
      if (staff && staff > 0) {
        for (let j = 0; j < changes.length; j += 1) {
          if (consumed.has(j)) continue;
          const other = changes[j];
          if (other.staff === staff && other.before && !other.after) {
            bucket.push(other);
            consumed.add(j);
          }
        }
      }
      const partName = partLabelOf(ch);
      semanticGroups.push({
        id: nextId("part-rem"),
        kind: "part_removed",
        badge: "Removed part",
        title: `Removed ${partName} part`,
        detail:
          bucket.length > 1
            ? `${bucket.length} removed elements in ${partName}`
            : undefined,
        fromMeasure: null,
        toMeasure: null,
        parts: [partName],
        changes: bucket,
      });
    }
  }

  // ── 2. Lyric passes (grouped per staff across contiguous bars) ────────────
  const lyricByStaff = new Map<number, Array<{ idx: number; ch: ScoreChange; m: number }>>();
  for (let i = 0; i < changes.length; i += 1) {
    if (consumed.has(i)) continue;
    const ch = changes[i];
    if (!ch.kind.toLowerCase().includes("lyric")) continue;
    const staff = ch.staff ?? 0;
    const m = parseMeasureNum(ch.measure) ?? 0;
    const list = lyricByStaff.get(staff) ?? [];
    list.push({ idx: i, ch, m });
    lyricByStaff.set(staff, list);
  }

  for (const entries of lyricByStaff.values()) {
    entries.sort((a, b) => a.m - b.m || parseBeatNum(a.ch.beat) - parseBeatNum(b.ch.beat));
    const clusters: Array<typeof entries> = [];
    for (const entry of entries) {
      const last = clusters[clusters.length - 1];
      if (last && (entry.m === 0 || last[last.length - 1].m === 0 || entry.m - last[last.length - 1].m <= 1)) {
        last.push(entry);
      } else {
        clusters.push([entry]);
      }
    }

    for (const cluster of clusters) {
      for (const e of cluster) consumed.add(e.idx);
      const groupChanges = cluster.map((e) => e.ch);
      const bounds = measureBounds(groupChanges);
      const parts = uniqueParts(groupChanges);
      const added = groupChanges.filter((c) => !c.before && c.after).length;
      const removed = groupChanges.filter((c) => c.before && !c.after).length;
      const edited = groupChanges.filter((c) => c.before && c.after).length;
      const lyricAction: "added" | "edited" | "removed" | "mixed" =
        edited === groupChanges.length
          ? "edited"
          : added === groupChanges.length
            ? "added"
            : removed === groupChanges.length
              ? "removed"
              : "mixed";
      const verb =
        lyricAction === "added"
          ? "Added"
          : lyricAction === "removed"
            ? "Removed"
            : lyricAction === "edited"
              ? "Updated"
              : "Revised";
      const beforeWords = groupChanges.map((c) => stripQuotes(c.before)).filter(Boolean);
      const afterWords = groupChanges.map((c) => stripQuotes(c.after)).filter(Boolean);
      const preview =
        beforeWords.length > 0 && afterWords.length > 0
          ? `"${beforeWords.slice(0, 4).join(" ")}${beforeWords.length > 4 ? "…" : ""}" → "${afterWords.slice(0, 4).join(" ")}${afterWords.length > 4 ? "…" : ""}"`
          : afterWords.length > 0
            ? `"${afterWords.slice(0, 5).join(" ")}${afterWords.length > 5 ? "…" : ""}"`
            : beforeWords.length > 0
              ? `Removed "${beforeWords.slice(0, 5).join(" ")}${beforeWords.length > 5 ? "…" : ""}"`
              : undefined;

      semanticGroups.push({
        id: nextId("lyric"),
        kind: "lyric_pass",
        badge: "Lyrics",
        title: `${verb} ${groupChanges.length} lyric${groupChanges.length === 1 ? "" : "s"} in ${parts.join(", ")} · ${formatRangeLabel(bounds.from, bounds.to)}`,
        detail: preview,
        fromMeasure: bounds.from,
        toMeasure: bounds.to,
        parts,
        changes: groupChanges,
        meta: { lyricAction, noteCount: groupChanges.length },
      });
    }
  }

  // ── 3. Dynamic & articulation passes ──────────────────────────────────────
  const exprByStaff = new Map<number, Array<{ idx: number; ch: ScoreChange; m: number }>>();
  for (let i = 0; i < changes.length; i += 1) {
    if (consumed.has(i)) continue;
    const ch = changes[i];
    if (!isDynamicOrArticulationChange(ch)) continue;
    const staff = ch.staff ?? 0;
    const m = parseMeasureNum(ch.measure) ?? 0;
    const list = exprByStaff.get(staff) ?? [];
    list.push({ idx: i, ch, m });
    exprByStaff.set(staff, list);
  }

  for (const entries of exprByStaff.values()) {
    entries.sort((a, b) => a.m - b.m || parseBeatNum(a.ch.beat) - parseBeatNum(b.ch.beat));
    const clusters: Array<typeof entries> = [];
    for (const entry of entries) {
      const last = clusters[clusters.length - 1];
      if (last && (entry.m === 0 || last[last.length - 1].m === 0 || entry.m - last[last.length - 1].m <= 1)) {
        last.push(entry);
      } else {
        clusters.push([entry]);
      }
    }

    for (const cluster of clusters) {
      for (const e of cluster) consumed.add(e.idx);
      const groupChanges = cluster.map((e) => e.ch);
      const bounds = measureBounds(groupChanges);
      const parts = uniqueParts(groupChanges);
      const hasDyn = groupChanges.some((c) => {
        const k = c.kind.toLowerCase();
        return k.includes("dynamic") || k.includes("wedge") || k.includes("hairpin");
      });
      const hasArtic = groupChanges.some(
        (c) =>
          c.kind.toLowerCase().includes("articulation") ||
          c.kind.toLowerCase().includes("slur") ||
          isArticulationOrExpressionNoteEdit(c),
      );
      const labelNoun =
        hasDyn && hasArtic
          ? "Dynamic & articulation pass"
          : hasDyn
            ? groupChanges.length > 1
              ? "Dynamic pass"
              : "Dynamic marking"
            : groupChanges.length > 1
              ? "Articulation & phrasing pass"
              : "Articulation marking";
      const tokens = extractMarkingTokens(groupChanges);

      semanticGroups.push({
        id: nextId("expr"),
        kind: "dynamic_articulation_pass",
        badge: hasDyn && hasArtic ? "Dynamics & articulations" : hasDyn ? "Dynamics" : "Articulations",
        title: `${labelNoun} in ${parts.join(", ")} · ${formatRangeLabel(bounds.from, bounds.to)}`,
        detail: tokens.length > 0 ? tokens.slice(0, 6).join(", ") : `${groupChanges.length} marking edit${groupChanges.length === 1 ? "" : "s"}`,
        fromMeasure: bounds.from,
        toMeasure: bounds.to,
        parts,
        changes: groupChanges,
        meta: { noteCount: groupChanges.length },
      });
    }
  }

  // ── 4. Pitch-change analysis: Transpositions & Chord Re-voicings ──────────
  const pitchEdits = extractPairedPitchEdits(changes, consumed);
  const usedPitchEdit = new Set<number>();

  // 4a. Transpositions: uniform semitone shift across contiguous notes in a staff.
  const editsByStaff = new Map<number, Array<{ peIdx: number; pe: PitchEdit }>>();
  pitchEdits.forEach((pe, peIdx) => {
    const list = editsByStaff.get(pe.staff) ?? [];
    list.push({ peIdx, pe });
    editsByStaff.set(pe.staff, list);
  });

  for (const entries of editsByStaff.values()) {
    entries.sort((a, b) => a.pe.measure - b.pe.measure || a.pe.beatNum - b.pe.beatNum);
    let run: typeof entries = [];

    const flushRun = () => {
      if (run.length === 0) return;
      const distinctSlots = new Set(run.map((r) => `${r.pe.measure}:${r.pe.beatKey}`));
      const distinctMeasures = new Set(run.map((r) => r.pe.measure));
      // Qualifies as a transposition if >= 3 notes across >= 2 beats OR >= 2 notes across >= 2 contiguous bars.
      if (
        (run.length >= 3 && distinctSlots.size >= 2) ||
        (run.length >= 2 && distinctMeasures.size >= 2)
      ) {
        const delta = run[0].pe.delta;
        const groupChanges: ScoreChange[] = [];
        for (const r of run) {
          usedPitchEdit.add(r.peIdx);
          for (const idx of r.pe.indices) consumed.add(idx);
          groupChanges.push(...r.pe.changes);
        }
        const bounds = measureBounds(groupChanges);
        const parts = uniqueParts(groupChanges);
        const signed = delta > 0 ? `+${delta}` : `−${Math.abs(delta)}`;
        semanticGroups.push({
          id: nextId("transpose"),
          kind: "transposition",
          badge: `Transposition (${signed} st)`,
          title: `${parts.join(", ")} transposed ${formatSemitoneShift(delta)} · ${formatRangeLabel(bounds.from, bounds.to)}`,
          detail: `${run.length} notes shifted uniformly (${run[0].pe.shortBefore} → ${run[0].pe.shortAfter}, …)`,
          fromMeasure: bounds.from,
          toMeasure: bounds.to,
          parts,
          changes: groupChanges,
          meta: { semitones: delta, noteCount: run.length },
        });
      }
      run = [];
    };

    for (const item of entries) {
      if (run.length === 0) {
        run.push(item);
        continue;
      }
      const prev = run[run.length - 1];
      if (
        item.pe.delta === prev.pe.delta &&
        item.pe.measure - prev.pe.measure <= 1
      ) {
        run.push(item);
      } else {
        flushRun();
        run.push(item);
      }
    }
    flushRun();
  }

  // 4b. Chord re-voicings: >= 2 simultaneous pitch changes on the same (measure, beat)
  // across voices/staves or within a chord.
  const remainingBySlot = new Map<string, Array<{ peIdx: number; pe: PitchEdit }>>();
  pitchEdits.forEach((pe, peIdx) => {
    if (usedPitchEdit.has(peIdx)) return;
    const key = `${pe.measure}|${pe.beatKey}`;
    const list = remainingBySlot.get(key) ?? [];
    list.push({ peIdx, pe });
    remainingBySlot.set(key, list);
  });

  const sortedSlots = Array.from(remainingBySlot.values()).sort(
    (a, b) => a[0].pe.measure - b[0].pe.measure || a[0].pe.beatNum - b[0].pe.beatNum,
  );

  for (const slot of sortedSlots) {
    if (slot.length < 2) continue;
    const groupChanges: ScoreChange[] = [];
    const motions: string[] = [];
    for (const item of slot) {
      usedPitchEdit.add(item.peIdx);
      for (const idx of item.pe.indices) consumed.add(idx);
      groupChanges.push(...item.pe.changes);
      motions.push(`${item.pe.partName}: ${item.pe.shortBefore} → ${item.pe.shortAfter}`);
    }
    const m = slot[0].pe.measure;
    const beat = slot[0].pe.beatKey;
    const parts = uniqueParts(groupChanges);
    semanticGroups.push({
      id: nextId("revoice"),
      kind: "chord_revoicing",
      badge: "Chord re-voicing",
      title: `Chord re-voiced at Bar ${m}, beat ${beat} (${slot.length} notes · ${parts.join(", ")})`,
      detail: motions.slice(0, 4).join(" · ") + (motions.length > 4 ? ` +${motions.length - 4} more` : ""),
      fromMeasure: m,
      toMeasure: m,
      parts,
      changes: groupChanges,
      meta: { noteCount: slot.length, beat },
    });
  }

  // Sort semantic groups cleanly: added/removed parts first, then by bar number.
  semanticGroups.sort((a, b) => {
    const aPart = a.kind === "part_added" || a.kind === "part_removed" ? 0 : 1;
    const bPart = b.kind === "part_added" || b.kind === "part_removed" ? 0 : 1;
    if (aPart !== bPart) return aPart - bPart;
    const am = a.fromMeasure ?? 0;
    const bm = b.fromMeasure ?? 0;
    return am - bm;
  });

  // ── 5. Ungrouped fallback changes (preserved without data loss) ───────────
  const ungrouped: ScoreChange[] = [];
  for (let i = 0; i < changes.length; i += 1) {
    if (!consumed.has(i)) ungrouped.push(changes[i]);
  }

  const otherGroups: SemanticDiffGroup[] = [];
  if (ungrouped.length > 0) {
    const scoreLevel = ungrouped.filter((c) => parseMeasureNum(c.measure) === null);
    const byM = new Map<number, ScoreChange[]>();
    for (const c of ungrouped) {
      const m = parseMeasureNum(c.measure);
      if (m !== null) {
        const list = byM.get(m) ?? [];
        list.push(c);
        byM.set(m, list);
      }
    }

    if (scoreLevel.length > 0) {
      otherGroups.push({
        id: nextId("other"),
        kind: "other",
        badge: "Score-level",
        title: `Score-level edits (${scoreLevel.length} change${scoreLevel.length === 1 ? "" : "s"})`,
        fromMeasure: null,
        toMeasure: null,
        parts: uniqueParts(scoreLevel),
        changes: scoreLevel,
      });
    }

    const sortedMs = Array.from(byM.keys()).sort((a, b) => a - b);
    let rStart: number | null = null;
    let rEnd: number | null = null;
    let bucket: ScoreChange[] = [];

    const flushOther = () => {
      if (rStart === null || rEnd === null) return;
      const parts = uniqueParts(bucket);
      otherGroups.push({
        id: nextId("other"),
        kind: "other",
        badge: "Notation edit",
        title: `${formatRangeLabel(rStart, rEnd)} · ${bucket.length} change${bucket.length === 1 ? "" : "s"} in ${parts.join(", ")}`,
        fromMeasure: rStart,
        toMeasure: rEnd,
        parts,
        changes: bucket,
      });
    };

    for (const m of sortedMs) {
      const items = byM.get(m)!;
      if (rStart === null) {
        rStart = m;
        rEnd = m;
        bucket = [...items];
      } else if (m <= (rEnd as number) + 1) {
        rEnd = m;
        bucket.push(...items);
      } else {
        flushOther();
        rStart = m;
        rEnd = m;
        bucket = [...items];
      }
    }
    flushOther();
  }

  return {
    semanticGroups,
    ungrouped,
    allGroups: [...semanticGroups, ...otherGroups],
  };
}

/** Convenience wrapper returning all semantic + fallback groups for a diff. */
export function groupSemanticDiffs(changes: ScoreChange[]): SemanticDiffGroup[] {
  return clusterSemanticDiffs(changes).allGroups;
}
