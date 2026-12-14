/**
 * Arrangement-matched audio mix configuration:
 *   - Parses MuseScore `audiosettings.json` (soundfont bank/program, mixer gain dB, pan, mute, solo)
 *   - Parses MusicXML `<part-list>` `<midi-instrument>` metadata
 *   - Maps vocal, choir, band, and orchestral part names to General MIDI presets in `MS Basic.sf3`
 *   - Computes effective per-part mixer gains and bar-range loop bounds
 */

export type PartMixConfig = {
  partIndex: number;
  partId: string;
  name: string;
  /** 1-based staff numbers belonging to this part (e.g. [1] or [1, 2] for grand staff). */
  staffNumbers: number[];
  bank: number;
  program: number;
  presetLabel: string;
  isPercussion: boolean;
  /** Linear gain multiplier (0..2, default 1.0). */
  volume: number;
  /** Stereo pan (-1 left .. 0 center .. +1 right). */
  pan: number;
  muted: boolean;
  solo: boolean;
};

export type ParsedAudioSettingsTrack = {
  partId: string;
  instrumentId: string;
  bank: number | null;
  program: number | null;
  presetName: string | null;
  soundFontName: string | null;
  volume: number;
  pan: number;
  muted: boolean;
  solo: boolean;
};

export type ParsedAudioSettings = {
  masterVolume: number;
  masterMuted: boolean;
  tracks: ParsedAudioSettingsTrack[];
};

export type MusicXmlPartAudio = {
  partId: string;
  name: string;
  bank: number | null;
  program: number | null;
  isPercussion: boolean;
  volume: number | null;
  pan: number | null;
};

export type BarLoopRange = {
  from: number;
  to: number;
};

/** Convert decibels (e.g. MuseScore mixer `gain` in dB) to a safe linear Web Audio gain. */
export function dbToLinearGain(db: number): number {
  if (!Number.isFinite(db)) return 1;
  if (db <= -60) return 0;
  const clamped = Math.max(-60, Math.min(12, db));
  return Math.pow(10, clamped / 20);
}

function readFiniteNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const parsed = Number.parseFloat(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Parse a MuseScore 4 `audiosettings.json` payload into normalized per-track soundfont & mixer settings.
 */
export function parseAudioSettingsJson(raw: unknown): ParsedAudioSettings | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;

  const master = (obj.master && typeof obj.master === "object"
    ? obj.master
    : {}) as Record<string, unknown>;
  const masterOut = (master.out && typeof master.out === "object"
    ? master.out
    : master) as Record<string, unknown>;
  const masterGainDb =
    readFiniteNumber(masterOut.volumeDb) ??
    readFiniteNumber(masterOut.gain) ??
    readFiniteNumber(masterOut.volume) ??
    0;
  const masterSoloMute = (master.soloMuteState &&
  typeof master.soloMuteState === "object"
    ? master.soloMuteState
    : {}) as Record<string, unknown>;
  const masterMuted = Boolean(
    masterSoloMute.mute || masterOut.muted || masterOut.forceMute,
  );

  const rawTracks = Array.isArray(obj.tracks) ? obj.tracks : [];
  const tracks: ParsedAudioSettingsTrack[] = [];

  for (const item of rawTracks) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const t = item as Record<string, unknown>;
    const instrumentId = String(t.instrumentId ?? "");
    // Skip MuseScore's internal metronome / chord-symbol utility tracks.
    if (instrumentId.toLowerCase() === "metronome") continue;

    const inObj = (t.in && typeof t.in === "object" ? t.in : {}) as Record<string, unknown>;
    const resMeta = (inObj.resourceMeta && typeof inObj.resourceMeta === "object"
      ? inObj.resourceMeta
      : {}) as Record<string, unknown>;
    const attrs = (resMeta.attributes && typeof resMeta.attributes === "object"
      ? resMeta.attributes
      : {}) as Record<string, unknown>;
    const outObj = (t.out && typeof t.out === "object" ? t.out : {}) as Record<string, unknown>;
    const soloMute = (t.soloMuteState && typeof t.soloMuteState === "object"
      ? t.soloMuteState
      : {}) as Record<string, unknown>;

    const bankRaw = attrs.presetBank;
    const progRaw = attrs.presetProgram;
    const bank =
      typeof bankRaw === "number"
        ? bankRaw
        : typeof bankRaw === "string" && /^\d+$/.test(bankRaw)
          ? Number.parseInt(bankRaw, 10)
          : null;
    const program =
      typeof progRaw === "number"
        ? progRaw
        : typeof progRaw === "string" && /^\d+$/.test(progRaw)
          ? Number.parseInt(progRaw, 10)
          : null;

    const gainDb =
      readFiniteNumber(outObj.volumeDb) ??
      readFiniteNumber(outObj.gain) ??
      readFiniteNumber(outObj.volume) ??
      readFiniteNumber(t.volumeDb) ??
      readFiniteNumber(t.gain) ??
      0;
    const balanceRaw =
      readFiniteNumber(outObj.balance) ??
      readFiniteNumber(outObj.pan) ??
      0;
    const pan =
      Math.abs(balanceRaw) > 1
        ? Math.max(-1, Math.min(1, balanceRaw / 100))
        : Math.max(-1, Math.min(1, balanceRaw));

    tracks.push({
      partId: String(t.partId ?? ""),
      instrumentId,
      bank,
      program,
      presetName: typeof attrs.presetName === "string" ? attrs.presetName : null,
      soundFontName:
        typeof attrs.soundFontName === "string" ? attrs.soundFontName : null,
      volume: dbToLinearGain(gainDb),
      pan,
      muted: Boolean(soloMute.mute || outObj.muted || outObj.forceMute),
      solo: Boolean(soloMute.solo || outObj.solo),
    });
  }

  // Normalize track volumes when MuseScore boosts tracks above +6 dB (linear > 2.0)
  // so baseline parts stay near 1.0 (100%), louder parts stay genuinely louder (up to 2.0 / 200%),
  // and muted tracks never squash active unmuted parts.
  const MAX_TRACK_GAIN = 2.0;
  const activeTracks = tracks.filter((tr) => !tr.muted && tr.volume > 0);
  const refTracks = activeTracks.length > 0 ? activeTracks : tracks;
  const maxActiveVol = refTracks.reduce((m, tr) => Math.max(m, tr.volume), 0);
  const minActiveVol = refTracks.reduce(
    (m, tr) => (tr.volume > 0 ? Math.min(m, tr.volume) : m),
    Infinity,
  );

  if (maxActiveVol > MAX_TRACK_GAIN) {
    const scale =
      Number.isFinite(minActiveVol) && minActiveVol > 1.0
        ? Math.min(1.0 / minActiveVol, MAX_TRACK_GAIN / maxActiveVol)
        : MAX_TRACK_GAIN / maxActiveVol;
    for (const tr of tracks) {
      tr.volume = Math.min(MAX_TRACK_GAIN, tr.volume * scale);
    }
  } else {
    for (const tr of tracks) {
      if (tr.volume > MAX_TRACK_GAIN) {
        tr.volume = MAX_TRACK_GAIN;
      }
    }
  }

  return {
    masterVolume: Math.min(1.25, dbToLinearGain(masterGainDb)),
    masterMuted,
    tracks,
  };
}

/**
 * Extract `<score-part>` MIDI instrument and mix defaults from a MusicXML document.
 */
