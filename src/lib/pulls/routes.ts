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
import { captureServerEvent } from "@/lib/posthog-server";
import { logServer } from "@/lib/posthog-logger";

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
    const result = await service.createPullRequest(caller.id, id, input);
    const prProps = { project_id: id, pull_number: result.pullRequest.number, via: caller.via };
    await captureServerEvent({ event: "pull_request_created", distinctId: caller.id, request, properties: prProps });
    await captureServerEvent({ event: "merge_proposal_created", distinctId: caller.id, request, properties: prProps });
    return apiJson(result, 201);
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
    const num = pullNumber(number);
    const result = await pullChanges(caller.id, id, num);
    await captureServerEvent({
      event: "diff_viewed",
      distinctId: caller.id,
      request,
      properties: { source: "pull_request", project_id: id, pull_number: num, via: caller.via },
    });
    return apiJson(result);
  });

export const handleMergePull = (request: NextRequest, { params }: Ctx<{ id: string; number: string }>) =>
  withApiRoute(request, async (caller) => {
    const { id, number } = await params;
    await enforceSubjectLimit("merge", caller.id);
    const hasBody = Boolean(request.headers.get("content-type")?.includes("application/json"))
      && request.headers.get("content-length") !== "0";
    const input = hasBody ? validate(mergePullRequestSchema, await body(request)) : {};
    const num = pullNumber(number);
    const resolvedCount = Object.keys(input.resolutions ?? {}).length;
    await captureServerEvent({
      event: "merge_started",
      distinctId: caller.id,
      request,
      properties: { project_id: id, pull_number: num, has_resolutions: resolvedCount > 0, via: caller.via },
    });
    try {
      const result = await mergePullRequest(caller.id, id, num, { resolutions: input.resolutions });
      const mergeProps = {
        project_id: id, pull_number: result.pullRequest.number, fast_forward: result.fastForward,
        resolved_conflict_count: resolvedCount, via: caller.via,
      };
      await captureServerEvent({ event: "pull_request_merged", distinctId: caller.id, request, properties: mergeProps });
      await captureServerEvent({ event: "merge_succeeded", distinctId: caller.id, request, properties: mergeProps });
      if (resolvedCount > 0) {
        await captureServerEvent({ event: "conflict_resolved", distinctId: caller.id, request, properties: mergeProps });
      }
      logServer("info", "Pull request merged", {
        posthogDistinctId: caller.id, project_id: id, pull_number: result.pullRequest.number, fast_forward: result.fastForward,
      });
      return apiJson(result);
    } catch (err) {
      const errorCode = err && typeof err === "object" && "code" in err && typeof err.code === "string" ? err.code : "UNKNOWN_ERROR";
      await captureServerEvent({
        event: "merge_failed",
        distinctId: caller.id,
        request,
        properties: { project_id: id, pull_number: num, error_code: errorCode, has_resolutions: resolvedCount > 0, via: caller.via },
      });
      throw err;
    } finally {
      // A conflicted merge queued a CONFLICT_NOTES job; start the queue once the response is out.
      runJobsAfterResponse();
    }
  });
