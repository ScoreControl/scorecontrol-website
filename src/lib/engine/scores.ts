import "server-only";
import { signedDownloadUrl } from "@/lib/storage";
import type { Snapshot } from "@/lib/suggestions/llm";
import { getEngine, type Engine, type EngineResult } from "./client";
import type { EngineDiff } from "./schema";

/** The engine plus how to turn a Storage path into a link it can download. Tests pass fakes. */
export type EngineDeps = { engine: Engine; link: (storagePath: string) => Promise<string> };
export const engineDeps = (): EngineDeps => ({ engine: getEngine(), link: (path) => signedDownloadUrl(path) });

/** MusicXML formats the score engine can diff (uncompressed .musicxml/.xml and compressed .mxl). */
export const isMusicXmlFormat = (format?: string) => format === "MUSICXML" || format === "MXL";

/** A snapshot's stored MusicXML/MXL primary, optional MuseScore file, and optional audiosettings.json, or null when the engine can't read it. */
export function scoreRefs(snapshot: Snapshot): { primary: string; native?: string; audioSettings?: string } | null {
  const { primary } = snapshot;
  if (!primary.storagePath || (primary.format && !isMusicXmlFormat(primary.format))) return null;
  const native = snapshot.files.find((f) => f.role === "NATIVE" && (f.format === "MSCZ" || f.format === "MSCX") && f.storagePath);
  const audioSettings = snapshot.files.find((f) => f.storagePath && (f.path === "audiosettings.json" || f.path.endsWith("/audiosettings.json")));
  return {
    primary: primary.storagePath,
    native: native?.storagePath,
    ...(audioSettings?.storagePath ? { audioSettings: audioSettings.storagePath } : {}),
  };
}

/**
 * The engine's diff between two stored snapshots. Null when it doesn't apply (engine not configured, no
 * readable MusicXML on a side, or the primary didn't change); a Storage error while making links counts
 * as "unavailable".
 */
export async function diffSnapshots(deps: EngineDeps, before: Snapshot, after: Snapshot, timeoutMs: number): Promise<EngineResult<EngineDiff> | null> {
  if (!deps.engine.enabled) return null;
  const old = scoreRefs(before);
  const now = scoreRefs(after);
  if (!old || !now) return null;
  if (before.primary.sha256 === after.primary.sha256 && old.native === now.native && old.audioSettings === now.audioSettings) return null;
  const includeNatives = Boolean(old.native && now.native);
  const paths: string[] = [old.primary, now.primary];
  if (includeNatives) {
    paths.push(old.native!, now.native!);
    if (old.audioSettings) paths.push(old.audioSettings);
    if (now.audioSettings) paths.push(now.audioSettings);
  }
  let urls: string[];
  try {
    urls = await Promise.all(paths.map(deps.link));
  } catch {
    return { ok: false, reason: "unavailable", message: "Couldn't create Storage links." };
  }
  let i = 0;
  const beforeUrl = urls[i++];
  const afterUrl = urls[i++];
  const beforeNativeUrl = includeNatives ? urls[i++] : undefined;
  const afterNativeUrl = includeNatives ? urls[i++] : undefined;
  const beforeAudioSettingsUrl = includeNatives && old.audioSettings ? urls[i++] : undefined;
  const afterAudioSettingsUrl = includeNatives && now.audioSettings ? urls[i++] : undefined;
  return deps.engine.diff(
    { beforeUrl, afterUrl, beforeNativeUrl, afterNativeUrl, beforeAudioSettingsUrl, afterAudioSettingsUrl },
    { timeoutMs },
  );
}
