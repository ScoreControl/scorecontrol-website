import "server-only";
import * as z from "zod";
import type { JobKind, Prisma, PrismaClient } from "@/generated/prisma/client";

/**
 * A small Postgres job queue. Requests enqueue rows inside the request's own transaction, so the work
 * is queued exactly when the request succeeds; runJobs claims due rows with FOR UPDATE SKIP LOCKED, so
 * any number of runners can work at once without taking the same job. A failure is retried with
 * exponential backoff (1, 2, 4, 8 minutes) and marked FAILED after MAX_ATTEMPTS; a payload that fails
 * validation is marked FAILED at once, since a retry can't fix it. A runner that dies mid-job leaves a
 * RUNNING row whose claim lapses after CLAIM_MS; the next runner takes it over.
 */

export const MAX_ATTEMPTS = 5;
const CLAIM_MS = 2 * 60_000;
const MAX_ERROR_LENGTH = 500;

type Db = PrismaClient;
export type JobContext = { db: Db; attempt: number; lastAttempt: boolean };
/** Resolves to an optional note for last_error on a finished job, such as why the rules were used. */
export type JobHandler = (payload: unknown, context: JobContext) => Promise<string | void>;
export type JobHandlers = Record<JobKind, JobHandler>;
export type RunSummary = { done: number; retrying: number; failed: number };

/** Each kind's payload. The handler parses it again with the matching zod schema. */
export type JobPayloads = {
  COMMIT_SUMMARY: { commitId: string };
  SCORE_METADATA: { blobId: string };
  /** `userId` is whose daily LLM cap pays for the notes: the person who tried the merge. */
  CONFLICT_NOTES: { pullRequestId: string; userId: string };
};

type Claimed = { id: string; kind: JobKind; payload: Prisma.JsonValue; attempts: number };

/** Inserts a job unless the same (kind, dedupeKey) is already queued. Use inside the request's transaction. */
export async function enqueueJob<K extends JobKind>(db: Db | Prisma.TransactionClient, kind: K, dedupeKey: string, payload: JobPayloads[K]) {
  await db.job.createMany({ data: [{ kind, dedupeKey, payload }], skipDuplicates: true });
}

async function claimOne(db: Db): Promise<Claimed | null> {
  const [job] = await db.$queryRaw<Claimed[]>`
    UPDATE jobs SET status = 'RUNNING', attempts = attempts + 1, updated_at = now(),
      locked_until = now() + ${CLAIM_MS}::int * interval '1 millisecond'
    WHERE id = (
      SELECT id FROM jobs
      WHERE (status = 'PENDING' AND run_after <= now())
         OR (status = 'RUNNING' AND locked_until < now() AND attempts < ${MAX_ATTEMPTS}::int)
      ORDER BY run_after
      LIMIT 1
      FOR UPDATE SKIP LOCKED)
    RETURNING id, kind, payload, attempts`;
  return job ?? null;
}

const clip = (text: string) => text.slice(0, MAX_ERROR_LENGTH);

/**
 * Runs due jobs one at a time until none are left, `limit` have run, or `budgetMs` has passed (checked
 * before each claim, so a run can overrun by one job). Never throws for a job's own failure.
 */
export async function runJobs(db: Db, handlers: JobHandlers, { limit = 10, budgetMs = 45_000 } = {}): Promise<RunSummary> {
  const started = Date.now();
  const summary: RunSummary = { done: 0, retrying: 0, failed: 0 };
  // Crashed runs that already used every attempt can't be reclaimed; record them as failed.
  const abandoned = await db.job.updateMany({
    where: { status: "RUNNING", lockedUntil: { lt: new Date() }, attempts: { gte: MAX_ATTEMPTS } },
    data: { status: "FAILED", lockedUntil: null, lastError: "The last attempt stopped without finishing." },
  });
  summary.failed += abandoned.count;

  for (let ran = 0; ran < limit && Date.now() - started < budgetMs; ran++) {
    const job = await claimOne(db);
    if (!job) break;
    try {
      const note = await handlers[job.kind](job.payload, { db, attempt: job.attempts, lastAttempt: job.attempts >= MAX_ATTEMPTS });
      await db.job.update({ where: { id: job.id }, data: { status: "DONE", lockedUntil: null, lastError: note ? clip(note) : null } });
      summary.done++;
    } catch (error) {
      const lastError = clip(error instanceof z.ZodError ? `Invalid payload: ${error.message}`
        : error instanceof Error ? error.message : String(error));
      if (job.attempts >= MAX_ATTEMPTS || error instanceof z.ZodError) {
        await db.job.update({ where: { id: job.id }, data: { status: "FAILED", lockedUntil: null, lastError } });
        summary.failed++;
      } else {
        const runAfter = new Date(Date.now() + 2 ** (job.attempts - 1) * 60_000);
        await db.job.update({ where: { id: job.id }, data: { status: "PENDING", lockedUntil: null, runAfter, lastError } });
        summary.retrying++;
      }
    }
  }
  return summary;
}
