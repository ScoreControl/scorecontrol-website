import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Anthropic from "@anthropic-ai/sdk";
import * as z from "zod";
import { decryptApiKey, encryptApiKey, validateAnthropicKey } from "@/lib/llm/user-key";
import { generateWith } from "@/lib/llm/generate";
import type { Budget } from "@/lib/llm/budget";

describe("BYOK user Anthropic API keys", () => {
  const prevSecret = process.env.LLM_KEY_ENCRYPTION_SECRET;

  beforeEach(() => {
    process.env.LLM_KEY_ENCRYPTION_SECRET = "test-encryption-secret-for-vitest";
  });

  afterEach(() => {
    if (prevSecret === undefined) delete process.env.LLM_KEY_ENCRYPTION_SECRET;
    else process.env.LLM_KEY_ENCRYPTION_SECRET = prevSecret;
  });

  it("encrypts and decrypts keys with AES-256-GCM and rejects tampered ciphertext", () => {
    const key = "sk-ant-api03-example-key-1234567890abcdef";
    const encrypted = encryptApiKey(key);
    expect(encrypted).not.toContain(key);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(decryptApiKey(encrypted)).toBe(key);
    expect(decryptApiKey(encrypted.slice(0, -2) + "XX")).toBeNull();
  });

  it("validates Anthropic key prefix and format", () => {
    expect(validateAnthropicKey("  sk-ant-api03-valid-key-1234567890  ")).toBe("sk-ant-api03-valid-key-1234567890");
    expect(() => validateAnthropicKey("sk-openai-12345678901234567890")).toThrow(/sk-ant-/);
    expect(() => validateAnthropicKey("sk-ant-short")).toThrow(/20–300/);
  });

  it("runs BYOK calls without a shared budget and never triggers global pause on 401", async () => {
    const schema = z.object({ text: z.string() });
    const okClient = {
      messages: {
        parse: vi.fn(async () => ({
          stop_reason: "end_turn",
          parsed_output: { text: "ok" },
          usage: { input_tokens: 10, output_tokens: 5 },
        })),
      },
    } as unknown as Pick<Anthropic, "messages">;

    const res = await generateWith(
      { client: okClient, budget: null, byok: true },
      { userId: "u1", system: "s", prompt: "p", schema, maxTokens: 32, timeoutMs: 1000, deadlineMs: 2000 },
    );
    expect(res).toEqual({ ok: true, output: { text: "ok" } });

    const pause = vi.fn(async () => {});
    const budget = { paused: vi.fn(), reserve: vi.fn(), pause } as unknown as Budget;
    const badClient = {
      messages: {
        parse: vi.fn(async () => {
          throw new Anthropic.AuthenticationError(401, { error: { message: "invalid key" } }, "invalid key", new Headers());
        }),
      },
    } as unknown as Pick<Anthropic, "messages">;

    const failed = await generateWith(
      { client: badClient, budget, byok: true },
      { userId: "u1", system: "s", prompt: "p", schema, maxTokens: 32, timeoutMs: 1000, deadlineMs: 2000 },
    );
    expect(failed).toEqual({ ok: false, reason: "invalid" });
    expect(pause).not.toHaveBeenCalled();
  });
});
