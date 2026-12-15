"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import type { ScoreChange } from "@/lib/ui/api";
import {
  extractPlaybackEvents,
  ScorePlayer,
  type PlaybackState,
  type SoundEngine,
} from "@/lib/ui/scoreAudio";
import {
  buildPartMixConfigs,
  computeChangedBarsLoopRange,
  parseAudioSettingsJson,
  parseMscxPartIds,
  parseMusicXmlPartAudio,
  type BarLoopRange,
  type PartMixConfig,
} from "@/lib/ui/audioMix";
import { MS_BASIC_LICENSE_URL } from "@/lib/ui/sf3Parser";
import { isPlaceholderTitle, resolveSheetTitle } from "@/lib/ui/musicxmlTitle";
import {
  applyGranularDiffColoring,
  type DiffSide,
} from "@/lib/ui/scoreDiffColoring";
import HelpTip from "@/components/ui/HelpTip";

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

function fetchScoreBlob(
  projectId: string,
  sha256: string,
  blobUrl?: string,
  musicXml?: string,
): Promise<Blob> {
  if (musicXml !== undefined) {
    return Promise.resolve(
      new Blob([musicXml], { type: "application/vnd.recordare.musicxml+xml" }),
    );
  }
  const url = blobUrl ?? `/api/projects/${projectId}/blobs/${sha256}`;
  const key = blobUrl ?? `${projectId}:${sha256}`;
  const cached = blobCache.get(key);
  if (cached) return cached;
  const promise = fetch(url, {
    credentials: "same-origin",
  }).then(async (res) => {
    if (!res.ok) throw new Error("Could not load the sheet music file.");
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
  threadCountsByMeasure?: Record<string, number>,
  canComment?: boolean,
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
  type StaffHit = {
    pageIdx: number;
    measureNumber: number;
    partName: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  };
  const boxes = new Map<string, Box>();
  const staffHits: StaffHit[] = [];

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
      const partName =
        gm.ParentStaff?.ParentInstrument?.Name ||
        gm.ParentStaff?.ParentInstrument?.NameLabel?.text ||
        "Score";
      staffHits.push({ pageIdx, measureNumber: mNum, partName, x1, y1, x2, y2 });

      const key = `${pageIdx}:${mNum}`;
      const existing = boxes.get(key);
      if (existing) {
        existing.minX = Math.min(existing.minX, x1);
        existing.minY = Math.min(existing.minY, y1);
        existing.maxX = Math.max(existing.maxX, x2);
        existing.maxY = Math.max(existing.maxY, y2);
      } else {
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
    hit.setAttribute("data-sc-measure-box", String(box.measureNumber));
    hit.setAttribute("data-sc-measure", String(box.measureNumber));
    hit.setAttribute("data-sc-part", box.partName);
    hit.setAttribute("x", x.toFixed(1));
    hit.setAttribute("y", y.toFixed(1));
    hit.setAttribute("width", width.toFixed(1));
    hit.setAttribute("height", height.toFixed(1));
    hit.setAttribute("fill", "transparent");
    hit.style.cursor = "pointer";
    const title = document.createElementNS(SVG_NS, "title");
    title.textContent = canComment
      ? `${box.partName}, Bar ${box.measureNumber} (click to seek · right-click to comment)`
      : `${box.partName}, measure ${box.measureNumber} (click to seek)`;
    hit.appendChild(title);
    svg.appendChild(hit);
  }

  // Per-staff hit overlays so clicking a specific staff targets that staff's part name.
  for (const sh of staffHits) {
    const svg = svgs[sh.pageIdx];
    if (!svg) continue;
    const padX = 2;
    const padY = 6;
    const sx = Math.max(0, sh.x1 - padX);
    const sy = Math.max(0, sh.y1 - padY);
    const sw = Math.max(8, sh.x2 - sh.x1 + padX * 2);
    const shHeight = Math.max(16, sh.y2 - sh.y1 + padY * 2);

    const staffHit = document.createElementNS(SVG_NS, "rect");
    staffHit.setAttribute("data-sc-overlay", "true");
    staffHit.setAttribute("data-sc-measure", String(sh.measureNumber));
    staffHit.setAttribute("data-sc-part", sh.partName);
    staffHit.setAttribute("x", sx.toFixed(1));
    staffHit.setAttribute("y", sy.toFixed(1));
    staffHit.setAttribute("width", sw.toFixed(1));
    staffHit.setAttribute("height", shHeight.toFixed(1));
    staffHit.setAttribute("fill", "transparent");
    staffHit.style.cursor = "pointer";
    const title = document.createElementNS(SVG_NS, "title");
    title.textContent = canComment
      ? `${sh.partName}, Bar ${sh.measureNumber} (click to seek · right-click to comment)`
      : `${sh.partName}, measure ${sh.measureNumber} (click to seek)`;
    staffHit.appendChild(title);
    svg.appendChild(staffHit);
  }

  // Subtle bar-pinned open thread count badges at top-right of each measure.
  if (threadCountsByMeasure) {
    for (const box of boxes.values()) {
      const count = threadCountsByMeasure[String(box.measureNumber)] ?? 0;
      if (count <= 0) continue;
      const svg = svgs[box.pageIdx];
      if (!svg) continue;

      const label = count > 9 ? "9+" : String(count);
      const pillW = label.length > 1 ? 22 : 17;
      const pillH = 16;
      const px = Math.max(2, box.maxX - pillW - 1);
      const py = Math.max(2, box.minY - pillH - 2);

      const g = document.createElementNS(SVG_NS, "g");
      g.setAttribute("data-sc-overlay", "true");
      g.setAttribute("data-sc-thread-pin", "true");
      g.setAttribute("data-sc-measure", String(box.measureNumber));
      g.setAttribute("data-sc-part", box.partName);
      g.style.cursor = "pointer";

      const badge = document.createElementNS(SVG_NS, "rect");
      badge.setAttribute("x", px.toFixed(1));
      badge.setAttribute("y", py.toFixed(1));
      badge.setAttribute("width", String(pillW));
      badge.setAttribute("height", String(pillH));
      badge.setAttribute("rx", "8");
      badge.setAttribute("fill", "#3E537E");
      badge.setAttribute("stroke", "#FFFFFF");
      badge.setAttribute("stroke-width", "1.2");
      g.appendChild(badge);

      const text = document.createElementNS(SVG_NS, "text");
      text.setAttribute("x", (px + pillW / 2).toFixed(1));
      text.setAttribute("y", (py + pillH / 2 + 3.5).toFixed(1));
      text.setAttribute("text-anchor", "middle");
      text.setAttribute("fill", "#FFFFFF");
      text.setAttribute("font-size", "9.5");
      text.setAttribute("font-weight", "700");
      text.setAttribute("font-family", "ui-monospace, SFMono-Regular, Menlo, monospace");
      text.style.pointerEvents = "none";
      text.textContent = label;
      g.appendChild(text);

      const title = document.createElementNS(SVG_NS, "title");
      title.textContent = `${count} open review ${count === 1 ? "thread" : "threads"} on Bar ${box.measureNumber} — click to open`;
      g.appendChild(title);

      svg.appendChild(g);
    }
  }
}

function updatePlayheadOverlay(
  container: HTMLElement | null,
  playingMeasure: number | null,
) {
  if (!container) return;
  container.querySelectorAll("[data-sc-playhead='true']").forEach((el) => el.remove());
  if (playingMeasure === null) return;
  const hit =
    container.querySelector<SVGRectElement>(
      `rect[data-sc-measure-box='${playingMeasure}']`,
    ) ??
    container.querySelector<SVGRectElement>(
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
  blobUrl,
  musicXml,
  audioSettingsUrl,
  mscxUrl,
  defaultSoloStaves,
  defaultLoopRange,
  highlightMeasures,
  highlightTone = "changed",
  diffChanges,
  diffSide,
  peerMeasureCount,
  fallbackTitle,
  onMeasuresLoaded,
  fromMeasure,
  toMeasure,
  compact = false,
  selectedMeasure,
  onSelectMeasure,
  threadCountsByMeasure,
  onOpenMeasureThread,
}: {
  projectId: string;
  sha256: string;
  path: string;
  /** Optional override URL for loading the score blob (e.g. unauthenticated review links). */
  blobUrl?: string;
  /** Optional inline MusicXML string (e.g. interactive homepage demo). */
  musicXml?: string;
  /** Optional URL to the commit's `audiosettings.json` for MuseScore SoundFont/mixer playback. */
  audioSettingsUrl?: string | null;
  /** Optional URL to the commit's `.mscx` file to map unordered `audiosettings.json` partIds to score order. */
  mscxUrl?: string | null;
  /** Optional 1-based staff numbers to solo initially (e.g. conflicting staff during merge resolution). */
  defaultSoloStaves?: number[];
  /** Optional initial bar-range loop (e.g. conflicting bar during merge resolution). */
  defaultLoopRange?: BarLoopRange | null;
  highlightMeasures?: Set<number>;
  highlightTone?: HighlightTone;
  diffChanges?: ScoreChange[];
  diffSide?: DiffSide;
  peerMeasureCount?: number | null;
  fallbackTitle?: string | null;
  onMeasuresLoaded?: (count: number) => void;
  fromMeasure?: number;
  toMeasure?: number;
  compact?: boolean;
  selectedMeasure?: { part: string; measure: number } | null;
  onSelectMeasure?: (info: { part: string; measure: number }) => void;
  /** Optional map of measure number string -> open review thread count for rendering pin badges. */
  threadCountsByMeasure?: Record<string, number>;
  /** Called when a user clicks a measure/staff box or pin badge to open or start a review thread. */
  onOpenMeasureThread?: (info: { part: string; measure: number }) => void;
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
  const [partMix, setPartMix] = useState<PartMixConfig[]>([]);
  const [mixerOpen, setMixerOpen] = useState(false);
  const [soundEngine, setSoundEngine] = useState<SoundEngine>("ms-basic");
  const [loopEnabled, setLoopEnabled] = useState(Boolean(defaultLoopRange));
  const [loopFrom, setLoopFrom] = useState<number>(defaultLoopRange?.from ?? 1);
  const [loopTo, setLoopTo] = useState<number>(defaultLoopRange?.to ?? 1);
  const [commentMenu, setCommentMenu] = useState<{
    x: number;
    y: number;
    part: string;
    measure: number;
  } | null>(null);
  const commentMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!commentMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (commentMenuRef.current?.contains(e.target as Node)) return;
      setCommentMenu(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCommentMenu(null);
    };
    const dismiss = () => setCommentMenu(null);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [commentMenu]);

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

  // Contiguous variable-length page ranges for Auto mode: each page starts at prev.to + 1.
  const fitKey = `${projectId}:${sha256}:${containerWidth}:${zoom}:${targetRowsPerPage}`;
  const [autoRangesState, setAutoRangesState] = useState<{
    key: string;
    ranges: Array<{ from: number; to: number }>;
  }>({ key: "", ranges: [] });
  const autoRanges = useMemo(
    () => (autoRangesState.key === fitKey ? autoRangesState.ranges : []),
    [autoRangesState, fitKey],
  );
  const autoRangesRef = useRef<Array<{ from: number; to: number }>>([]);
  useEffect(() => {
    autoRangesRef.current = autoRanges;
  }, [autoRanges]);

  const pageSize = pageSizeMode === "auto" ? estimatedAutoPageSize : pageSizeMode;
  const pageKey = `${projectId}:${sha256}:${pageSizeMode}`;
  const [pageState, setPageState] = useState({ key: pageKey, num: 1 });
  const page = pageState.key === pageKey ? pageState.num : 1;
  const setPage = (next: number) => setPageState({ key: pageKey, num: next });

  const isExternallyBounded = fromMeasure !== undefined || toMeasure !== undefined;
  const totalMeasures = meta?.measures ?? 0;
  const currentAutoRange =
    pageSizeMode === "auto" ? autoRanges[page - 1] ?? null : null;

  const totalPages =
    isExternallyBounded || pageSizeMode === 0
      ? 1
      : pageSizeMode === "auto"
        ? Math.max(
            autoRanges.length,
            autoRanges.length > 0 &&
              autoRanges[autoRanges.length - 1].to < totalMeasures
              ? autoRanges.length + 1
              : 1,
          )
        : totalMeasures > 0
          ? Math.max(1, Math.ceil(totalMeasures / pageSizeMode))
          : 1;
  const safePage = Math.min(page, totalPages);

  const effectiveFrom = isExternallyBounded
    ? fromMeasure
    : pageSizeMode === 0
      ? undefined
      : pageSizeMode === "auto"
        ? currentAutoRange
          ? currentAutoRange.from
          : safePage > 1 && autoRanges[safePage - 2]
            ? autoRanges[safePage - 2].to + 1
            : 1
        : (safePage - 1) * pageSizeMode + 1;

  const effectiveTo = isExternallyBounded
    ? toMeasure
    : pageSizeMode === 0
      ? undefined
      : pageSizeMode === "auto"
        ? currentAutoRange?.to
        : Math.min(
            totalMeasures > 0 ? totalMeasures : safePage * pageSizeMode,
            safePage * pageSizeMode,
          );

  // Keep latest pagination state in a ref so continuous playback can flip pages without stopping audio.
  const pagingRef = useRef({
    isExternallyBounded,
    pageSizeMode,
    pageSize,
    totalPages,
    safePage,
    pageKey,
  });
  useEffect(() => {
    pagingRef.current = {
      isExternallyBounded,
      pageSizeMode,
      pageSize,
      totalPages,
      safePage,
      pageKey,
    };
  }, [isExternallyBounded, pageSizeMode, pageSize, totalPages, safePage, pageKey]);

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
        pg.pageSizeMode !== 0
      ) {
        let neededPage = pg.safePage;
        if (pg.pageSizeMode === "auto") {
          const ranges = autoRangesRef.current;
          const idx = ranges.findIndex(
            (r) => currentMeasure >= r.from && currentMeasure <= r.to,
          );
          if (idx !== -1) {
            neededPage = idx + 1;
          } else if (
            ranges.length > 0 &&
            currentMeasure > ranges[ranges.length - 1].to
          ) {
            neededPage = ranges.length + 1;
          }
        } else if (pg.pageSize > 0) {
          neededPage = Math.min(
            pg.totalPages,
            Math.max(1, Math.floor((currentMeasure - 1) / pg.pageSize) + 1),
          );
        }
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

  const effectiveDiffSide: DiffSide =
    diffSide ??
    (highlightTone === "removed"
      ? "before"
      : highlightTone === "added"
        ? "after"
        : "conflict");

  const diffChangesKey = useMemo(() => {
    if (!diffChanges || diffChanges.length === 0) return "";
    return `${diffChanges.length}:${diffChanges
      .slice(0, 40)
      .map((c) => `${c.measure ?? ""}/${c.staff ?? ""}/${c.beat ?? ""}/${c.kind}`)
      .join("|")}`;
  }, [diffChanges]);

  const onMeasuresLoadedRef = useRef(onMeasuresLoaded);
  useEffect(() => {
    onMeasuresLoadedRef.current = onMeasuresLoaded;
  }, [onMeasuresLoaded]);

  // Effect 1: Load and parse the MusicXML/.mxl blob ONCE per score (never re-parsed on page turns).
  useEffect(() => {
    let cancelled = false;
    const scratch = scratchRef.current;
    const cache = pageCacheRef.current;
    if (!scratch) return;

    let instance: OpenSheetMusicDisplay | null = null;
    setRendering(true);
    setError("");
    cache.clear();
    playerRef.current?.stop();

    (async () => {
      try {
        const [blob, osmdMod] = await Promise.all([
          fetchScoreBlob(projectId, sha256, blobUrl, musicXml),
          import("opensheetmusicdisplay"),
        ]);
        const { OpenSheetMusicDisplay: OSMD, MXLHelper } = osmdMod;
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

        // Extract XML text once for both title resolution and <midi-instrument> audio defaults.
        let xmlText: string | null = musicXml ?? null;
        if (xmlText === null) {
          try {
            const headBytes = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
            const isZip =
              headBytes.length >= 2 && headBytes[0] === 0x50 && headBytes[1] === 0x4b;
            if (isZip && MXLHelper?.MXLtoXMLstring) {
              xmlText = await MXLHelper.MXLtoXMLstring(blob);
            } else {
              xmlText = await blob.text();
            }
          } catch {
            xmlText = null;
          }
        }

        // MuseScore 4 often exports `<work-title>Untitled score</work-title>` while
        // storing the visual Title frame in `<credit><credit-type>title</credit-type>`.
        // OSMD ignores `<credit-type>title</credit-type>` whenever `<work-title>` is
        // non-empty, so patch `sheet.TitleString` before rendering.
        if (sheet && isPlaceholderTitle(sheet.TitleString)) {
          const resolvedTitle = resolveSheetTitle(
            sheet.TitleString,
            xmlText,
            fallbackTitle,
          );
          if (resolvedTitle) {
            sheet.TitleString = resolvedTitle;
          }
        }

        const measureCount = sheet?.SourceMeasures?.length ?? 0;
        setMeta({
          title:
            (sheet?.TitleString && !isPlaceholderTitle(sheet.TitleString)
              ? sheet.TitleString
              : fallbackTitle) ||
            path.split("/").pop() ||
            "Score",
          parts: sheet?.Instruments?.length ?? 0,
          measures: measureCount,
        });
        onMeasuresLoadedRef.current?.(measureCount);

        // Load continuous playback for the full score (or the externally bounded excerpt).
        const extracted = extractPlaybackEvents(
          instance,
          isExternallyBounded ? fromMeasure : undefined,
          isExternallyBounded ? toMeasure : undefined,
        );

        let parsedAudioSettings = null;
        let mscxPartIds: string[] = [];
        if (audioSettingsUrl) {
          try {
            const [audioRes, mscxRes] = await Promise.all([
              fetch(audioSettingsUrl, { credentials: "same-origin" }),
              mscxUrl
                ? fetch(mscxUrl, { credentials: "same-origin" }).catch(() => null)
                : Promise.resolve(null),
            ]);
            if (audioRes.ok) {
              parsedAudioSettings = parseAudioSettingsJson(await audioRes.json());
            }
            if (mscxRes?.ok) {
              mscxPartIds = parseMscxPartIds(await mscxRes.text());
            }
          } catch {
            parsedAudioSettings = null;
          }
        }
        if (cancelled) return;

        const xmlAudio = xmlText ? parseMusicXmlPartAudio(xmlText) : [];
        const initialMix = buildPartMixConfigs({
          parts: extracted.parts,
          xmlAudio,
          audioSettings: parsedAudioSettings,
          mscxPartIds,
        });

        playerRef.current?.load(extracted);
        playerRef.current?.setPartMix(initialMix, {
          volume: parsedAudioSettings?.masterVolume,
          muted: parsedAudioSettings?.masterMuted,
        });
        playerRef.current?.prefetchSoundFont();
        setPartMix(initialMix);
        setHasAudio(extracted.events.length > 0);
        setSheetVersion((v) => v + 1);
      } catch (err) {
        if (cancelled) return;
        if (err instanceof Error && err.name === "AbortError") return;
        setError(
          err instanceof Error
            ? err.message
            : "Could not display this sheet music file.",
        );
        setRendering(false);
      }
    })();

    return () => {
      cancelled = true;
      osmdRef.current = null;
      cache.clear();
      if (instance) {
        try {
          instance.destroy();
        } catch {
          // ignore cleanup errors
        }
      }
    };
  }, [projectId, sha256, blobUrl, musicXml, audioSettingsUrl, mscxUrl, path, compact, fallbackTitle, isExternallyBounded, fromMeasure, toMeasure]);

  const defaultSoloKey = defaultSoloStaves?.join(",") ?? "";
  // Keep player's live mixer gains in sync whenever the user toggles Solo/Mute/Volume or conflict soloing changes.
  const effectivePartMix = useMemo(() => {
    if (!defaultSoloKey) return partMix;
    const soloSet = new Set(
      defaultSoloKey
        .split(",")
        .map((n) => Number.parseInt(n, 10))
        .filter((n) => Number.isFinite(n)),
    );
    return partMix.map((p) => ({
      ...p,
      solo: p.solo || p.staffNumbers.some((s) => soloSet.has(s)),
    }));
  }, [partMix, defaultSoloKey]);

  useEffect(() => {
    if (effectivePartMix.length > 0) {
      playerRef.current?.setPartMix(effectivePartMix);
    }
  }, [effectivePartMix]);

  useEffect(() => {
    playerRef.current?.setSoundEngine(soundEngine);
  }, [soundEngine]);

  const changedLoopRange = useMemo(
    () => computeChangedBarsLoopRange(highlightSet),
    [highlightSet],
  );

  useEffect(() => {
    if (!loopEnabled) {
      playerRef.current?.setLoopRange(null);
      return;
    }
    const maxM = totalMeasures > 0 ? totalMeasures : Math.max(loopFrom, loopTo);
    const from = Math.max(1, Math.min(maxM, loopFrom));
    const to = Math.max(from, Math.min(maxM, loopTo));
    playerRef.current?.setLoopRange({ from, to });
  }, [loopEnabled, loopFrom, loopTo, totalMeasures]);

  const togglePartSolo = (partIndex: number) => {
    setPartMix((prev) =>
      prev.map((p) =>
        p.partIndex === partIndex
          ? { ...p, solo: !p.solo, muted: !p.solo ? false : p.muted }
          : p,
      ),
    );
  };

  const togglePartMute = (partIndex: number) => {
    setPartMix((prev) =>
      prev.map((p) =>
        p.partIndex === partIndex
          ? { ...p, muted: !p.muted, solo: !p.muted ? false : p.solo }
          : p,
      ),
    );
  };

  const setPartVolume = (partIndex: number, volume: number) => {
    setPartMix((prev) =>
      prev.map((p) => (p.partIndex === partIndex ? { ...p, volume } : p)),
    );
  };

  const handleToggleLoop = () => {
    if (loopEnabled) {
      setLoopEnabled(false);
      return;
    }
    const preset =
      defaultLoopRange ??
      changedLoopRange ??
      (effectiveFrom && effectiveTo
        ? { from: effectiveFrom, to: effectiveTo }
        : { from: 1, to: Math.max(1, totalMeasures) });
    setLoopFrom(preset.from);
    setLoopTo(preset.to);
    setLoopEnabled(true);
  };

  const threadCountsKey = useMemo(() => {
    if (!threadCountsByMeasure) return "";
    return Object.entries(threadCountsByMeasure)
      .filter(([, count]) => count > 0)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([m, c]) => `${m}:${c}`)
      .join(",");
  }, [threadCountsByMeasure]);
  const hasThreadAction = Boolean(onOpenMeasureThread);

  // Effect 2: Render/swap the active page (instant if prerendered!) and prerender upcoming pages in the background.
  useEffect(() => {
    const instance = osmdRef.current;
    const scratch = scratchRef.current;
    const display = displayRef.current;
    if (!instance || !scratch || !display || sheetVersion === 0) return;

    const layoutSig = `${sheetVersion}:${containerWidth}:${zoom}:${highlightKey}:${highlightTone}:${effectiveDiffSide}:${peerMeasureCount ?? ""}:${diffChangesKey}:${selectedMeasure?.measure ?? ""}:${threadCountsKey}:${hasThreadAction ? 1 : 0}`;
    const makeKey = (from?: number, to?: number) => `${layoutSig}:${from ?? 0}-${to ?? 0}`;

    const decorateRenderedScratch = () => {
      let overlayHighlights = highlightSet;
      if (diffChanges && diffChanges.length > 0) {
        const colored = applyGranularDiffColoring({
          osmd: instance,
          container: scratch,
          changes: diffChanges,
          side: effectiveDiffSide,
          tone: highlightTone,
          peerMeasureCount,
        });
        // Measures handled by granular/whole-measure engraving coloring do not need
        // legacy background highlight boxes.
        if (colored.size > 0) {
          overlayHighlights = new Set(
            Array.from(highlightSet).filter((m) => !colored.has(m)),
          );
        }
      }
      applyMeasureOverlays(
        instance,
        scratch,
        overlayHighlights,
        highlightTone,
        selectedMeasure,
        threadCountsByMeasure,
        hasThreadAction,
      );
    };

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

      decorateRenderedScratch();

      const svgs = Array.from(scratch.querySelectorAll("svg")).map(
        (svg) => svg.cloneNode(true) as SVGElement,
      );
      if (pageCacheRef.current.size > 32) {
        const oldest = pageCacheRef.current.keys().next().value;
        if (oldest) pageCacheRef.current.delete(oldest);
      }
      pageCacheRef.current.set(key, svgs);
      return svgs;
    };

    // Measure & cache an exact-fit Auto page starting at `startFrom` without spilling past targetRowsPerPage.
    const resolveAutoPage = (
      startFrom: number,
    ): { from: number; to: number; svgs: SVGElement[] } => {
      const maxCandSpan = Math.max(estimatedAutoPageSize + 4, targetRowsPerPage * 8);
      const candTo = Math.min(totalMeasures, startFrom + maxCandSpan - 1);

      instance.setOptions({
        drawTitle: !compact && startFrom <= 1,
        drawSubtitle: !compact && startFrom <= 1,
        drawComposer: !compact && startFrom <= 1,
        drawFromMeasureNumber: startFrom,
        drawUpToMeasureNumber: candTo,
      });
      instance.Zoom = zoom / 100;
      instance.render();

      const allSystems = (instance.GraphicSheet?.MusicPages ?? []).flatMap(
        (p) => p.MusicSystems ?? [],
      );
      let actualTo = candTo;
      if (allSystems.length > targetRowsPerPage) {
        const fitBars = allSystems
          .slice(0, targetRowsPerPage)
          .reduce((sum, sys) => sum + (sys.GraphicalMeasures?.length ?? 0), 0);
        actualTo = Math.min(totalMeasures, startFrom + Math.max(1, fitBars) - 1);
      }

      if (actualTo !== candTo) {
        const svgs = renderRangeToSvgs(startFrom, actualTo);
        return { from: startFrom, to: actualTo, svgs };
      }

      const key = makeKey(startFrom, actualTo);
      decorateRenderedScratch();
      const svgs = Array.from(scratch.querySelectorAll("svg")).map(
        (svg) => svg.cloneNode(true) as SVGElement,
      );
      pageCacheRef.current.set(key, svgs);
      return { from: startFrom, to: actualTo, svgs };
    };

    let svgs: SVGElement[];
    let activeTo = effectiveTo;
    if (pageSizeMode === "auto" && !isExternallyBounded && totalMeasures > 0) {
      const existing = autoRangesRef.current[safePage - 1];
      if (existing) {
        svgs = renderRangeToSvgs(existing.from, existing.to);
        activeTo = existing.to;
      } else {
        const startFrom =
          safePage > 1 && autoRangesRef.current[safePage - 2]
            ? autoRangesRef.current[safePage - 2].to + 1
            : 1;
        const resolved = resolveAutoPage(startFrom);
        svgs = resolved.svgs;
        activeTo = resolved.to;
        const nextRanges = [...autoRangesRef.current];
        nextRanges[safePage - 1] = { from: resolved.from, to: resolved.to };
        autoRangesRef.current = nextRanges;
        setAutoRangesState({ key: fitKey, ranges: nextRanges });
      }
    } else {
      svgs = renderRangeToSvgs(effectiveFrom, effectiveTo);
    }

    display.innerHTML = "";
    for (const svg of svgs) {
      display.appendChild(svg.cloneNode(true));
    }
    updatePlayheadOverlay(display, playingMeasureRef.current);
    setRendering(false);

    // Prerender the next 2 pages in the background so page turns during playback are instant.
    if (isExternallyBounded || pageSizeMode === 0) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    if (pageSizeMode === "auto") {
      let step = 0;
      const preloadAuto = () => {
        if (cancelled || step >= 2) return;
        const targetIdx = safePage + step; // 0-based index for safePage+1, safePage+2
        step += 1;
        const prevRange = autoRangesRef.current[targetIdx - 1];
        if (!prevRange || prevRange.to >= totalMeasures) return;
        const existingNext = autoRangesRef.current[targetIdx];
        if (existingNext && pageCacheRef.current.has(makeKey(existingNext.from, existingNext.to))) {
          preloadAuto();
          return;
        }
        timer = setTimeout(() => {
          if (cancelled || osmdRef.current !== instance) return;
          try {
            if (existingNext) {
              renderRangeToSvgs(existingNext.from, existingNext.to);
            } else {
              const resolved = resolveAutoPage(prevRange.to + 1);
              const nextRanges = [...autoRangesRef.current];
              nextRanges[targetIdx] = { from: resolved.from, to: resolved.to };
              autoRangesRef.current = nextRanges;
              setAutoRangesState({ key: fitKey, ranges: nextRanges });
            }
          } catch {
            // ignore background prerender errors
          }
          preloadAuto();
        }, 120);
      };
      if (activeTo !== undefined && activeTo < totalMeasures) preloadAuto();
      return () => {
        cancelled = true;
        if (timer) clearTimeout(timer);
      };
    }

    if (safePage >= totalPages) return;
    const pagesToPreload = [safePage + 1, safePage + 2].filter((p) => p <= totalPages);
    let idx = 0;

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
    diffChanges,
    diffChangesKey,
    effectiveDiffSide,
    peerMeasureCount,
    selectedMeasure,
    threadCountsByMeasure,
    threadCountsKey,
    hasThreadAction,
    pageSizeMode,
    isExternallyBounded,
    targetRowsPerPage,
    estimatedAutoPageSize,
    pageSize,
    safePage,
    totalPages,
    totalMeasures,
    fitKey,
  ]);

  const rangeLabel =
    effectiveFrom !== undefined && effectiveTo !== undefined
      ? `Bars ${effectiveFrom}–${effectiveTo}${totalMeasures > 0 ? ` of ${totalMeasures}` : ""}`
      : meta
        ? `${meta.measures} bar${meta.measures === 1 ? "" : "s"}`
        : null;

  const showPagination =
    !isExternallyBounded && totalMeasures > Math.min(8, estimatedAutoPageSize);
  const canGoNext =
    pageSizeMode !== 0 &&
    (pageSizeMode === "auto"
      ? effectiveTo !== undefined && effectiveTo < totalMeasures
      : safePage < totalPages);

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
              ) : playState === "loading" ? (
                <button
                  type="button"
                  onClick={() => playerRef.current?.pause()}
                  aria-busy="true"
                  aria-label="Loading soundfont"
                  className="inline-flex items-center gap-1 rounded bg-secondary/80 px-2 py-0.5 text-[11px] font-semibold text-white"
                >
                  <span className="inline-block h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-white border-t-transparent" />
                  Loading…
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
                  Bar {playingMeasure}
                </span>
              )}
              <button
                type="button"
                onClick={handleToggleLoop}
                aria-pressed={loopEnabled}
                title={
                  changedLoopRange
                    ? `Loop changed bars (${changedLoopRange.from}–${changedLoopRange.to})`
                    : "Loop a bar range"
                }
                className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                  loopEnabled
                    ? "bg-[var(--accent-soft)] font-semibold text-secondary ring-1 ring-secondary/30"
                    : "border border-[var(--line)] bg-white text-[var(--ink-2)] hover:border-primary"
                }`}
              >
                <span>
                  ↻ {loopEnabled ? `${loopFrom}–${loopTo}` : changedLoopRange ? "Loop diff" : "Loop"}
                </span>
                <HelpTip
                  embedded
                  label="How bar looping works"
                  title="Bar-range loop"
                  content="Repeats playback over changed bars or any custom bar range. Click any bar on the score to jump playback there."
                />
              </button>
              {effectivePartMix.length > 0 && (
                <button
                  type="button"
                  onClick={() => setMixerOpen((v) => !v)}
                  aria-expanded={mixerOpen}
                  className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium transition ${
                    mixerOpen ||
                    effectivePartMix.some((p) => p.solo || p.muted)
                      ? "bg-[var(--accent-soft)] font-semibold text-secondary ring-1 ring-secondary/30"
                      : "border border-[var(--line)] bg-white text-[var(--ink-2)] hover:border-primary"
                  }`}
                >
                  <span>
                    Mixer
                    {effectivePartMix.some((p) => p.solo)
                      ? ` (S:${effectivePartMix.filter((p) => p.solo).length})`
                      : effectivePartMix.some((p) => p.muted)
                        ? ` (M:${effectivePartMix.filter((p) => p.muted).length})`
                        : ""}
                  </span>
                  <HelpTip
                    embedded
                    label="How the playback mixer works"
                    title="Part mixer & sound engine"
                    content="Solo (S), mute (M), or adjust volume (0–200%) per part using MuseScore's saved mix, or switch between MS Basic SoundFont and Web Audio."
                  />
                </button>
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
      {loopEnabled && hasAudio && !rendering && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line-2)] bg-[var(--accent-soft)]/40 px-4 py-1.5 text-[11px] text-[var(--ink-2)]">
          <div className="flex flex-wrap items-center gap-2 font-mono">
            <span className="font-semibold text-secondary">Loop bars:</span>
            <label className="inline-flex items-center gap-1">
              <span>From</span>
              <input
                type="number"
                min={1}
                max={Math.max(1, totalMeasures)}
                value={loopFrom}
                onChange={(e) => {
                  const n = Math.max(1, Number.parseInt(e.target.value, 10) || 1);
                  setLoopFrom(n);
                  if (n > loopTo) setLoopTo(n);
                }}
                className="w-14 rounded border border-[var(--line)] bg-white px-1.5 py-0.5 text-center text-[11px] text-[var(--ink)]"
              />
            </label>
            <label className="inline-flex items-center gap-1">
              <span>to</span>
              <input
                type="number"
                min={loopFrom}
                max={Math.max(1, totalMeasures)}
                value={loopTo}
                onChange={(e) => {
                  const n = Math.max(
                    loopFrom,
                    Number.parseInt(e.target.value, 10) || loopFrom,
                  );
                  setLoopTo(n);
                }}
                className="w-14 rounded border border-[var(--line)] bg-white px-1.5 py-0.5 text-center text-[11px] text-[var(--ink)]"
              />
            </label>
            {changedLoopRange && (
              <button
                type="button"
                onClick={() => {
                  setLoopFrom(changedLoopRange.from);
                  setLoopTo(changedLoopRange.to);
                }}
                className="rounded border border-[var(--line)] bg-white px-2 py-0.5 text-[11px] text-secondary hover:border-primary"
              >
                Changed bars ({changedLoopRange.from}–{changedLoopRange.to})
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setLoopEnabled(false)}
            className="text-[11px] text-[var(--ink-3)] hover:text-[var(--ink)]"
          >
            Disable loop
          </button>
        </div>
      )}
      {mixerOpen && effectivePartMix.length > 0 && !rendering && (
        <div className="border-b border-[var(--line-2)] bg-[var(--surface-2)]/55 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--ink-2)]">
              Part Mixer (Solo / Mute / Volume)
            </span>
            <div className="flex flex-wrap items-center gap-2.5">
              <div
                role="group"
                aria-label="Playback sound engine"
                className="inline-flex items-center gap-1"
              >
                <span className="text-[11px] text-[var(--ink-3)]">Sound:</span>
                <div className="inline-flex overflow-hidden rounded border border-[var(--line)] bg-white text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSoundEngine("ms-basic")}
                    aria-pressed={soundEngine === "ms-basic"}
                    className={`px-2 py-0.5 font-medium transition ${
                      soundEngine === "ms-basic"
                        ? "bg-secondary font-semibold text-white"
                        : "text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
                    }`}
                  >
                    MS Basic
                  </button>
                  <button
                    type="button"
                    onClick={() => setSoundEngine("web-audio")}
                    aria-pressed={soundEngine === "web-audio"}
                    className={`border-l border-[var(--line)] px-2 py-0.5 font-medium transition ${
                      soundEngine === "web-audio"
                        ? "bg-secondary font-semibold text-white"
                        : "text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
                    }`}
                  >
                    Web Audio
                  </button>
                </div>
              </div>
              {soundEngine === "ms-basic" && (
                <a
                  href={MS_BASIC_LICENSE_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[11px] text-[var(--ink-3)] hover:text-secondary hover:underline"
                >
                  MS Basic SoundFont (MIT License)
                </a>
              )}
            </div>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {effectivePartMix.map((part) => (
              <div
                key={`${part.partId}-${part.partIndex}`}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-white px-2.5 py-1.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-[var(--ink)]">
                    {part.name}
                  </div>
                  <div className="truncate text-[10px] text-[var(--ink-3)]">
                    {part.presetLabel}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => togglePartSolo(part.partIndex)}
                    aria-pressed={part.solo}
                    aria-label={`Solo ${part.name}`}
                    className={`h-6 w-6 rounded text-[11px] font-bold transition ${
                      part.solo
                        ? "bg-[var(--conf)] text-white"
                        : "border border-[var(--line)] bg-[var(--surface-2)] text-[var(--ink-2)] hover:border-secondary"
                    }`}
                  >
                    S
                  </button>
                  <button
                    type="button"
                    onClick={() => togglePartMute(part.partIndex)}
                    aria-pressed={part.muted}
                    aria-label={`Mute ${part.name}`}
                    className={`h-6 w-6 rounded text-[11px] font-bold transition ${
                      part.muted
                        ? "bg-[var(--del)] text-white"
                        : "border border-[var(--line)] bg-[var(--surface-2)] text-[var(--ink-2)] hover:border-secondary"
                    }`}
                  >
                    M
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={200}
                    value={Math.min(200, Math.round(part.volume * 100))}
                    onChange={(e) =>
                      setPartVolume(
                        part.partIndex,
                        Number.parseInt(e.target.value, 10) / 100,
                      )
                    }
                    title={`${Math.round(part.volume * 100)}%`}
                    aria-label={`${part.name} volume`}
                    className="w-16 accent-secondary"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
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
              {pageSizeMode === 0
                ? `All ${totalMeasures} bars`
                : pageSizeMode === "auto"
                  ? `Page ${safePage}${effectiveFrom && effectiveTo ? ` (Bars ${effectiveFrom}–${effectiveTo} of ${totalMeasures})` : ""}`
                  : `Page ${safePage} / ${totalPages} (Bars ${effectiveFrom}–${effectiveTo})`}
            </span>
            <button
              type="button"
              disabled={!canGoNext}
              onClick={() => setPage(safePage + 1)}
              className="rounded border border-[var(--line)] bg-[var(--surface-2)] px-2 py-0.5 hover:border-secondary disabled:opacity-40"
            >
              Next →
            </button>
          </div>
          <div className="flex items-center gap-1">
            <span className="text-[var(--ink-3)]">Bars/page:</span>
            <HelpTip
              label="How bars per page pagination works"
              title="Bars per page"
              content="Controls how many measures render at once for smooth engraving. Auto fits your screen width; choose All for continuous scrolling."
              className="mr-0.5"
            />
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
                  ? "Auto"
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
          <p className="font-semibold">Unable to display sheet music</p>
          <p className="mt-1 text-xs">{error}</p>
        </div>
      ) : (
        <div ref={viewerWrapRef} className="relative overflow-x-auto bg-white p-3">
          {rendering && (
            <div className="flex items-center gap-2 py-6 pl-2 text-xs text-[var(--ink-3)]">
              <span className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-secondary border-t-transparent" />
              Loading sheet music...
            </div>
          )}
          <div
            ref={displayRef}
            onClick={(e) => {
              setCommentMenu(null);
              const target = e.target as Element | null;
              const pin = target?.closest?.("[data-sc-thread-pin='true']");
              if (pin) {
                const m = Number.parseInt(
                  pin.getAttribute("data-sc-measure") ?? "",
                  10,
                );
                const part = pin.getAttribute("data-sc-part") ?? "Score";
                if (Number.isFinite(m)) {
                  onSelectMeasure?.({ part, measure: m });
                  onOpenMeasureThread?.({ part, measure: m });
                }
                return;
              }
              const rect = target?.closest?.("rect[data-sc-measure]");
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
            onContextMenu={(e) => {
              if (!onOpenMeasureThread) return;
              const target = e.target as Element | null;
              const hitEl =
                target?.closest?.("[data-sc-thread-pin='true']") ??
                target?.closest?.("rect[data-sc-measure]");
              if (!hitEl) {
                setCommentMenu(null);
                return;
              }
              const m = Number.parseInt(
                hitEl.getAttribute("data-sc-measure") ?? "",
                10,
              );
              const part = hitEl.getAttribute("data-sc-part") ?? "Score";
              if (!Number.isFinite(m)) return;
              e.preventDefault();
              const menuWidth = 230;
              const menuHeight = 44;
              const x = Math.max(
                8,
                Math.min(e.clientX, window.innerWidth - menuWidth - 8),
              );
              const y = Math.max(
                8,
                Math.min(e.clientY, window.innerHeight - menuHeight - 8),
              );
              setCommentMenu({ x, y, part, measure: m });
            }}
            className={`[&_svg]:max-w-full ${rendering ? "opacity-0" : "opacity-100 transition-opacity"}`}
          />
          {commentMenu &&
            onOpenMeasureThread &&
            typeof document !== "undefined" &&
            createPortal(
              <div
                ref={commentMenuRef}
                role="menu"
                aria-label={`Actions for Bar ${commentMenu.measure}`}
                style={{
                  position: "fixed",
                  left: commentMenu.x,
                  top: commentMenu.y,
                  zIndex: 60,
                }}
                className="rounded-lg border border-[var(--line)] bg-white p-1 shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = commentMenu;
                    setCommentMenu(null);
                    onSelectMeasure?.({ part: target.part, measure: target.measure });
                    onOpenMeasureThread({ part: target.part, measure: target.measure });
                  }}
                  className="flex w-full items-center gap-2 whitespace-nowrap rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--ink)] hover:bg-[var(--surface-2)] focus:bg-[var(--surface-2)] focus:outline-none"
                >
                  <svg
                    className="h-3.5 w-3.5 shrink-0 text-secondary"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
                  </svg>
                  <span>
                    Comment on Bar {commentMenu.measure}
                    {commentMenu.part && commentMenu.part !== "Score" ? (
                      <span className="ml-1 font-normal text-[var(--ink-3)]">
                        · {commentMenu.part}
                      </span>
                    ) : null}
                  </span>
                </button>
              </div>,
              document.body,
            )}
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
