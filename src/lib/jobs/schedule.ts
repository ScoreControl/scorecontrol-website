import "server-only";
import { after } from "next/server";
import { getDb } from "@/lib/db";
import { handlers } from "./handlers";
import { runJobs } from "./runner";

/**
 * Starts the queue after the response is sent, so new jobs usually finish within seconds. Best effort:
 * if this run fails or the host stops it early, the jobs stay in the table and the sweep route
 * (GET or POST /api/internal/jobs, on a cron) runs them, so an error here needs no handling.
 */
export function runJobsAfterResponse() {
  after(() => runJobs(getDb(), handlers, { limit: 5, budgetMs: 20_000 }).then(() => undefined, () => undefined));
}
