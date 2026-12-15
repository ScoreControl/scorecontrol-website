"use client";

import { useEffect, useMemo, useState } from "react";
import {
  apiFetch,
  ApiClientError,
  type Branch,
  type CommitDetail,
  type CommitSummary,
  type ProjectRole,
  type PullChangesResponse,
  type ScoreChange,
} from "@/lib/ui/api";

type CommitDiffData = {
  parentHash: string | null;
  commitHash: string;
  files: PullChangesResponse["files"];
  score: PullChangesResponse["score"];
};
import {
  avatarInfo,
  branchColor,
  fmtBytes,
  fmtDay,
  fmtShortDate,
  fmtTime,
  hasRole,
} from "@/lib/ui/format";
import {
  formatDiffAsText,
  groupChangesByMeasureRange,
} from "@/lib/ui/diffRanges";
import EngravingLoader from "@/components/ui/EngravingLoader";
import {
  displayBranch,
  formatBasis,
  formatFileFormat,
  formatFileRole,
} from "@/lib/ui/copy";
import { useFeedbackModal } from "@/components/ui/FeedbackModal";
import HelpTip from "@/components/ui/HelpTip";
import ScoreLayerDiffSection, {
  countLayerDiffChanges,
} from "./ScoreLayerDiffSection";
import ScoreSheetViewer from "./ScoreSheetViewer";
import SemanticDiffSummary from "./SemanticDiffSummary";
import ThreadReviewDrawer from "./ThreadReviewDrawer";
import type {
  CommentThreadItem,
  ListThreadsResponse,
} from "@/lib/threads/schemas";

