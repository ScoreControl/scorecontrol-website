import "server-only";
import type { NextRequest } from "next/server";
import { readJson } from "@/lib/auth/http";
import { enforceSubjectLimit } from "@/lib/auth/rate-limit";
import { validate } from "@/lib/auth/validation";
import { apiJson, withApiRoute } from "@/lib/api/route";
import { notFound } from "@/lib/api/errors";
import { createPullRequestSchema, mergePullRequestSchema, pullListQuerySchema, pullNumberSchema, updatePullRequestSchema } from "@/lib/api/contract";
import { runJobsAfterResponse } from "@/lib/jobs/schedule";
import * as service from "./service";
import { pullChanges } from "./changes";
import { mergePullRequest } from "./merge";

// Route handlers for section 9b of docs/api-contract.md (pull requests). Role checks live in the services.

type Ctx<T> = { params: Promise<T> };
const body = (request: NextRequest) => readJson(request, { checkOrigin: false });

/** An unparsable :number is a missing pull request, not a validation error. */
function pullNumber(raw: string): number {
  const parsed = pullNumberSchema.safeParse(raw);
  if (!parsed.success) throw notFound("Pull request");
  return parsed.data;
}

export const handleListPulls = (request: NextRequest, { params }: Ctx<{ id: string }>) =>
  withApiRoute(request, async (caller) => {
    const query = validate(pullListQuerySchema, Object.fromEntries(request.nextUrl.searchParams));
    return apiJson(await service.listPullRequests(caller.id, (await params).id, query));
  });

export const handleCreatePull = (request: NextRequest, { params }: Ctx<{ id: string }>) =>
  withApiRoute(request, async (caller) => {
    const { id } = await params;
    await enforceSubjectLimit("pull", caller.id);
    const input = validate(createPullRequestSchema, await body(request));
    return apiJson(await service.createPullRequest(caller.id, id, input), 201);
  });

export const handleGetPull = (request: NextRequest, { params }: Ctx<{ id: string; number: string }>) =>
  withApiRoute(request, async (caller) => {
    const { id, number } = await params;
    return apiJson(await service.getPullRequest(caller.id, id, pullNumber(number)));
  });

export const handleUpdatePull = (request: NextRequest, { params }: Ctx<{ id: string; number: string }>) =>
  withApiRoute(request, async (caller) => {
    const { id, number } = await params;
    const input = validate(updatePullRequestSchema, await body(request));
    return apiJson(await service.updatePullRequest(caller.id, id, pullNumber(number), input));
  });

export const handlePullChanges = (request: NextRequest, { params }: Ctx<{ id: string; number: string }>) =>
  withApiRoute(request, async (caller) => {
    const { id, number } = await params;
    // Diffing, like suggestions; a separate bucket so viewing changes never uses up the user's merges.
    await enforceSubjectLimit("suggest", caller.id);
    return apiJson(await pullChanges(caller.id, id, pullNumber(number)));
  });

export const handleMergePull = (request: NextRequest, { params }: Ctx<{ id: string; number: string }>) =>
  withApiRoute(request, async (caller) => {
    const { id, number } = await params;
    await enforceSubjectLimit("merge", caller.id);
    const hasBody = Boolean(request.headers.get("content-type")?.includes("application/json"))
      && request.headers.get("content-length") !== "0";
    const input = hasBody ? validate(mergePullRequestSchema, await body(request)) : {};
    try {
      return apiJson(await mergePullRequest(caller.id, id, pullNumber(number), { resolutions: input.resolutions }));
    } finally {
      // A conflicted merge queued a CONFLICT_NOTES job; start the queue once the response is out.
      runJobsAfterResponse();
    }
  });
