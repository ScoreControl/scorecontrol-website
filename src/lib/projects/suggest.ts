import "server-only";
import type { z } from "zod";
import type { PrismaClient } from "@/generated/prisma/client";
import { getDb } from "@/lib/db";
import { apiError } from "@/lib/api/errors";
import { requireProjectRole } from "@/lib/api/roles";
import { MAX_FILE_BYTES, type SuggestionResponse, type suggestionMetadataSchema } from "@/lib/api/contract";
import { blobPath, downloadBlob, uploadBlob } from "@/lib/storage";
import { LLM_MODEL_LABEL } from "@/lib/llm/client";
import { generate as generateDefault, type Generate } from "@/lib/llm/generate";
import { diffSuggestion, initialSuggestion, RULES_MODEL, type FileVersion } from "@/lib/suggestions/rules";
import { writeWithLlm, type ChangeInput, type Snapshot } from "@/lib/suggestions/llm";
import { diffSnapshots, engineDeps, isMusicXmlFormat, type EngineDeps } from "@/lib/engine/scores";
import { parentSnapshot } from "./snapshots";
import { resolveCommit } from "./service";
import type { UploadedFile } from "./commit";
import { createHash } from "node:crypto";

// Section 9 of docs/api-contract.md. The score engine (api/engine/) says what changed when it answers in
// time ("structural_diff"), else the regex comparison ("simple_diff"). Claude Haiku 5.5 writes the text
// when a key is configured and the caller's daily cap allows; otherwise the free rule-based text.

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
/** Contract: suggestions answer within about 10 seconds. The engine gets a short slice, Claude the rest. */
const ENGINE_TIMEOUT_MS = 2_500;
const LLM_BUDGET_MS = 7_000;
const LLM_ATTEMPT_MS = 4_000;
const MIN_LLM_MS = 3_000;

export type SuggestDeps = { db?: PrismaClient; download?: typeof downloadBlob; generate?: Generate; engine?: EngineDeps; upload?: typeof uploadBlob };

/**
 * The engine reads stored files, so the new primary is uploaded first (content-addressed and idempotent,
 * the same object a commit with these bytes would store). Any failure means the regex comparison.
 */
async function engineChanges(projectId: string, before: Snapshot, after: Snapshot, deps: EngineDeps, upload: typeof uploadBlob): Promise<ChangeInput["engine"]> {
  const { primary } = after;
  if (!primary.bytes || !isMusicXmlFormat(primary.format) || primary.sha256 === before.primary.sha256) return undefined;
  if (!deps.engine.enabled) return undefined;
  try {
    const path = blobPath(projectId, primary.sha256);
    const contentType = primary.format === "MXL" ? "application/vnd.recordare.musicxml" : "application/vnd.recordare.musicxml+xml";
    await upload(path, primary.bytes, contentType);
    const result = await diffSnapshots(deps, before, { ...after, primary: { ...primary, storagePath: path } }, ENGINE_TIMEOUT_MS);
    return result?.ok ? { changes: result.value.changes, truncated: result.value.truncated } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Editor and up. Advisory: the plugin falls back to an empty box on any error, so this never
 * blocks committing. A parentHash the project doesn't have is treated as a first commit.
 */
export async function suggestCommitMessage(userId: string, projectId: string, metadata: z.output<typeof suggestionMetadataSchema>,
  parts: Map<string, UploadedFile>, deps: SuggestDeps = {}): Promise<SuggestionResponse> {
  const { db = getDb(), download = downloadBlob, generate = generateDefault, engine = engineDeps(), upload = uploadBlob } = deps;
  const started = Date.now();
  await requireProjectRole(userId, projectId, "editor", db);
  const files: FileVersion[] = metadata.files.map((entry) => {
    const part = parts.get(entry.field);
    if (!part) throw apiError("INVALID_REQUEST", `Missing the file part "${entry.field}" for ${entry.path}.`);
    if (part.bytes.byteLength > MAX_FILE_BYTES) throw apiError("FILE_TOO_LARGE", `${entry.path} is larger than 25 MB.`);
    return { path: entry.path, sha256: sha256(part.bytes), bytes: entry.role === "primary" ? part.bytes : undefined,
      role: entry.role.toUpperCase(), format: entry.format };
  });
  const primary = files.find((f) => f.role === "PRIMARY")!;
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
  const changes = before ? await engineChanges(projectId, before, after, engine, upload) : undefined;
  const draft = before ? diffSuggestion(before, after, changes?.changes) : initialSuggestion(primary, files.filter((f) => f !== primary));

  const deadlineMs = Math.max(MIN_LLM_MS, LLM_BUDGET_MS - (Date.now() - started));
  const timing = { timeoutMs: Math.min(LLM_ATTEMPT_MS, deadlineMs), deadlineMs };
  const written = await writeWithLlm({ before, after, draft, engine: changes }, { userId, ...timing }, generate);
  if (written.ok) return { ...written.output, basis: draft.basis, model: LLM_MODEL_LABEL };
  return { ...draft, model: RULES_MODEL };
}