export default function ScoreView({
  projectId,
  commitHash,
  branch,
  branches,
  role,
  initialCompareHash,
  onBack,
  onOpenCommit,
  onCreateBranchFrom,
  onToast,
}: {
  projectId: string;
  commitHash: string;
  branch: string;
  branches: Branch[];
  role: ProjectRole;
  initialCompareHash?: string | null;
  onBack: () => void;
  onOpenCommit: (hash: string) => void;
  onCreateBranchFrom: (hash: string) => void;
  onToast: (msg: string) => void;
}) {
  const { openFeedback } = useFeedbackModal();
  const fetchKey = `${projectId}:${commitHash}`;
  const [loadedKey, setLoadedKey] = useState("");
  const [commit, setCommit] = useState<CommitDetail | null>(null);
  const [error, setError] = useState("");
  const [selectedMeasure, setSelectedMeasure] = useState<{
    part: string;
    measure: number;
  } | null>(null);
  const [viewMode, setViewMode] = useState<"score" | "diff" | "compare">(
    initialCompareHash ? "compare" : "score",
  );
  const [compareHash, setCompareHash] = useState<string>(
    initialCompareHash ?? "",
  );
  const [historyChoices, setHistoryChoices] = useState<
    Array<CommitSummary & { branch: string }>
  >([]);
  const [historyLoadedKey, setHistoryLoadedKey] = useState("");
  const [diffLoadedKey, setDiffLoadedKey] = useState("");
  const [diffData, setDiffData] = useState<CommitDiffData | null>(null);
  const [baseCommit, setBaseCommit] = useState<CommitDetail | null>(null);
  const [diffError, setDiffError] = useState("");
  const [diffDisplay, setDiffDisplay] = useState<"split" | "list" | "text">("split");
  const [diffSide, setDiffSide] = useState<"before" | "after" | "side-by-side">("after");
  const [measureCounts, setMeasureCounts] = useState<{
    before?: number;
    after?: number;
  }>({});
  const [showMeasureOps, setShowMeasureOps] = useState(false);
  const [focusedRangeId, setFocusedRangeId] = useState<string>("all");
  const [threads, setThreads] = useState<CommentThreadItem[]>([]);
  const [openThreadsByMeasure, setOpenThreadsByMeasure] = useState<
    Record<string, number>
  >({});
  const [threadsLoadedKey, setThreadsLoadedKey] = useState("");
  const [threadsDrawerOpen, setThreadsDrawerOpen] = useState(false);
  const [threadTarget, setThreadTarget] = useState<{
    measure: number;
    staff?: string | null;
  } | null>(null);
  const loading = loadedKey !== fetchKey;
  const threadsLoading = threadsLoadedKey !== fetchKey;

  const activeBranches = useMemo(
    () => branches.filter((b) => !b.archived),
    [branches],
  );
  const historyFetchKey = `${projectId}:${activeBranches.map((b) => `${b.name}@${b.headHash ?? ""}`).join(",")}`;

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{ commit: CommitDetail }>(
          `/api/projects/${projectId}/commits/${commitHash}`,
        );
        if (active) {
          setCommit(res.commit);
          setError("");
          setSelectedMeasure(null);
          setViewMode(initialCompareHash ? "compare" : "score");
          setCompareHash(initialCompareHash ?? "");
          setDiffData(null);
          setBaseCommit(null);
          setDiffLoadedKey("");
          setDiffError("");
          setDiffSide("after");
          setMeasureCounts({});
          setFocusedRangeId("all");
          setLoadedKey(fetchKey);
        }
      } catch (err) {
        if (active) {
          setCommit(null);
          setError(
            err instanceof ApiClientError
              ? err.message
              : "Could not load version details.",
          );
          setLoadedKey(fetchKey);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId, commitHash, fetchKey, initialCompareHash]);

  // Load bar-pinned review threads for this commit.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<ListThreadsResponse>(
          `/api/projects/${projectId}/threads?commitHash=${encodeURIComponent(commitHash)}&status=all`,
        );
        if (active) {
          setThreads(res.threads);
          setOpenThreadsByMeasure(res.openCountByMeasure);
          setThreadsLoadedKey(fetchKey);
        }
      } catch {
        if (active) {
          setThreads([]);
          setOpenThreadsByMeasure({});
          setThreadsLoadedKey(fetchKey);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId, commitHash, fetchKey]);

  const openThreadTotal = useMemo(
    () => threads.filter((t) => t.status === "open").length,
    [threads],
  );

  const handleOpenMeasureThread = (info: { part: string; measure: number }) => {
    setSelectedMeasure(info);
    setThreadTarget({ measure: info.measure, staff: info.part });
    setThreadsDrawerOpen(true);
  };

  // Lazily load all commits across active drafts when the user opens "Compare with another".
  useEffect(() => {
    if (viewMode !== "compare" || historyLoadedKey === historyFetchKey) return;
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
        const byHash = new Map<string, CommitSummary & { branch: string }>();
        const ordered = [...results].sort((a, b) =>
          a.branch === "main" ? -1 : b.branch === "main" ? 1 : 0,
        );
        for (const entry of ordered) {
          for (const c of entry.commits) {
            if (!byHash.has(c.hash)) {
              byHash.set(c.hash, { ...c, branch: entry.branch });
            }
          }
        }
        const sorted = Array.from(byHash.values()).sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        );
        if (active) {
          setHistoryChoices(sorted);
          setHistoryLoadedKey(historyFetchKey);
        }
      } catch {
        if (active) {
          setHistoryLoadedKey(historyFetchKey);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [viewMode, projectId, activeBranches, historyFetchKey, historyLoadedKey]);

  const parentHash = commit?.parents[0] ?? null;
  const isDiffView = viewMode === "diff" || viewMode === "compare";
  const activeBaseHash =
    viewMode === "diff"
      ? parentHash
      : viewMode === "compare"
        ? compareHash || null
        : null;
  const diffRequestKey = activeBaseHash ? `${fetchKey}::${activeBaseHash}` : "";
  const diffLoading =
    isDiffView && Boolean(activeBaseHash) && diffLoadedKey !== diffRequestKey;

  useEffect(() => {
    if (!isDiffView || !activeBaseHash || diffLoadedKey === diffRequestKey) {
      return;
    }
    let active = true;
    (async () => {
      try {
        const diffUrl =
          viewMode === "compare"
            ? `/api/projects/${projectId}/commits/${commitHash}/diff?base=${encodeURIComponent(activeBaseHash)}`
            : `/api/projects/${projectId}/commits/${commitHash}/diff`;
        const [dRes, bRes] = await Promise.all([
          apiFetch<CommitDiffData>(diffUrl),
          apiFetch<{ commit: CommitDetail }>(
            `/api/projects/${projectId}/commits/${activeBaseHash}`,
          ).catch(() => null),
        ]);
        if (!active) return;
        setDiffData(dRes);
        setBaseCommit(bRes?.commit ?? null);
        setDiffError("");
        setMeasureCounts({});
        const nonMeasure = dRes.score.changes.filter(
          (c) => c.kind.toLowerCase() !== "measure",
        );
        const firstRanges = groupChangesByMeasureRange(
          nonMeasure.length > 0 ? nonMeasure : dRes.score.changes,
        ).filter((g) => g.from !== null);
        setFocusedRangeId(firstRanges[0]?.id ?? "all");
        setDiffLoadedKey(diffRequestKey);
      } catch (err) {
        if (!active) return;
        setDiffError(
          err instanceof ApiClientError
            ? err.message
            : "Could not compare these two versions.",
        );
        setDiffLoadedKey(diffRequestKey);
      }
    })();
    return () => {
      active = false;
    };
  }, [
    isDiffView,
    viewMode,
    activeBaseHash,
    projectId,
    commitHash,
    diffRequestKey,
    diffLoadedKey,
  ]);

  const { visibleDiffChanges, hiddenMeasureOps } = useMemo(() => {
    const raw = diffData?.score.changes ?? [];
    const seen = new Set<string>();
    const deduped: ScoreChange[] = [];
    for (const ch of raw) {
      const k = `${ch.measure}|${ch.staff}|${ch.beat}|${ch.kind}|${ch.before}|${ch.after}`;
      if (!seen.has(k)) {
        seen.add(k);
        deduped.push(ch);
      }
    }
    const nonMeasure = deduped.filter((c) => c.kind.toLowerCase() !== "measure");
    const measureCount = deduped.length - nonMeasure.length;
    if (!showMeasureOps && nonMeasure.length > 0) {
      return { visibleDiffChanges: nonMeasure, hiddenMeasureOps: measureCount };
    }
    return { visibleDiffChanges: deduped, hiddenMeasureOps: 0 };
  }, [diffData, showMeasureOps]);

  const changedRanges = useMemo(
    () => groupChangesByMeasureRange(visibleDiffChanges),
    [visibleDiffChanges],
  );

  const measureRangesOnly = useMemo(
    () => changedRanges.filter((g) => g.from !== null && g.to !== null),
    [changedRanges],
  );

  const changedMeasureSet = useMemo(() => {
    const nums = new Set<number>();
    for (const ch of visibleDiffChanges) {
      const parsed = ch.measure ? Number.parseInt(ch.measure, 10) : Number.NaN;
      if (Number.isFinite(parsed) && parsed > 0) nums.add(parsed);
    }
    return nums;
  }, [visibleDiffChanges]);

  const diffTextOutput = useMemo(
    () =>
      formatDiffAsText(changedRanges, {
        fromLabel: baseCommit?.message
          ? `${viewMode === "compare" ? "Compared" : "Previous"}: ${baseCommit.message}`
          : viewMode === "compare"
            ? "Compared version"
            : "Previous version",
        toLabel: commit?.message
          ? `This version: ${commit.message}`
          : "This version",
      }),
    [changedRanges, baseCommit, commit, viewMode],
  );

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-12 w-72 animate-pulse rounded-lg bg-white" />
        <div className="h-96 animate-pulse rounded-xl border border-[var(--line)] bg-white" />
      </div>
    );
  }

  if (error || !commit) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="rounded-md border border-[var(--line)] bg-white px-3 py-1.5 text-sm font-medium hover:border-primary"
        >
          ← Back to history
        </button>
        <div className="rounded-xl border border-[var(--del)]/30 bg-[var(--del-bg)] p-5 text-sm text-[var(--del)]">
          {error || "Version not found."}
        </div>
      </div>
    );
  }

  const authorLabel = commit.author?.username ?? "Former member";
  const av = avatarInfo(authorLabel);
  const musicXmlFile =
    commit.files.find(
      (f) => f.role === "primary" && (f.format === "MUSICXML" || f.format === "MXL"),
    ) ??
    commit.files.find((f) => f.format === "MUSICXML" || f.format === "MXL") ??
    null;
  const nativeFile =
    commit.files.find((f) => f.format === "MSCZ" || f.format === "MSCX") ?? null;
  const audioSettingsFile =
    commit.files.find(
      (f) => f.path === "audiosettings.json" || f.path.endsWith("/audiosettings.json"),
    ) ?? null;
  const baseMusicXmlFile =
    baseCommit?.files.find(
      (f) => f.role === "primary" && (f.format === "MUSICXML" || f.format === "MXL"),
    ) ??
    baseCommit?.files.find((f) => f.format === "MUSICXML" || f.format === "MXL") ??
    null;
  const baseAudioSettingsFile =
    baseCommit?.files.find(
      (f) => f.path === "audiosettings.json" || f.path.endsWith("/audiosettings.json"),
    ) ?? null;
  const audioSettingsUrl = audioSettingsFile
    ? `/api/projects/${projectId}/blobs/${audioSettingsFile.sha256}`
    : null;
  const mscxUrl =
    nativeFile?.format === "MSCX"
      ? `/api/projects/${projectId}/blobs/${nativeFile.sha256}`
      : null;
  const baseNativeFile =
    baseCommit?.files.find((f) => f.format === "MSCZ" || f.format === "MSCX") ?? null;
  const baseAudioSettingsUrl = baseAudioSettingsFile
    ? `/api/projects/${projectId}/blobs/${baseAudioSettingsFile.sha256}`
    : null;
  const baseMscxUrl =
    baseNativeFile?.format === "MSCX"
      ? `/api/projects/${projectId}/blobs/${baseNativeFile.sha256}`
      : null;
  const canVisualDiff = Boolean(baseMusicXmlFile && musicXmlFile);
  const selectableCompareCommits = historyChoices.filter(
    (c) => c.hash !== commitHash,
  );
  const baseSideLabel =
    viewMode === "compare"
      ? baseCommit?.message
        ? `Compared: ${baseCommit.message}`
        : "Compared version"
      : "Previous version";
  const activeRange =
    focusedRangeId === "all"
      ? null
      : measureRangesOnly.find((r) => r.id === focusedRangeId) ?? null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-4">
        <div className="min-w-0 flex-1">
          <div className="eyebrow">
            Saved version · {displayBranch(branch)}
          </div>
          <h1 className="mt-1 break-words text-2xl font-bold text-[var(--ink)] sm:text-3xl">
            {commit.message}
          </h1>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="rounded-md border border-[var(--line)] bg-white px-3 py-1.5 text-sm font-medium hover:border-primary"
          >
            ← History
          </button>
          <button
            type="button"
            onClick={() => {
              setThreadTarget(
                selectedMeasure
                  ? {
                      measure: selectedMeasure.measure,
                      staff: selectedMeasure.part,
                    }
                  : null,
              );
              setThreadsDrawerOpen(true);
            }}
            aria-label={`Comments (${openThreadTotal} open)`}
            title={`Comments (${openThreadTotal} open)`}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--line)] bg-white px-2.5 py-1.5 text-sm font-medium text-secondary hover:border-secondary"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="h-4 w-4"
            >
              <path d="M17 9.5c0 3.59-3.13 6.5-7 6.5-1.1 0-2.14-.24-3.07-.67L3 16.5l1.12-3.03A6.2 6.2 0 0 1 3 9.5C3 5.91 6.13 3 10 3s7 2.91 7 6.5Z" />
            </svg>
            <span className="rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 font-mono text-[11px] font-semibold text-secondary">
              {openThreadTotal}
            </span>
            <HelpTip
              embedded
              label="How bar-pinned comments work"
              title="Bar-pinned comments"
              content="Right-click any bar or staff on the sheet music—or click a numbered pin badge—to open or start a thread pinned to that bar. Left-click seeks playback. Type @username to mention collaborators."
            />
          </button>
          {hasRole(role, "editor") && (
            <button
              type="button"
              onClick={() => onCreateBranchFrom(commit.hash)}
              className="rounded-md border border-[var(--line)] bg-white px-3 py-1.5 text-sm font-medium hover:border-primary"
            >
              + New draft from here
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap rounded-lg border border-[var(--line)] bg-white p-1 text-xs font-medium">
              <button
                type="button"
                onClick={() => setViewMode("score")}
                className={`rounded-md px-3 py-1.5 transition ${
                  viewMode === "score"
                    ? "bg-secondary font-semibold text-white"
                    : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                }`}
              >
                Full Score
              </button>
              {parentHash && (
                <button
                  type="button"
                  onClick={() => setViewMode("diff")}
                  className={`rounded-md px-3 py-1.5 transition ${
                    viewMode === "diff"
                      ? "bg-secondary font-semibold text-white"
                      : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                  }`}
                >
                  Compare with previous
                </button>
              )}
              <button
                type="button"
                onClick={() => setViewMode("compare")}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 transition ${
                  viewMode === "compare"
                    ? "bg-secondary font-semibold text-white"
                    : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                }`}
              >
                <span>Compare with another</span>
                <HelpTip
                  embedded
                  tone={viewMode === "compare" ? "onDark" : "default"}
                  label="How version comparison works"
                  title="Compare with another"
                  content="Compare this version against any earlier or parallel saved version across any active draft—not just its immediate parent."
                />
              </button>
            </div>
            {isDiffView && diffData && activeBaseHash && !diffLoading && (
              <div className="flex flex-wrap items-center gap-1.5">
                {canVisualDiff && (
                  <button
                    type="button"
                    onClick={() => setDiffDisplay("split")}
                    className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                      diffDisplay === "split"
                        ? "border-secondary bg-[var(--accent-soft)] text-secondary"
                        : "border-[var(--line)] bg-white"
                    }`}
                  >
                    Sheet music view
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDiffDisplay("list")}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                    diffDisplay === "list"
                      ? "border-secondary bg-[var(--accent-soft)] text-secondary"
                      : "border-[var(--line)] bg-white"
                  }`}
                >
                  Changed bars ({changedRanges.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDiffDisplay("text")}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                    diffDisplay === "text"
                      ? "border-secondary bg-[var(--accent-soft)] text-secondary"
                      : "border-[var(--line)] bg-white"
                  }`}
                >
                  Text summary
                </button>
                <button
                  type="button"
                  onClick={() =>
                    openFeedback({
                      kind: "DIFF_ISSUE",
                      projectId,
                      commitHash,
                      baseCommitHash: activeBaseHash || undefined,
                      measure:
                        activeRange?.from != null && activeRange?.to != null
                          ? activeRange.from === activeRange.to
                            ? String(activeRange.from)
                            : `${activeRange.from}-${activeRange.to}`
                          : selectedMeasure
                            ? String(selectedMeasure.measure)
                            : undefined,
                      staff: selectedMeasure?.part,
                      context: { viewMode, diffDisplay, diffSide },
                    })
                  }
                  className="rounded-md border border-[var(--line)] bg-white px-2.5 py-1 text-xs font-medium text-[var(--ink-2)] hover:border-secondary hover:text-secondary"
                >
                  Report diff issue
                </button>
              </div>
            )}
          </div>

          {viewMode === "compare" && (
            <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[var(--line)] bg-white px-3.5 py-2.5 text-xs">
              <label
                htmlFor="compare-version-select"
                className="shrink-0 font-semibold text-[var(--ink-2)]"
              >
                Compare against:
              </label>
              <select
                id="compare-version-select"
                value={compareHash}
                onChange={(e) => {
                  setCompareHash(e.target.value);
                  setDiffSide("after");
                }}
                className="h-8 min-w-[240px] flex-1 rounded-md border border-[var(--line)] bg-[var(--surface-2)] px-2.5 text-xs text-[var(--ink)] outline-none focus:border-primary"
              >
                <option value="">
                  {historyLoadedKey !== historyFetchKey
                    ? "Loading saved versions..."
                    : selectableCompareCommits.length === 0
                      ? "No other saved versions available"
                      : "Choose a version from history..."}
                </option>
                {selectableCompareCommits.map((c) => {
                  const who = c.author?.username ?? "Former member";
                  return (
                    <option key={c.hash} value={c.hash}>
                      [{displayBranch(c.branch)}] {c.message} — {who} ·{" "}
                      {fmtShortDate(c.createdAt)}
                    </option>
                  );
                })}
              </select>
              {compareHash && (
                <button
                  type="button"
                  onClick={() => onOpenCommit(compareHash)}
                  className="shrink-0 rounded-md border border-[var(--line)] bg-white px-2.5 py-1 text-xs font-medium text-secondary hover:border-primary"
                >
                  Open compared score
                </button>
              )}
            </div>
          )}

          {isDiffView ? (
            !activeBaseHash ? (
              <div className="rounded-xl border border-[var(--line)] bg-white p-8 text-center">
                <div className="text-sm font-semibold text-[var(--ink)]">
                  Pick a version to compare against
                </div>
                <p className="mt-1 text-xs text-[var(--ink-3)]">
                  Choose any other saved version from the dropdown above to see
                  what changed bar by bar.
                </p>
              </div>
            ) : diffLoading ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-[var(--line)] bg-white py-16 text-center">
                <EngravingLoader />
                <div>
                  <div className="text-sm font-semibold text-[var(--ink)]">
                    Comparing versions bar by bar...
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--ink-3)]">
                    Checking notation, parts, and score markings
                  </div>
                </div>
              </div>
            ) : diffError || !diffData ? (
              <div className="rounded-xl border border-[var(--del)]/30 bg-[var(--del-bg)] p-5 text-sm text-[var(--del)]">
                {diffError || "Could not load comparison."}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--line)] bg-white px-4 py-2.5 text-xs">
                  <span className="font-semibold">
                    {visibleDiffChanges.length} musical change
                    {visibleDiffChanges.length === 1 ? "" : "s"}
                  </span>
                  <span className="rounded bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--ink-2)]">
                    {formatBasis(diffData.score.basis)}
                  </span>
                  {(hiddenMeasureOps > 0 || showMeasureOps) && (
                    <button
                      type="button"
                      onClick={() => setShowMeasureOps((s) => !s)}
                      className="rounded border border-[var(--line)] bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--ink-2)] hover:border-secondary hover:text-secondary"
                    >
                      {showMeasureOps
                        ? "Hide barline shifts"
                        : `+ ${hiddenMeasureOps} barline shift${hiddenMeasureOps === 1 ? "" : "s"} hidden`}
                    </button>
                  )}
                  {diffData.files.added.map((f) => (
                    <span
                      key={`a-${f}`}
                      className="rounded bg-[var(--add-bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--add)]"
                    >
                      + {f}
                    </span>
                  ))}
                  {diffData.files.changed.map((f) => (
                    <span
                      key={`c-${f}`}
                      className="rounded bg-[var(--brass-soft)] px-2 py-0.5 font-mono text-[11px] text-[var(--brass)]"
                    >
                      ~ {f}
                    </span>
                  ))}
                  {diffData.files.removed.map((f) => (
                    <span
                      key={`r-${f}`}
                      className="rounded bg-[var(--del-bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--del)]"
                    >
                      − {f}
                    </span>
                  ))}
                </div>

                {visibleDiffChanges.length > 0 && (
                  <SemanticDiffSummary
                    changes={visibleDiffChanges}
                    onJumpToMeasureRange={
                      canVisualDiff
                        ? (from, to) => {
                            const match = measureRangesOnly.find(
                              (r) =>
                                r.from !== null &&
                                r.to !== null &&
                                r.from <= from &&
                                r.to >= to,
                            );
                            setFocusedRangeId(match?.id ?? "all");
                            setDiffDisplay("split");
                          }
                        : undefined
                    }
                  />
                )}

                {diffDisplay === "text" ? (
                  <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-white">
                    <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--surface-2)] px-4 py-2 text-xs">
                      <span className="font-semibold text-[var(--ink)]">
                        Change Summary · Plain Text
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(diffTextOutput);
                          onToast("Copied change summary.");
                        }}
                        className="rounded border border-[var(--line)] bg-white px-2.5 py-0.5 text-[11px] hover:border-secondary"
                      >
                        Copy
                      </button>
                    </div>
                    <pre className="max-h-[32rem] overflow-auto p-4 font-mono text-xs leading-relaxed text-[var(--ink)]">
                      {diffTextOutput}
                    </pre>
                  </div>
                ) : diffDisplay === "split" && canVisualDiff && baseMusicXmlFile && musicXmlFile ? (
                  <div className="space-y-3">
                    {measureRangesOnly.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--line)] bg-white px-4 py-2 text-xs">
                        <span className="mr-1 text-[11px] font-semibold uppercase text-[var(--ink-2)]">
                          Changed bars:
                        </span>
                        {measureRangesOnly.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            onClick={() => setFocusedRangeId(r.id)}
                            className={`rounded px-2 py-0.5 font-mono text-[11px] transition ${
                              focusedRangeId === r.id
                                ? "bg-secondary font-semibold text-white"
                                : "border border-[var(--line)] bg-[var(--surface-2)] hover:border-secondary"
                            }`}
                          >
                            {r.shortLabel}
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setFocusedRangeId("all")}
                          className={`ml-auto rounded px-2.5 py-0.5 font-mono text-[11px] transition ${
                            focusedRangeId === "all"
                              ? "bg-secondary font-semibold text-white"
                              : "border border-[var(--line)] bg-white text-[var(--ink-2)] hover:border-secondary"
                          }`}
                        >
                          All pages
                        </button>
                      </div>
                    )}

                    <div className="space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-white px-3 py-2">
                        <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface-2)] p-0.5 text-xs">
                          <button
                            type="button"
                            onClick={() => setDiffSide("before")}
                            className={`max-w-[220px] truncate rounded-md px-3 py-1.5 font-semibold transition ${
                              diffSide === "before"
                                ? "bg-[var(--del-bg)] text-[var(--del)] shadow-sm ring-1 ring-[var(--del)]/35"
                                : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                            }`}
                            title={baseSideLabel}
                          >
                            {baseSideLabel}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDiffSide("after")}
                            className={`rounded-md px-3 py-1.5 font-semibold transition ${
                              diffSide === "after"
                                ? "bg-[var(--add-bg)] text-[var(--add)] shadow-sm ring-1 ring-[var(--add)]/35"
                                : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                            }`}
                          >
                            This version
                          </button>
                          <button
                            type="button"
                            onClick={() => setDiffSide("side-by-side")}
                            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-semibold transition ${
                              diffSide === "side-by-side"
                                ? "bg-white text-secondary shadow-sm ring-1 ring-secondary/30"
                                : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                            }`}
                          >
                            <span>Side-by-side</span>
                            <HelpTip
                              embedded
                              label="How side-by-side diff works"
                              title="Side-by-side comparison"
                              content="View the previous version (red markings) and this version (green markings) next to each other, each with independent playback, looping, and part mixing."
                            />
                          </button>
                        </div>
                        <span className="text-[11px] text-[var(--ink-3)]">
                          {diffSide === "before"
                            ? `Viewing ${viewMode === "compare" ? "compared" : "previous"} version (removed & edited markings in red)`
                            : diffSide === "side-by-side"
                              ? "Comparing previous (red) and this version (green) side-by-side"
                              : "Viewing this version (added & edited markings in green)"}
                        </span>
                      </div>
                      {diffSide === "side-by-side" ? (
                        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                          <div className="space-y-1.5">
                            <div className="text-xs font-semibold text-[var(--del)]">
                              {baseSideLabel}
                            </div>
                            <ScoreSheetViewer
                              projectId={projectId}
                              sha256={baseMusicXmlFile.sha256}
                              path={baseMusicXmlFile.path}
                              audioSettingsUrl={baseAudioSettingsUrl}
                              mscxUrl={baseMscxUrl}
                              highlightMeasures={changedMeasureSet}
                              highlightTone="removed"
                              diffChanges={diffData.score.changes}
                              diffSide="before"
                              peerMeasureCount={measureCounts.after}
                              onMeasuresLoaded={(count) =>
                                setMeasureCounts((prev) =>
                                  prev.before === count ? prev : { ...prev, before: count },
                                )
                              }
                              fromMeasure={
                                activeRange?.from !== null && activeRange?.from !== undefined
                                  ? Math.max(1, activeRange.from - 1)
                                  : undefined
                              }
                              toMeasure={
                                activeRange?.to !== null && activeRange?.to !== undefined
                                  ? activeRange.to + 1
                                  : undefined
                              }
                              compact
                              selectedMeasure={selectedMeasure}
                              onSelectMeasure={setSelectedMeasure}
                              threadCountsByMeasure={openThreadsByMeasure}
                              onOpenMeasureThread={handleOpenMeasureThread}
                            />
                          </div>
                          <div className="space-y-1.5">
                            <div className="text-xs font-semibold text-[var(--add)]">
                              This version
                            </div>
                            <ScoreSheetViewer
                              projectId={projectId}
                              sha256={musicXmlFile.sha256}
                              path={musicXmlFile.path}
                              audioSettingsUrl={audioSettingsUrl}
                              mscxUrl={mscxUrl}
                              highlightMeasures={changedMeasureSet}
                              highlightTone="added"
                              diffChanges={diffData.score.changes}
                              diffSide="after"
                              peerMeasureCount={measureCounts.before}
                              onMeasuresLoaded={(count) =>
                                setMeasureCounts((prev) =>
                                  prev.after === count ? prev : { ...prev, after: count },
                                )
                              }
                              fromMeasure={
                                activeRange?.from !== null && activeRange?.from !== undefined
                                  ? Math.max(1, activeRange.from - 1)
                                  : undefined
                              }
                              toMeasure={
                                activeRange?.to !== null && activeRange?.to !== undefined
                                  ? activeRange.to + 1
                                  : undefined
                              }
                              compact
                              selectedMeasure={selectedMeasure}
                              onSelectMeasure={setSelectedMeasure}
                              threadCountsByMeasure={openThreadsByMeasure}
                              onOpenMeasureThread={handleOpenMeasureThread}
                            />
                          </div>
                        </div>
                      ) : (
                        <ScoreSheetViewer
                          projectId={projectId}
                          sha256={
                            diffSide === "before"
                              ? baseMusicXmlFile.sha256
                              : musicXmlFile.sha256
                          }
                          path={
                            diffSide === "before"
                              ? baseMusicXmlFile.path
                              : musicXmlFile.path
                          }
                          audioSettingsUrl={
                            diffSide === "before"
                              ? baseAudioSettingsUrl
                              : audioSettingsUrl
                          }
                          mscxUrl={
                            diffSide === "before" ? baseMscxUrl : mscxUrl
                          }
                          highlightMeasures={changedMeasureSet}
                          highlightTone={diffSide === "before" ? "removed" : "added"}
                          diffChanges={diffData.score.changes}
                          diffSide={diffSide}
                          peerMeasureCount={
                            diffSide === "before"
                              ? measureCounts.after
                              : measureCounts.before
                          }
                          onMeasuresLoaded={(count) =>
                            setMeasureCounts((prev) =>
                              prev[diffSide] === count
                                ? prev
                                : { ...prev, [diffSide]: count },
                            )
                          }
                          fromMeasure={
                            activeRange?.from !== null && activeRange?.from !== undefined
                              ? Math.max(1, activeRange.from - 1)
                              : undefined
                          }
                          toMeasure={
                            activeRange?.to !== null && activeRange?.to !== undefined
                              ? activeRange.to + 1
                              : undefined
                          }
                          selectedMeasure={selectedMeasure}
                          onSelectMeasure={setSelectedMeasure}
                          threadCountsByMeasure={openThreadsByMeasure}
                          onOpenMeasureThread={handleOpenMeasureThread}
                        />
                      )}
                    </div>
                  </div>
                ) : changedRanges.length === 0 ? (
                  <div className="rounded-xl border border-[var(--line)] bg-white p-6 text-sm text-[var(--ink-2)]">
                    {diffData.score.basis === "unavailable"
                      ? "Bar-by-bar comparison isn't available for these two versions."
                      : countLayerDiffChanges(
                            diffData.score.audio,
                            diffData.score.metadata,
                          ) > 0
                        ? "No notation changes between these two versions — see playback, mixer, and layout changes below."
                        : "No notation changes between the compared version and this version."}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {changedRanges.map((group) => (
                      <div
                        key={group.id}
                        className="overflow-hidden rounded-xl border border-[var(--line)] bg-white"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--accent-soft)] px-4 py-2 text-xs font-semibold text-secondary">
                          <span>{group.label}</span>
                          <span className="text-[11px] font-normal text-[var(--ink-2)]">
                            {group.parts.join(", ")}
                          </span>
                        </div>
                        <div className="divide-y divide-[var(--line-2)]">
                          {group.changes.map((ch, idx) => (
                            <div key={idx} className="text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface-2)] px-4 py-1.5 text-[11px] text-[var(--ink-2)]">
                                <span>
                                  {ch.measure ? `Bar ${ch.measure} · ` : ""}
                                  {ch.partName ??
                                    (ch.staff && ch.staff > 0
                                      ? `Staff ${ch.staff}`
                                      : "All parts")}{" "}
                                  · <strong className="text-[var(--ink)]">{ch.kind}</strong>
                                </span>
                                {ch.beat && <span>beat {ch.beat}</span>}
                              </div>
                              {ch.before && (
                                <div className="flex gap-2 bg-[var(--del-bg)] px-4 py-1.5 font-mono text-[var(--del)]">
                                  <span className="font-bold">−</span>
                                  <span>{ch.before}</span>
                                </div>
                              )}
                              {ch.after && (
                                <div className="flex gap-2 bg-[var(--add-bg)] px-4 py-1.5 font-mono text-[var(--add)]">
                                  <span className="font-bold">+</span>
                                  <span>{ch.after}</span>
                                </div>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <ScoreLayerDiffSection
                  audio={diffData.score.audio}
                  metadata={diffData.score.metadata}
                />
              </div>
            )
          ) : musicXmlFile ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-[var(--ink-2)]">
                <span>Click any bar to seek playback · Right-click a bar or staff to comment.</span>
                {selectedMeasure && (
                  <button
                    type="button"
                    onClick={() => setSelectedMeasure(null)}
                    className="text-xs font-medium text-secondary hover:underline"
                  >
                    Selected: {selectedMeasure.part}, Bar {selectedMeasure.measure}{" "}
                    (clear)
                  </button>
                )}
              </div>
              <ScoreSheetViewer
                projectId={projectId}
                sha256={musicXmlFile.sha256}
                path={musicXmlFile.path}
                audioSettingsUrl={audioSettingsUrl}
                mscxUrl={mscxUrl}
                selectedMeasure={selectedMeasure}
                onSelectMeasure={setSelectedMeasure}
                threadCountsByMeasure={openThreadsByMeasure}
                onOpenMeasureThread={handleOpenMeasureThread}
              />
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--line)] bg-white p-8 text-center">
              <div className="eyebrow">Combined Score Ready</div>
              <h2 className="mt-2 text-xl font-semibold">
                MuseScore project file (
                {nativeFile?.format === "MSCX" ? ".mscx" : ".mscz"})
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-[var(--ink-2)]">
                This version was created by automatically combining two drafts.
                Download and open the combined score in MuseScore 4, then save a
                new version to update the browser sheet music preview.
              </p>
              {nativeFile && (
                <a
                  href={`/api/projects/${projectId}/blobs/${nativeFile.sha256}`}
                  download={nativeFile.path.split("/").pop() ?? "merged.mscz"}
                  className="mt-4 inline-flex rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90"
                >
                  Download {nativeFile.path}
                </a>
              )}
            </div>
          )}
        </div>

        <aside className="space-y-4">
          <div className="rounded-xl border border-[var(--line)] bg-white p-4">
            <dl className="grid grid-cols-[84px_1fr] items-center gap-x-3 gap-y-2.5 text-sm">
              <dt className="font-mono text-[11px] font-medium uppercase text-[var(--ink-3)]">
                Author
              </dt>
              <dd className="flex items-center gap-2">
                <span
                  className="inline-grid h-6 w-6 place-items-center rounded-full text-[10px] font-semibold text-white"
                  style={{ backgroundColor: av.bg }}
                >
                  {av.initials}
                </span>
                <span>{authorLabel}</span>
              </dd>

              <dt className="text-[11px] font-medium uppercase text-[var(--ink-3)]">
                Draft
              </dt>
              <dd>
                <span className="pill">
                  <span
                    className="inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: branchColor(branch) }}
                  />
                  {displayBranch(branch)}
                </span>
              </dd>

              <dt className="text-[11px] font-medium uppercase text-[var(--ink-3)]">
                Saved
              </dt>
              <dd className="text-xs text-[var(--ink-2)]">
                {fmtDay(commit.createdAt)}, {fmtTime(commit.createdAt)}
              </dd>

              <dt className="text-[11px] font-medium uppercase text-[var(--ink-3)]">
                Previous
              </dt>
              <dd className="flex flex-wrap gap-1.5">
                {commit.parents.length === 0 ? (
                  <span className="text-xs text-[var(--ink-2)]">
                    First version
                  </span>
                ) : (
                  commit.parents.map((p, idx) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => onOpenCommit(p)}
                      className="rounded border border-[var(--line)] bg-[var(--surface-2)] px-2 py-0.5 text-xs hover:border-primary hover:text-secondary"
                    >
                      {commit.parents.length > 1
                        ? idx === 0
                          ? "Base version"
                          : "Combined draft"
                        : "Open previous"}
                    </button>
                  ))
                )}
              </dd>
            </dl>

            {commit.aiSummary && (
              <div className="aibox mt-4">
                <div className="eyebrow mb-1">Summary of Changes</div>
                <p className="text-xs leading-relaxed">{commit.aiSummary}</p>
              </div>
            )}

            <details className="mt-4 border-t border-[var(--line-2)] pt-3 text-xs text-[var(--ink-3)]">
              <summary className="cursor-pointer select-none font-medium hover:text-[var(--ink)]">
                Technical details
              </summary>
              <div className="mt-2 space-y-1.5 font-mono text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span>Version ID: {commit.shortHash}</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(commit.hash);
                      onToast("Copied full version ID.");
                    }}
                    className="text-secondary hover:underline"
                  >
                    Copy full ID
                  </button>
                </div>
                {commit.parents.length > 0 && (
                  <div>
                    Parent IDs: {commit.parents.map((p) => p.slice(0, 7)).join(", ")}
                  </div>
                )}
              </div>
            </details>
          </div>

          <div className="rounded-xl border border-[var(--line)] bg-white">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
              <h2 className="text-sm font-semibold">Files in this Version</h2>
              <span className="font-mono text-xs text-[var(--ink-3)]">
                {commit.files.length}
              </span>
            </div>
            <ul className="divide-y divide-[var(--line-2)]">
              {commit.files.map((f) => (
                <li
                  key={f.path}
                  className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-[var(--ink)]">
                      {f.path}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--ink-3)]">
                      <span>{formatFileRole(f.role)}</span>
                      <span>·</span>
                      <span>{formatFileFormat(f.format)}</span>
                      <span>·</span>
                      <span>{fmtBytes(f.size)}</span>
                    </div>
                  </div>
                  <a
                    href={`/api/projects/${projectId}/blobs/${f.sha256}`}
                    download={f.path.split("/").pop() ?? "file"}
                    className="shrink-0 rounded border border-[var(--line)] px-2.5 py-1 font-mono text-[11px] hover:border-primary"
                  >
                    Download
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </aside>
      </div>

      <ThreadReviewDrawer
        open={threadsDrawerOpen}
        onClose={() => setThreadsDrawerOpen(false)}
        projectId={projectId}
        role={role}
        commitHash={commit.hash}
        targetMeasure={threadTarget}
        onClearTargetMeasure={() => setThreadTarget(null)}
        threads={threads}
        loading={threadsLoading}
        onThreadsUpdated={(next) => {
          setThreads(next.threads);
          setOpenThreadsByMeasure(next.openCountByMeasure);
        }}
        onToast={onToast}
      />
    </div>
  );
}
