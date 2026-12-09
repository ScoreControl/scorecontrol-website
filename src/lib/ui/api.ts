import type {
  Branch,
  CommitDetail,
  CommitFile,
  CommitSummary,
  Member,
  MemberRole,
  MergeResponse,
  Project,
  ProjectRole,
  PullChangesResponse,
  PullConflict,
  PullRequest,
  ScoreChange,
  SuggestionResponse,
} from "@/lib/api/contract";

import { friendlyApiError } from "./copy";

export type {
  Branch,
  CommitDetail,
  CommitFile,
  CommitSummary,
  Member,
  MemberRole,
  MergeResponse,
  Project,
  ProjectRole,
  PullChangesResponse,
  PullConflict,
  PullRequest,
  ScoreChange,
  SuggestionResponse,
};

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;
  readonly fields?: Record<string, string[]>;

  constructor(params: {
    code: string;
    message: string;
    status: number;
    details?: Record<string, unknown>;
    fields?: Record<string, string[]>;
  }) {
    super(params.message);
    this.name = "ApiClientError";
    this.code = params.code;
    this.status = params.status;
    this.details = params.details;
    this.fields = params.fields;
  }
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: "same-origin",
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    const err = payload?.error;
    const code = typeof err?.code === "string" ? err.code : "REQUEST_FAILED";
    const details =
      err?.details && typeof err.details === "object"
        ? (err.details as Record<string, unknown>)
        : undefined;
    const serverMessage =
      typeof err?.message === "string" ? err.message : undefined;
    throw new ApiClientError({
      code,
      message: friendlyApiError(code, serverMessage, response.status, details),
      status: response.status,
      details,
      fields: err?.fields && typeof err.fields === "object" ? err.fields : undefined,
    });
  }

  return (payload?.data ?? payload) as T;
}
