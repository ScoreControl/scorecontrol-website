import "server-only";
import type * as z from "zod";
import { getAppOrigin } from "@/lib/auth/config";
import { engineDiffSchema, engineMergeSchema, type EngineDiff, type EngineMerge } from "./schema";

/**
 * Calls the engine functions (api/engine/*.py, deployed with the website) over HTTP with ENGINE_SECRET.
 * Never throws: every failure comes back as a reason plus a message saying what happened. Suggestions and
 * summaries fall back to the regex comparison; pull request merges answer 503 or 500 instead, and the
 * changes view reports the score as "unavailable".
 *
 * "unavailable" (network, timeout, 5xx, 429) is worth retrying later; "invalid" (any other 4xx, or a
 * response that doesn't match the schema) won't change on a retry; "disabled" means no ENGINE_SECRET is
 * configured. `code` is the engine's error code when it sent one (e.g. UNREADABLE_SCORE for a corrupt file).
 */

export type EngineFailure = "disabled" | "unavailable" | "invalid";
export type EngineResult<T> = { ok: true; value: T } | { ok: false; reason: EngineFailure; message?: string; code?: string };

export type DiffRequest = {
  beforeUrl: string;
  afterUrl: string;
  beforeNativeUrl?: string;
  afterNativeUrl?: string;
  beforeAudioSettingsUrl?: string;
  afterAudioSettingsUrl?: string;
};
export type MergeRequest = { baseUrl: string; oursUrl: string; theirsUrl: string; uploadUrl: string; resolutions?: Record<string, "ours" | "theirs" | "base"> };
export type EngineOptions = { timeoutMs: number };

export type EngineConfig = { baseUrl: string; secret: string; bypass?: string };
export type Engine = {
  /** False without ENGINE_SECRET: every call returns "disabled" without touching the network. */
  enabled: boolean;
  diff(request: DiffRequest, options: EngineOptions): Promise<EngineResult<EngineDiff>>;
  merge(request: MergeRequest, options: EngineOptions): Promise<EngineResult<EngineMerge>>;
};

/**
 * Where the functions live: ENGINE_URL, else on a Vercel preview its own deployment (VERCEL_URL), else
 * APP_ORIGIN. Production uses APP_ORIGIN because Vercel's deployment protection covers the generated
 * *.vercel.app URLs but not the production domain. `vercel dev` (VERCEL_ENV=development) also uses
 * APP_ORIGIN, since its VERCEL_URL isn't served over https. Null without ENGINE_SECRET.
 */
export function engineConfig(): EngineConfig | null {
  const secret = process.env.ENGINE_SECRET?.trim();
  if (!secret) return null;
  const vercel = process.env.VERCEL_ENV?.trim() === "preview" ? process.env.VERCEL_URL?.trim() : undefined;
  const baseUrl = process.env.ENGINE_URL?.trim() || (vercel ? `https://${vercel}` : getAppOrigin());
  // Vercel deployment protection blocks server-to-server calls to previews unless this header is sent.
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim() || undefined;
  return { baseUrl: baseUrl.replace(/\/+$/, ""), secret, bypass };
}

/** "timed out", or the network error's name and code (a wrong ENGINE_URL shows up as ENOTFOUND, ECONNREFUSED, ...). */
function describeFetchError(error: unknown): string {
  const e = error as { name?: string; message?: string; cause?: { code?: string; message?: string } } | null;
  if (e?.name === "TimeoutError" || e?.name === "AbortError") return "The engine timed out.";
  return `Couldn't reach the engine: ${e?.name ?? "Error"}: ${e?.cause?.code ?? e?.cause?.message ?? e?.message ?? "unknown"}`.slice(0, 300);
}

export function createEngine(config: EngineConfig | null, fetchImpl: typeof fetch = fetch): Engine {
  async function call<S extends z.ZodType>(path: string, body: Record<string, unknown>, schema: S, { timeoutMs }: EngineOptions): Promise<EngineResult<z.infer<S>>> {
    if (!config) return { ok: false, reason: "disabled" };
    let response: Response;
    try {
      response = await fetchImpl(`${config.baseUrl}${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${config.secret}`,
          ...(config.bypass ? { "x-vercel-protection-bypass": config.bypass } : {}),
        },
        body: JSON.stringify(body),
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      return { ok: false, reason: "unavailable", message: describeFetchError(error) };
    }
    let json: unknown = null;
    try {
      json = await response.json();
    } catch (error) {
      // A timeout while the body is still arriving is an outage, not a bad answer.
      if ((error as Error)?.name === "TimeoutError" || (error as Error)?.name === "AbortError") {
        return { ok: false, reason: "unavailable", message: describeFetchError(error) };
      }
    }
    if (!response.ok) {
      const error = (json as { error?: { message?: unknown; code?: unknown } } | null)?.error;
      const text = typeof error?.message === "string" ? error.message : `HTTP ${response.status}`;
      const code = typeof error?.code === "string" ? error.code : undefined;
      return { ok: false, reason: response.status >= 500 || response.status === 429 ? "unavailable" : "invalid", message: text, ...(code ? { code } : {}) };
    }
    const parsed = schema.safeParse(json);
    if (parsed.success) return { ok: true, value: parsed.data };
    const where = json === null ? "not JSON" : `at ${parsed.error.issues[0]?.path.join(".") || "the top level"}`;
    return { ok: false, reason: "invalid", message: `Unexpected engine response (${where}).` };
  }

  return {
    enabled: config !== null,
    diff: (request, options) => call("/api/engine/diff", {
      before_url: request.beforeUrl, after_url: request.afterUrl,
      ...(request.beforeNativeUrl && request.afterNativeUrl ? {
        before_native_url: request.beforeNativeUrl,
        after_native_url: request.afterNativeUrl,
        ...(request.beforeAudioSettingsUrl ? { before_audio_settings_url: request.beforeAudioSettingsUrl } : {}),
        ...(request.afterAudioSettingsUrl ? { after_audio_settings_url: request.afterAudioSettingsUrl } : {}),
      } : {}),
    }, engineDiffSchema, options),
    merge: (request, options) => call("/api/engine/merge", {
      base_url: request.baseUrl, ours_url: request.oursUrl, theirs_url: request.theirsUrl, upload_url: request.uploadUrl,
      ...(request.resolutions && Object.keys(request.resolutions).length ? { resolutions: request.resolutions } : {}),
    }, engineMergeSchema, options),
  };
}

/** The app's engine for the current environment. */
export const getEngine = (): Engine => createEngine(engineConfig());
