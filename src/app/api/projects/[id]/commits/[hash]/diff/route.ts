import type { NextRequest } from "next/server";
import { enforceSubjectLimit } from "@/lib/auth/rate-limit";
import { apiJson, withApiRoute } from "@/lib/api/route";
import { commitDiff } from "@/lib/projects/commit-diff";
import { captureServerEvent } from "@/lib/posthog-server";

export const GET = (
  request: NextRequest,
  { params }: { params: Promise<{ id: string; hash: string }> },
) =>
  withApiRoute(request, async (caller) => {
    const { id, hash } = await params;
    const baseHash = request.nextUrl.searchParams.get("base")?.trim() || undefined;
    await enforceSubjectLimit("suggest", caller.id);
    const result = await commitDiff(caller.id, id, hash, {}, baseHash);
    await captureServerEvent({
      event: "diff_viewed",
      distinctId: caller.id,
      request,
      properties: {
        source: "commit",
        project_id: id,
        has_base_override: Boolean(baseHash),
        change_count: result.score.changes.length,
        via: caller.via,
      },
    });
    return apiJson(result);
  });

/** Seconds. Large multi-part scores (1+ MB MusicXML) plus Python cold start can take 15–30 s. */
export const maxDuration = 60;
