import "server-only";
import * as z from "zod";
import type { Prisma } from "@/generated/prisma/client";
import { generate as generateDefault, type Generate } from "@/lib/llm/generate";
import { storedConflicts } from "@/lib/pulls/service";
import { writeConflictNotes } from "@/lib/pulls/notes";
import type { JobContext } from "./runner";

/**
 * CONFLICT_NOTES: fills in Claude's note for each conflict of a failed merge, within the daily cap of the
 * person who tried the merge. Only notes that are still empty are written, and only if the pull request
 * still holds the same conflict set (the same two heads), so a rerun or a newer merge attempt is safe.
 * An "unavailable" LLM is retried; any other failure leaves the conflicts without notes.
 */

export const conflictNotesPayload = z.object({ pullRequestId: z.uuid(), userId: z.uuid() });
const LLM_TIMING = { timeoutMs: 15_000, deadlineMs: 30_000 };

export async function explainConflicts(payload: unknown, { db, lastAttempt }: JobContext, generate: Generate = generateDefault): Promise<string | undefined> {
  const { pullRequestId, userId } = conflictNotesPayload.parse(payload);
  const pull = await db.pullRequest.findUnique({
    where: { id: pullRequestId },
    select: { status: true, aiConflictNotes: true, sourceBranch: { select: { name: true } }, targetBranch: { select: { name: true } } },
  });
  const stored = pull && pull.status === "OPEN" ? storedConflicts(pull.aiConflictNotes) : null;
  if (!pull || !stored) return "Nothing to explain: the pull request is closed, merged, or has no conflicts.";
  const pending = stored.conflicts.filter((c) => c.note === null);
  if (!pending.length) return;

  const context = { source: pull.sourceBranch?.name ?? "(deleted branch)", target: pull.targetBranch?.name ?? "(deleted branch)" };
  const written = await writeConflictNotes(pending, context, { userId, ...LLM_TIMING }, generate);
  if (!written.ok) {
    if (written.reason === "unavailable" && !lastAttempt) throw new Error("The LLM was unavailable; retrying later.");
    return `No notes: LLM ${written.reason}.`;
  }

  return db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM pull_requests WHERE id = ${pullRequestId}::uuid FOR UPDATE`;
    const current = storedConflicts((await tx.pullRequest.findUnique({ where: { id: pullRequestId }, select: { aiConflictNotes: true } }))?.aiConflictNotes);
    if (!current || current.sourceHead !== stored.sourceHead || current.targetHead !== stored.targetHead) {
      return "Skipped: a newer merge attempt replaced these conflicts.";
    }
    const conflicts = current.conflicts.map((c) => (c.note === null && written.output.has(c.key) ? { ...c, note: written.output.get(c.key)! } : c));
    await tx.pullRequest.update({ where: { id: pullRequestId }, data: { aiConflictNotes: { ...current, conflicts } as unknown as Prisma.InputJsonValue } });
    const missing = conflicts.filter((c) => c.note === null).length;
    return missing ? `${missing} conflict${missing === 1 ? "" : "s"} still without a note.` : undefined;
  });
}
