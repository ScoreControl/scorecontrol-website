"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import {
  extractPlaybackEvents,
  ScorePlayer,
  type PlaybackState,
} from "@/lib/ui/scoreAudio";

export type HighlightTone = "changed" | "removed" | "added" | "conflict";

const TONE_STYLES: Record<HighlightTone, { fill: string; stroke: string }> = {
  changed: { fill: "rgba(62, 83, 126, 0.13)", stroke: "rgba(62, 83, 126, 0.75)" },
  removed: { fill: "rgba(220, 38, 38, 0.12)", stroke: "rgba(220, 38, 38, 0.7)" },
  added: { fill: "rgba(22, 163, 74, 0.13)", stroke: "rgba(22, 163, 74, 0.7)" },
  conflict: { fill: "rgba(217, 119, 6, 0.16)", stroke: "rgba(217, 119, 6, 0.85)" },
};

const SVG_NS = "http://www.w3.org/2000/svg";

// Cache fetched score blobs per tab session so switching views/excerpts is instant.
const blobCache = new Map<string, Promise<Blob>>();

function fetchScoreBlob(projectId: string, sha256: string): Promise<Blob> {
  const key = `${projectId}:${sha256}`;
  const cached = blobCache.get(key);
  if (cached) return cached;
  const promise = fetch(`/api/projects/${projectId}/blobs/${sha256}`, {
    credentials: "same-origin",
  }).then(async (res) => {
    if (!res.ok) throw new Error(`Could not load score (${res.status})`);
    return res.blob();
  });
  blobCache.set(key, promise);
  promise.catch(() => blobCache.delete(key));
  return promise;
}

