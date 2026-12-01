import "server-only";
import * as z from "zod";
import { downloadBlob } from "@/lib/storage";
import { generate as generateDefault, type Generate } from "@/lib/llm/generate";
import { diffSuggestion, initialSuggestion, type FileVersion } from "@/lib/suggestions/rules";
import { writeWithLlm } from "@/lib/suggestions/llm";
import { parentSnapshot } from "@/lib/projects/snapshots";
import { diffSnapshots, engineDeps as engineDepsDefault, type EngineDeps } from "@/lib/engine/scores";
import type { JobContext } from "./runner";

/**
 * COMMIT_SUMMARY: fills commits.ai_summary for a commit whose author didn't keep a suggested summary.
 * The score engine says what changed when it is configured (else the regex comparison), and Claude
 * writes it inside the author's daily cap. Errors that may pass (the engine, the LLM, its key, or the
 * spend store is "unavailable", or Storage fails) are retried by the queue; the last attempt writes the
 * rule-based summary from whatever it could read, so the job still finishes. Every other LLM failure
 * (off, paused, over budget, refused, invalid, unreadable score) stores the rules at once, and the
 * reason goes to the job's last_error.
 */

export const commitSummaryPayload = z.object({ commitId: z.uuid() });
const LLM_TIMING = { timeoutMs: 10_000, deadlineMs: 25_000 };
const ENGINE_TIMEOUT_MS = 20_000;

export async function summarizeCommit(payload: unknown, { db, lastAttempt }: JobContext,
  download = downloadBlob, generate: Generate = generateDefault, engine: EngineDeps = engineDepsDefault()): Promise<string | undefined> {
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

  const files: FileVersion[] = commit.files.map((f) => ({
    path: f.path, sha256: f.blob.sha256, storagePath: f.blob.storagePath, role: f.role, format: f.blob.format,
  }));
  const primary = files.find((f) => f.role === "PRIMARY") ?? files[0];
  // Only uncompressed MusicXML is readable; other formats get a plainer summary.
  if (primary.format === "MUSICXML") primary.bytes = await read(primary.storagePath!);
  const after = { primary, files };

  const parentId = commit.parents[0]?.parentId;
  const before = parentId ? await parentSnapshot(db, parentId, primary.sha256, read) : null;
  const notes: string[] = [];
  const diff = before ? await diffSnapshots(engine, before, after, ENGINE_TIMEOUT_MS) : null;
  if (diff && !diff.ok) {
    const why = diff.message ? ` (${diff.message})` : "";
    if (diff.reason === "unavailable" && !lastAttempt) throw new Error(`The score engine was unavailable${why}; retrying later.`);
    if (diff.reason !== "disabled") notes.push(`Engine ${diff.reason}${why}; used the regex comparison.`);
  }
  const changes = diff?.ok ? { changes: diff.value.changes, truncated: diff.value.truncated } : undefined;
  const draft = before ? diffSuggestion(before, after, changes?.changes) : initialSuggestion(primary, files.filter((f) => f.path !== primary.path));

  let summary = draft.summary;
  if (!commit.authorId) notes.push("Used the rules: the commit has no author.");
  else {
    const written = await writeWithLlm({ before, after, draft, message: commit.message, engine: changes }, { userId: commit.authorId, ...LLM_TIMING }, generate);
    if (written.ok) summary = written.output.summary ?? summary;
    else if (written.reason === "unavailable" && !lastAttempt) throw new Error("The LLM was unavailable; retrying later.");
    else notes.push(`Used the rules: LLM ${written.reason}.`);
  }
  if (!summary) return [...notes, "No summary: nothing readable to describe."].join(" ");
  await db.commit.updateMany({ where: { id: commitId, aiSummary: null }, data: { aiSummary: summary } });
  return notes.join(" ") || undefined;
}
