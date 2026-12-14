import { z } from "zod";
import { fullHashSchema } from "@/lib/api/contract";

export const threadStatusSchema = z.enum(["open", "resolved"]);
export type ThreadStatus = z.infer<typeof threadStatusSchema>;

export const threadListQuerySchema = z.object({
  commitHash: fullHashSchema.optional(),
  pullNumber: z.coerce.number().int().positive().max(1_000_000).optional(),
  status: z.enum(["open", "resolved", "all"]).default("all"),
  measure: z.coerce.number().int().min(0).max(100_000).optional(),
});
export type ThreadListQuery = z.infer<typeof threadListQuerySchema>;

export const createThreadRequestSchema = z
  .strictObject({
    commitHash: fullHashSchema.optional(),
    pullNumber: z.number().int().positive().max(1_000_000).optional(),
    measure: z.number().int().min(0).max(100_000),
    staff: z.string().trim().min(1).max(120).nullish(),
    body: z
      .string()
      .trim()
      .min(1, "Comment cannot be empty.")
      .max(4000, "Comment must be 4,000 characters or fewer."),
  })
  .refine((v) => Boolean(v.commitHash) || v.pullNumber !== undefined, {
    message: "Specify either commitHash or pullNumber.",
    path: ["commitHash"],
  });
export type CreateThreadInput = z.infer<typeof createThreadRequestSchema>;

export const replyThreadRequestSchema = z.strictObject({
  body: z
    .string()
    .trim()
    .min(1, "Reply cannot be empty.")
    .max(4000, "Reply must be 4,000 characters or fewer."),
});
export type ReplyThreadInput = z.infer<typeof replyThreadRequestSchema>;

export const updateThreadRequestSchema = z.strictObject({
  status: threadStatusSchema,
});
export type UpdateThreadInput = z.infer<typeof updateThreadRequestSchema>;

export type ThreadAuthor = {
  id: string;
  username: string;
  displayName: string | null;
};

export type ThreadComment = {
  id: string;
  body: string;
  mentions: string[];
  createdAt: string;
  updatedAt: string;
  author: ThreadAuthor | null;
};

export type CommentThreadItem = {
  id: string;
  projectId: string;
  commitHash: string | null;
  pullNumber: number | null;
  measure: number;
  staff: string | null;
  status: ThreadStatus;
  createdBy: ThreadAuthor | null;
  resolvedBy: ThreadAuthor | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  comments: ThreadComment[];
};

export type ListThreadsResponse = {
  threads: CommentThreadItem[];
  openCountByMeasure: Record<string, number>;
};

/**
 * Extracts deduplicated `@username` tokens from comment body text.
 * Ignores email addresses (requires start-of-string or whitespace/punctuation before `@`).
 */
export function extractMentionCandidates(body: string): string[] {
  const re = /(?:^|[\s([{"'])@([a-zA-Z0-9][a-zA-Z0-9_-]{0,38})\b/g;
  const seen = new Set<string>();
  const out: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(body)) !== null) {
    const lower = match[1].toLowerCase();
    if (!seen.has(lower)) {
      seen.add(lower);
      out.push(lower);
    }
  }
  return out;
}
