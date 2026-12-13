import { NextResponse, type NextRequest } from "next/server";
import { captureServerEvent } from "@/lib/posthog-server";
import { logServer } from "@/lib/posthog-logger";

const UPSTREAM_RELEASE_URL =
  "https://github.com/ScoreControl/musescore-plugin/releases/latest/download/ScoreControlPlugin.qml";
const UPSTREAM_FALLBACK_URL =
  "https://raw.githubusercontent.com/ScoreControl/musescore-plugin/main/ScoreControlPlugin.qml";

type DownloadSource = "release" | "main_fallback";

function extractPluginVersion(bytes: ArrayBuffer): string | null {
  const head = new TextDecoder().decode(bytes.slice(0, 2048));
  const match = head.match(/^\s*version:\s*"([^"]+)"/m);
  return match?.[1]?.trim() || null;
}

async function fetchUpstream(
  url: string,
): Promise<{ ok: true; response: Response } | { ok: false; status?: number }> {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(10_000),
      next: { revalidate: 300 },
    });
    if (!response.ok) {
      return { ok: false, status: response.status };
    }
    return { ok: true, response };
  } catch {
    return { ok: false };
  }
}

export async function GET(request: NextRequest) {
  let source: DownloadSource = "release";
  let result = await fetchUpstream(UPSTREAM_RELEASE_URL);

  if (!result.ok) {
    logServer(
      "warn",
      "Plugin release download unavailable; falling back to main branch",
      { upstream_status: result.status },
    );
    source = "main_fallback";
    result = await fetchUpstream(UPSTREAM_FALLBACK_URL);
  }

  if (!result.ok) {
    const reason =
      result.status !== undefined
        ? "download_upstream_error"
        : "download_network_error";
    logServer("warn", "Plugin download failed: all upstreams unavailable", {
      upstream_status: result.status,
    });
    await captureServerEvent({
      event: "plugin_install_failed",
      request,
      properties: { reason, upstream_status: result.status },
    });
    return NextResponse.json(
      {
        error: {
          code: "PLUGIN_UNAVAILABLE",
          message:
            "Could not download the MuseScore plugin right now. Please try again shortly.",
        },
      },
      { status: 502 },
    );
  }

  const bytes = await result.response.arrayBuffer();
  const pluginVersion = extractPluginVersion(bytes);

  await captureServerEvent({
    event: "plugin_downloaded",
    request,
    properties: {
      source,
      ...(pluginVersion ? { plugin_version: pluginVersion } : {}),
    },
  });
  await captureServerEvent({
    event: "plugin_install_started",
    request,
    properties: {
      size_bytes: bytes.byteLength,
      source,
      ...(pluginVersion ? { plugin_version: pluginVersion } : {}),
    },
  });
  logServer("info", "Plugin download served", {
    size_bytes: bytes.byteLength,
    source,
    ...(pluginVersion ? { plugin_version: pluginVersion } : {}),
  });

  const headers: Record<string, string> = {
    "Content-Type": "application/octet-stream",
    "Content-Disposition": 'attachment; filename="ScoreControlPlugin.qml"',
    "X-Content-Type-Options": "nosniff",
    "Cache-Control":
      "public, max-age=300, s-maxage=300, stale-while-revalidate=3600",
  };
  if (pluginVersion) {
    headers["X-Plugin-Version"] = pluginVersion;
  }

  return new NextResponse(bytes, { status: 200, headers });
}