function applyMeasureOverlays(
  osmd: OpenSheetMusicDisplay,
  container: HTMLElement,
  highlightMeasures: Set<number>,
  highlightTone: HighlightTone,
  selectedMeasure: { part: string; measure: number } | null | undefined,
) {
  const svgs = Array.from(container.querySelectorAll("svg"));
  if (!svgs.length) return;
  for (const svg of svgs) {
    svg.querySelectorAll("[data-sc-overlay='true']").forEach((el) => el.remove());
  }

  const graphic = osmd.GraphicSheet;
  if (!graphic?.MeasureList?.length) return;

  const pages = graphic.MusicPages ?? [];
  // Inside VexFlow's SVG, viewBox already applies osmd.Zoom, so SVG coordinates are unzoomed (10 units/space).
  const unit = 10;
  const tone = TONE_STYLES[highlightTone];

  type VfStaveLike = {
    getX?: () => number;
    getWidth?: () => number;
    getYForLine?: (line: number) => number;
  };

  type Box = {
    pageIdx: number;
    measureNumber: number;
    partName: string;
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
  };
  const boxes = new Map<string, Box>();

  for (const measureRow of graphic.MeasureList) {
    if (!measureRow?.length) continue;
    for (const gm of measureRow) {
      if (!gm || !gm.ParentMusicSystem) continue;
      const mNum = gm.MeasureNumber;
      const page = gm.ParentMusicSystem.Parent;
      const pageIdx = page ? Math.max(0, pages.indexOf(page)) : 0;

      const stave = (gm as unknown as { stave?: VfStaveLike }).stave;
      let x1: number;
      let x2: number;
      let y1: number;
      let y2: number;
      if (
        stave &&
        typeof stave.getX === "function" &&
        typeof stave.getWidth === "function" &&
        typeof stave.getYForLine === "function"
      ) {
        x1 = stave.getX();
        x2 = x1 + stave.getWidth();
        y1 = stave.getYForLine(0);
        y2 = stave.getYForLine(4);
      } else if (gm.PositionAndShape) {
        const pos = gm.PositionAndShape;
        x1 = (pos.AbsolutePosition.x + pos.BorderLeft) * unit;
        x2 = (pos.AbsolutePosition.x + pos.BorderRight) * unit;
        y1 = (pos.AbsolutePosition.y + pos.BorderTop) * unit;
        y2 = (pos.AbsolutePosition.y + pos.BorderBottom) * unit;
      } else {
        continue;
      }
      if (!Number.isFinite(x1) || !Number.isFinite(y1) || x2 <= x1 || y2 <= y1) {
        continue;
      }
      const key = `${pageIdx}:${mNum}`;
      const existing = boxes.get(key);
      if (existing) {
        existing.minX = Math.min(existing.minX, x1);
        existing.minY = Math.min(existing.minY, y1);
        existing.maxX = Math.max(existing.maxX, x2);
        existing.maxY = Math.max(existing.maxY, y2);
      } else {
        const partName =
          gm.ParentStaff?.ParentInstrument?.Name ||
          gm.ParentStaff?.ParentInstrument?.NameLabel?.text ||
          "Score";
        boxes.set(key, {
          pageIdx,
          measureNumber: mNum,
          partName,
          minX: x1,
          minY: y1,
          maxX: x2,
          maxY: y2,
        });
      }
    }
  }

  for (const box of boxes.values()) {
    const svg = svgs[box.pageIdx];
    if (!svg) continue;
    const isHighlighted = highlightMeasures.has(box.measureNumber);
    const isSelected = selectedMeasure?.measure === box.measureNumber;
    const padX = 2;
    const padY = 6;
    const x = Math.max(0, box.minX - padX);
    const y = Math.max(0, box.minY - padY);
    const width = Math.max(8, box.maxX - box.minX + padX * 2);
    const height = Math.max(16, box.maxY - box.minY + padY * 2);

    if (isHighlighted || isSelected) {
      const rect = document.createElementNS(SVG_NS, "rect");
      rect.setAttribute("data-sc-overlay", "true");
      rect.setAttribute("x", x.toFixed(1));
      rect.setAttribute("y", y.toFixed(1));
      rect.setAttribute("width", width.toFixed(1));
      rect.setAttribute("height", height.toFixed(1));
      rect.setAttribute("rx", "4");
      rect.setAttribute("fill", isHighlighted ? tone.fill : "rgba(62, 83, 126, 0.08)");
      rect.setAttribute("stroke", isSelected ? "#3E537E" : tone.stroke);
      rect.setAttribute("stroke-width", isSelected ? "2" : "1.5");
      rect.style.pointerEvents = "none";
      svg.insertBefore(rect, svg.firstChild);
    }

    const hit = document.createElementNS(SVG_NS, "rect");
    hit.setAttribute("data-sc-overlay", "true");
    hit.setAttribute("data-sc-measure", String(box.measureNumber));
    hit.setAttribute("data-sc-part", box.partName);
    hit.setAttribute("x", x.toFixed(1));
    hit.setAttribute("y", y.toFixed(1));
    hit.setAttribute("width", width.toFixed(1));
    hit.setAttribute("height", height.toFixed(1));
    hit.setAttribute("fill", "transparent");
    hit.style.cursor = "pointer";
    const title = document.createElementNS(SVG_NS, "title");
    title.textContent = `${box.partName}, measure ${box.measureNumber} (click to seek)`;
    hit.appendChild(title);
    svg.appendChild(hit);
  }
}

function updatePlayheadOverlay(
  container: HTMLElement | null,
  playingMeasure: number | null,
) {
  if (!container) return;
  container.querySelectorAll("[data-sc-playhead='true']").forEach((el) => el.remove());
  if (playingMeasure === null) return;
  const hit = container.querySelector<SVGRectElement>(
    `rect[data-sc-measure='${playingMeasure}']`,
  );
  if (!hit || !hit.parentElement) return;
  const ring = document.createElementNS(SVG_NS, "rect");
  ring.setAttribute("data-sc-playhead", "true");
  ring.setAttribute("x", hit.getAttribute("x") ?? "0");
  ring.setAttribute("y", hit.getAttribute("y") ?? "0");
  ring.setAttribute("width", hit.getAttribute("width") ?? "0");
  ring.setAttribute("height", hit.getAttribute("height") ?? "0");
  ring.setAttribute("rx", "4");
  ring.setAttribute("fill", "rgba(90, 151, 191, 0.14)");
  ring.setAttribute("stroke", "#3E537E");
  ring.setAttribute("stroke-width", "2.2");
  ring.style.pointerEvents = "none";
  hit.parentElement.insertBefore(ring, hit.parentElement.firstChild);
}

