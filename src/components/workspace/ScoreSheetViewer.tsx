"use client";

import { useEffect, useMemo, useState } from "react";

type ParsedNote = {
  isRest: boolean;
  step?: string;
  alter?: number;
  octave?: number;
  durType: "w" | "h" | "q" | "e";
  beatPos: number; // 0..beatsPerMeasure
};

type ParsedMeasure = {
  number: number;
  notes: ParsedNote[];
  dynamics: string[];
};

type ParsedPart = {
  id: string;
  name: string;
  shortName: string;
  clef: "treble" | "bass";
  timeBeats: number;
  timeBeatType: number;
  measures: ParsedMeasure[];
};

type ParsedScore = {
  title: string;
  tempo: number | null;
  parts: ParsedPart[];
  maxMeasures: number;
};

const SP = 9;
const SH = 36;
const STEPS = "CDEFGAB";

function mapDurType(typeText: string | null, dur: number, divisions: number): "w" | "h" | "q" | "e" {
  const t = (typeText ?? "").toLowerCase();
  if (t === "whole" || t === "breve") return "w";
  if (t === "half") return "h";
  if (t === "quarter") return "q";
  if (t === "eighth" || t === "16th" || t === "32nd") return "e";
  const quarters = divisions > 0 ? dur / divisions : 1;
  if (quarters >= 3.5) return "w";
  if (quarters >= 1.75) return "h";
  if (quarters >= 0.75) return "q";
  return "e";
}

