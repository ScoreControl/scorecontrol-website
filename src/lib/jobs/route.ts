import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import { apiJson } from "@/lib/api/route";
import { apiError } from "@/lib/api/errors";
import { errorResponse } from "@/lib/auth/http";
import { getDb } from "@/lib/db";
import { handlers } from "./handlers";
import { runJobs } from "./runner";

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * GET or POST /api/internal/jobs: runs due background jobs. Called by a cron (Supabase pg_cron or Vercel
 * Cron) with `Authorization: Bearer <CRON_SECRET>`, the header Vercel Cron sends when CRON_SECRET is set.
 * Without a configured secret, or with a wrong one, the route doesn't exist (404).
 */
export async function handleRunJobs(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  const given = request.headers.get("authorization") ?? "";
  if (!secret || !timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) {
    return errorResponse(apiError("NOT_FOUND", "Not found."));
  }
  try {
    return apiJson(await runJobs(getDb(), handlers, { limit: 25, budgetMs: 30_000 }));
  } catch (error) {
    return errorResponse(error);
  }
}