export function parseMusicXmlPartAudio(xml: string): MusicXmlPartAudio[] {
  const results: MusicXmlPartAudio[] = [];
  const partRe = /<score-part\b[^>]*\bid=["']([^"']+)["'][^>]*>([\s\S]*?)<\/score-part>/gi;
  let match: RegExpExecArray | null;
  while ((match = partRe.exec(xml)) !== null) {
    const partId = match[1];
    const body = match[2];
    const nameMatch = body.match(/<part-name[^>]*>([\s\S]*?)<\/part-name>/i);
    const name = nameMatch ? nameMatch[1].replace(/<[^>]+>/g, "").trim() : partId;

    const channelMatch = body.match(/<midi-channel>\s*(\d+)\s*<\/midi-channel>/i);
    const programMatch = body.match(/<midi-program>\s*(\d+)\s*<\/midi-program>/i);
    const bankMatch = body.match(/<midi-bank>\s*(\d+)\s*<\/midi-bank>/i);
    const volumeMatch = body.match(/<volume>\s*([-+]?\d+(?:\.\d+)?)\s*<\/volume>/i);
    const panMatch = body.match(/<pan>\s*([-+]?\d+(?:\.\d+)?)\s*<\/pan>/i);

    const channel = channelMatch ? Number.parseInt(channelMatch[1], 10) : null;
    const isPercussion = channel === 10;
    // MusicXML midi-program and midi-bank are 1-based (1..128) -> GM 0..127.
    const program = programMatch
      ? Math.max(0, Math.min(127, Number.parseInt(programMatch[1], 10) - 1))
      : null;
    const bank = isPercussion
      ? 128
      : bankMatch
        ? Math.max(0, Number.parseInt(bankMatch[1], 10) - 1)
        : null;
    const volume = volumeMatch
      ? Math.max(0, Math.min(1.5, Number.parseFloat(volumeMatch[1]) / 100))
      : null;
    const panRaw = panMatch ? Number.parseFloat(panMatch[1]) : null;
    const pan =
      panRaw !== null && Number.isFinite(panRaw)
        ? Math.max(-1, Math.min(1, panRaw / 90))
        : null;

    results.push({ partId, name, bank, program, isPercussion, volume, pan });
  }
  return results;
}

const NAME_TO_GM: Array<{
  pattern: RegExp;
  bank: number;
  program: number;
  label: string;
  isPercussion?: boolean;
}> = [
  // Percussion / drums
  { pattern: /\b(drum\s*set|drum\s*kit|drums|snare|percussion|cymbal|kick|beatbox)\b/i, bank: 128, program: 0, label: "Standard Drum Kit", isPercussion: true },
  { pattern: /\btimpani\b/i, bank: 0, program: 47, label: "Timpani" },
  { pattern: /\bmarimba\b/i, bank: 0, program: 12, label: "Marimba" },
  { pattern: /\bvibraphone\b/i, bank: 0, program: 11, label: "Vibraphone" },
  { pattern: /\bxylophone\b/i, bank: 0, program: 13, label: "Xylophone" },
  // Choir / vocals (a cappella & choral — exclude sax/clarinet/flute/recorder/horn/trombone)
  { pattern: /\b(choir|chorus|vocal|voice|lead|bgv|soloist)\b|\b(soprano|mezzo|alto|tenor|baritone)\b(?!\s*(sax|clarinet|flute|recorder|horn|trombone))/i, bank: 0, program: 52, label: "Choir Aahs" },
  // Strings
  { pattern: /\bviolin\b/i, bank: 0, program: 40, label: "Violin" },
  { pattern: /\bviola\b/i, bank: 0, program: 41, label: "Viola" },
  { pattern: /\b(cello|violoncello)\b/i, bank: 0, program: 42, label: "Cello" },
  { pattern: /\b(contrabass|double\s*bass|upright\s*bass|string\s*bass)\b/i, bank: 0, program: 43, label: "Contrabass" },
  { pattern: /\bstrings?\b/i, bank: 0, program: 48, label: "String Ensemble" },
  { pattern: /\bharp\b/i, bank: 0, program: 46, label: "Orchestral Harp" },
  // Woodwinds
  { pattern: /\bpiccolo\b/i, bank: 0, program: 72, label: "Piccolo" },
  { pattern: /\bflute\b/i, bank: 0, program: 73, label: "Flute" },
  { pattern: /\boboe\b/i, bank: 0, program: 68, label: "Oboe" },
  { pattern: /\benglish\s*horn\b/i, bank: 0, program: 69, label: "English Horn" },
  { pattern: /\bbassoon\b/i, bank: 0, program: 70, label: "Bassoon" },
  { pattern: /\bclarinet\b/i, bank: 0, program: 71, label: "Clarinet" },
  { pattern: /\bsoprano\s*sax/i, bank: 0, program: 64, label: "Soprano Sax" },
  { pattern: /\balto\s*sax/i, bank: 0, program: 65, label: "Alto Sax" },
  { pattern: /\btenor\s*sax/i, bank: 0, program: 66, label: "Tenor Sax" },
  { pattern: /\b(baritone|bari)\s*sax/i, bank: 0, program: 67, label: "Baritone Sax" },
  { pattern: /\bsax(ophone)?\b/i, bank: 0, program: 65, label: "Alto Sax" },
  // Brass
  { pattern: /\b(trumpet|cornet|flugelhorn)\b/i, bank: 0, program: 56, label: "Trumpet" },
  { pattern: /\b(french\s*horn|horn\s*in\s*f|\bhorn\b)/i, bank: 0, program: 60, label: "French Horn" },
  { pattern: /\btrombone\b/i, bank: 0, program: 57, label: "Trombone" },
  { pattern: /\b(tuba|euphonium|sousaphone)\b/i, bank: 0, program: 58, label: "Tuba" },
  { pattern: /\bbrass\b/i, bank: 0, program: 61, label: "Brass Section" },
  // Keys & Guitars & Bass
  { pattern: /\belectric\s*piano\b/i, bank: 0, program: 4, label: "Electric Piano" },
  { pattern: /\bharpsichord\b/i, bank: 0, program: 6, label: "Harpsichord" },
  { pattern: /\borgan\b/i, bank: 0, program: 19, label: "Church Organ" },
  { pattern: /\b(piano|keyboard)\b/i, bank: 0, program: 0, label: "Acoustic Grand Piano" },
  { pattern: /\belectric\s*guitar\b/i, bank: 0, program: 27, label: "Electric Guitar" },
  { pattern: /\bguitar\b/i, bank: 0, program: 24, label: "Acoustic Guitar" },
  { pattern: /\belectric\s*bass\b/i, bank: 0, program: 33, label: "Electric Bass" },
  { pattern: /\bacoustic\s*bass\b/i, bank: 0, program: 32, label: "Acoustic Bass" },
];

