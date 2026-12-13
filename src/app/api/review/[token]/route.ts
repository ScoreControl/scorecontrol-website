import type { NextRequest } from "next/server";
import { authJson, errorResponse } from "@/lib/auth/http";
import { resolveReviewLink } from "@/lib/review/service";
import { captureServerEvent } from "@/lib/posthog-server";

type Ctx = { params: Promise<{ token: string }> };

export async function GET(request: NextRequest, { params }: Ctx) {
  try {
    const { token } = await params;
    const { projectId, linkId, ...publicPayload } = await resolveReviewLink(token);
    await captureServerEvent({
      event: "review_link_opened",
      request,
      properties: {
        project_id: projectId,
        review_link_id: linkId,
        diff_basis: publicPayload.diff.score.basis,
        change_count: publicPayload.diff.score.changes.length,
      },
    });
    return authJson(publicPayload);
  } catch (err) {
    return errorResponse(err);
  }
}

export const maxDuration = 60;
