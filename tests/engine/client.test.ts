import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine, engineConfig } from "@/lib/engine/client";

const config = { baseUrl: "https://app.example", secret: "s3cret" };
const options = { timeoutMs: 1000 };
const diffBody = { engine: "v", cost: 2, truncated: false, audio: null, metadata: null,
  changes: [{ measure: "2", staff: 1, beat: "1.0", kind: "Note", before: "C4", after: "D4" }] };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => { vi.unstubAllEnvs(); });

describe("engine client", () => {
  it("posts the request with the secret and parses the diff", async () => {
    const fetchImpl = vi.fn(async () => json(200, diffBody));
    const engine = createEngine({ ...config, bypass: "byp" }, fetchImpl as unknown as typeof fetch);
    const result = await engine.diff({ beforeUrl: "https://s/a", afterUrl: "https://s/b", beforeNativeUrl: "https://s/c" }, options);
    expect(result).toEqual({ ok: true, value: diffBody });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://app.example/api/engine/diff");
    expect(init.headers).toMatchObject({ authorization: "Bearer s3cret", "x-vercel-protection-bypass": "byp" });
    // Natives are only sent as a pair.
    expect(JSON.parse(init.body as string)).toEqual({ before_url: "https://s/a", after_url: "https://s/b" });
  });

  it("maps failures to retryable or permanent reasons and never throws", async () => {
    const cases: [() => Promise<Response>, string][] = [
      [async () => { throw new DOMException("timeout", "TimeoutError"); }, "unavailable"],
      [async () => json(502, { error: { code: "STORAGE_UNAVAILABLE", message: "down" } }), "unavailable"],
      [async () => json(400, { error: { code: "INVALID_REQUEST", message: "bad link" } }), "invalid"],
      [async () => json(404, { error: { code: "NOT_FOUND", message: "Not found." } }), "invalid"],
      [async () => json(200, { unexpected: true }), "invalid"],
      [async () => new Response("not json", { status: 200 }), "invalid"],
    ];
    for (const [respond, reason] of cases) {
      const engine = createEngine(config, vi.fn(respond) as unknown as typeof fetch);
      expect(await engine.diff({ beforeUrl: "a", afterUrl: "b" }, options)).toMatchObject({ ok: false, reason });
    }
    const failing = await createEngine(config, vi.fn(async () => json(400, { error: { message: "bad link" } })) as unknown as typeof fetch)
      .merge({ baseUrl: "a", oursUrl: "b", theirsUrl: "c", uploadUrl: "d" }, options);
    expect(failing).toEqual({ ok: false, reason: "invalid", message: "bad link" });
  });

  it("is disabled without a secret, and calls its own preview or the production origin by default", async () => {
    expect(await createEngine(null).diff({ beforeUrl: "a", afterUrl: "b" }, options)).toEqual({ ok: false, reason: "disabled" });
    vi.stubEnv("ENGINE_SECRET", "");
    expect(engineConfig()).toBeNull();
    vi.stubEnv("ENGINE_SECRET", "x");
    vi.stubEnv("ENGINE_URL", "");
    vi.stubEnv("VERCEL_URL", "preview-123.vercel.app");
    vi.stubEnv("VERCEL_ENV", "preview");
    expect(engineConfig()).toMatchObject({ baseUrl: "https://preview-123.vercel.app", secret: "x" });
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("APP_ORIGIN", "https://scorecontrol.example");
    expect(engineConfig()?.baseUrl).toBe("https://scorecontrol.example");
    vi.stubEnv("ENGINE_URL", "https://engine.example/");
    expect(engineConfig()?.baseUrl).toBe("https://engine.example");
  });

  it("parses a merge with conflicts", async () => {
    const merge = { engine: "v", success: false, stats: { measures_unchanged: 3 }, merged: null, conflicts: [{
      layer: "notation", location: "staff 1, measure 2", description: "Conflicting edits", base_summary: "a",
      ours_summary: "b", theirs_summary: "c", staff_id: "1", measure_number: 2, resolution: "unresolved" }] };
    const engine = createEngine(config, vi.fn(async () => json(200, merge)) as unknown as typeof fetch);
    expect(await engine.merge({ baseUrl: "a", oursUrl: "b", theirsUrl: "c", uploadUrl: "d" }, options)).toEqual({ ok: true, value: merge });
  });
});