export function inferGmPresetFromName(
  name: string,
  allPartNames: string[] = [],
): { bank: number; program: number; label: string; isPercussion: boolean } {
  const lower = name.toLowerCase();
  // Context-aware "Bass": in an SATB/choral score, "Bass" is vocal bass (Choir Aahs),
  // whereas in a band/jazz chart it's Acoustic Bass.
  if (/^\s*bass(\s+\d+|\s+[iv]+)?\s*$/i.test(name)) {
    const looksVocal = allPartNames.some((n) =>
      /\b(choir|chorus|vocal|voice)\b|\b(soprano|alto|tenor)\b(?!\s*(sax|clarinet|flute|recorder|horn|trombone))/i.test(
        n,
      ),
    );
    return looksVocal
      ? { bank: 0, program: 52, label: "Choir Aahs", isPercussion: false }
      : { bank: 0, program: 32, label: "Acoustic Bass", isPercussion: false };
  }

  for (const rule of NAME_TO_GM) {
    if (rule.pattern.test(lower)) {
      return {
        bank: rule.bank,
        program: rule.program,
        label: rule.label,
        isPercussion: Boolean(rule.isPercussion),
      };
    }
  }
  return { bank: 0, program: 0, label: "Acoustic Grand Piano", isPercussion: false };
}

/**
 * Extract ordered `<Part id="...">` IDs from an uncompressed `.mscx` file so
 * MuseScore's unordered `audiosettings.json` `tracks[].partId` maps 1-to-1 to score parts.
 */
export function parseMscxPartIds(mscxXml: string): string[] {
  const ids: string[] = [];
  const re = /<Part\b[^>]*\bid=["']([^"']+)["'][^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(mscxXml)) !== null) {
    ids.push(m[1]);
  }
  return ids;
}

/**
 * Merge OSMD part list, MusicXML `<midi-instrument>` metadata, and optional MuseScore `audiosettings.json`
 * into a unified per-part mixer configuration.
 */
