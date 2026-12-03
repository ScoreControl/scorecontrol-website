import type { NextRequest } from "next/server";
import * as z from "zod";
import { readJson } from "@/lib/auth/http";
import { validate } from "@/lib/auth/validation";
import { apiJson, withApiRoute } from "@/lib/api/route";
import {
  deleteUserAnthropicKey,
  getUserAnthropicKeyStatus,
  setUserAnthropicKey,
} from "@/lib/llm/user-key";

const setKeySchema = z.strictObject({
  apiKey: z.string().trim().min(20).max(300),
});

/** GET /api/auth/llm-key — returns whether the signed-in user has a personal Anthropic key saved. */
export const GET = (request: NextRequest) =>
  withApiRoute(request, async (caller) => {
    return apiJson(await getUserAnthropicKeyStatus(caller.id));
  });

/** PUT /api/auth/llm-key — encrypts and stores the signed-in user's personal Anthropic API key. */
export const PUT = (request: NextRequest) =>
  withApiRoute(request, async (caller) => {
    const input = validate(setKeySchema, await readJson(request, { checkOrigin: false }));
    return apiJson(await setUserAnthropicKey(caller.id, input.apiKey));
  });

/** DELETE /api/auth/llm-key — removes the user's personal key (falling back to the server key). */
export const DELETE = (request: NextRequest) =>
  withApiRoute(request, async (caller) => {
    return apiJson(await deleteUserAnthropicKey(caller.id));
  });
