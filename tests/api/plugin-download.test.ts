import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/posthog-server", () => ({
  captureServerEvent: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/lib/posthog-logger", () => ({
  logServer: vi.fn(),
}));

import { GET } from "@/app/api/plugin/download/route";

const SAMPLE_QML = `import QtQuick 2.15
MuseScore {
    id: scoreControlPlugin
    version: "0.1.0"
}
`;

function makeRequest() {
  return new NextRequest("https://scorecontrol.vercel.app/api/plugin/download");
}

describe("GET /api/plugin/download", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("serves ScoreControlPlugin.qml from the latest GitHub Release", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(SAMPLE_QML, { status: 200 }),
    );
    globalThis.fetch = fetchMock as typeof fetch;

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://github.com/ScoreControl/musescore-plugin/releases/latest/download/ScoreControlPlugin.qml",
    );
    expect(res.headers.get("Content-Disposition")).toBe(
      'attachment; filename="ScoreControlPlugin.qml"',
    );
    expect(res.headers.get("Content-Type")).toBe("application/octet-stream");
    expect(res.headers.get("X-Plugin-Version")).toBe("0.1.0");
    expect(await res.text()).toBe(SAMPLE_QML);
  });

  it("falls back to main branch raw URL when no release is published yet", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      .mockResolvedValueOnce(new Response(SAMPLE_QML, { status: 200 }));
    globalThis.fetch = fetchMock as typeof fetch;

    const res = await GET(makeRequest());

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toContain("/releases/latest/download/");
    expect(fetchMock.mock.calls[1][0]).toBe(
      "https://raw.githubusercontent.com/ScoreControl/musescore-plugin/main/ScoreControlPlugin.qml",
    );
    expect(res.headers.get("X-Plugin-Version")).toBe("0.1.0");
    expect(await res.text()).toBe(SAMPLE_QML);
  });

  it("returns 502 PLUGIN_UNAVAILABLE when both release and fallback fail", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      .mockRejectedValueOnce(new Error("network down"));
    globalThis.fetch = fetchMock as typeof fetch;

    const res = await GET(makeRequest());

    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error.code).toBe("PLUGIN_UNAVAILABLE");
  });
});
