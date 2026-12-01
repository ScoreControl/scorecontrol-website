import Anthropic from "@anthropic-ai/sdk";
import * as z from "zod";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBudget, getBudget, memoryStore, NANO_PER_USD } from "@/lib/llm/budget";
import { costNano, estimateNano, generateWith, type LlmDeps, type LlmRequest } from "@/lib/llm/generate";

const schema = z.object({ message: z.string(), summary: z.string() });
const request: LlmRequest<typeof schema> = { userId: "u1", system: "sys", prompt: "prompt", schema, maxTokens: 400, timeoutMs: 1000, deadlineMs: 2000 };
const usage = (input: number, output: number) => ({ input_tokens: input, output_tokens: output, cache_creation_input_tokens: null, cache_read_input_tokens: null }) as Anthropic.Usage;
const reply = (fields: Record<string, unknown>) => ({ stop_reason: "end_turn", usage: usage(1000, 100), parsed_output: { message: "Fix bar 2", summary: "s" }, ...fields });

/** A fake client whose parse() resolves or rejects with `result`. */
function client(result: unknown) {
  const parse = vi.fn(async () => { if (result instanceof Error) throw result; return result; });
  return { parse, client: { messages: { parse } } as unknown as LlmDeps["client"] };
}
const httpError = (status: number, message = "m") =>
  Anthropic.APIError.generate(status, { type: "error", error: { type: "x", message } }, message, new Headers());
const brokenStore = () => ({ incrBy: async () => { throw new Error("down"); }, exists: async () => { throw new Error("down"); }, setFlag: async () => {} });

afterEach(() => { vi.unstubAllEnvs(); });

