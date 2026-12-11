export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getPostHogServer } = await import("./lib/posthog-server");
    getPostHogServer();
  }
}

// Next.js calls this when a Server Component, Route Handler or Server Action throws.
export async function onRequestError(err: unknown) {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { getPostHogServer } = await import("./lib/posthog-server");
    const posthog = getPostHogServer();
    if (!posthog) return;
    posthog.captureException(err);
    await posthog.flush().catch(() => {});
  } catch {
    // Error reporting must never break the app
  }
}