function parseMusicXml(xmlText: string): ParsedScore | null {
  const doc = new DOMParser().parseFromString(xmlText, "application/xml");
  if (doc.querySelector("parsererror")) return null;

  const root = doc.querySelector("score-partwise");
  if (!root) return null;

  const title =
    root.querySelector("work > work-title")?.textContent?.trim() ||
    root.querySelector("movement-title")?.textContent?.trim() ||
    "Untitled Score";

  const partMeta = new Map<string, { name: string; shortName: string }>();
  root.querySelectorAll("part-list > score-part").forEach((sp) => {
    const id = sp.getAttribute("id") ?? "";
    const name = sp.querySelector("part-name")?.textContent?.trim() || id || "Part";
    const abbr =
      sp.querySelector("part-abbreviation")?.textContent?.trim() ||
      name.slice(0, 5);
    if (id) partMeta.set(id, { name, shortName: abbr });
  });

  let tempo: number | null = null;
  const parts: ParsedPart[] = [];

  root.querySelectorAll(":scope > part").forEach((partEl, idx) => {
    const id = partEl.getAttribute("id") ?? `P${idx + 1}`;
    const meta = partMeta.get(id) ?? { name: `Part ${idx + 1}`, shortName: `P${idx + 1}` };
    let divisions = 1;
    let timeBeats = 4;
    let timeBeatType = 4;
    let clef: "treble" | "bass" = "treble";
    let firstClef: "treble" | "bass" | null = null;
    let firstBeats = 4;
    let firstBeatType = 4;

    const measures: ParsedMeasure[] = [];
    partEl.querySelectorAll(":scope > measure").forEach((mEl, mIdx) => {
      const mNumRaw = Number.parseInt(mEl.getAttribute("number") ?? "", 10);
      const mNum = Number.isFinite(mNumRaw) ? mNumRaw : mIdx + 1;

      const attr = mEl.querySelector(":scope > attributes");
      if (attr) {
        const divEl = attr.querySelector("divisions");
        if (divEl?.textContent) {
          const d = Number.parseInt(divEl.textContent, 10);
          if (d > 0) divisions = d;
        }
        const timeEl = attr.querySelector("time");
        if (timeEl) {
          const b = Number.parseInt(timeEl.querySelector("beats")?.textContent ?? "", 10);
          const bt = Number.parseInt(timeEl.querySelector("beat-type")?.textContent ?? "", 10);
          if (b > 0 && bt > 0) {
            timeBeats = b;
            timeBeatType = bt;
            if (mIdx === 0) {
              firstBeats = b;
              firstBeatType = bt;
            }
          }
        }
        const clefSign = attr.querySelector("clef > sign")?.textContent?.trim();
        if (clefSign === "F") clef = "bass";
        else if (clefSign === "G") clef = "treble";
        if (firstClef === null) firstClef = clef;
      }

      const dynamics: string[] = [];
      mEl.querySelectorAll(":scope > direction").forEach((dirEl) => {
        const soundTempo = dirEl.querySelector("sound")?.getAttribute("tempo");
        if (soundTempo && tempo === null) {
          const t = Math.round(Number.parseFloat(soundTempo));
          if (Number.isFinite(t) && t > 0) tempo = t;
        }
        const dynEl = dirEl.querySelector("direction-type > dynamics");
        if (dynEl && dynEl.children.length > 0) {
          for (const child of Array.from(dynEl.children)) {
            dynamics.push(child.tagName);
          }
        }
      });

      const notes: ParsedNote[] = [];
      let cursorDiv = 0;
      let lastNonChordCursor = 0;

      for (const child of Array.from(mEl.children)) {
        if (child.tagName === "backup") {
          const d = Number.parseInt(child.querySelector("duration")?.textContent ?? "0", 10);
          cursorDiv = Math.max(0, cursorDiv - d);
          continue;
        }
        if (child.tagName === "forward") {
          const d = Number.parseInt(child.querySelector("duration")?.textContent ?? "0", 10);
          cursorDiv += d;
          continue;
        }
        if (child.tagName !== "note") continue;

        const isChord = child.querySelector("chord") !== null;
        const isRest = child.querySelector("rest") !== null;
        const dur = Number.parseInt(child.querySelector("duration")?.textContent ?? "0", 10);
        const typeText = child.querySelector("type")?.textContent ?? null;
        const beatPos = (isChord ? lastNonChordCursor : cursorDiv) / Math.max(1, divisions);

        if (isRest) {
          notes.push({
            isRest: true,
            durType: mapDurType(typeText, dur, divisions),
            beatPos,
          });
        } else {
          const step = child.querySelector("pitch > step")?.textContent?.trim();
          const oct = Number.parseInt(child.querySelector("pitch > octave")?.textContent ?? "", 10);
          const alter = Number.parseInt(child.querySelector("pitch > alter")?.textContent ?? "0", 10);
          if (step && Number.isFinite(oct)) {
            notes.push({
              isRest: false,
              step,
              alter: Number.isFinite(alter) ? alter : 0,
              octave: oct,
              durType: mapDurType(typeText, dur, divisions),
              beatPos,
            });
          }
        }

        if (!isChord) {
          lastNonChordCursor = cursorDiv;
          cursorDiv += Math.max(0, dur);
        }
      }

      measures.push({ number: mNum, notes, dynamics });
    });

    parts.push({
      id,
      name: meta.name,
      shortName: meta.shortName,
      clef: firstClef ?? clef,
      timeBeats: firstBeats || timeBeats,
      timeBeatType: firstBeatType || timeBeatType,
      measures,
    });
  });

  if (parts.length === 0) return null;
  const maxMeasures = Math.max(...parts.map((p) => p.measures.length));
  return { title, tempo, parts, maxMeasures };
}