export function buildPartMixConfigs(args: {
  parts: Array<{ partId: string; name: string; staffNumbers: number[] }>;
  xmlAudio?: MusicXmlPartAudio[];
  audioSettings?: ParsedAudioSettings | null;
  /** Optional ordered `<Part id="...">` list from `.mscx` to resolve unordered `audiosettings.json` tracks. */
  mscxPartIds?: string[];
  defaultSoloStaves?: number[];
}): PartMixConfig[] {
  const {
    parts,
    xmlAudio = [],
    audioSettings,
    mscxPartIds = [],
    defaultSoloStaves = [],
  } = args;
  const allNames = parts.map((p) => p.name);
  const soloStaffSet = new Set(defaultSoloStaves);

  // Build lookup for audiosettings tracks (filtering already removed metronome).
  const tracks = audioSettings?.tracks ?? [];
  const usedTrackIndices = new Set<number>();

  const claimTrack = (pred: (t: ParsedAudioSettingsTrack) => boolean) => {
    const idx = tracks.findIndex((t, i) => !usedTrackIndices.has(i) && pred(t));
    if (idx >= 0) {
      usedTrackIndices.add(idx);
      return tracks[idx];
    }
    return null;
  };

  return parts.map((part, idx) => {
    const xmlMatch =
      xmlAudio.find((x) => x.partId === part.partId) ?? xmlAudio[idx] ?? null;

    // 1. Exact `.mscx` Part ID match (handles reordered parts like id="10" before id="2")
    const mscxId = mscxPartIds[idx];
    const strippedPartNum = part.partId.replace(/^P/i, "");
    const lowerName = part.name.toLowerCase();

    const trackMatch =
      (mscxId ? claimTrack((t) => t.partId === mscxId) : null) ??
      claimTrack((t) => Boolean(t.partId) && t.partId === part.partId) ??
      claimTrack(
        (t) => Boolean(t.partId) && t.partId === strippedPartNum,
      ) ??
      claimTrack(
        (t) =>
          Boolean(t.instrumentId) &&
          lowerName.includes(t.instrumentId.replace(/-/g, " ").toLowerCase()),
      ) ??
      claimTrack(() => true);

    // If audiosettings.json specifies a presetName (e.g. Muse Sounds "Harp") without GM bank/program,
    // infer from presetName before falling back to part name.
    const inferredFromPreset = trackMatch?.presetName
      ? inferGmPresetFromName(trackMatch.presetName, allNames)
      : null;
    const inferred = inferGmPresetFromName(part.name, allNames);
    const isPercussion =
      trackMatch?.bank === 128 ||
      Boolean(xmlMatch?.isPercussion) ||
      inferred.isPercussion;
    const bank =
      trackMatch?.bank ??
      xmlMatch?.bank ??
      (isPercussion ? 128 : inferredFromPreset?.bank ?? inferred.bank);
    const program =
      trackMatch?.program ??
      xmlMatch?.program ??
      inferredFromPreset?.program ??
      inferred.program;
    const presetLabel =
      trackMatch?.presetName ||
      (trackMatch?.program !== null && trackMatch?.program !== undefined
        ? `GM ${trackMatch.program}`
        : inferred.label);

    const volume = trackMatch?.volume ?? xmlMatch?.volume ?? 1.0;
    const pan = trackMatch?.pan ?? xmlMatch?.pan ?? 0;
    const soloFromDefault = part.staffNumbers.some((s) => soloStaffSet.has(s));

    return {
      partIndex: idx,
      partId: part.partId,
      name: part.name || `Part ${idx + 1}`,
      staffNumbers: part.staffNumbers,
      bank,
      program,
      presetLabel,
      isPercussion,
      volume,
      pan,
      muted: trackMatch?.muted ?? false,
      solo: soloFromDefault || (trackMatch?.solo ?? false),
    };
  });
}

/**
 * Compute effective gain for a part given the full mixer state (honoring solo and mute).
 */
export function effectivePartGain(
  part: Pick<PartMixConfig, "volume" | "muted" | "solo">,
  anySoloActive: boolean,
): number {
  if (anySoloActive) {
    return part.solo ? part.volume : 0;
  }
  return part.muted ? 0 : part.volume;
}

/**
 * Derive a default loop range `[minBar, maxBar]` from a set of highlighted/changed measures.
 */
export function computeChangedBarsLoopRange(
  measures: Iterable<number>,
): BarLoopRange | null {
  let min = Infinity;
  let max = -Infinity;
  for (const m of measures) {
    if (Number.isFinite(m) && m > 0) {
      if (m < min) min = m;
      if (m > max) max = m;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  return { from: min, to: max };
}