export default function ScoreSheetViewer({
  projectId,
  sha256,
  path,
  highlightMeasures,
  highlightTone = "changed",
  fromMeasure,
  toMeasure,
  compact = false,
  selectedMeasure,
  onSelectMeasure,
}: {
  projectId: string;
  sha256: string;
  path: string;
  highlightMeasures?: Set<number>;
  highlightTone?: HighlightTone;
  fromMeasure?: number;
  toMeasure?: number;
  compact?: boolean;
  selectedMeasure?: { part: string; measure: number } | null;
  onSelectMeasure?: (info: { part: string; measure: number }) => void;
}) {
  const displayRef = useRef<HTMLDivElement | null>(null);
  const scratchRef = useRef<HTMLDivElement | null>(null);
  const viewerWrapRef = useRef<HTMLDivElement | null>(null);
  const osmdRef = useRef<OpenSheetMusicDisplay | null>(null);
  const playerRef = useRef<ScorePlayer | null>(null);
  const pageCacheRef = useRef<Map<string, SVGElement[]>>(new Map());
  const playingMeasureRef = useRef<number | null>(null);

  const [zoom, setZoom] = useState(compact ? 58 : 70);
  const [containerWidth, setContainerWidth] = useState(900);
  // "auto" dynamically fits bars to viewer width & part count; 0 = All measures
  const [pageSizeMode, setPageSizeMode] = useState<"auto" | 8 | 16 | 32 | 0>("auto");
  const [sheetVersion, setSheetVersion] = useState(0);
  const [rendering, setRendering] = useState(true);
  const [error, setError] = useState("");
  const [meta, setMeta] = useState<{
    title: string;
    parts: number;
    measures: number;
  } | null>(null);
  const [hasAudio, setHasAudio] = useState(false);
  const [playState, setPlayState] = useState<PlaybackState>("idle");
  const [playingMeasure, setPlayingMeasure] = useState<number | null>(null);
  const [playProgress, setPlayProgress] = useState(0);

  useEffect(() => {
    const el = viewerWrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const update = () => {
      const w = Math.floor(el.clientWidth);
      if (w > 0) setContainerWidth((prev) => (Math.abs(prev - w) >= 24 ? w : prev));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const targetRowsPerPage = useMemo(() => {
    const parts = meta?.parts ?? 2;
    return parts >= 8 ? 1 : parts >= 4 ? 2 : 3;
  }, [meta?.parts]);

  const estimatedAutoPageSize = useMemo(() => {
    const scale = zoom / 100;
    const partNameAndClefMargin = Math.round(180 * scale);
    const usable = Math.max(200, containerWidth - partNameAndClefMargin);
    const barPx = Math.max(95, 310 * scale);
    const barsPerRow = Math.max(2, Math.min(10, Math.floor(usable / barPx)));
    return Math.max(2, barsPerRow * targetRowsPerPage);
  }, [containerWidth, zoom, targetRowsPerPage]);

  const fitKey = `${projectId}:${sha256}:${containerWidth}:${zoom}:${targetRowsPerPage}`;
  const [measuredFit, setMeasuredFit] = useState<{ key: string; bars: number } | null>(null);
  const autoPageSize =
    measuredFit && measuredFit.key === fitKey
      ? Math.min(estimatedAutoPageSize, measuredFit.bars)
      : estimatedAutoPageSize;

  const pageSize = pageSizeMode === "auto" ? autoPageSize : pageSizeMode;
  const pageKey = `${projectId}:${sha256}:${pageSizeMode}`;
  const [pageState, setPageState] = useState({ key: pageKey, num: 1 });
  const page = pageState.key === pageKey ? pageState.num : 1;
  const setPage = (next: number) => setPageState({ key: pageKey, num: next });

  const isExternallyBounded = fromMeasure !== undefined || toMeasure !== undefined;
  const totalMeasures = meta?.measures ?? 0;
  const totalPages =
    !isExternallyBounded && pageSize > 0 && totalMeasures > 0
      ? Math.max(1, Math.ceil(totalMeasures / pageSize))
      : 1;
  const safePage = Math.min(page, totalPages);
  const effectiveFrom = isExternallyBounded
    ? fromMeasure
    : pageSize > 0
      ? (safePage - 1) * pageSize + 1
      : undefined;
  const effectiveTo = isExternallyBounded
    ? toMeasure
    : pageSize > 0
      ? Math.min(totalMeasures > 0 ? totalMeasures : safePage * pageSize, safePage * pageSize)
      : undefined;

  // Keep latest pagination state in a ref so continuous playback can flip pages without stopping audio.
  const pagingRef = useRef({
    isExternallyBounded,
    pageSize,
    totalPages,
    safePage,
    pageKey,
  });
  useEffect(() => {
    pagingRef.current = {
      isExternallyBounded,
      pageSize,
      totalPages,
      safePage,
      pageKey,
    };
  }, [isExternallyBounded, pageSize, totalPages, safePage, pageKey]);

  useEffect(() => {
    const player = new ScorePlayer(({ state, currentMeasure, progress }) => {
      playingMeasureRef.current = currentMeasure;
      setPlayState(state);
      setPlayingMeasure(currentMeasure);
      setPlayProgress(progress);
      updatePlayheadOverlay(displayRef.current, currentMeasure);

      // Automatically flip to the page containing the currently playing measure (audio never stops).
      const pg = pagingRef.current;
      if (
        state === "playing" &&
        currentMeasure !== null &&
        !pg.isExternallyBounded &&
        pg.pageSize > 0
      ) {
        const neededPage = Math.min(
          pg.totalPages,
          Math.max(1, Math.floor((currentMeasure - 1) / pg.pageSize) + 1),
        );
        if (neededPage !== pg.safePage) {
          setPageState({ key: pg.pageKey, num: neededPage });
        }
      }
    });
    playerRef.current = player;
    return () => {
      player.dispose();
      playerRef.current = null;
    };
  }, []);

  const highlightKey = useMemo(
    () =>
      highlightMeasures
        ? Array.from(highlightMeasures)
            .sort((a, b) => a - b)
            .join(",")
        : "",
    [highlightMeasures],
  );

  const highlightSet = useMemo(
    () =>
      highlightKey
        ? new Set(highlightKey.split(",").map((n) => Number.parseInt(n, 10)))
        : new Set<number>(),
    [highlightKey],
  );

  // Effect 1: Load and parse the MusicXML/.mxl blob ONCE per score (never re-parsed on page turns).
  useEffect(() => {
    let cancelled = false;
    const scratch = scratchRef.current;
    if (!scratch) return;

    let instance: OpenSheetMusicDisplay | null = null;
    setRendering(true);
    setError("");
    pageCacheRef.current.clear();
    playerRef.current?.stop();

    (async () => {
      try {
        const [blob, { OpenSheetMusicDisplay: OSMD }] = await Promise.all([
          fetchScoreBlob(projectId, sha256),
          import("opensheetmusicdisplay"),
        ]);
        if (cancelled || !scratchRef.current) return;

        scratchRef.current.innerHTML = "";
        instance = new OSMD(scratchRef.current, {
          backend: "svg",
          autoResize: false,
          pageFormat: "Endless",
          newSystemFromXML: false,
          newPageFromXML: false,
          drawTitle: !compact,
          drawSubtitle: !compact,
          drawComposer: !compact,
          drawCredits: false,
          drawPartNames: true,
          drawMeasureNumbers: true,
        });

        await instance.load(blob);
        if (cancelled) return;

        osmdRef.current = instance;
        const sheet = instance.Sheet;
        setMeta({
          title: sheet?.TitleString || path.split("/").pop() || "Score",
          parts: sheet?.Instruments?.length ?? 0,
          measures: sheet?.SourceMeasures?.length ?? 0,
        });

        // Load continuous playback for the full score (or the externally bounded excerpt).
        const extracted = extractPlaybackEvents(
          instance,
          isExternallyBounded ? fromMeasure : undefined,
          isExternallyBounded ? toMeasure : undefined,
        );
        playerRef.current?.load(extracted);
        setHasAudio(extracted.events.length > 0);
        setSheetVersion((v) => v + 1);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof Error && err.name === "AbortError") return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not render this MusicXML score.",
        );
        setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
      osmdRef.current = null;
      pageCacheRef.current.clear();
      if (instance) {
        try {
          instance.destroy();
        } catch {
          // ignore cleanup errors
        }
      }
    };
  }, [projectId, sha256, path, compact, isExternallyBounded, fromMeasure, toMeasure]);

  // Effect 2: Render/swap the active page (instant if prerendered!) and prerender upcoming pages in the background.
  useEffect(() => {
    const instance = osmdRef.current;
    const scratch = scratchRef.current;
    const display = displayRef.current;
    if (!instance || !scratch || !display || sheetVersion === 0) return;

    const layoutSig = `${sheetVersion}:${containerWidth}:${zoom}:${highlightKey}:${highlightTone}:${selectedMeasure?.measure ?? ""}`;
    const makeKey = (from?: number, to?: number) => `${layoutSig}:${from ?? 0}-${to ?? 0}`;

    const renderRangeToSvgs = (from?: number, to?: number): SVGElement[] => {
      const key = makeKey(from, to);
      const cached = pageCacheRef.current.get(key);
      if (cached) return cached;

      instance.setOptions({
        drawTitle: !compact && (from === undefined || from <= 1),
        drawSubtitle: !compact && (from === undefined || from <= 1),
        drawComposer: !compact && (from === undefined || from <= 1),
        drawFromMeasureNumber: from ?? 0,
        drawUpToMeasureNumber: to ?? Number.MAX_SAFE_INTEGER,
      });
      instance.Zoom = zoom / 100;
      instance.render();

      applyMeasureOverlays(
        instance,
        scratch,
        highlightSet,
        highlightTone,
        selectedMeasure,
      );

      const svgs = Array.from(scratch.querySelectorAll("svg")).map(
        (svg) => svg.cloneNode(true) as SVGElement,
      );
      // Cap cache size to 24 pages so memory stays tiny on huge scores.
      if (pageCacheRef.current.size > 24) {
        const oldest = pageCacheRef.current.keys().next().value;
        if (oldest) pageCacheRef.current.delete(oldest);
      }
      pageCacheRef.current.set(key, svgs);
      return svgs;
    };

    const currentKey = makeKey(effectiveFrom, effectiveTo);
    const wasCached = pageCacheRef.current.has(currentKey);
    const svgs = renderRangeToSvgs(effectiveFrom, effectiveTo);

    // Self-correcting Auto fit check on uncached renders so bars never spill into an extra system.
    if (!wasCached && pageSizeMode === "auto" && !isExternallyBounded) {
      const allSystems = (instance.GraphicSheet?.MusicPages ?? []).flatMap(
        (p) => p.MusicSystems ?? [],
      );
      if (allSystems.length > targetRowsPerPage) {
        const fitBars = allSystems
          .slice(0, targetRowsPerPage)
          .reduce((sum, sys) => sum + (sys.GraphicalMeasures?.length ?? 0), 0);
        if (fitBars > 0 && fitBars < pageSize) {
          pageCacheRef.current.delete(currentKey);
          setMeasuredFit({ key: fitKey, bars: fitBars });
          return;
        }
      }
    }

    display.innerHTML = "";
    for (const svg of svgs) {
      display.appendChild(svg.cloneNode(true));
    }
    updatePlayheadOverlay(display, playingMeasureRef.current);
    setRendering(false);

    // Prerender the next 2 pages in the background so page turns during playback are instant.
    if (isExternallyBounded || pageSize <= 0 || safePage >= totalPages) return;
    let cancelled = false;
    const pagesToPreload = [safePage + 1, safePage + 2].filter((p) => p <= totalPages);
    let idx = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const scheduleNext = () => {
      if (cancelled || idx >= pagesToPreload.length) return;
      const pNum = pagesToPreload[idx++];
      const pFrom = (pNum - 1) * pageSize + 1;
      const pTo = Math.min(totalMeasures, pNum * pageSize);
      const pKey = makeKey(pFrom, pTo);
      if (pageCacheRef.current.has(pKey)) {
        scheduleNext();
        return;
      }
      timer = setTimeout(() => {
        if (cancelled || osmdRef.current !== instance) return;
        try {
          renderRangeToSvgs(pFrom, pTo);
        } catch {
          // ignore background prerender errors
        }
        scheduleNext();
      }, 120);
    };
    scheduleNext();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [
    sheetVersion,
    containerWidth,
    zoom,
    compact,
    effectiveFrom,
    effectiveTo,
    highlightKey,
    highlightSet,
    highlightTone,
    selectedMeasure,
    pageSizeMode,
    isExternallyBounded,
    targetRowsPerPage,
    pageSize,
    safePage,
    totalPages,
    totalMeasures,
    fitKey,
  ]);

  const rangeLabel =
    effectiveFrom !== undefined && effectiveTo !== undefined
      ? `m.${effectiveFrom}–${effectiveTo}${totalMeasures > 0 ? ` of ${totalMeasures}` : ""}`
      : meta
        ? `${meta.measures} measure${meta.measures === 1 ? "" : "s"}`
        : null;

  const showPagination =
    !isExternallyBounded && totalMeasures > Math.min(8, autoPageSize);

  return (
    <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line)] bg-[var(--surface-2)] px-4 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2 font-mono text-[var(--ink-2)]">
          <span className="font-semibold text-[var(--ink)]">{path}</span>
          {meta && meta.parts > 0 && (
            <>
              <span>·</span>
              <span>
                {meta.parts} part{meta.parts === 1 ? "" : "s"}
              </span>
            </>
          )}
          {rangeLabel && (
            <>
              <span>·</span>
              <span>{rangeLabel}</span>
            </>
          )}
          {highlightSet.size > 0 && (
            <>
              <span>·</span>
              <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-secondary">
                {highlightSet.size} highlighted
              </span>
            </>
          )}
        </div>
        <div className="flex items-center gap-2 font-mono">
          {hasAudio && !rendering && (
            <div className="flex items-center gap-1 border-r border-[var(--line)] pr-2">
              {playState === "playing" ? (
                <button
                  type="button"
                  onClick={() => playerRef.current?.pause()}
                  className="rounded bg-secondary px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-secondary/90"
                  aria-label="Pause playback"
                >
                  ⏸ Pause
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    if (playState === "idle" && effectiveFrom && effectiveFrom > 1) {
                      playerRef.current?.seekToMeasure(effectiveFrom);
                    }
                    playerRef.current?.play();
                  }}
                  className="rounded bg-secondary px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-secondary/90"
                  aria-label="Play score"
                >
                  ▶ {playState === "paused" ? "Resume" : "Play"}
                </button>
              )}
              {playState !== "idle" && (
                <button
                  type="button"
                  onClick={() => playerRef.current?.stop()}
                  className="rounded border border-[var(--line)] bg-white px-2 py-0.5 text-[11px] hover:border-primary"
                  aria-label="Stop playback"
                >
                  ■
                </button>
              )}
              {playingMeasure !== null && (
                <span className="ml-0.5 text-[11px] font-semibold text-secondary">
                  m.{playingMeasure}
                </span>
              )}
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(30, z - 10))}
              className="rounded border border-[var(--line)] bg-white px-2 py-0.5 hover:border-primary"
              aria-label="Zoom out"
            >
              −
            </button>
            <span className="w-10 text-center">{zoom}%</span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(150, z + 10))}
              className="rounded border border-[var(--line)] bg-white px-2 py-0.5 hover:border-primary"
              aria-label="Zoom in"
            >
              +
            </button>
          </div>
        </div>
      </div>
      {showPagination && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line-2)] bg-white px-4 py-1.5 font-mono text-[11px] text-[var(--ink-2)]">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1 || pageSize === 0}
              onClick={() => setPage(Math.max(1, safePage - 1))}
              className="rounded border border-[var(--line)] bg-[var(--surface-2)] px-2 py-0.5 hover:border-secondary disabled:opacity-40"
            >
              ← Prev
            </button>
            <span className="px-1">
              {pageSize === 0
                ? `All ${totalMeasures} bars`
                : `Page ${safePage} / ${totalPages} (m.${effectiveFrom}–${effectiveTo})`}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages || pageSize === 0}
              onClick={() => setPage(Math.min(totalPages, safePage + 1))}
              className="rounded border border-[var(--line)] bg-[var(--surface-2)] px-2 py-0.5 hover:border-secondary disabled:opacity-40"
            >
              Next →
            </button>
          </div>
          <div className="flex items-center gap-1">
            <span className="text-[var(--ink-3)]">Bars/page:</span>
            {(["auto", 8, 16, 32, 0] as const).map((mode) => (
              <button
                key={String(mode)}
                type="button"
                onClick={() => setPageSizeMode(mode)}
                className={`rounded px-1.5 py-0.5 ${
                  pageSizeMode === mode
                    ? "bg-secondary font-semibold text-white"
                    : "border border-[var(--line)] bg-white hover:border-secondary"
                }`}
              >
                {mode === "auto"
                  ? `Auto (${autoPageSize})`
                  : mode === 0
                    ? "All"
                    : mode}
              </button>
            ))}
          </div>
        </div>
      )}
      {playState !== "idle" && (
        <div className="h-1 w-full bg-[var(--surface-2)]">
          <div
            className="h-full bg-secondary transition-[width] duration-75"
            style={{ width: `${Math.round(playProgress * 100)}%` }}
          />
        </div>
      )}

      {error ? (
        <div className="p-6 text-sm text-[var(--del)]">
          <p className="font-semibold">Unable to render sheet music</p>
          <p className="mt-1 text-xs">{error}</p>
        </div>
      ) : (
        <div ref={viewerWrapRef} className="relative overflow-x-auto bg-white p-3">
          {rendering && (
            <div className="flex items-center gap-2 py-6 pl-2 font-mono text-xs text-[var(--ink-3)]">
              <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-secondary border-t-transparent" />
              Rendering sheet music...
            </div>
          )}
          <div
            ref={displayRef}
            onClick={(e) => {
              const rect = (e.target as Element | null)?.closest?.(
                "rect[data-sc-measure]",
              );
              if (!rect) return;
              const m = Number.parseInt(
                rect.getAttribute("data-sc-measure") ?? "",
                10,
              );
              const part = rect.getAttribute("data-sc-part") ?? "Score";
              if (Number.isFinite(m)) {
                playerRef.current?.seekToMeasure(m);
                onSelectMeasure?.({ part, measure: m });
              }
            }}
            className={`[&_svg]:max-w-full ${rendering ? "opacity-0" : "opacity-100 transition-opacity"}`}
          />
          {/* Hidden offscreen OSMD target matching viewer width, used to render & prerender pages without flicker. */}
          <div
            ref={scratchRef}
            aria-hidden="true"
            className="pointer-events-none invisible absolute left-3 right-3 top-3 -z-10"
          />
        </div>
      )}
    </div>
  );
}
