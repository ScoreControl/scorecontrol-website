import type { NextRequest } from "next/server";
import { readJson } from "@/lib/auth/http";
import { validate } from "@/lib/auth/validation";
import { apiJson, withApiRoute } from "@/lib/api/route";
import { captureServerEvent } from "@/lib/posthog-server";
import {
  replyThreadRequestSchema,
  updateThreadRequestSchema,
} from "@/lib/threads/schemas";
import { replyToThread, updateThreadStatus } from "@/lib/threads/service";

type Ctx = { params: Promise<{ id: string; threadId: string }> };

export const POST = (request: NextRequest, { params }: Ctx) =>
  withApiRoute(request, async (caller) => {
    const { id, threadId } = await params;
    const raw = await readJson(request, { checkOrigin: false });
    const input = validate(replyThreadRequestSchema, raw);
    const result = await replyToThread(caller.id, id, threadId, input);
    await captureServerEvent({
      event: "comment_created",
      distinctId: caller.id,
      request,
      properties: {
        project_id: id,
        thread_id: result.thread.id,
        comment_id: result.comment.id,
        is_reply: true,
        measure: result.thread.measure,
        has_staff: Boolean(result.thread.staff),
        has_commit: Boolean(result.thread.commitHash),
        has_pull: result.thread.pullNumber !== null,
        mention_count: result.comment.mentions.length,
        via: caller.via,
      },
    });
    return apiJson(result, 201);
  });

export const PATCH = (request: NextRequest, { params }: Ctx) =>
  withApiRoute(request, async (caller) => {
    const { id, threadId } = await params;
    const raw = await readJson(request, { checkOrigin: false });
    const input = validate(updateThreadRequestSchema, raw);
    return apiJson(await updateThreadStatus(caller.id, id, threadId, input));
  });
