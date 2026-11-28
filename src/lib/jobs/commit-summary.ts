import "server-only";
import * as z from "zod";
import { downloadBlob } from "@/lib/storage";
import { generate as generateDefault, type Generate } from "@/lib/llm/generate";
import { diffSuggestion, initialSuggestion, type FileVersion } from "@/lib/suggestions/rules";
import { writeWithLlm } from "@/lib/suggestions/llm";
import { parentSnapshot } from "@/lib/projects/snapshots";
import type { JobContext } from "./runner";

/**
 * COMMIT_SUMMARY: fills commits.ai_summary for a commit whose author didn't keep a suggested summary.
 * Claude writes it inside the author's daily cap; when the LLM is off, over budget, or refuses, the
 * rule-based summary is stored instead. A transient LLM error is retried by the queue, and the last
 * attempt falls back to the rules so the job still finishes.
 */

export const commitSummaryPayload = z.object({ commitId: z.uuid() });
const LLM_TIMING = { timeoutMs: 10_000, deadlineMs: 25_000 };

export async function summarizeCommit(payload: unknown, { db, lastAttempt }: JobContext,
  download = downloadBlob, generate: Generate = generateDefault): Promise<void> {
  const { commitId } = commitSummaryPayload.parse(payload);
  const commit = await db.commit.findUnique({
    where: { id: commitId },
    select: {
      aiSummary: true, authorId: true, message: true,
      parents: { where: { position: 0 }, select: { parentId: true } },
      files: { select: { path: true, role: true, blob: { select: { sha256: true, storagePath: true, format: true } } } },
    },
  });
  // Deleted with its project, or already summarized: nothing to do.
  if (!commit || commit.aiSummary !== null) return;

  const files: FileVersion[] = commit.files.map((f) => ({ path: f.path, sha256: f.blob.sha256 }));
  const primaryRow = commit.files.find((f) => f.role === "PRIMARY") ?? commit.files[0];
  const primary: FileVersion = { path: primaryRow.path, sha256: primaryRow.blob.sha256 };
  // Only uncompressed MusicXML is readable; other formats get a plainer summary.
  if (primaryRow.blob.format === "MUSICXML") primary.bytes = await download(primaryRow.blob.storagePath);
  const after = { primary, files };

  const parentId = commit.parents[0]?.parentId;
  const before = parentId ? await parentSnapshot(db, parentId, primary.sha256, download) : null;
  const draft = before ? diffSuggestion(before, after) : initialSuggestion(primary, files.filter((f) => f.path !== primary.path));

  let summary = draft.summary;
  if (commit.authorId) {
    const written = await writeWithLlm({ before, after, draft, message: commit.message }, { userId: commit.authorId, ...LLM_TIMING }, generate);
    if (written.ok) summary = written.output.summary ?? summary;
    else if (written.reason === "unavailable" && !lastAttempt) throw new Error("The LLM was unavailable; retrying later.");
  }
  if (summary) await db.commit.updateMany({ where: { id: commitId, aiSummary: null }, data: { aiSummary: summary } });
}
