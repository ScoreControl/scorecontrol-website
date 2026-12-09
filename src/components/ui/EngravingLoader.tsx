"use client";

export default function EngravingLoader({
  className = "",
}: {
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 132 46"
      role="status"
      aria-label="Loading"
      className={`h-11 w-32 text-secondary ${className}`.trim()}
    >
      {/* Five staff lines drawing left-to-right */}
      {[12, 17, 22, 27, 32].map((y, idx) => (
        <line
          key={y}
          x1="8"
          x2="124"
          y1={y}
          y2={y}
          stroke="currentColor"
          strokeWidth="0.9"
          strokeOpacity="0.45"
          className="engrave-staff-line"
          style={{ animationDelay: `${idx * 35}ms` }}
        />
      ))}

      {/* Left opening barline */}
      <line
        x1="8"
        x2="8"
        y1="11.5"
        y2="32.5"
        stroke="currentColor"
        strokeWidth="1.2"
        className="engrave-barline"
      />

      {/* Right closing double barline */}
      <line
        x1="119.5"
        x2="119.5"
        y1="11.5"
        y2="32.5"
        stroke="currentColor"
        strokeWidth="1"
        className="engrave-barline-end"
      />
      <line
        x1="123.5"
        x2="123.5"
        y1="11.5"
        y2="32.5"
        stroke="currentColor"
        strokeWidth="2.2"
        className="engrave-barline-end"
      />

      {/* Note 1: quarter note on G4 */}
      <g className="engrave-note engrave-note-1">
        <line
          x1="33.5"
          x2="33.5"
          y1="26.5"
          y2="10"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        <ellipse
          cx="30"
          cy="27"
          rx="4"
          ry="2.8"
          transform="rotate(-22 30 27)"
          fill="currentColor"
        />
      </g>

      {/* Notes 2 & 3: beamed eighth-note pair (B4 -> D5) */}
      <g className="engrave-note engrave-note-2">
        <line
          x1="67.5"
          x2="67.5"
          y1="21.5"
          y2="6.5"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        <ellipse
          cx="64"
          cy="22"
          rx="4"
          ry="2.8"
          transform="rotate(-22 64 22)"
          fill="currentColor"
        />
      </g>

      <g className="engrave-note engrave-note-3">
        <line
          x1="97.5"
          x2="97.5"
          y1="16.5"
          y2="4.5"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        <ellipse
          cx="94"
          cy="17"
          rx="4"
          ry="2.8"
          transform="rotate(-22 94 17)"
          fill="currentColor"
        />
        {/* Connecting beam */}
        <line
          x1="67"
          x2="98"
          y1="6.5"
          y2="4.5"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="butt"
        />
      </g>
    </svg>
  );
}
