import { NextResponse } from "next/server";

const UPSTREAM_PLUGIN_URL =
  "https://raw.githubusercontent.com/ScoreControl/musescore-plugin/main/ScoreControlPlugin.qml";

export async function GET() {
  try {
    const upstream = await fetch(UPSTREAM_PLUGIN_URL, {
      signal: AbortSignal.timeout(10_000),
      next: { revalidate: 300 },
    });

    if (!upstream.ok) {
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
