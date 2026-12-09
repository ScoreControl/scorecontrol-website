import type { NextRequest } from "next/server";
import { enforceSubjectLimit } from "@/lib/auth/rate-limit";
import { apiJson, withApiRoute } from "@/lib/api/route";
import { commitDiff } from "@/lib/projects/commit-diff";

export const GET = (
  request: NextRequest,
  { params }: { params: Promise<{ id: string; hash: string }> },
) =>
  withApiRoute(request, async (caller) => {
    const { id, hash } = await params;
    const baseHash = request.nextUrl.searchParams.get("base")?.trim() || undefined;
    await enforceSubjectLimit("suggest", caller.id);
    return apiJson(await commitDiff(caller.id, id, hash, {}, baseHash));
  });

/** Seconds. Large multi-part scores (1+ MB MusicXML) plus Python cold start can take 15–30 s. */
export const maxDuration = 60;
