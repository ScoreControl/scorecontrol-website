"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  apiFetch,
  ApiClientError,
  type Branch,
  type CommitSummary,
} from "@/lib/ui/api";
import { avatarInfo, branchColor, fmtShortDate } from "@/lib/ui/format";
import { displayBranch } from "@/lib/ui/copy";
import HelpTip from "@/components/ui/HelpTip";

type TreeNode = CommitSummary & {
  branch: string;
  lane: number;
  col: number;
};

const COL_W = 206;
const LANE_H = 148;
const X0 = 170;
const Y0 = 90;

function truncateText(text: string, maxLen: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return `${trimmed.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

function wrapTitle(msg: string, maxLen = 22): [string, string] {
  const words = msg.split(/\s+/);
  const lines: string[] = [""];
  for (const w of words) {
    const last = lines[lines.length - 1];
    if ((`${last} ${w}`).trim().length > maxLen && lines.length < 2) {
      lines.push(w);
    } else {
      lines[lines.length - 1] = (`${last} ${w}`).trim();
    }
  }
  const first = truncateText(lines[0] ?? "", maxLen);
  const second = truncateText(lines[1] ?? "", maxLen);
  return [first, second];
}

export default function VersionTreeView({
  projectId,
  branches,
  refreshKey,
  onOpenCommit,
  onCompareCommits,
  onStartPullRequest,
}: {
  projectId: string;
  branches: Branch[];
  refreshKey: number;
  onOpenCommit: (hash: string) => void;
  onCompareCommits: (firstHash: string, secondHash: string) => void;
  onStartPullRequest: (fromBranch: string, intoBranch: string) => void;
}) {
  const activeBranches = useMemo(
    () => branches.filter((b) => !b.archived),
    [branches],
  );
  const fetchKey = `${projectId}:${refreshKey}:${activeBranches.map((b) => `${b.name}@${b.headHash ?? ""}`).join(",")}`;
  const [loadedKey, setLoadedKey] = useState("");
  const [nodes, setNodes] = useState<TreeNode[]>([]);
  const [error, setError] = useState("");
  const loading = loadedKey !== fetchKey;
  const [query, setQuery] = useState("");
  const [selectedHash, setSelectedHash] = useState<string | null>(null);
  const [comparePick, setComparePick] = useState<{
    firstHash: string;
    secondHash: string | null;
  } | null>(null);
  const [view, setView] = useState({ k: 1, tx: 0, ty: 0 });
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    sx: number;
    sy: number;
    ox: number;
    oy: number;
  }>({ active: false, moved: false, sx: 0, sy: 0, ox: 0, oy: 0 });

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const results = await Promise.all(
          activeBranches.map(async (b) => {
            const res = await apiFetch<{ commits: CommitSummary[] }>(
              `/api/projects/${projectId}/branches/${encodeURIComponent(b.name)}/commits?limit=50`,
            );
            return { branch: b.name, commits: res.commits };
          }),
        );

        const byHash = new Map<
          string,
          CommitSummary & { branch: string; lane: number }
        >();
        // Process main first so shared ancestor commits belong to main lane
        const ordered = [...results].sort((a, b) =>
          a.branch === "main" ? -1 : b.branch === "main" ? 1 : 0,
        );

        ordered.forEach((entry) => {
          const laneIdx = Math.max(
            0,
            activeBranches.findIndex((b) => b.name === entry.branch),
          );
          for (const c of entry.commits) {
            if (!byHash.has(c.hash)) {
              byHash.set(c.hash, { ...c, branch: entry.branch, lane: laneIdx });
            }
          }
        });

        const sorted = Array.from(byHash.values()).sort(
          (a, b) =>
            new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
        );
        const finalNodes: TreeNode[] = sorted.map((n, idx) => ({
          ...n,
          col: idx,
        }));

        if (active) {
          setNodes(finalNodes);
          setSelectedHash(null);
          setComparePick(null);
          setError("");
          setLoadedKey(fetchKey);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : "Could not load version tree.",
          );
          setLoadedKey(fetchKey);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId, activeBranches, fetchKey]);

  const nodeMap = useMemo(
    () => new Map(nodes.map((n) => [n.hash, n])),
    [nodes],
  );

  function fitToScreen(list = nodes) {
    const svg = svgRef.current;
    if (!svg || list.length === 0) return;
    const rect = svg.getBoundingClientRect();
    const maxCol = Math.max(...list.map((n) => n.col), 1);
    const maxLane = Math.max(activeBranches.length - 1, 0);
    const x1 = X0 + maxCol * COL_W + 140;
    const y0 = Y0 - 70;
    const y1 = Y0 + maxLane * LANE_H + 120;
    const k = Math.max(
      0.3,
      Math.min(1.15, Math.min(rect.width / x1, rect.height / (y1 - y0)) * 0.92),
    );
    setView({
      k,
      tx: (rect.width - x1 * k) / 2,
      ty: (rect.height - (y1 - y0) * k) / 2 - y0 * k,
    });
  }

  useEffect(() => {
    if (!loading && nodes.length > 0) {
      requestAnimationFrame(() => fitToScreen(nodes));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, nodes.length]);

  function zoomBy(factor: number, px?: number, py?: number) {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const cx = px ?? rect.width / 2;
    const cy = py ?? rect.height / 2;
    setView((v) => {
      const nk = Math.max(0.25, Math.min(3, v.k * factor));
      const q = nk / v.k;
      return {
        k: nk,
        tx: cx - (cx - v.tx) * q,
        ty: cy - (cy - v.ty) * q,
      };
    });
  }

  function focusNode(hash: string) {
    const n = nodeMap.get(hash);
    const svg = svgRef.current;
    if (!n || !svg) return;
    const rect = svg.getBoundingClientRect();
    const k = 1.2;
    const nx = X0 + n.col * COL_W;
    const ny = Y0 + n.lane * LANE_H;
    setView({
      k,
      tx: rect.width / 2 - nx * k,
      ty: rect.height / 2 - ny * k,
    });
    setSelectedHash(hash);
  }

  const selectedNode = selectedHash ? nodeMap.get(selectedHash) ?? null : null;
  const compareFirstNode = comparePick
    ? nodeMap.get(comparePick.firstHash) ?? null
    : null;
  const compareSecondNode = comparePick?.secondHash
    ? nodeMap.get(comparePick.secondHash) ?? null
    : null;
  const qLower = query.trim().toLowerCase();
  const zoomMode =
    view.k < 0.55 ? "overview" : view.k < 1.1 ? "drafts" : "detail";

  if (loading) {
    return (
      <div className="h-[480px] animate-pulse rounded-xl border border-[var(--line)] bg-white" />
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-[var(--del)]/30 bg-[var(--del-bg)] p-5 text-sm text-[var(--del)]">
        {error}
      </div>
    );
  }

  if (nodes.length === 0) {
    return (
      <div className="rounded-xl border border-[var(--line)] bg-white p-10 text-center">
        <p className="font-display text-lg font-semibold">
          No saved versions yet
        </p>
        <p className="mt-1 text-sm text-[var(--ink-2)]">
          Save your first score version to see the visual timeline of your piece.
        </p>
      </div>
    );
  }

  const maxCol = Math.max(...nodes.map((n) => n.col), 0);
  const laneEndX = X0 + maxCol * COL_W + 140;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="eyebrow">Every version of the piece</div>
          <h1 className="mt-1 text-3xl font-bold text-[var(--ink)]">
            Version Map
          </h1>
        </div>
        <div className="flex flex-wrap gap-2">
          {activeBranches.map((b) => (
            <button
              key={b.name}
              type="button"
              disabled={!b.headHash}
              onClick={() => b.headHash && focusNode(b.headHash)}
              className="pill hover:border-primary disabled:opacity-45"
            >
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: branchColor(b.name) }}
              />
              {displayBranch(b.name)}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search by note, collaborator, or draft..."
          className="h-9 w-72 rounded-md border border-[var(--line)] bg-white px-3 text-sm outline-none focus:border-primary"
        />
        <span className="text-xs text-[var(--ink-3)]">
          Drag to pan, scroll to zoom, click any version to inspect.
        </span>
      </div>

      <div className="relative h-[540px] overflow-hidden rounded-xl border border-[var(--line)] bg-white">
        <svg
          ref={svgRef}
          className="tsvg h-full w-full cursor-grab select-none active:cursor-grabbing"
          onWheel={(e) => {
            e.preventDefault();
            const rect = e.currentTarget.getBoundingClientRect();
            zoomBy(
              Math.exp(-e.deltaY * 0.0015),
              e.clientX - rect.left,
              e.clientY - rect.top,
            );
          }}
          onPointerDown={(e) => {
            dragRef.current = {
              active: true,
              moved: false,
              sx: e.clientX,
              sy: e.clientY,
              ox: view.tx,
              oy: view.ty,
            };
          }}
          onPointerMove={(e) => {
            if (!dragRef.current.active) return;
            const dx = e.clientX - dragRef.current.sx;
            const dy = e.clientY - dragRef.current.sy;
            if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true;
            if (dragRef.current.moved) {
              setView((v) => ({
                ...v,
                tx: dragRef.current.ox + dx,
                ty: dragRef.current.oy + dy,
              }));
            }
          }}
          onPointerUp={(e) => {
            const wasMoved = dragRef.current.moved;
            dragRef.current.active = false;
            if (!wasMoved && !(e.target as Element).closest?.("[data-node]")) {
              setSelectedHash(null);
            }
          }}
        >
          <g transform={`translate(${view.tx} ${view.ty}) scale(${view.k})`}>
            {activeBranches.map((b, idx) => {
              const y = Y0 + idx * LANE_H;
              return (
                <g key={b.name}>
                  <line
                    x1={20}
                    x2={laneEndX}
                    y1={y}
                    y2={y}
                    stroke="var(--line)"
                    strokeDasharray="4 6"
                  />
                  <text
                    x={24}
                    y={y - 24}
                    style={{
                      font: "600 13px var(--font-mono), monospace",
                      fill: branchColor(b.name),
                    }}
                  >
                    {displayBranch(b.name)}
                  </text>
                </g>
              );
            })}

            {nodes.map((n) =>
              n.parents.map((pid, k) => {
                const p = nodeMap.get(pid);
                if (!p) return null;
                const x1 = X0 + p.col * COL_W;
                const y1 = Y0 + p.lane * LANE_H;
                const x2 = X0 + n.col * COL_W;
                const y2 = Y0 + n.lane * LANE_H;
                const d =
                  y1 === y2
                    ? `M${x1},${y1}L${x2},${y2}`
                    : `M${x1},${y1}C${x1 + 70},${y1} ${x2 - 70},${y2} ${x2},${y2}`;
                const col =
                  k === 0 ? branchColor(n.branch) : branchColor(p.branch);
                return (
                  <path
                    key={`${n.hash}-${pid}`}
                    d={d}
                    fill="none"
                    stroke={col}
                    strokeWidth={3}
                    strokeLinecap="round"
                    strokeDasharray={k > 0 ? "2 7" : undefined}
                  />
                );
              }),
            )}

            {compareFirstNode && compareSecondNode && (() => {
              const x1 = X0 + compareFirstNode.col * COL_W;
              const y1 = Y0 + compareFirstNode.lane * LANE_H;
              const x2 = X0 + compareSecondNode.col * COL_W;
              const y2 = Y0 + compareSecondNode.lane * LANE_H;
              const midX = (x1 + x2) / 2;
              const lift = Math.min(90, Math.max(36, Math.hypot(x2 - x1, y2 - y1) * 0.2));
              const midY = Math.min(y1, y2) - lift;
              return (
                <path
                  d={`M${x1},${y1} Q${midX},${midY} ${x2},${y2}`}
                  fill="none"
                  stroke="var(--add)"
                  strokeWidth={2.5}
                  strokeDasharray="6 5"
                  strokeLinecap="round"
                  opacity={0.85}
                />
              );
            })()}

            {nodes.map((n) => {
              const x = X0 + n.col * COL_W;
              const y = Y0 + n.lane * LANE_H;
              const isHead = activeBranches.some((b) => b.headHash === n.hash);
              const isSel = selectedHash === n.hash;
              const isCompareFirst = comparePick?.firstHash === n.hash;
              const isCompareSecond = comparePick?.secondHash === n.hash;
              const authorName = n.author?.username ?? "Former member";
              const hit =
                !qLower ||
                `${n.message} ${n.shortHash} ${authorName} ${n.branch} ${displayBranch(n.branch)}`
                  .toLowerCase()
                  .includes(qLower);
              const [l0, l1] = wrapTitle(n.message, 22);
              const shortAuthor = truncateText(authorName, 21);

              return (
                <g
                  key={n.hash}
                  data-node="1"
                  transform={`translate(${x} ${y})`}
                  opacity={hit ? 1 : 0.18}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (comparePick) {
                      if (n.hash === comparePick.firstHash) return;
                      setComparePick({
                        firstHash: comparePick.firstHash,
                        secondHash: n.hash,
                      });
                      return;
                    }
                    setSelectedHash(n.hash);
                  }}
                >
                  {(isSel || isCompareFirst || isCompareSecond) && (
                    <circle
                      r={isCompareFirst || isCompareSecond ? 21 : 19}
                      fill={
                        isCompareFirst
                          ? "rgba(62, 83, 126, 0.12)"
                          : isCompareSecond
                            ? "rgba(27, 122, 67, 0.14)"
                            : "none"
                      }
                      stroke={
                        isCompareSecond ? "var(--add)" : "var(--accent)"
                      }
                      strokeWidth={isCompareFirst || isCompareSecond ? 2.5 : 2}
                      strokeDasharray={
                        isCompareFirst || isCompareSecond ? undefined : "3 3"
                      }
                    />
                  )}
                  <circle
                    r={10}
                    fill={
                      isCompareFirst
                        ? "var(--accent)"
                        : isCompareSecond
                          ? "var(--add)"
                          : isSel
                            ? "var(--accent-soft)"
                            : "var(--surface)"
                    }
                    stroke={
                      isCompareFirst
                        ? "var(--accent)"
                        : isCompareSecond
                          ? "var(--add)"
                          : branchColor(n.branch)
                    }
                    strokeWidth={3.5}
                  />
                  {n.parents.length > 1 && !isCompareFirst && !isCompareSecond && (
                    <circle r={4} fill={branchColor(n.branch)} />
                  )}

                  {(isCompareFirst || isCompareSecond) && (
                    <g transform="translate(0 -32)">
                      <rect
                        x={-20}
                        y={-10}
                        width={40}
                        height={16}
                        rx={8}
                        fill={isCompareSecond ? "var(--add)" : "var(--accent)"}
                      />
                      <text
                        y={1}
                        textAnchor="middle"
                        style={{
                          font: "700 9px var(--font-mono), monospace",
                          fill: "#ffffff",
                          letterSpacing: "0.06em",
                        }}
                      >
                        {isCompareFirst ? "1ST" : "2ND"}
                      </text>
                    </g>
                  )}

                  {isHead && zoomMode !== "overview" && !isCompareFirst && !isCompareSecond && (
                    <text
                      y={-18}
                      textAnchor="middle"
                      style={{
                        font: "600 9px var(--font-mono), monospace",
                        fill: "var(--ink-3)",
                        letterSpacing: "0.06em",
                      }}
                    >
                      LATEST
                    </text>
                  )}

                  {zoomMode === "drafts" && (
                    <text
                      y={28}
                      textAnchor="middle"
                      style={{
                        font: "500 10px var(--font-sans), sans-serif",
                        fill: "var(--ink-2)",
                      }}
                    >
                      {fmtShortDate(n.createdAt)}
                    </text>
                  )}

                  {zoomMode === "detail" && (
                    <g>
                      <title>
                        {n.message} — {authorName} · {fmtShortDate(n.createdAt)}
                      </title>
                      <rect
                        x={-85}
                        y={20}
                        width={170}
                        height={78}
                        rx={9}
                        fill="var(--surface)"
                        stroke={
                          isCompareFirst
                            ? "var(--accent)"
                            : isCompareSecond
                              ? "var(--add)"
                              : "var(--line)"
                        }
                        strokeWidth={isCompareFirst || isCompareSecond ? 1.8 : 1}
                      />
                      <text
                        x={-73}
                        y={38}
                        style={{
                          font: "600 12px var(--font-display), serif",
                          fill: "var(--ink)",
                        }}
                      >
                        {l0}
                      </text>
                      {l1 && (
                        <text
                          x={-73}
                          y={52}
                          style={{
                            font: "600 12px var(--font-display), serif",
                            fill: "var(--ink)",
                          }}
                        >
                          {l1}
                        </text>
                      )}
                      <line
                        x1={-73}
                        x2={73}
                        y1={61}
                        y2={61}
                        stroke="var(--line-2)"
                        strokeWidth={1}
                      />
                      <text
                        x={-73}
                        y={75}
                        style={{
                          font: "500 10px var(--font-sans), sans-serif",
                          fill: "var(--ink-2)",
                        }}
                      >
                        {shortAuthor}
                      </text>
                      <text
                        x={-73}
                        y={88}
                        style={{
                          font: "500 9px var(--font-mono), monospace",
                          fill: "var(--ink-3)",
                        }}
                      >
                        {fmtShortDate(n.createdAt)}
                      </text>
                    </g>
                  )}
                </g>
              );
            })}
          </g>
        </svg>

        <div className="absolute bottom-3 left-3 flex items-center gap-1.5 rounded-lg border border-[var(--line)] bg-white p-1 shadow-md">
          <button
            type="button"
            onClick={() => zoomBy(0.8)}
            className="h-7 w-7 rounded border border-[var(--line)] text-xs hover:bg-[var(--surface-2)]"
            aria-label="Zoom out"
          >
            −
          </button>
          <span className="min-w-[96px] px-2 text-center font-mono text-[11px] text-[var(--ink-2)]">
            {Math.round(view.k * 100)}% · {zoomMode}
          </span>
          <button
            type="button"
            onClick={() => zoomBy(1.25)}
            className="h-7 w-7 rounded border border-[var(--line)] text-xs hover:bg-[var(--surface-2)]"
            aria-label="Zoom in"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => fitToScreen()}
            className="rounded border border-[var(--line)] px-2 py-1 font-mono text-[11px] hover:bg-[var(--surface-2)]"
          >
            Fit
          </button>
        </div>

        {comparePick && compareFirstNode && (
          <div className="absolute left-1/2 top-3 z-10 flex max-w-[calc(100%-24px)] -translate-x-1/2 flex-wrap items-center gap-2.5 rounded-xl border border-secondary/30 bg-white/95 px-4 py-2.5 text-xs shadow-lg backdrop-blur-sm">
            {!compareSecondNode ? (
              <>
                <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-secondary font-mono text-[10px] font-bold text-white">
                  1
                </span>
                <span className="text-[var(--ink)]">
                  Comparing{" "}
                  <strong className="font-semibold">
                    {truncateText(compareFirstNode.message, 32)}
                  </strong>{" "}
                  — click another version in the map to compare against.
                </span>
                <button
                  type="button"
                  onClick={() => setComparePick(null)}
                  className="ml-auto rounded-md border border-[var(--line)] px-2.5 py-1 text-xs font-medium text-[var(--ink-2)] hover:border-primary hover:text-[var(--ink)]"
                >
                  Cancel
                </button>
              </>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-1.5 text-[var(--ink)]">
                  <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-semibold text-secondary">
                    1st: {truncateText(compareFirstNode.message, 24)}
                  </span>
                  <span className="text-[var(--ink-3)]">vs</span>
                  <span className="rounded bg-[var(--add-bg)] px-2 py-0.5 font-semibold text-[var(--add)]">
                    2nd: {truncateText(compareSecondNode.message, 24)}
                  </span>
                </div>
                <div className="ml-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      onCompareCommits(
                        compareFirstNode.hash,
                        compareSecondNode.hash,
                      )
                    }
                    className="rounded-md bg-secondary px-3 py-1 text-xs font-semibold text-white hover:bg-secondary/90"
                  >
                    Confirm comparison
                  </button>
                  <button
                    type="button"
                    onClick={() => setComparePick(null)}
                    className="rounded-md border border-[var(--line)] px-2.5 py-1 text-xs font-medium text-[var(--ink-2)] hover:border-primary hover:text-[var(--ink)]"
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {selectedNode && !comparePick && (
          <div className="absolute right-3 top-3 max-h-[calc(100%-24px)] w-80 overflow-y-auto rounded-xl border border-[var(--line)] bg-white p-4 shadow-xl">
            <div className="flex items-center justify-between gap-2">
              <div className="eyebrow">Saved Version</div>
              <button
                type="button"
                onClick={() => setSelectedHash(null)}
                className="rounded border border-[var(--line)] px-2 py-0.5 text-xs text-[var(--ink-2)]"
              >
                ✕
              </button>
            </div>
            <h2 className="mt-1 text-lg font-bold text-[var(--ink)]">
              {selectedNode.message}
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <span className="pill">
                <span
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ backgroundColor: branchColor(selectedNode.branch) }}
                />
                {displayBranch(selectedNode.branch)}
              </span>
              {selectedNode.parents.length > 1 && (
                <span className="rounded bg-[var(--brass-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--brass)]">
                  Combined
                </span>
              )}
            </div>
            <div className="mt-3 flex min-w-0 items-center gap-2 text-xs text-[var(--ink-2)]">
              <span
                className="inline-grid h-5 w-5 shrink-0 place-items-center rounded-full text-[9px] font-semibold text-white"
                style={{
                  backgroundColor: avatarInfo(
                    selectedNode.author?.username ?? "Former member",
                  ).bg,
                }}
              >
                {
                  avatarInfo(selectedNode.author?.username ?? "Former member")
                    .initials
                }
              </span>
              <span
                className="min-w-0 truncate"
                title={selectedNode.author?.username ?? "Former member"}
              >
                {selectedNode.author?.username ?? "Former member"}
              </span>
              <span className="shrink-0">·</span>
              <span className="shrink-0">
                {fmtShortDate(selectedNode.createdAt)}
              </span>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onOpenCommit(selectedNode.hash)}
                className="rounded-md bg-secondary px-3 py-1.5 text-xs font-semibold text-white hover:bg-secondary/90"
              >
                Open score
              </button>
              {nodes.length > 1 && (
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setComparePick({
                        firstHash: selectedNode.hash,
                        secondHash: null,
                      });
                      setSelectedHash(null);
                    }}
                    className="rounded-md border border-secondary/35 bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-secondary hover:border-secondary"
                  >
                    Compare score
                  </button>
                  <HelpTip
                    label="How Version Map comparison works"
                    title="Two-version compare"
                    content="Marks this version as 1ST, then click any second version node on the map to open a full bar-by-bar visual and musical diff between the two."
                  />
                </div>
              )}
              {selectedNode.branch !== "main" &&
                activeBranches.some((b) => b.headHash === selectedNode.hash) && (
                  <button
                    type="button"
                    onClick={() =>
                      onStartPullRequest(selectedNode.branch, "main")
                    }
                    className="rounded-md border border-[var(--line)] px-3 py-1.5 text-xs font-medium hover:border-primary"
                  >
                    Propose combining → Main Score
                  </button>
                )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
