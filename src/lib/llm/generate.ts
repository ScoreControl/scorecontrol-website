import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type * as z from "zod";
import { createAnthropic, getAnthropic, LLM_MODEL, PRICE_NANO } from "./client";
import { getPostHogServer } from "@/lib/posthog-server";
import { getBudget, type Budget } from "./budget";
import { getUserAnthropicKey } from "./user-key";

/**
 * One structured-output call to Claude Haiku 5.5, inside the spend caps. Every expected failure comes
 * back as a reason, and callers fall back to their rule-based text. Only a programming error (not an
 * SDK or API error) is thrown, so it shows up in the job's last_error or the route's 500.
 *
 * Retries: the SDK retries 408, 409, 429, 5xx, and connection errors itself (exponential backoff,
 * honoring retry-after) up to `maxRetries` times, each attempt limited to `timeoutMs`; `deadlineMs`
 * bounds the whole call. Errors that mean the key itself is unusable (401-404, or a 400 about credit or
 * billing) pause every call for an hour, so a dead key isn't hit on each request. Any other 4xx is a
 * problem with this one request ("invalid") and pauses nothing.
 */

/**
 * Why there's no LLM output. "unavailable" is the only one worth retrying later: the API, the key, or
 * the spend store is failing. The rest won't change on a retry of the same request.
 */
export type LlmFailure = "disabled" | "skipped" | "paused" | "over_budget" | "refused" | "invalid" | "unavailable";
export type LlmResult<T> = { ok: true; output: T } | { ok: false; reason: LlmFailure };

export type LlmRequest<S extends z.ZodType> = {
  /** Whose daily cap pays for the call. */
  userId: string;
  system: string;
  prompt: string;
  schema: S;
  maxTokens: number;
  timeoutMs: number;
  deadlineMs: number;
};
export type LlmDeps = { client: Pick<Anthropic, "messages"> | null; budget: Budget | null; byok?: boolean };
export type Generate = <S extends z.ZodType>(request: LlmRequest<S>) => Promise<LlmResult<z.infer<S>>>;

const MAX_RETRIES = 2;
// No conversation concept here, so the server process run is the AI Observability session.
const AI_SESSION_ID = `server-${crypto.randomUUID()}`;
const KEY_PROBLEMS = new Set([401, 402, 403, 404]);

/** True when the error means every call would fail the same way, not just this request. */
function keyProblem(error: InstanceType<typeof Anthropic.APIError>) {
  return KEY_PROBLEMS.has(error.status!) || (error.status === 400 && /credit|billing/i.test(error.message));
}
const retryable = (status: number) => status === 408 || status === 409 || status === 429 || status >= 500;

/** Worst case for a prompt: about 3 characters per token, plus every output token allowed. */
export function estimateNano(system: string, prompt: string, maxTokens: number) {
  return (Math.ceil((system.length + prompt.length) / 3) + 100) * PRICE_NANO.input + maxTokens * PRICE_NANO.output;
}

export function costNano(usage: Anthropic.Usage) {
  const input = usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0);
  return input * PRICE_NANO.input + usage.output_tokens * PRICE_NANO.output;
}

export async function generateWith<S extends z.ZodType>(deps: LlmDeps, request: LlmRequest<S>): Promise<LlmResult<z.infer<S>>> {
  const { client, budget, byok = false } = deps;
  if (!client || (!byok && !budget)) return { ok: false, reason: "disabled" };
  const estimate = estimateNano(request.system, request.prompt, request.maxTokens);
  let reservation: Awaited<ReturnType<Budget["reserve"]>> = null;
  if (!byok && budget) {
    try {
      if (await budget.paused()) return { ok: false, reason: "paused" };
      reservation = await budget.reserve(request.userId, estimate);
    } catch {
      // The spend store is unreachable: no call without a working cap, but a later retry may succeed.
      return { ok: false, reason: "unavailable" };
    }
    if (!reservation) return { ok: false, reason: "over_budget" };
  }

  // PostHog AI Observability: one trace per call, attributed to the user whose request triggered it.
  const posthogParams = {
    posthogDistinctId: request.userId,
    posthogTraceId: crypto.randomUUID(),
    posthogProperties: { $ai_session_id: AI_SESSION_ID },
  };
  let response;
  try {
    response = await client.messages.parse({
      ...posthogParams,
      model: LLM_MODEL,
      max_tokens: request.maxTokens,
      system: request.system,
      messages: [{ role: "user", content: request.prompt }],
      // Short, schema-shaped answers: no thinking and low effort keep latency and cost down.
      thinking: { type: "disabled" },
      output_config: { effort: "low", format: zodOutputFormat(request.schema) },
    }, { timeout: request.timeoutMs, maxRetries: MAX_RETRIES, signal: AbortSignal.timeout(request.deadlineMs) });
  } catch (error) {
    if (error instanceof Anthropic.APIError && error.status !== undefined) {
      // An HTTP error response means no tokens were generated.
      await reservation?.settle(0);
      if (keyProblem(error)) {
        // Never pause the shared deployment circuit breaker for a user's personal BYOK key.
        if (!byok && budget) await budget.pause();
        else return { ok: false, reason: "invalid" };
      } else if (!retryable(error.status)) {
        return { ok: false, reason: "invalid" };
      }
      return { ok: false, reason: "unavailable" };
    }
    // Timeouts and aborts may still be billed, and a parse failure was; keep the estimate counted.
    await reservation?.settle(estimate);
    if (error instanceof Anthropic.APIError) return { ok: false, reason: "unavailable" };
    if (error instanceof Anthropic.AnthropicError) return { ok: false, reason: "invalid" };
    throw error;
  }

  await reservation?.settle(costNano(response.usage));
  if (response.stop_reason === "refusal") return { ok: false, reason: "refused" };
  if (response.stop_reason !== "end_turn" || response.parsed_output == null) return { ok: false, reason: "invalid" };
  return { ok: true, output: response.parsed_output as z.infer<S> };
}

/**
 * Uses the calling user's saved BYOK Anthropic key when configured (bypassing shared spend caps),
 * falling back to the deployment's ANTHROPIC_API_KEY + budget caps when unset.
 */
export const generate: Generate = async (request) => {
  const userKey = await getUserAnthropicKey(request.userId);
  if (userKey) {
    return generateAndFlush({ client: createAnthropic(userKey), budget: null, byok: true }, request);
  }
  return generateAndFlush({ client: getAnthropic(), budget: getBudget() }, request);
};

/** Sends the call's captured generation before the request or job ends; never fails or stalls the result. */
async function generateAndFlush<S extends z.ZodType>(deps: LlmDeps, request: LlmRequest<S>) {
  try {
    return await generateWith(deps, request);
  } finally {
    await getPostHogServer()?.flush().catch(() => {});
  }
}