describe("budget", () => {
  it("reserves under both caps, settles to the real cost, and refuses past a cap", async () => {
    vi.stubEnv("LLM_DAILY_USER_CAP_USD", "0.001");
    vi.stubEnv("LLM_DAILY_GLOBAL_CAP_USD", "0.0013");
    const store = memoryStore();
    const budget = createBudget(store, () => new Date("2026-11-23T12:00:00Z"));
    const first = await budget.reserve("a", 900_000);
    expect(first).not.toBeNull();
    await first!.settle(400_000);
    expect(await store.incrBy("scorecontrol:llm:spend:user:a:2026-11-23", 0, 60)).toBe(400_000);

    expect(await budget.reserve("a", 700_000)).toBeNull(); // user: 400k + 700k > 1M
    expect(await store.incrBy("scorecontrol:llm:spend:user:a:2026-11-23", 0, 60)).toBe(400_000); // refused holds are released
    expect(await budget.reserve("b", 1_000_000)).toBeNull(); // global: 400k + 1M > 1.3M
    expect(await budget.reserve("b", 1_000_000 - 400_000)).not.toBeNull();
  });

  it("starts a new day at zero and treats a malformed cap as zero", async () => {
    vi.stubEnv("LLM_DAILY_USER_CAP_USD", "0.001");
    let now = new Date("2026-11-23T23:59:00Z");
    const budget = createBudget(memoryStore(), () => now);
    expect(await budget.reserve("a", 1_000_000)).not.toBeNull();
    expect(await budget.reserve("a", 1)).toBeNull();
    now = new Date("2026-11-24T00:01:00Z");
    expect(await budget.reserve("a", 1)).not.toBeNull();
    vi.stubEnv("LLM_DAILY_USER_CAP_USD", "lots");
    expect(await budget.reserve("c", 1)).toBeNull();
  });

  it("pauses for an hour, and a failing store throws instead of answering", async () => {
    let clock = 0;
    const budget = createBudget(memoryStore(() => clock));
    expect(await budget.paused()).toBe(false);
    await budget.pause();
    expect(await budget.paused()).toBe(true);
    clock += 60 * 60_000;
    expect(await budget.paused()).toBe(false);

    const broken = createBudget(brokenStore());
    await expect(broken.paused()).rejects.toThrow("down");
    await expect(broken.reserve("a", 1)).rejects.toThrow("down");
  });

  it("settles a reservation only once", async () => {
    const store = memoryStore();
    const reservation = await createBudget(store, () => new Date("2026-11-23T12:00:00Z")).reserve("a", 1000);
    await reservation!.settle(400);
    await reservation!.settle(0);
    expect(await store.incrBy("scorecontrol:llm:spend:user:a:2026-11-23", 0, 60)).toBe(400);
  });

  it("has no budget in production without Redis, and a memory budget elsewhere", () => {
    vi.stubEnv("UPSTASH_REDIS_REST_URL", "");
    vi.stubEnv("UPSTASH_REDIS_REST_TOKEN", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(getBudget()).toBeNull();
    vi.stubEnv("NODE_ENV", "development");
    expect(getBudget()).not.toBeNull();
  });
});

describe("generateWith", () => {
  const budget = () => createBudget(memoryStore());

  it("calls Haiku 5.5 with structured output, no thinking, low effort, and the timeouts", async () => {
    const { parse, client: c } = client(reply({}));
    const result = await generateWith({ client: c, budget: budget() }, request);
    expect(result).toEqual({ ok: true, output: { message: "Fix bar 2", summary: "s" } });
    const [body, options] = parse.mock.calls[0] as unknown as [Record<string, unknown>, Record<string, unknown>];
    expect(body).toMatchObject({
      model: "claude-haiku-5-5", max_tokens: 400, system: "sys", messages: [{ role: "user", content: "prompt" }],
      thinking: { type: "disabled" }, output_config: { effort: "low", format: expect.objectContaining({ type: "json_schema" }) },
    });
    expect(options).toMatchObject({ timeout: 1000, maxRetries: 2, signal: expect.any(AbortSignal) });
  });

  it("charges the real cost: $0.10 / $0.50 per million tokens", () => {
    expect(costNano(usage(1_000_000, 0))).toBe(0.1 * NANO_PER_USD);
    expect(costNano(usage(0, 1_000_000))).toBe(0.5 * NANO_PER_USD);
    expect(estimateNano("a".repeat(300), "", 400)).toBe(200 * 100 + 400 * 500);
  });

  it("is disabled without a client or budget, and skips the call when paused or over budget", async () => {
    const { parse, client: c } = client(reply({}));
    expect(await generateWith({ client: null, budget: budget() }, request)).toEqual({ ok: false, reason: "disabled" });
    expect(await generateWith({ client: c, budget: null }, request)).toEqual({ ok: false, reason: "disabled" });
    const paused = budget();
    await paused.pause();
    expect(await generateWith({ client: c, budget: paused }, request)).toEqual({ ok: false, reason: "paused" });
    vi.stubEnv("LLM_DAILY_USER_CAP_USD", "0");
    expect(await generateWith({ client: c, budget: budget() }, request)).toEqual({ ok: false, reason: "over_budget" });
    // An unreachable spend store is an outage worth retrying, never an uncapped call.
    expect(await generateWith({ client: c, budget: createBudget(brokenStore()) }, request)).toEqual({ ok: false, reason: "unavailable" });
    expect(parse).not.toHaveBeenCalled();
  });

  it("reports refusals, truncation, and unparsed output", async () => {
    for (const [fields, reason] of [
      [{ stop_reason: "refusal" }, "refused"], [{ stop_reason: "max_tokens" }, "invalid"], [{ parsed_output: null }, "invalid"],
    ] as const) {
      expect(await generateWith({ client: client(reply(fields)).client, budget: budget() }, request)).toEqual({ ok: false, reason });
    }
  });

  it("pauses every call after a key or billing error, but not after a rate limit or timeout", async () => {
    for (const error of [httpError(401), httpError(402), httpError(403), httpError(404), httpError(400, "Your credit balance is too low to access the API.")]) {
      const b = budget();
      expect(await generateWith({ client: client(error).client, budget: b }, request)).toEqual({ ok: false, reason: "unavailable" });
      expect(await b.paused()).toBe(true);
    }
    for (const error of [httpError(429), httpError(529), new Anthropic.APIConnectionTimeoutError()]) {
      const b = budget();
      expect(await generateWith({ client: client(error).client, budget: b }, request)).toEqual({ ok: false, reason: "unavailable" });
      expect(await b.paused()).toBe(false);
    }
  });

  it("fails only the one request on any other 4xx, without pausing", async () => {
    for (const status of [400, 413, 422]) {
      const b = budget();
      expect(await generateWith({ client: client(httpError(status, "prompt is malformed")).client, budget: b }, request)).toEqual({ ok: false, reason: "invalid" });
      expect(await b.paused()).toBe(false);
    }
  });

  it("reports unparsable output as invalid, and rethrows a programming error", async () => {
    const parseError = new Anthropic.AnthropicError("Failed to parse structured output");
    expect(await generateWith({ client: client(parseError).client, budget: budget() }, request)).toEqual({ ok: false, reason: "invalid" });
    await expect(generateWith({ client: client(new TypeError("boom")).client, budget: budget() }, request)).rejects.toThrow("boom");
  });

  it("refunds failed HTTP calls and keeps timeouts counted", async () => {
    vi.stubEnv("LLM_DAILY_USER_CAP_USD", "0.0003"); // room for one worst-case estimate (about $0.00022)
    const b = budget();
    await generateWith({ client: client(httpError(529)).client, budget: b }, request);
    await generateWith({ client: client(new Anthropic.APIConnectionTimeoutError()).client, budget: b }, request);
    expect(await generateWith({ client: client(reply({})).client, budget: b }, request)).toEqual({ ok: false, reason: "over_budget" });
  });
});
