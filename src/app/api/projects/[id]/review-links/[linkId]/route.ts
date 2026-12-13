import type { NextRequest } from "next/server";
import { apiJson, withApiRoute } from "@/lib/api/route";
import { revokeReviewLink } from "@/lib/review/service";

type Ctx = { params: Promise<{ id: string; linkId: string }> };

export const DELETE = (request: NextRequest, { params }: Ctx) =>
  withApiRoute(request, async (caller) => {
    const { id, linkId } = await params;
    return apiJson(await revokeReviewLink(caller.id, id, linkId));
  });
