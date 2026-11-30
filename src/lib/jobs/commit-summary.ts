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
 * Claude writes it inside the author's daily cap. Errors that may pass (the LLM, its key, or the spend
 * store is "unavailable", or Storage fails) are retried by the queue; the last attempt writes the
 * rule-based summary from whatever it could read, so the job still finishes. Every other LLM failure
 * (off, paused, over budget, refused, invalid, unreadable score) stores the rules at once, and the
 * reason goes to the job's last_error.
 */

export const commitSummaryPayload = z.object({ commitId: z.uuid() });
const LLM_TIMING = { timeoutMs: 10_000, deadlineMs: 25_000 };

export async function summarizeCommit(payload: unknown, { db, lastAttempt }: JobContext,
  download = downloadBlob, generate: Generate = generateDefault): Promise<string | undefined> {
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
  if (!commit.files.length) return "The commit has no files.";

  // A Storage error is retried; on the last attempt the summary is written without those bytes.
  const read = (path: string) => download(path).catch((error: unknown) => {
    if (lastAttempt) return undefined;
    throw error;
  });

  const files: FileVersion[] = commit.files.map((f) => ({ path: f.path, sha256: f.blob.sha256 }));
  const primaryRow = commit.files.find((f) => f.role === "PRIMARY") ?? commit.files[0];
  const primary: FileVersion = { path: primaryRow.path, sha256: primaryRow.blob.sha256 };
  // Only uncompressed MusicXML is readable; other formats get a plainer summary.
  if (primaryRow.blob.format === "MUSICXML") primary.bytes = await read(primaryRow.blob.storagePath);
  const after = { primary, files };

  const parentId = commit.parents[0]?.parentId;
  const before = parentId ? await parentSnapshot(db, parentId, primary.sha256, read) : null;
  const draft = before ? diffSuggestion(before, after) : initialSuggestion(primary, files.filter((f) => f.path !== primary.path));

  let summary = draft.summary;
  let note: string | undefined = "Used the rules: the commit has no author.";
  if (commit.authorId) {
    const written = await writeWithLlm({ before, after, draft, message: commit.message }, { userId: commit.authorId, ...LLM_TIMING }, generate);
    if (written.ok) {
      summary = written.output.summary ?? summary;
      note = undefined;
    } else if (written.reason === "unavailable" && !lastAttempt) {
      throw new Error("The LLM was unavailable; retrying later.");
    } else {
      note = `Used the rules: LLM ${written.reason}.`;
    }
  }
  if (!summary) return "No summary: nothing readable to describe.";
  await db.commit.updateMany({ where: { id: commitId, aiSummary: null }, data: { aiSummary: summary } });
  return note;
}
