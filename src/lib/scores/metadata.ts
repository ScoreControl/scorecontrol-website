import { readMusicXml } from "@/lib/suggestions/musicxml";

/**
 * The header facts stored in score_metadata, read from uncompressed MusicXML with the same regex
 * approach as the suggestion outline. This is not the diff engine's parse (blobs.parsed_ast); that
 * shape belongs to the diff/merge team. Bump PARSER_VERSION when the extraction changes.
 */

export const PARSER_VERSION = 1;

export type ScoreMetadataFields = {
  title: string | null;
  subtitle: string | null;
  composer: string | null;
  arranger: string | null;
  lyricist: string | null;
  keySignature: string | null;
  timeSignature: string | null;
  tempoBpm: number | null;
  measureCount: number;
  parts: { id: string; name: string; instrument: string | null }[];
};

const MAJOR = ["Cb", "Gb", "Db", "Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#"];
const MINOR = ["Ab", "Eb", "Bb", "F", "C", "G", "D", "A", "E", "B", "F#", "C#", "G#", "D#", "A#"];

const decode = (text: string) => text.replace(/<[^>]*>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&").trim();
const tag = (xml: string, name: string) => {
  const match = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`));
  return match ? decode(match[1]) || null : null;
};
const creator = (header: string, type: string) => {
  const match = header.match(new RegExp(`<creator\\s[^>]*type="${type}"[^>]*>([\\s\\S]*?)</creator>`));
  return match ? decode(match[1]) || null : null;
};
const credit = (header: string, type: string) => {
  for (const match of header.matchAll(/<credit(?:\s[^>]*)?>([\s\S]*?)<\/credit>/g)) {
    if (tag(match[1], "credit-type") === type) return tag(match[1], "credit-words");
  }
  return null;
};

/** "D major", "F# minor"; null without a key or for a non-traditional one. */
function keyName(body: string) {
  const key = body.match(/<key(?:\s[^>]*)?>([\s\S]*?)<\/key>/)?.[1];
  const fifths = key ? Number(tag(key, "fifths")) : NaN;
  if (!Number.isInteger(fifths) || fifths < -7 || fifths > 7) return null;
  const minor = tag(key!, "mode") === "minor";
  return `${(minor ? MINOR : MAJOR)[fifths + 7]} ${minor ? "minor" : "major"}`;
}

function timeName(body: string) {
  const time = body.match(/<time(?:\s[^>]*)?>([\s\S]*?)<\/time>/)?.[1];
  const beats = time && tag(time, "beats");
  const beatType = time && tag(time, "beat-type");
  return beats && beatType ? `${beats}/${beatType}` : null;
}

function tempo(body: string) {
  const value = Number(body.match(/<sound\s[^>]*tempo="([\d.]+)"/)?.[1]);
  // score_metadata.tempo_bpm is DECIMAL(6, 2).
  return Number.isFinite(value) && value > 0 && value < 10_000 ? Math.round(value * 100) / 100 : null;
}

/** Null for anything that isn't uncompressed partwise MusicXML. */
export function extractMetadata(bytes: Uint8Array): ScoreMetadataFields | null {
  const outline = readMusicXml(bytes);
  if (!outline) return null;
  const xml = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const firstPart = xml.search(/<part\s[^>]*id=/);
  const header = firstPart === -1 ? xml : xml.slice(0, firstPart);
  const body = firstPart === -1 ? "" : xml.slice(firstPart);

  const instruments = new Map<string, string | null>();
  for (const match of header.matchAll(/<score-part\s[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/score-part>/g)) {
    instruments.set(match[1], tag(match[2], "instrument-name"));
  }
  return {
    title: outline.title,
    subtitle: credit(header, "subtitle"),
    composer: creator(header, "composer"),
    arranger: creator(header, "arranger"),
    lyricist: creator(header, "lyricist"),
    keySignature: keyName(body),
    timeSignature: timeName(body),
    tempoBpm: tempo(body),
    measureCount: Math.max(0, ...[...outline.measures.values()].map((m) => m.size)),
    parts: [...outline.parts].map(([id, name]) => ({ id, name, instrument: instruments.get(id) ?? null })),
  };
}
