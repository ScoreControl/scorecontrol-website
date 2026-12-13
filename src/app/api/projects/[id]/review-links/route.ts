import type { NextRequest } from "next/server";
import { readJson } from "@/lib/auth/http";
import { validate } from "@/lib/auth/validation";
import { apiJson, withApiRoute } from "@/lib/api/route";
import { captureServerEvent } from "@/lib/posthog-server";
import {
  createReviewLink,
  createReviewLinkSchema,
  listReviewLinks,
} from "@/lib/review/service";

type Ctx = { params: Promise<{ id: string }> };

export const GET = (request: NextRequest, { params }: Ctx) =>
  withApiRoute(request, async (caller) => {
    const { id } = await params;
    return apiJson(await listReviewLinks(caller.id, id));
  });

export const POST = (request: NextRequest, { params }: Ctx) =>
  withApiRoute(request, async (caller) => {
    const { id } = await params;
    const raw = await readJson(request, { checkOrigin: false });
    const input = validate(createReviewLinkSchema, raw);
    const result = await createReviewLink(caller.id, id, input);
    await captureServerEvent({
      event: "review_link_created",
      distinctId: caller.id,
      request,
      properties: {
        project_id: id,
        has_pinned_commit: Boolean(input.commitHash),
        has_base_override: Boolean(input.baseCommitHash),
        has_expiry: Boolean(input.expiresInDays),
        via: caller.via,
      },
    });
    return apiJson(result, 201);
  });
