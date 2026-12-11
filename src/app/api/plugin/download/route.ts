import { NextResponse, type NextRequest } from "next/server";
import { captureServerEvent } from "@/lib/posthog-server";
import { logServer } from "@/lib/posthog-logger";

const UPSTREAM_PLUGIN_URL =
  "https://raw.githubusercontent.com/ScoreControl/musescore-plugin/main/ScoreControlPlugin.qml";

export async function GET(request: NextRequest) {
  try {
    const upstream = await fetch(UPSTREAM_PLUGIN_URL, {
      signal: AbortSignal.timeout(10_000),
      next: { revalidate: 300 },
    });

    if (!upstream.ok) {
      logServer("warn", "Plugin download failed: upstream returned an error", { upstream_status: upstream.status });
      await captureServerEvent({ event: "plugin_install_failed", request, properties: { reason: "download_upstream_error", upstream_status: upstream.status } });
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

    const bytes = await upstream.arrayBuffer();

    await captureServerEvent({ event: "plugin_downloaded", request });
    await captureServerEvent({ event: "plugin_install_started", request, properties: { size_bytes: bytes.byteLength } });
    logServer("info", "Plugin download served", { size_bytes: bytes.byteLength });

    return new NextResponse(bytes, {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": 'attachment; filename="ScoreControlPlugin.qml"',
        "X-Content-Type-Options": "nosniff",
        "Cache-Control":
          "public, max-age=300, s-maxage=300, stale-while-revalidate=3600",
      },
    });
  } catch {
    await captureServerEvent({ event: "plugin_install_failed", request, properties: { reason: "download_network_error" } });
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
}
