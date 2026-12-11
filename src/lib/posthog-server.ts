import { after } from "next/server";
import { PostHog } from "posthog-node";

let posthogServer: PostHog | null = null;

// Returns null when PostHog is not configured so the server keeps running without it.
export function getPostHogServer(): PostHog | null {
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  if (!token) {
    if (process.env.NODE_ENV === "development") {
      console.warn(
        "NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN variable required by PostHog is missing or un-configured, this causes events to be silently missed. This error stops appearing once NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN is configured",
      );
    }
    return null;
  }

  posthogServer ??= new PostHog(token, {
    host: process.env.NEXT_PUBLIC_POSTHOG_HOST,
    flushAt: 1,
    flushInterval: 0,
    requestTimeout: 2000,
    fetchRetryCount: 0,
    // Uncaught exceptions and unhandled rejections; Node.js runtime only
    enableExceptionAutocapture: process.env.NEXT_RUNTIME === "nodejs",
  });
  return posthogServer;
}

type CaptureInput = {
  event: string;
  // Authenticated user id. Omit for a genuinely unauthenticated action (captured personless).
  distinctId?: string;
  properties?: Record<string, unknown>;
  // The incoming request, used to attach the browser's PostHog session id when present.
  request?: Request;
};

/** Reads the browser SDK's distinct id and session id from the request, when the browser sent them. */
function browserIdentity(request?: Request): { distinctId?: string; sessionId?: string } {
  if (!request) return {};
  let sessionId = request.headers.get("x-posthog-session-id") ?? undefined;
  let distinctId = request.headers.get("x-posthog-distinct-id") ?? undefined;
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  const cookies = request.headers.get("cookie");
  if (token && cookies && (!sessionId || !distinctId)) {
    const match = cookies.split(";").map((part) => part.trim()).find((part) => part.startsWith(`ph_${token}_posthog=`));
    if (match) {
      try {
        const data = JSON.parse(decodeURIComponent(match.slice(match.indexOf("=") + 1))) as { distinct_id?: unknown; $sesid?: unknown };
        if (!distinctId && typeof data.distinct_id === "string") distinctId = data.distinct_id;
        if (!sessionId && Array.isArray(data.$sesid) && typeof data.$sesid[1] === "string") sessionId = data.$sesid[1];
      } catch {
        // A malformed cookie just means no browser identity
      }
    }
  }
  return { distinctId, sessionId };
}

/**
 * Captures one server-side event and flushes it after the HTTP response is sent via Next.js `after()`
 * (falling back to an inline flush outside a request scope). Never throws and never stalls the caller.
 */
export async function captureServerEvent({ event, distinctId, properties, request }: CaptureInput): Promise<void> {
  try {
    const posthog = getPostHogServer();
    if (!posthog) return;
    const browser = browserIdentity(request);
    const props: Record<string, unknown> = { ...properties };
    if (browser.sessionId) props.$session_id = browser.sessionId;
    const id = distinctId ?? browser.distinctId;
    if (id) {
      posthog.capture({ distinctId: id, event, properties: props });
    } else {
      // No known person: a personless event under a throwaway id, never a shared placeholder.
      posthog.capture({ distinctId: crypto.randomUUID(), event, properties: { ...props, $process_person_profile: false } });
    }
    try {
      after(() => posthog.flush().catch(() => {}));
    } catch {
      // Outside a Next.js request scope (e.g. unit tests or CLI scripts), flush inline.
      await posthog.flush().catch(() => {});
    }
  } catch {
    // Analytics must never break the app
  }
}
