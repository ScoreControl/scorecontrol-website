import { afterEach, describe, expect, it, vi } from "vitest";
import { createEngine, engineConfig } from "@/lib/engine/client";
import { diffSnapshots, scoreRefs } from "@/lib/engine/scores";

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
      [async () => json(429, { error: { message: "slow down" } }), "unavailable"],
      [async () => json(422, { error: { code: "STORAGE_REJECTED", message: "HTTP 403" } }), "invalid"],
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
    // The engine's code rides along, so a corrupt file can be told apart from other rejections.
    const unreadable = await createEngine(config, vi.fn(async () => json(422, { error: { code: "UNREADABLE_SCORE", message: "no score inside" } })) as unknown as typeof fetch)
      .diff({ beforeUrl: "a", afterUrl: "b" }, options);
    expect(unreadable).toEqual({ ok: false, reason: "invalid", message: "no score inside", code: "UNREADABLE_SCORE" });
    // A schema mismatch says where, so an engine version bump is easy to trace.
    const shape = await createEngine(config, vi.fn(async () => json(200, { engine: "v", cost: "lots" })) as unknown as typeof fetch)
      .diff({ beforeUrl: "a", afterUrl: "b" }, options);
    expect(shape).toMatchObject({ ok: false, reason: "invalid", message: expect.stringContaining("at cost") });
  });

  it("says what actually went wrong: a timeout, a timeout mid-body, or an unreachable host", async () => {
    const timeout = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    const call = (respond: () => Promise<Response>) => createEngine(config, vi.fn(respond) as unknown as typeof fetch).diff({ beforeUrl: "a", afterUrl: "b" }, options);
    expect(await call(async () => { throw timeout(); })).toEqual({ ok: false, reason: "unavailable", message: "The engine timed out." });
    const midBody = new Response(new ReadableStream({ start(controller) { controller.error(timeout()); } }), { status: 200 });
    expect(await call(async () => midBody)).toEqual({ ok: false, reason: "unavailable", message: "The engine timed out." });
    const dns = Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
    expect(await call(async () => { throw dns; })).toEqual({ ok: false, reason: "unavailable", message: "Couldn't reach the engine: TypeError: ENOTFOUND" });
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
    // `vercel dev` sets VERCEL_URL to a local host that isn't served over https.
    vi.stubEnv("VERCEL_ENV", "development");
    vi.stubEnv("VERCEL_URL", "localhost:3000");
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

  it("extracts scoreRefs for both uncompressed MUSICXML and compressed MXL primaries", () => {
    const musicxmlSnap = {
      primary: { path: "sonata.musicxml", sha256: "a", storagePath: "p/a", role: "PRIMARY", format: "MUSICXML" },
      files: [
        { path: "sonata.musicxml", sha256: "a", storagePath: "p/a", role: "PRIMARY", format: "MUSICXML" },
        { path: "sonata.mscx", sha256: "b", storagePath: "p/b", role: "NATIVE", format: "MSCX" },
      ],
    };
    const mxlSnap = {
      primary: { path: "song.mxl", sha256: "c", storagePath: "p/c", role: "PRIMARY", format: "MXL" },
      files: [
        { path: "song.mxl", sha256: "c", storagePath: "p/c", role: "PRIMARY", format: "MXL" },
        { path: "song.mscz", sha256: "d", storagePath: "p/d", role: "NATIVE", format: "MSCZ" },
      ],
    };
    const nativeOnly = {
      primary: { path: "merged.mscz", sha256: "e", storagePath: "p/e", role: "PRIMARY", format: "MSCZ" },
      files: [{ path: "merged.mscz", sha256: "e", storagePath: "p/e", role: "PRIMARY", format: "MSCZ" }],
    };
    expect(scoreRefs(musicxmlSnap)).toEqual({ primary: "p/a", native: "p/b" });
    expect(scoreRefs(mxlSnap)).toEqual({ primary: "p/c", native: "p/d" });
    expect(scoreRefs(nativeOnly)).toBeNull();
  });

  it("extracts and forwards optional audiosettings.json URLs alongside native scores", async () => {
    const beforeSnap = {
      primary: { path: "sonata.musicxml", sha256: "a", storagePath: "p/a", role: "PRIMARY", format: "MUSICXML" },
      files: [
        { path: "sonata.musicxml", sha256: "a", storagePath: "p/a", role: "PRIMARY", format: "MUSICXML" },
        { path: "sonata.mscx", sha256: "b", storagePath: "p/b", role: "NATIVE", format: "MSCX" },
        { path: "audiosettings.json", sha256: "as1", storagePath: "p/as1", role: "ATTACHMENT", format: "OTHER" },
      ],
    };
    const afterSnap = {
      primary: { path: "sonata.musicxml", sha256: "a", storagePath: "p/a", role: "PRIMARY", format: "MUSICXML" },
      files: [
        { path: "sonata.musicxml", sha256: "a", storagePath: "p/a", role: "PRIMARY", format: "MUSICXML" },
        { path: "sonata.mscx", sha256: "b", storagePath: "p/b", role: "NATIVE", format: "MSCX" },
        { path: "audiosettings.json", sha256: "as2", storagePath: "p/as2", role: "ATTACHMENT", format: "OTHER" },
      ],
    };
    expect(scoreRefs(beforeSnap)).toEqual({ primary: "p/a", native: "p/b", audioSettings: "p/as1" });

    const fetchImpl = vi.fn(async () => json(200, diffBody));
    const engine = createEngine(config, fetchImpl as unknown as typeof fetch);
    const result = await diffSnapshots(
      { engine, link: async (path) => `https://s/${path}` },
      beforeSnap,
      afterSnap,
      1000,
    );
    expect(result).toEqual({ ok: true, value: diffBody });
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual({
      before_url: "https://s/p/a",
      after_url: "https://s/p/a",
      before_native_url: "https://s/p/b",
      after_native_url: "https://s/p/b",
      before_audio_settings_url: "https://s/p/as1",
      after_audio_settings_url: "https://s/p/as2",
    });
  });
});
