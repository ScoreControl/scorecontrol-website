import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { Anthropic as PostHogAnthropic } from "@posthog/ai/anthropic";
import { getPostHogServer } from "@/lib/posthog-server";

/** The one model the app calls. Contract section 11, decision 3. */
export const LLM_MODEL = "claude-haiku-5-5";
/** What clients see as a suggestion's `model`. */
export const LLM_MODEL_LABEL = `anthropic/${LLM_MODEL}`;

/**
 * Haiku 5.5 prices for prompts up to 100K tokens, in nano-dollars (1e-9 USD) per token:
 * $0.10 per 1M input tokens and $0.50 per 1M output tokens. Prompts here stay far below 100K.
 */
export const PRICE_NANO = { input: 100, output: 500 };

/**
 * An Anthropic client whose calls are captured as PostHog AI Observability generations. Falls back to the
 * plain client when PostHog is not configured, so the app keeps working without it.
 */
export function createAnthropic(apiKey: string): Anthropic {
  const posthog = getPostHogServer();
  return posthog ? new PostHogAnthropic({ apiKey, posthog }) : new Anthropic({ apiKey });
}

let cached: { key: string; client: Anthropic } | undefined;

/** The shared client, or null when ANTHROPIC_API_KEY is unset (the app then uses its rule-based text). */
export function getAnthropic(): Anthropic | null {
  const key = process.env.ANTHROPIC_API_KEY?.trim();
  if (!key) return null;
  if (cached?.key !== key) cached = { key, client: createAnthropic(key) };
  return cached.client;
}
