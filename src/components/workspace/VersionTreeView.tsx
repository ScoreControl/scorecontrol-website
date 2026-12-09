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

type TreeNode = CommitSummary & {
  branch: string;
  lane: number;
  col: number;
};

const COL_W = 190;
const LANE_H = 135;
const X0 = 170;
const Y0 = 90;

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
  const second = lines[1] ?? "";
  return [
    lines[0],
    second.length > maxLen ? `${second.slice(0, maxLen - 1)}…` : second,
  ];
}

export default function VersionTreeView({
  projectId,
  branches,
  refreshKey,
  onOpenCommit,
  onStartPullRequest,
}: {
  projectId: string;
  branches: Branch[];
  refreshKey: number;
  onOpenCommit: (hash: string) => void;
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

            {nodes.map((n) => {
              const x = X0 + n.col * COL_W;
              const y = Y0 + n.lane * LANE_H;
              const isHead = activeBranches.some((b) => b.headHash === n.hash);
              const isSel = selectedHash === n.hash;
              const authorName = n.author?.username ?? "Former member";
              const hit =
                !qLower ||
                `${n.message} ${n.shortHash} ${authorName} ${n.branch} ${displayBranch(n.branch)}`
                  .toLowerCase()
                  .includes(qLower);
              const [l0, l1] = wrapTitle(n.message);

              return (
                <g
                  key={n.hash}
                  data-node="1"
                  transform={`translate(${x} ${y})`}
                  opacity={hit ? 1 : 0.18}
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedHash(n.hash);
                  }}
                >
                  {isSel && (
                    <circle
                      r={19}
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth={2}
                      strokeDasharray="3 3"
                    />
                  )}
                  <circle
                    r={10}
                    fill={isSel ? "var(--accent-soft)" : "var(--surface)"}
                    stroke={branchColor(n.branch)}
                    strokeWidth={3.5}
                  />
                  {n.parents.length > 1 && (
                    <circle r={4} fill={branchColor(n.branch)} />
                  )}

                  {isHead && zoomMode !== "overview" && (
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
                      <rect
                        x={-78}
                        y={20}
                        width={156}
                        height={72}
                        rx={8}
                        fill="var(--surface)"
                        stroke="var(--line)"
                      />
                      <text
                        x={-68}
                        y={40}
                        style={{
                          font: "600 12px var(--font-display), serif",
                          fill: "var(--ink)",
                        }}
                      >
                        {l0}
                      </text>
                      <text
                        x={-68}
                        y={54}
                        style={{
                          font: "600 12px var(--font-display), serif",
                          fill: "var(--ink)",
                        }}
                      >
                        {l1}
                      </text>
                      <text
                        x={-68}
                        y={74}
                        style={{
                          font: "500 9px var(--font-mono), monospace",
                          fill: "var(--ink-3)",
                        }}
                      >
                        {authorName} · {fmtShortDate(n.createdAt)}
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

        {selectedNode && (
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
            <div className="mt-3 flex items-center gap-2 text-xs text-[var(--ink-2)]">
              <span
                className="inline-grid h-5 w-5 place-items-center rounded-full text-[9px] font-semibold text-white"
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
              <span>{selectedNode.author?.username ?? "Former member"}</span>
              <span>·</span>
              <span>{fmtShortDate(selectedNode.createdAt)}</span>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onOpenCommit(selectedNode.hash)}
                className="rounded-md bg-secondary px-3 py-1.5 text-xs font-semibold text-white hover:bg-secondary/90"
              >
                Open score
              </button>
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
