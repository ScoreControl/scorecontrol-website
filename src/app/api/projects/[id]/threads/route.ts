import type { NextRequest } from "next/server";
import { readJson } from "@/lib/auth/http";
import { validate } from "@/lib/auth/validation";
import { apiJson, withApiRoute } from "@/lib/api/route";
import { captureServerEvent } from "@/lib/posthog-server";
import {
  createThreadRequestSchema,
  threadListQuerySchema,
} from "@/lib/threads/schemas";
import { createThread, listThreads } from "@/lib/threads/service";

type Ctx = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Ctx) =>
  withApiRoute(request, async (caller) => {
    const { id } = await params;
    const sp = request.nextUrl.searchParams;
    const query = validate(threadListQuerySchema, {
      commitHash: sp.get("commitHash") ?? undefined,
      pullNumber: sp.get("pullNumber") ?? undefined,
      status: sp.get("status") ?? undefined,
      measure: sp.get("measure") ?? undefined,
    });
    return apiJson(await listThreads(caller.id, id, query));
  });

export const POST = (request: NextRequest, { params }: Ctx) =>
  withApiRoute(request, async (caller) => {
    const { id } = await params;
    const raw = await readJson(request, { checkOrigin: false });
    const input = validate(createThreadRequestSchema, raw);
    const result = await createThread(caller.id, id, input);
    await captureServerEvent({
      event: "comment_created",
      distinctId: caller.id,
      request,
      properties: {
        project_id: id,
        thread_id: result.thread.id,
        comment_id: result.comment.id,
        is_reply: false,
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
