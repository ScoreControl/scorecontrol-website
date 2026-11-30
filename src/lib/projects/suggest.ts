import "server-only";
import type { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/lib/db";
import { apiError } from "@/lib/api/errors";
import { requireProjectRole } from "@/lib/api/roles";
import { MAX_FILE_BYTES, type SuggestionResponse, type suggestionMetadataSchema } from "@/lib/api/contract";
import { downloadBlob } from "@/lib/storage";
import { LLM_MODEL_LABEL } from "@/lib/llm/client";
import { generate as generateDefault, type Generate } from "@/lib/llm/generate";
import { diffSuggestion, initialSuggestion, RULES_MODEL, type FileVersion } from "@/lib/suggestions/rules";
import { writeWithLlm } from "@/lib/suggestions/llm";
import { parentSnapshot } from "./snapshots";
import { resolveCommit } from "./service";
import type { UploadedFile } from "./commit";
import { createHash } from "node:crypto";

// Section 9 of docs/api-contract.md. Claude Haiku 5.5 writes the suggestion when a key is configured
// and the caller's daily cap allows; otherwise, and on any LLM failure, the free rule-based text.

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
/** Contract: suggestions answer within about 10 seconds. Leaves time for the database and download. */
const LLM_TIMING = { timeoutMs: 4_000, deadlineMs: 7_000 };

/**
 * Editor and up. Advisory: the plugin falls back to an empty box on any error, so this never
 * blocks committing. A parentHash the project doesn't have is treated as a first commit.
 */
export async function suggestCommitMessage(userId: string, projectId: string, metadata: z.output<typeof suggestionMetadataSchema>,
  parts: Map<string, UploadedFile>, db: PrismaClient = getDb(), download = downloadBlob, generate: Generate = generateDefault): Promise<SuggestionResponse> {
  await requireProjectRole(userId, projectId, "editor", db);
  const files: (FileVersion & { role: string })[] = metadata.files.map((entry) => {
    const part = parts.get(entry.field);
    if (!part) throw apiError("INVALID_REQUEST", `Missing the file part "${entry.field}" for ${entry.path}.`);
    if (part.bytes.byteLength > MAX_FILE_BYTES) throw apiError("FILE_TOO_LARGE", `${entry.path} is larger than 25 MB.`);
    return { path: entry.path, sha256: sha256(part.bytes), bytes: entry.role === "primary" ? part.bytes : undefined, role: entry.role };
  });
  const primary = files.find((f) => f.role === "primary")!;
  const after = { primary, files };

  let parentId: string | null = null;
  if (metadata.parentHash) {
    try {
      parentId = (await resolveCommit(db, projectId, metadata.parentHash)).id;
    } catch (error) {
      if ((error as { code?: string }).code !== "NOT_FOUND") throw error;
    }
  }
  // Advisory: an unreadable parent just means a plainer suggestion.
  const before = parentId ? await parentSnapshot(db, parentId, primary.sha256, (path) => download(path).catch(() => undefined)) : null;
  const draft = before ? diffSuggestion(before, after) : initialSuggestion(primary, files.filter((f) => f !== primary));

  const written = await writeWithLlm({ before, after, draft }, { userId, ...LLM_TIMING }, generate);
  if (written.ok) return { ...written.output, basis: draft.basis, model: LLM_MODEL_LABEL };
  return { ...draft, model: RULES_MODEL };
}
