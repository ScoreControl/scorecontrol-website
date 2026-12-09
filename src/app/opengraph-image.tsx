import { ImageResponse } from "next/og";

export const alt =
  "ScoreControl — MuseScore 4 Version Control Plugin for Musicians";
export const size = {
  width: 1200,
  height: 630,
};
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          backgroundColor: "#eef1f6",
          padding: "56px 68px",
          position: "relative",
          fontFamily: "system-ui, -apple-system, sans-serif",
        }}
      >
        {/* Subtle engraved five-line staff motif */}
        <svg
          width="1200"
          height="630"
          viewBox="0 0 1200 630"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            opacity: 0.14,
          }}
        >
          {[110, 126, 142, 158, 174, 340, 356, 372, 388, 404, 510, 526, 542, 558, 574].map(
            (y) => (
              <line
                key={y}
                x1="48"
                y1={y}
                x2="1152"
                y2={y}
                stroke="#141b34"
                strokeWidth="1.5"
              />
            ),
          )}
          {[48, 324, 600, 876, 1152].map((x) => (
            <g key={x}>
              <line x1={x} y1="110" x2={x} y2="174" stroke="#141b34" strokeWidth="1.5" />
              <line x1={x} y1="340" x2={x} y2="404" stroke="#141b34" strokeWidth="1.5" />
              <line x1={x} y1="510" x2={x} y2="574" stroke="#141b34" strokeWidth="1.5" />
            </g>
          ))}
        </svg>

        {/* Top pill */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "12px",
          }}
        >
          <div
            style={{
              display: "flex",
              alignItems: "center",
              backgroundColor: "#3E537E",
              color: "#ffffff",
              fontSize: 20,
              fontWeight: 700,
              letterSpacing: "0.08em",
              padding: "10px 20px",
              borderRadius: "999px",
            }}
          >
            MUSESCORE STUDIO 4 PLUGIN
          </div>
          <div
            style={{
              display: "flex",
              color: "#9a7326",
              fontSize: 20,
              fontWeight: 600,
              letterSpacing: "0.08em",
            }}
          >
            FREE · OPEN WORKSPACE
          </div>
        </div>

        {/* Center brand & tagline */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "16px",
          }}
        >
          <div
            style={{
              display: "flex",
              fontSize: 108,
              fontWeight: 800,
              letterSpacing: "-0.02em",
              lineHeight: 1,
            }}
          >
            <span style={{ color: "#6B89C0" }}>SCORE</span>
            <span style={{ color: "#3E537E" }}>CONTROL</span>
          </div>
          <div
            style={{
              display: "flex",
              fontSize: 38,
              fontWeight: 600,
              color: "#141b34",
            }}
          >
            Version control for sheet music — compose together, bar by bar.
          </div>
        </div>

        {/* Bottom feature strip */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            backgroundColor: "rgba(255,255,255,0.92)",
            border: "1px solid #d5dbe8",
            borderRadius: "16px",
            padding: "20px 28px",
            fontSize: 22,
            color: "#4a5573",
            fontWeight: 600,
          }}
        >
          <span>Bar-by-Bar Diffs</span>
          <span style={{ color: "#d5dbe8" }}>•</span>
          <span>Browser Playback</span>
          <span style={{ color: "#d5dbe8" }}>•</span>
          <span>Automatic .mscz Merging</span>
          <span style={{ color: "#d5dbe8" }}>•</span>
          <span>Drafts &amp; Proposals</span>
        </div>
      </div>
    ),
    {
      ...size,
    },
  );
}
