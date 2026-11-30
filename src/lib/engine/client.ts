import "server-only";
import type * as z from "zod";
import { getAppOrigin } from "@/lib/auth/config";
import { engineDiffSchema, engineMergeSchema, type EngineDiff, type EngineMerge } from "./schema";

/**
 * Calls the engine functions (api/engine/*.py, deployed with the website) over HTTP with ENGINE_SECRET.
 * Never throws: every failure comes back as a reason, and callers fall back (to the regex comparison for
 * suggestions, or to an approximate check for pull requests).
 *
 * "unavailable" (network, timeout, 5xx) is worth retrying later; "invalid" (a 4xx or a response that
 * doesn't match the schema) won't change on a retry; "disabled" means no ENGINE_SECRET is configured.
 */

export type EngineFailure = "disabled" | "unavailable" | "invalid";
export type EngineResult<T> = { ok: true; value: T } | { ok: false; reason: EngineFailure; message?: string };

export type DiffRequest = { beforeUrl: string; afterUrl: string; beforeNativeUrl?: string; afterNativeUrl?: string };
export type MergeRequest = { baseUrl: string; oursUrl: string; theirsUrl: string; uploadUrl: string };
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
 * *.vercel.app URLs but not the production domain. Null without ENGINE_SECRET.
 */
export function engineConfig(): EngineConfig | null {
  const secret = process.env.ENGINE_SECRET?.trim();
  if (!secret) return null;
  const vercel = process.env.VERCEL_ENV?.trim() === "production" ? undefined : process.env.VERCEL_URL?.trim();
  const baseUrl = process.env.ENGINE_URL?.trim() || (vercel ? `https://${vercel}` : getAppOrigin());
  // Vercel deployment protection blocks server-to-server calls to previews unless this header is sent.
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim() || undefined;
  return { baseUrl: baseUrl.replace(/\/+$/, ""), secret, bypass };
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
    } catch {
      return { ok: false, reason: "unavailable", message: "The engine didn't answer in time." };
    }
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const message = (json as { error?: { message?: unknown } } | null)?.error?.message;
      const text = typeof message === "string" ? message : `HTTP ${response.status}`;
      return { ok: false, reason: response.status >= 500 || response.status === 429 ? "unavailable" : "invalid", message: text };
    }
    const parsed = schema.safeParse(json);
    return parsed.success ? { ok: true, value: parsed.data } : { ok: false, reason: "invalid", message: "Unexpected engine response." };
  }

  return {
    enabled: config !== null,
    diff: (request, options) => call("/api/engine/diff", {
      before_url: request.beforeUrl, after_url: request.afterUrl,
      ...(request.beforeNativeUrl && request.afterNativeUrl ? { before_native_url: request.beforeNativeUrl, after_native_url: request.afterNativeUrl } : {}),
    }, engineDiffSchema, options),
    merge: (request, options) => call("/api/engine/merge", {
      base_url: request.baseUrl, ours_url: request.oursUrl, theirs_url: request.theirsUrl, upload_url: request.uploadUrl,
    }, engineMergeSchema, options),
  };
}

/** The app's engine for the current environment. */
export const getEngine = (): Engine => createEngine(engineConfig());