function smoothPath(pts: [number, number][]): string {
  let d = `M${pts[0][0]},${pts[0][1]}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[i - 1] ?? pts[i];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[i + 2] ?? p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += `C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2[0]},${p2[1]}`;
  }
  return d;
}

const TREBLE_PATH = smoothPath([
  [11, 26],
  [15, 27],
  [15, 31],
  [10, 32.5],
  [5, 28],
  [5, 21],
  [11, 15],
  [18, 10],
  [21, 3],
  [19, -5],
  [13, -9],
  [9, -4],
  [11, 3],
  [14, 12],
  [14, 24],
  [13, 34],
  [13, 41],
  [10, 46],
  [5, 45],
  [4, 41],
]);

const BASS_PATH = smoothPath([
  [4, 9],
  [7, 5.5],
  [13, 5],
  [18, 10],
  [17, 19],
  [10, 28],
  [2, 34],
]);

export default function ScoreSheetViewer({
  projectId,
  sha256,
  path,
  highlightMeasures,
  selectedMeasure,
  onSelectMeasure,
}: {
  projectId: string;
  sha256: string;
  path: string;
  highlightMeasures?: Set<number>;
  selectedMeasure?: { part: string; measure: number } | null;
  onSelectMeasure?: (info: { part: string; measure: number }) => void;
}) {
  const isMxl = path.toLowerCase().endsWith(".mxl");
  const fetchKey = `${projectId}:${sha256}`;
  const [loadedKey, setLoadedKey] = useState("");
  const [xmlText, setXmlText] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(100);
  const loading = !isMxl && loadedKey !== fetchKey;

  useEffect(() => {
    if (isMxl) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/projects/${projectId}/blobs/${sha256}`, {
          credentials: "same-origin",
        });
        if (!res.ok) {
          throw new Error(`Could not load score (${res.status})`);
        }
        const txt = await res.text();
        if (active) {
          setXmlText(txt);
          setError("");
          setLoadedKey(fetchKey);
        }
      } catch (err) {
        if (active) {
          setXmlText(null);
          setError(err instanceof Error ? err.message : "Could not load score.");
          setLoadedKey(fetchKey);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId, sha256, isMxl, fetchKey]);

  const parsed = useMemo(() => {
    if (!xmlText) return null;
    return parseMusicXml(xmlText);
  }, [xmlText]);

  if (isMxl) {
    return (
      <div className="rounded-xl border border-[var(--line)] bg-white p-6 text-center">
        <div className="eyebrow">Compressed MusicXML</div>
        <p className="mt-2 font-display text-lg font-semibold">{path}</p>
        <p className="mt-1 text-sm text-[var(--ink-2)]">
          Browser sheet-music preview supports uncompressed <code>.musicxml</code>{" "}
          files. Download this <code>.mxl</code> archive to inspect it in MuseScore.
        </p>
        <a
          href={`/api/projects/${projectId}/blobs/${sha256}`}
          download={path.split("/").pop() ?? "score.mxl"}
          className="mt-4 inline-flex rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90"
        >
          Download {path}
        </a>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="space-y-3">
        {[1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-36 animate-pulse rounded-lg border border-[var(--line)] bg-white"
          />
        ))}
      </div>
    );
  }

  if (error || !parsed) {
    return (
      <div className="rounded-xl border border-[var(--line)] bg-white p-6 text-center">
        <p className="font-display text-base font-semibold text-[var(--ink)]">
          {error || "Could not render this MusicXML file."}
        </p>
        <a
          href={`/api/projects/${projectId}/blobs/${sha256}`}
          download={path.split("/").pop() ?? "score.musicxml"}
          className="mt-3 inline-flex rounded-md border border-[var(--line)] px-3 py-1.5 text-xs font-medium hover:border-primary"
        >
          Download {path}
        </a>
      </div>
    );
  }

  const systems: number[][] = [];
  for (let start = 0; start < parsed.maxMeasures; start += 4) {
    const indices: number[] = [];
    for (let k = start; k < Math.min(start + 4, parsed.maxMeasures); k += 1) {
      indices.push(k);
    }
    systems.push(indices);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-white px-3 py-2">
        <div className="flex items-center gap-2 text-xs text-[var(--ink-2)]">
          <span className="font-semibold text-[var(--ink)]">{parsed.title}</span>
          <span>·</span>
          <span className="font-mono">
            {parsed.parts.length} part{parsed.parts.length === 1 ? "" : "s"} ·{" "}
            {parsed.maxMeasures} measures
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setZoom((z) => Math.max(70, z - 15))}
            className="h-7 w-7 rounded border border-[var(--line)] text-xs hover:bg-[var(--surface-2)]"
            aria-label="Zoom out score"
          >
            −
          </button>
          <span className="w-12 text-center font-mono text-xs text-[var(--ink-2)]">
            {zoom}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => Math.min(145, z + 15))}
            className="h-7 w-7 rounded border border-[var(--line)] text-xs hover:bg-[var(--surface-2)]"
            aria-label="Zoom in score"
          >
            +
          </button>
        </div>
      </div>

      <div className="space-y-3 overflow-x-auto">
        {systems.map((sysIndices, sysIdx) => {
          const W = 680;
          const xs = 36;
          const lp = sysIdx === 0 ? 94 : 72;
          const top0 = 42;
          const gap = 74;
          const tops = parsed.parts.map((_, i) => top0 + i * gap);
          const lastBottom = tops[tops.length - 1] + SH;
          const H = lastBottom + 34;
          const mw = (W - lp - 10) / Math.max(1, sysIndices.length);
          const xe = W - 8;

          return (
            <div
              key={sysIdx}
              className="rounded-lg border border-[var(--line)] bg-white p-3"
              style={{ minWidth: `${Math.round((560 * zoom) / 100)}px` }}
            >
              <svg
                viewBox={`0 0 ${W} ${H}`}
                className="block h-auto w-full"
                role="img"
                aria-label={`Measures ${sysIndices[0] + 1} to ${sysIndices[sysIndices.length - 1] + 1}`}
              >
                {sysIdx === 0 && parsed.tempo && (
                  <text
                    x={lp}
                    y={14}
                    style={{
                      font: "500 11px var(--font-mono), monospace",
                      fill: "var(--ink-2)",
                    }}
                  >
                    ♩ = {parsed.tempo}
                  </text>
                )}

                {parsed.parts.map((part, pIdx) => {
                  const top = tops[pIdx];
                  return (
                    <g key={part.id}>
                      {sysIndices.map((mIdx, j) => {
                        const measure = part.measures[mIdx];
                        if (!measure) return null;
                        const mx0 = lp + j * mw;
                        const isHi = highlightMeasures?.has(measure.number);
                        if (!isHi) return null;
                        return (
                          <rect
                            key={`hi-${mIdx}`}
                            x={mx0 + 1}
                            y={top - 8}
                            width={mw - 2}
                            height={SH + 16}
                            rx={3}
                            fill="var(--brass-soft)"
                          />
                        );
                      })}

                      {[0, 1, 2, 3, 4].map((line) => (
                        <line
                          key={line}
                          x1={xs}
                          x2={xe}
                          y1={top + line * SP}
                          y2={top + line * SP}
                          stroke="var(--staff)"
                          strokeWidth={1}
                        />
                      ))}

                      <line
                        x1={xs}
                        x2={xs}
                        y1={top}
                        y2={top + SH}
                        stroke="var(--staff)"
                        strokeWidth={1.2}
                      />

                      <text
                        x={2}
                        y={top + SH / 2 + 3}
                        style={{
                          font: "500 9px var(--font-mono), monospace",
                          fill: "var(--ink-3)",
                        }}
                      >
                        {part.shortName}
                      </text>

                      {part.clef === "treble" ? (
                        <g transform={`translate(${xs + 5} ${top}) scale(.92)`}>
                          <path
                            d={TREBLE_PATH}
                            fill="none"
                            stroke="var(--ink)"
                            strokeWidth={1.8}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </g>
                      ) : (
                        <g transform={`translate(${xs + 5} ${top})`}>
                          <circle cx={4} cy={9} r={3.3} fill="var(--ink)" />
                          <path
                            d={BASS_PATH}
                            fill="none"
                            stroke="var(--ink)"
                            strokeWidth={1.8}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                          <circle cx={22} cy={4.5} r={1.6} fill="var(--ink)" />
                          <circle cx={22} cy={13.5} r={1.6} fill="var(--ink)" />
                        </g>
                      )}

                      {sysIdx === 0 && (
                        <>
                          <text
                            x={xs + 44}
                            y={top + 2 * SP - 1}
                            textAnchor="middle"
                            style={{
                              font: "700 18px var(--font-display), serif",
                              fill: "var(--ink)",
                            }}
                          >
                            {part.timeBeats}
                          </text>
                          <text
                            x={xs + 44}
                            y={top + 4 * SP - 1}
                            textAnchor="middle"
                            style={{
                              font: "700 18px var(--font-display), serif",
                              fill: "var(--ink)",
                            }}
                          >
                            {part.timeBeatType}
                          </text>
                        </>
                      )}

                      {sysIndices.map((mIdx, j) => {
                        const measure = part.measures[mIdx];
                        if (!measure) return null;
                        const mx0 = lp + j * mw;
                        const mx1 = mx0 + mw;
                        const isLast = mIdx === parsed.maxMeasures - 1;
                        const isSel =
                          selectedMeasure?.part === part.name &&
                          selectedMeasure?.measure === measure.number;

                        return (
                          <g key={`m-${mIdx}`}>
                            {isLast ? (
                              <>
                                <line
                                  x1={mx1 - 5}
                                  x2={mx1 - 5}
                                  y1={top}
                                  y2={top + SH}
                                  stroke="var(--staff)"
                                  strokeWidth={1.2}
                                />
                                <line
                                  x1={mx1 - 1}
                                  x2={mx1 - 1}
                                  y1={top}
                                  y2={top + SH}
                                  stroke="var(--staff)"
                                  strokeWidth={3.4}
                                />
                              </>
                            ) : (
                              <line
                                x1={mx1}
                                x2={mx1}
                                y1={top}
                                y2={top + SH}
                                stroke="var(--staff)"
                                strokeWidth={1.2}
                              />
                            )}

                            {pIdx === 0 && (
                              <text
                                x={mx0 + 4}
                                y={top - 14}
                                style={{
                                  font: "500 9px var(--font-mono), monospace",
                                  fill: "var(--ink-3)",
                                }}
                              >
                                {measure.number}
                              </text>
                            )}

                            {measure.notes.map((n, nIdx) => {
                              const x =
                                mx0 +
                                18 +
                                (n.beatPos / Math.max(1, part.timeBeats)) *
                                  (mw - 34);
                              if (n.isRest) {
                                if (n.durType === "w") {
                                  return (
                                    <rect
                                      key={nIdx}
                                      x={x - 5}
                                      y={top + SP}
                                      width={10}
                                      height={4}
                                      fill="var(--ink)"
                                    />
                                  );
                                }
                                if (n.durType === "h") {
                                  return (
                                    <rect
                                      key={nIdx}
                                      x={x - 5}
                                      y={top + 2 * SP - 4}
                                      width={10}
                                      height={4}
                                      fill="var(--ink)"
                                    />
                                  );
                                }
                                return (
                                  <path
                                    key={nIdx}
                                    d={`M${x - 2},${top + SP * 1.2} l4,5 l-4,5 l4,5 c-4,0 -5,4 -1.5,5`}
                                    fill="none"
                                    stroke="var(--ink)"
                                    strokeWidth={1.7}
                                  />
                                );
                              }

                              const stepIndex = STEPS.indexOf(n.step ?? "C");
                              const stepNum =
                                (n.octave ?? 4) * 7 +
                                (stepIndex >= 0 ? stepIndex : 0);
                              const refStep = part.clef === "treble" ? 30 : 18;
                              const y = top + 4 * SP - ((stepNum - refStep) * SP) / 2;
                              const hollow = n.durType === "w" || n.durType === "h";
                              const stemUp = y > top + 2 * SP;
                              const sx = stemUp ? x + 5 : x - 5;
                              const ey = stemUp ? y - 28 : y + 28;

                              const ledgersBelow: number[] = [];
                              for (let ly = top + 5 * SP; ly <= y + 0.1; ly += SP) {
                                ledgersBelow.push(ly);
                              }
                              const ledgersAbove: number[] = [];
                              for (let ly = top - SP; ly >= y - 0.1; ly -= SP) {
                                ledgersAbove.push(ly);
                              }

                              return (
                                <g key={nIdx}>
                                  {ledgersBelow.map((ly) => (
                                    <line
                                      key={`lb-${ly}`}
                                      x1={x - 8}
                                      x2={x + 8}
                                      y1={ly}
                                      y2={ly}
                                      stroke="var(--ink)"
                                      strokeWidth={1.1}
                                    />
                                  ))}
                                  {ledgersAbove.map((ly) => (
                                    <line
                                      key={`la-${ly}`}
                                      x1={x - 8}
                                      x2={x + 8}
                                      y1={ly}
                                      y2={ly}
                                      stroke="var(--ink)"
                                      strokeWidth={1.1}
                                    />
                                  ))}
                                  {n.alter === 1 && (
                                    <text
                                      x={x - 14}
                                      y={y + 4}
                                      fontSize={12}
                                      fill="var(--ink)"
                                    >
                                      ♯
                                    </text>
                                  )}
                                  {n.alter === -1 && (
                                    <text
                                      x={x - 14}
                                      y={y + 4}
                                      fontSize={12}
                                      fill="var(--ink)"
                                    >
                                      ♭
                                    </text>
                                  )}
                                  <ellipse
                                    cx={x}
                                    cy={y}
                                    rx={n.durType === "w" ? 6 : 5.2}
                                    ry={n.durType === "w" ? 4 : 3.7}
                                    transform={`rotate(-20 ${x} ${y})`}
                                    fill={hollow ? "white" : "var(--ink)"}
                                    stroke="var(--ink)"
                                    strokeWidth={hollow ? 1.5 : 1}
                                  />
                                  {n.durType !== "w" && (
                                    <>
                                      <line
                                        x1={sx}
                                        y1={y}
                                        x2={sx}
                                        y2={ey}
                                        stroke="var(--ink)"
                                        strokeWidth={1.25}
                                      />
                                      {n.durType === "e" && (
                                        <path
                                          d={
                                            stemUp
                                              ? `M${sx} ${ey}c0 7 8 9 7 18`
                                              : `M${sx} ${ey}c0 -7 8 -9 7 -18`
                                          }
                                          fill="none"
                                          stroke="var(--ink)"
                                          strokeWidth={1.5}
                                        />
                                      )}
                                    </>
                                  )}
                                </g>
                              );
                            })}

                            {measure.dynamics.length > 0 && (
                              <text
                                x={mx0 + 14}
                                y={top + SH + 20}
                                style={{
                                  font: "italic 700 14px var(--font-display), serif",
                                  fill: "var(--ink)",
                                }}
                              >
                                {measure.dynamics[0]}
                              </text>
                            )}

                            {isSel && (
                              <rect
                                x={mx0 + 1}
                                y={top - 8}
                                width={mw - 2}
                                height={SH + 16}
                                rx={3}
                                fill="none"
                                stroke="var(--accent)"
                                strokeWidth={1.8}
                              />
                            )}

                            {onSelectMeasure && (
                              <rect
                                x={mx0}
                                y={top - 9}
                                width={mw}
                                height={SH + 18}
                                fill="transparent"
                                className="cursor-pointer hover:fill-[#3E537E]/10"
                                onClick={() =>
                                  onSelectMeasure({
                                    part: part.name,
                                    measure: measure.number,
                                  })
                                }
                              >
                                <title>
                                  {part.name}, measure {measure.number}
                                </title>
                              </rect>
                            )}
                          </g>
                        );
                      })}
                    </g>
                  );
                })}

                <line
                  x1={xs}
                  x2={xs}
                  y1={tops[0]}
                  y2={lastBottom}
                  stroke="var(--staff)"
                  strokeWidth={1.2}
                />
              </svg>
            </div>
          );
        })}
      </div>
    </div>
  );
}
