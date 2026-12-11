import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import * as z from "zod";
import { getDb } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/user";
import { AuthHttpError } from "@/lib/auth/errors";
import { assertMutationOrigin, readJson } from "@/lib/auth/http";
import { enforceRateLimit } from "@/lib/auth/rate-limit";
import { captureServerEvent } from "@/lib/posthog-server";
import type { Prisma } from "@/generated/prisma/client";

const feedbackRequestSchema = z.object({
  kind: z.enum(["FEEDBACK", "DIFF_ISSUE", "MERGE_ISSUE"]).default("FEEDBACK"),
  category: z.enum(["bug", "friction", "feature", "other"]).optional(),
  message: z.string().trim().min(3, "Please enter at least 3 characters.").max(2000, "Feedback must be 2,000 characters or fewer."),
  pageUrl: z.string().trim().max(500).optional(),
  projectId: z.string().uuid().optional(),
  commitHash: z.string().trim().max(64).optional(),
  baseCommitHash: z.string().trim().max(64).optional(),
  pullNumber: z.number().int().positive().max(1_000_000).optional(),
  measure: z.string().trim().max(64).optional(),
  staff: z.string().trim().max(128).optional(),
  context: z.record(z.string(), z.unknown()).optional(),
});

export type FeedbackRequest = z.infer<typeof feedbackRequestSchema>;

function eventNameForKind(kind: FeedbackRequest["kind"]): string {
  if (kind === "DIFF_ISSUE") return "diff_issue_reported";
  if (kind === "MERGE_ISSUE") return "merge_issue_reported";
  return "feedback_submitted";
}

export async function handleSubmitFeedback(request: NextRequest) {
  try {
    assertMutationOrigin(request);
    await enforceRateLimit(request, "feedback");

    const raw = await readJson(request, { checkOrigin: false });
    const parsed = feedbackRequestSchema.safeParse(raw);
    if (!parsed.success) {
      const fields: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join(".") || "body";
        if (!fields[key]) fields[key] = issue.message;
      }
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid feedback submission.", fields } },
        { status: 400 },
      );
    }

    const input = parsed.data;
    const user = await getCurrentUser().catch(() => null);
    const db = getDb();

    // Only attach userId if a matching profile row exists (avoids FK errors on partially provisioned accounts).
    const existingUser = user
      ? await db.user.findUnique({ where: { id: user.id }, select: { id: true } })
      : null;

    const record = await db.feedbackReport.create({
      data: {
        userId: existingUser?.id ?? null,
        kind: input.kind,
        category: input.category ?? null,
        message: input.message,
        pageUrl: input.pageUrl ?? null,
        projectId: input.projectId ?? null,
        commitHash: input.commitHash ?? null,
        baseCommitHash: input.baseCommitHash ?? null,
        pullNumber: input.pullNumber ?? null,
        measure: input.measure ?? null,
        staff: input.staff ?? null,
        context: input.context ? (input.context as Prisma.InputJsonValue) : undefined,
      },
      select: { id: true, kind: true, createdAt: true },
    });

    await captureServerEvent({
      event: eventNameForKind(input.kind),
      distinctId: user?.id,
      request,
      properties: {
        feedback_id: record.id,
        kind: input.kind,
        category: input.category ?? null,
        page_url: input.pageUrl ?? null,
        project_id: input.projectId ?? null,
        commit_hash: input.commitHash ?? null,
        base_commit_hash: input.baseCommitHash ?? null,
        pull_number: input.pullNumber ?? null,
        measure: input.measure ?? null,
        staff: input.staff ?? null,
      },
    });

    return NextResponse.json(
      { feedback: { id: record.id, kind: record.kind, createdAt: record.createdAt.toISOString() } },
      { status: 201 },
    );
  } catch (error) {
    if (error instanceof AuthHttpError) {
      return NextResponse.json(
        { error: { code: error.code, message: error.message } },
        { status: error.status, headers: error.retryAfter ? { "Retry-After": String(error.retryAfter) } : undefined },
      );
    }
    return NextResponse.json(
      { error: { code: "INTERNAL_ERROR", message: "Could not save your feedback right now. Please try again." } },
      { status: 500 },
    );
  }
}
