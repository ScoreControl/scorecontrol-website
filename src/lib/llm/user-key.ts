import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/lib/db";
import { apiError } from "@/lib/api/errors";

/**
 * Per-user BYOK Anthropic API key storage (encrypted at rest with AES-256-GCM in Supabase Postgres).
 * Because every LLM feature (suggestions, commit summaries, conflict notes) runs on the server keyed
 * by `userId`, a key saved on the website automatically persists for MuseScore plugin requests too.
 */

export type UserLlmKeyStatus = {
  configured: boolean;
  last4: string | null;
  updatedAt: string | null;
};

const ALGO = "aes-256-gcm";
const PREFIX = "v1";

function encryptionKey(): Buffer | null {
  const raw =
    process.env.LLM_KEY_ENCRYPTION_SECRET?.trim() ||
    process.env.SUPABASE_SECRET_KEY?.trim() ||
    "";
  if (!raw) return null;
  return createHash("sha256").update(`scorecontrol:llm-key:v1:${raw}`).digest();
}

export function encryptApiKey(plaintext: string): string {
  const key = encryptionKey();
  if (!key) throw apiError("SERVICE_UNAVAILABLE", "Key encryption is not configured on this server.");
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGO, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}:${iv.toString("base64")}:${tag.toString("base64")}:${ciphertext.toString("base64")}`;
}

export function decryptApiKey(encoded: string): string | null {
  const key = encryptionKey();
  if (!key) return null;
  const parts = encoded.split(":");
  if (parts.length !== 4 || parts[0] !== PREFIX) return null;
  try {
    const iv = Buffer.from(parts[1], "base64");
    const tag = Buffer.from(parts[2], "base64");
    const ciphertext = Buffer.from(parts[3], "base64");
    const decipher = createDecipheriv(ALGO, key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function validateAnthropicKey(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length < 20 || trimmed.length > 300 || /\s/.test(trimmed)) {
    throw apiError("VALIDATION_FAILED", "Anthropic API keys must be 20–300 non-whitespace characters.");
  }
  if (!trimmed.startsWith("sk-ant-")) {
    throw apiError("VALIDATION_FAILED", 'Anthropic API keys should start with "sk-ant-".');
  }
  return trimmed;
}

export async function getUserAnthropicKeyStatus(
  userId: string,
  db: PrismaClient = getDb(),
): Promise<UserLlmKeyStatus> {
  const row = await db.userLlmKey.findUnique({
    where: { userId },
    select: { keyLast4: true, updatedAt: true },
  });
  if (!row) return { configured: false, last4: null, updatedAt: null };
  return {
    configured: true,
    last4: row.keyLast4,
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Returns the user's decrypted BYOK Anthropic API key, or null when none is saved (or unreadable). */
export async function getUserAnthropicKey(
  userId: string,
  db?: PrismaClient,
): Promise<string | null> {
  if (!userId) return null;
  try {
    const client = db ?? getDb();
    const row = await client.userLlmKey.findUnique({
      where: { userId },
      select: { encryptedKey: true },
    });
    if (!row) return null;
    return decryptApiKey(row.encryptedKey);
  } catch {
    return null;
  }
}

export async function setUserAnthropicKey(
  userId: string,
  rawKey: string,
  db: PrismaClient = getDb(),
): Promise<UserLlmKeyStatus> {
  const apiKey = validateAnthropicKey(rawKey);
  const encryptedKey = encryptApiKey(apiKey);
  const keyLast4 = apiKey.slice(-4);
  const row = await db.userLlmKey.upsert({
    where: { userId },
    create: { userId, encryptedKey, keyLast4 },
    update: { encryptedKey, keyLast4 },
    select: { keyLast4: true, updatedAt: true },
  });
  return {
    configured: true,
    last4: row.keyLast4,
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function deleteUserAnthropicKey(
  userId: string,
  db: PrismaClient = getDb(),
): Promise<UserLlmKeyStatus> {
  await db.userLlmKey.deleteMany({ where: { userId } });
  return { configured: false, last4: null, updatedAt: null };
}
