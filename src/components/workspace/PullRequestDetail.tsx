"use client";

import { useEffect, useMemo, useState } from "react";
import {
  apiFetch,
  ApiClientError,
  type CommitDetail,
  type MergeResponse,
  type ProjectRole,
  type PullChangesResponse,
  type PullConflict,
  type PullRequest,
  type ScoreChange,
} from "@/lib/ui/api";
import { branchColor, fmtShortDate, hasRole } from "@/lib/ui/format";
import {
  conflictMeasureRange,
  formatConflictsAsText,
  formatDiffAsText,
  groupChangesByMeasureRange,
} from "@/lib/ui/diffRanges";
import {
  displayBranch,
  formatBarRange,
  formatBasis,
  formatLayer,
  formatPullStatus,
} from "@/lib/ui/copy";
import EngravingLoader from "@/components/ui/EngravingLoader";
import { useFeedbackModal } from "@/components/ui/FeedbackModal";
import HelpTip from "@/components/ui/HelpTip";
import ScoreLayerDiffSection from "./ScoreLayerDiffSection";
import ScoreSheetViewer from "./ScoreSheetViewer";
import SemanticDiffSummary from "./SemanticDiffSummary";
import ThreadReviewDrawer from "./ThreadReviewDrawer";
import type {
  CommentThreadItem,
  ListThreadsResponse,
} from "@/lib/threads/schemas";

export default function PullRequestDetail({
  projectId,
  pullNumber,
  role,
  onBack,
  onOpenCommit,
  onMerged,
  onToast,
}: {
  projectId: string;
  pullNumber: number;
  role: ProjectRole;
  onBack: () => void;
  onOpenCommit: (hash: string) => void;
  onMerged: () => void;
  onToast: (msg: string) => void;
}) {
  const { openFeedback } = useFeedbackModal();
  const fetchKey = `${projectId}:${pullNumber}`;
  const [loadedKey, setLoadedKey] = useState("");
  const [pr, setPr] = useState<PullRequest | null>(null);
  const [changes, setChanges] = useState<PullChangesResponse | null>(null);
  const [baseCommit, setBaseCommit] = useState<CommitDetail | null>(null);
  const [headCommit, setHeadCommit] = useState<CommitDetail | null>(null);
  const [targetCommit, setTargetCommit] = useState<CommitDetail | null>(null);
  const [error, setError] = useState("");
  const loading = loadedKey !== fetchKey;

  const [diffMode, setDiffMode] = useState<"list" | "split" | "text">("list");
  const [diffSide, setDiffSide] = useState<"base" | "head">("head");
  const [measureCounts, setMeasureCounts] = useState<{
    base?: number;
    head?: number;
  }>({});
  const [conflictSide, setConflictSide] = useState<"ours" | "theirs">("ours");
  const [soloConflictStaff, setSoloConflictStaff] = useState(false);
  const [showMeasureOps, setShowMeasureOps] = useState(false);
  const [showConflictText, setShowConflictText] = useState(false);
  const [focusedRangeId, setFocusedRangeId] = useState<string>("all");
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState("");
  const [manualMergeMsg, setManualMergeMsg] = useState("");
  const [mergeResult, setMergeResult] = useState<MergeResponse | null>(null);
  const [selectedConflictIdx, setSelectedConflictIdx] = useState(0);
  const [resolutions, setResolutions] = useState<
    Record<string, "ours" | "theirs" | "base">
  >({});
  const [updatingStatus, setUpdatingStatus] = useState(false);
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
  const threadsLoading = threadsLoadedKey !== fetchKey;

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [prRes, chRes] = await Promise.all([
          apiFetch<{ pullRequest: PullRequest }>(
            `/api/projects/${projectId}/pulls/${pullNumber}`,
          ),
          apiFetch<PullChangesResponse>(
            `/api/projects/${projectId}/pulls/${pullNumber}/changes`,
          ),
        ]);
        if (!active) return;
        setPr(prRes.pullRequest);
        setChanges(chRes);
        setError("");
        setMergeResult(null);
        setMergeError("");
        setManualMergeMsg("");
        setResolutions({});
        setBaseCommit(null);
        setHeadCommit(null);
        setTargetCommit(null);
        setFocusedRangeId("all");
        setShowConflictText(false);
        setLoadedKey(fetchKey);

        const targetBranch = prRes.pullRequest.target;
        const [bRes, hRes, tList] = await Promise.all([
          chRes.baseHash
            ? apiFetch<{ commit: CommitDetail }>(
                `/api/projects/${projectId}/commits/${chRes.baseHash}`,
              ).catch(() => null)
            : Promise.resolve(null),
          chRes.headHash
            ? apiFetch<{ commit: CommitDetail }>(
                `/api/projects/${projectId}/commits/${chRes.headHash}`,
              ).catch(() => null)
            : Promise.resolve(null),
          targetBranch
            ? apiFetch<{ commits: { hash: string }[] }>(
                `/api/projects/${projectId}/branches/${encodeURIComponent(targetBranch)}/commits?limit=1`,
              ).catch(() => null)
            : Promise.resolve(null),
        ]);
        const targetHash = tList?.commits?.[0]?.hash ?? null;
        const tRes =
          targetHash && targetHash !== chRes.baseHash
            ? await apiFetch<{ commit: CommitDetail }>(
                `/api/projects/${projectId}/commits/${targetHash}`,
              ).catch(() => null)
            : bRes;
        if (active) {
          setBaseCommit(bRes?.commit ?? null);
          setHeadCommit(hRes?.commit ?? null);
          setTargetCommit(tRes?.commit ?? null);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : "Could not load merge proposal.",
          );
          setLoadedKey(fetchKey);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId, pullNumber, fetchKey]);

  // Poll for async Claude AI conflict notes while any conflict note is still null
  const hasPendingNotes = Boolean(
    pr?.status === "open" &&
      pr.conflicts?.length &&
      pr.conflicts.some((c) => c.note === null),
  );

  useEffect(() => {
    if (!hasPendingNotes) return;
    let polls = 0;
    const timer = setInterval(async () => {
      polls += 1;
      if (polls > 10) {
        clearInterval(timer);
        return;
      }
      try {
        const res = await apiFetch<{ pullRequest: PullRequest }>(
          `/api/projects/${projectId}/pulls/${pullNumber}`,
        );
        setPr(res.pullRequest);
        if (!res.pullRequest.conflicts?.some((c) => c.note === null)) {
          clearInterval(timer);
        }
      } catch {
        clearInterval(timer);
      }
    }, 2500);
    return () => clearInterval(timer);
  }, [hasPendingNotes, projectId, pullNumber]);

  async function handleMerge(
    chosen?: Record<string, "ours" | "theirs" | "base">,
  ) {
    if (merging) return;
    setMerging(true);
    setMergeError("");
    setManualMergeMsg("");
    try {
      const hasChoices = Boolean(chosen && Object.keys(chosen).length > 0);
      const res = await apiFetch<MergeResponse>(
        `/api/projects/${projectId}/pulls/${pullNumber}/merge`,
        hasChoices
          ? { method: "POST", body: JSON.stringify({ resolutions: chosen }) }
          : { method: "POST" },
      );
      setMergeResult(res);
      setPr(res.pullRequest);
      setResolutions({});
      onToast(
        hasChoices
          ? "Choices applied and drafts combined."
          : "Drafts combined cleanly.",
      );
      onMerged();
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "MERGE_CONFLICTS") {
        const refreshed = await apiFetch<{ pullRequest: PullRequest }>(
          `/api/projects/${projectId}/pulls/${pullNumber}`,
        ).catch(() => null);
        if (refreshed) setPr(refreshed.pullRequest);
        setSelectedConflictIdx(0);
        setMergeError(
          "Both drafts edited some of the same bars. Pick which version to keep for each overlap below, then click Combine with My Choices.",
        );
      } else if (
        err instanceof ApiClientError &&
        err.code === "NEEDS_MANUAL_MERGE"
      ) {
        setManualMergeMsg(err.message);
      } else {
        setMergeError(
          err instanceof ApiClientError ? err.message : "Could not combine drafts.",
        );
      }
    } finally {
      setMerging(false);
    }
  }

  async function handleToggleStatus() {
    if (!pr || updatingStatus) return;
    setUpdatingStatus(true);
    try {
      const nextStatus = pr.status === "open" ? "closed" : "open";
      const res = await apiFetch<{ pullRequest: PullRequest }>(
        `/api/projects/${projectId}/pulls/${pullNumber}`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      setPr(res.pullRequest);
      onToast(
        nextStatus === "closed"
          ? "Proposal closed."
          : "Proposal reopened.",
      );
      onMerged();
    } catch (err) {
      onToast(
        err instanceof ApiClientError
          ? err.message
          : "Could not update proposal.",
      );
    } finally {
      setUpdatingStatus(false);
    }
  }

  const { visibleChanges, hiddenMeasureOps } = useMemo(() => {
    const raw = changes?.score.changes ?? [];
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
      return { visibleChanges: nonMeasure, hiddenMeasureOps: measureCount };
    }
    return { visibleChanges: deduped, hiddenMeasureOps: 0 };
  }, [changes, showMeasureOps]);

  const changedRanges = useMemo(
    () => groupChangesByMeasureRange(visibleChanges),
    [visibleChanges],
  );

  const measureRangesOnly = useMemo(
    () => changedRanges.filter((g) => g.from !== null && g.to !== null),
    [changedRanges],
  );

  const changedMeasureSet = useMemo(() => {
    const nums = new Set<number>();
    for (const ch of visibleChanges) {
      const parsed = ch.measure ? Number.parseInt(ch.measure, 10) : Number.NaN;
      if (Number.isFinite(parsed) && parsed > 0) nums.add(parsed);
    }
    return nums;
  }, [visibleChanges]);

  const diffTextOutput = useMemo(
    () =>
      formatDiffAsText(changedRanges, {
        fromLabel: `Original (${displayBranch(pr?.target)})`,
        toLabel: `Proposed (${displayBranch(pr?.source)})`,
      }),
    [changedRanges, pr?.target, pr?.source],
  );

  const conflicts: PullConflict[] = useMemo(() => pr?.conflicts ?? [], [pr]);
  const activeConflict = conflicts[selectedConflictIdx] ?? null;
  const activeConflictRange = useMemo(
    () => conflictMeasureRange(conflicts, activeConflict?.measure ?? null),
    [conflicts, activeConflict],
  );
  const conflictsTextOutput = useMemo(
    () =>
      formatConflictsAsText(conflicts, {
        target: pr?.target ?? "target",
        source: pr?.source ?? "source",
      }),
    [conflicts, pr?.target, pr?.source],
  );

  // Load bar-pinned review threads for this pull request.
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<ListThreadsResponse>(
          `/api/projects/${projectId}/threads?pullNumber=${pullNumber}&status=all`,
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
  }, [projectId, pullNumber, fetchKey]);

  const openThreadTotal = useMemo(
    () => threads.filter((t) => t.status === "open").length,
    [threads],
  );

  const handleOpenMeasureThread = (info: { part: string; measure: number }) => {
    setThreadTarget({ measure: info.measure, staff: info.part });
    setThreadsDrawerOpen(true);
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-[var(--line)] bg-white py-20 text-center">
        <EngravingLoader />
        <div>
          <div className="text-sm font-semibold text-[var(--ink)]">
            Loading proposal &amp; comparing bars...
          </div>
          <div className="mt-0.5 text-xs text-[var(--ink-3)]">
            Large multi-part scores may take several seconds
          </div>
        </div>
      </div>
    );
  }

  if (error || !pr) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={onBack}
          className="rounded-md border border-[var(--line)] bg-white px-3 py-1.5 text-sm font-medium"
        >
          ← Back to Proposals
        </button>
        <div className="rounded-xl border border-[var(--del)]/30 bg-[var(--del-bg)] p-5 text-sm text-[var(--del)]">
          {error || "Proposal not found."}
        </div>
      </div>
    );
  }

  const baseXml = baseCommit?.files.find(
    (f) => f.format === "MUSICXML" || f.format === "MXL",
  );
  const headXml = headCommit?.files.find(
    (f) => f.format === "MUSICXML" || f.format === "MXL",
  );
  const targetXml = targetCommit?.files.find(
    (f) => f.format === "MUSICXML" || f.format === "MXL",
  );
  const findAudioUrl = (
    files?: Array<{ path: string; format: string; sha256: string }>,
  ) => {
    const f = files?.find(
      (file) =>
        file.path === "audiosettings.json" ||
        file.path.endsWith("/audiosettings.json"),
    );
    return f ? `/api/projects/${projectId}/blobs/${f.sha256}` : null;
  };
  const findMscxUrl = (
    files?: Array<{ path: string; format: string; sha256: string }>,
  ) => {
    const f = files?.find((file) => file.format === "MSCX");
    return f ? `/api/projects/${projectId}/blobs/${f.sha256}` : null;
  };
  const baseAudioUrl = findAudioUrl(baseCommit?.files);
  const headAudioUrl = findAudioUrl(headCommit?.files);
  const targetAudioUrl = findAudioUrl(targetCommit?.files);
  const baseMscxUrl = findMscxUrl(baseCommit?.files);
  const headMscxUrl = findMscxUrl(headCommit?.files);
  const targetMscxUrl = findMscxUrl(targetCommit?.files);
  const canSplitPreview = Boolean(baseXml && headXml);
  const activeRange =
    focusedRangeId === "all"
      ? null
      : measureRangesOnly.find((r) => r.id === focusedRangeId) ?? null;
  const resolvedCount = conflicts.filter((c) => Boolean(resolutions[c.key])).length;
  const allResolved = conflicts.length > 0 && resolvedCount === conflicts.length;
  const canEdit = pr.status === "open" && hasRole(role, "editor");

  function setChoice(key: string, choice: "ours" | "theirs" | "base") {
    setResolutions((prev) => ({ ...prev, [key]: choice }));
  }

  function setAllChoices(choice: "ours" | "theirs") {
    const next: Record<string, "ours" | "theirs" | "base"> = {};
    for (const c of conflicts) next[c.key] = choice;
    setResolutions(next);
  }

  const targetLabel = displayBranch(pr.target);
  const sourceLabel = displayBranch(pr.source);
  const choiceLabel = (choice: "ours" | "theirs" | "base") =>
    choice === "ours" ? targetLabel : choice === "theirs" ? sourceLabel : "Original";

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={onBack}
            className="mb-2 text-xs font-medium text-[var(--ink-2)] hover:text-secondary hover:underline"
          >
            ← All Proposals
          </button>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="break-words text-2xl font-bold text-[var(--ink)] sm:text-3xl">
              #{pr.number} {pr.title}
            </h1>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                pr.status === "open"
                  ? "bg-[var(--add-bg)] text-[var(--add)]"
                  : pr.status === "merged"
                    ? "bg-[var(--accent-soft)] text-secondary"
                    : "bg-[var(--surface-2)] text-[var(--ink-2)]"
              }`}
            >
              {formatPullStatus(pr.status)}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-2)]">
            <span className="pill">
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: branchColor(pr.source ?? "deleted") }}
              />
              {sourceLabel}
            </span>
            <span>→</span>
            <span className="pill">
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: branchColor(pr.target ?? "deleted") }}
              />
              {targetLabel}
            </span>
            <span>· Opened {fmtShortDate(pr.createdAt)}</span>
          </div>
          {pr.description && (
            <p className="mt-3 max-w-2xl text-sm text-[var(--ink-2)]">
              {pr.description}
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setThreadTarget(null);
              setThreadsDrawerOpen(true);
            }}
            aria-label={`Comments (${openThreadTotal} open)`}
            title={`Comments (${openThreadTotal} open)`}
            className="inline-flex items-center gap-1.5 rounded-md border border-[var(--line)] bg-white px-2.5 py-2 text-xs font-semibold text-secondary hover:border-secondary"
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
              label="How proposal review comments work"
              title="Proposal review comments"
              content="Right-click any bar or staff on the proposal's score diff or conflict preview—or click a numbered pin badge—to pin a comment thread, or click this button to browse all open and resolved notes."
            />
          </button>
          {pr.status !== "merged" && hasRole(role, "editor") && (
            <button
              type="button"
              onClick={handleToggleStatus}
              disabled={updatingStatus}
              className="rounded-md border border-[var(--line)] bg-white px-3 py-2 text-xs font-semibold hover:border-primary"
            >
              {pr.status === "open" ? "Close Proposal" : "Reopen Proposal"}
            </button>
          )}
          {pr.status === "open" && hasRole(role, "editor") && (
            <button
              type="button"
              onClick={() => handleMerge()}
              disabled={merging}
              className="rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90 disabled:opacity-60"
            >
              {merging ? "Combining..." : "Combine Drafts"}
            </button>
          )}
        </div>
      </div>

      {mergeResult && (
        <div className="rounded-xl border border-[var(--add)]/35 bg-white p-6">
          <div className="flex items-start gap-4">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[var(--add-bg)] text-lg font-bold text-[var(--add)]">
              ✓
            </div>
            <div>
              <h2 className="text-xl font-bold text-[var(--ink)]">
                Drafts combined
              </h2>
              <p className="mt-1 text-sm text-[var(--ink-2)]">
                {mergeResult.fastForward
                  ? `${targetLabel} was updated cleanly with the latest changes from ${sourceLabel}.`
                  : `Changes from both ${targetLabel} and ${sourceLabel} were combined into a new saved version.`}
              </p>
              <button
                type="button"
                onClick={() => onOpenCommit(mergeResult.commit.hash)}
                className="mt-3 rounded-md bg-secondary px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-secondary/90"
              >
                Open combined score
              </button>
            </div>
          </div>
        </div>
      )}

      {pr.status === "merged" && !mergeResult && pr.mergeCommitHash && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-white px-5 py-4">
          <div className="text-sm">
            Combined into <strong>{targetLabel}</strong>.
          </div>
          <button
            type="button"
            onClick={() => onOpenCommit(pr.mergeCommitHash!)}
            className="rounded-md border border-[var(--line)] px-3 py-1.5 text-xs font-semibold hover:border-primary"
          >
            Open combined score
          </button>
        </div>
      )}

      {mergeError && (
        <div className="rounded-xl border border-[var(--conf)]/40 bg-[var(--conf-bg)] p-4 text-sm text-[var(--conf)]">
          {mergeError}
        </div>
      )}

      {manualMergeMsg && (
        <div className="rounded-xl border border-[var(--conf)]/40 bg-[var(--conf-bg)] p-5">
          <div className="eyebrow">Combine in MuseScore</div>
          <p className="mt-1 text-sm text-[var(--ink)]">{manualMergeMsg}</p>
          <p className="mt-1 text-xs text-[var(--ink-2)]">
            Automatic combining requires an uncompressed MuseScore project file (<code>.mscx</code>)
            on the original version and both drafts. Open the score in
            MuseScore 4 (saved as an Uncompressed MuseScore folder), apply the edits you want, and
            save a new version to {sourceLabel}.
          </p>
        </div>
      )}

      {conflicts.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="eyebrow">Overlapping Edits</div>
              <h2 className="text-xl font-bold text-[var(--ink)]">
                {conflicts.length} overlapping edit
                {conflicts.length === 1 ? "" : "s"} to choose between
                {canEdit && (
                  <span className="ml-2 text-xs font-normal text-[var(--ink-2)]">
                    ({resolvedCount}/{conflicts.length} chosen)
                  </span>
                )}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {hasPendingNotes && (
                <span className="text-xs text-[var(--brass)]">
                  Writing plain-English explanations...
                </span>
              )}
              <button
                type="button"
                onClick={() => setShowConflictText((s) => !s)}
                className={`rounded-md border px-2.5 py-1.5 text-xs font-medium ${
                  showConflictText
                    ? "border-secondary bg-[var(--accent-soft)] text-secondary"
                    : "border-[var(--line)] bg-white hover:border-primary"
                }`}
              >
                {showConflictText ? "Hide text summary" : "Text summary"}
              </button>
              <button
                type="button"
                onClick={() =>
                  openFeedback({
                    kind: "MERGE_ISSUE",
                    projectId,
                    pullNumber,
                    measure:
                      activeConflict?.measure != null
                        ? String(activeConflict.measure)
                        : undefined,
                    staff: activeConflict?.staff ?? undefined,
                    context: activeConflict
                      ? {
                          conflictKey: activeConflict.key,
                          layer: activeConflict.layer,
                          location: activeConflict.location,
                        }
                      : undefined,
                  })
                }
                className="rounded-md border border-[var(--line)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--ink-2)] hover:border-secondary hover:text-secondary"
              >
                Report merge issue
              </button>
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={() => setAllChoices("ours")}
                    disabled={merging}
                    className="rounded-md border border-[var(--line)] bg-white px-2.5 py-1.5 text-xs font-medium hover:border-primary disabled:opacity-50"
                  >
                    Keep all from {targetLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllChoices("theirs")}
                    disabled={merging}
                    className="rounded-md border border-[var(--line)] bg-white px-2.5 py-1.5 text-xs font-medium hover:border-primary disabled:opacity-50"
                  >
                    Keep all from {sourceLabel}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMerge(resolutions)}
                    disabled={!allResolved || merging}
                    className="rounded-md bg-secondary px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-secondary/90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {merging
                      ? "Combining..."
                      : `Combine with My Choices (${resolvedCount}/${conflicts.length})`}
                  </button>
                </>
              )}
            </div>
          </div>

          {showConflictText && (
            <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-white">
              <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--surface-2)] px-4 py-2 text-xs">
                <span className="font-semibold text-[var(--ink)]">
                  Overlapping Edits · Plain Text Summary
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(conflictsTextOutput);
                    onToast("Copied overlap summary.");
                  }}
                  className="rounded border border-[var(--line)] bg-white px-2.5 py-0.5 text-[11px] hover:border-secondary"
                >
                  Copy
                </button>
              </div>
              <pre className="max-h-80 overflow-auto p-4 font-mono text-xs leading-relaxed text-[var(--ink)]">
                {conflictsTextOutput}
              </pre>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
            <aside className="overflow-hidden rounded-xl border border-[var(--line)] bg-white">
              <div className="border-b border-[var(--line)] px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-[var(--ink-2)]">
                Overlaps ({conflicts.length})
              </div>
              <div className="divide-y divide-[var(--line-2)]">
                {conflicts.map((cf, idx) => {
                  const chosen = resolutions[cf.key];
                  return (
                    <button
                      key={cf.key}
                      type="button"
                      onClick={() => setSelectedConflictIdx(idx)}
                      className={`flex w-full items-start gap-2 px-4 py-3 text-left text-xs transition ${
                        idx === selectedConflictIdx
                          ? "bg-[var(--accent-soft)] font-semibold text-secondary"
                          : "hover:bg-[var(--surface-2)]"
                      }`}
                    >
                      <span
                        className={`font-mono ${
                          chosen ? "text-[var(--add)]" : "text-[var(--conf)]"
                        }`}
                      >
                        {chosen ? "✓" : "!"}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate">{cf.location}</div>
                        <div className="mt-0.5 text-[11px] text-[var(--ink-3)]">
                          {formatLayer(cf.layer)}
                          {cf.measure !== null ? ` · Bar ${cf.measure}` : ""}
                          {cf.staff ? ` · Staff ${cf.staff}` : ""}
                          {chosen ? ` · ${choiceLabel(chosen)}` : ""}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </aside>

            {activeConflict && (
              <div className="space-y-4 rounded-xl border border-[var(--line)] bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line-2)] pb-3">
                  <div>
                    <div className="eyebrow">
                      Overlap {selectedConflictIdx + 1} of {conflicts.length} ·{" "}
                      {formatLayer(activeConflict.layer)}
                    </div>
                    <h3 className="mt-0.5 text-lg font-bold">
                      {activeConflict.location}
                    </h3>
                  </div>
                  {resolutions[activeConflict.key] ? (
                    <span className="rounded bg-[var(--add-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--add)]">
                      ✓ Keeping {choiceLabel(resolutions[activeConflict.key])}
                    </span>
                  ) : (
                    <span className="rounded bg-[var(--conf-bg)] px-2.5 py-1 text-[11px] font-semibold text-[var(--conf)]">
                      Needs your choice
                    </span>
                  )}
                </div>

                <p className="text-sm text-[var(--ink-2)]">
                  {activeConflict.description}
                </p>

                {activeConflictRange && targetXml && headXml && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="eyebrow">
                        Sheet Music Preview ·{" "}
                        {formatBarRange(
                          Math.max(1, activeConflictRange.from - 1),
                          activeConflictRange.to + 1,
                        )}{" "}
                        (overlap in{" "}
                        {formatBarRange(
                          activeConflictRange.from,
                          activeConflictRange.to,
                        )}
                        )
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {(() => {
                          const staffNum = activeConflict.staff
                            ? Number.parseInt(activeConflict.staff, 10)
                            : NaN;
                          if (!Number.isFinite(staffNum) || staffNum <= 0) return null;
                          return (
                            <button
                              type="button"
                              onClick={() => setSoloConflictStaff((v) => !v)}
                              aria-pressed={soloConflictStaff}
                              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                                soloConflictStaff
                                  ? "bg-[var(--conf)] text-white"
                                  : "border border-[var(--line)] bg-white text-[var(--ink-2)] hover:border-secondary"
                              }`}
                            >
                              <span>
                                {soloConflictStaff
                                  ? `Soloing Staff ${staffNum} ✓`
                                  : `Solo Staff ${staffNum}`}
                              </span>
                              <HelpTip
                                embedded
                                tone={soloConflictStaff ? "onDark" : "default"}
                                label="How Solo Staff works during conflict resolution"
                                title="Solo conflicting staff"
                                content="Isolates just the conflicting staff during audio playback (combined with bar looping) so you can audition both drafts side-by-side before choosing."
                              />
                            </button>
                          );
                        })()}
                        <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface-2)] p-0.5 text-xs">
                          <button
                            type="button"
                            onClick={() => setConflictSide("ours")}
                            className={`rounded-md px-3 py-1 font-semibold transition ${
                              conflictSide === "ours"
                                ? "bg-[var(--del-bg)] text-[var(--del)] shadow-sm ring-1 ring-[var(--del)]/35"
                                : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                            }`}
                          >
                            {targetLabel}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConflictSide("theirs")}
                            className={`rounded-md px-3 py-1 font-semibold transition ${
                              conflictSide === "theirs"
                                ? "bg-[var(--add-bg)] text-[var(--add)] shadow-sm ring-1 ring-[var(--add)]/35"
                                : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                            }`}
                          >
                            {sourceLabel}
                          </button>
                        </div>
                      </div>
                    </div>
                    <ScoreSheetViewer
                      projectId={projectId}
                      sha256={
                        conflictSide === "ours" ? targetXml.sha256 : headXml.sha256
                      }
                      path={
                        conflictSide === "ours" ? targetXml.path : headXml.path
                      }
                      audioSettingsUrl={
                        conflictSide === "ours" ? targetAudioUrl : headAudioUrl
                      }
                      mscxUrl={
                        conflictSide === "ours" ? targetMscxUrl : headMscxUrl
                      }
                      defaultSoloStaves={(() => {
                        if (!soloConflictStaff || !activeConflict.staff) return undefined;
                        const staffNum = Number.parseInt(activeConflict.staff, 10);
                        return Number.isFinite(staffNum) && staffNum > 0
                          ? [staffNum]
                          : undefined;
                      })()}
                      defaultLoopRange={{
                        from: activeConflictRange.from,
                        to: activeConflictRange.to,
                      }}
                      highlightMeasures={activeConflictRange.measures}
                      highlightTone="conflict"
                      fromMeasure={Math.max(1, activeConflictRange.from - 1)}
                      toMeasure={activeConflictRange.to + 1}
                      threadCountsByMeasure={openThreadsByMeasure}
                      onOpenMeasureThread={handleOpenMeasureThread}
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  {(
                    [
                      {
                        choice: "base" as const,
                        label: "Original (before both)",
                        btnLabel: "Keep Original",
                        value: activeConflict.base,
                        border: "border-[var(--line)]",
                        bg: "bg-[var(--surface-2)]",
                        titleColor: "text-[var(--ink-3)]",
                      },
                      {
                        choice: "ours" as const,
                        label: targetLabel,
                        btnLabel: `Keep ${targetLabel}`,
                        value: activeConflict.ours,
                        border: "border-[var(--del)]/30",
                        bg: "bg-[var(--del-bg)]/40",
                        titleColor: "text-[var(--del)]",
                      },
                      {
                        choice: "theirs" as const,
                        label: sourceLabel,
                        btnLabel: `Keep ${sourceLabel}`,
                        value: activeConflict.theirs,
                        border: "border-[var(--add)]/30",
                        bg: "bg-[var(--add-bg)]/40",
                        titleColor: "text-[var(--add)]",
                      },
                    ] as const
                  ).map((opt) => {
                    const selected =
                      resolutions[activeConflict.key] === opt.choice;
                    return (
                      <div
                        key={opt.choice}
                        className={`flex flex-col justify-between rounded-lg border p-3 transition ${
                          selected
                            ? "border-secondary bg-[var(--accent-soft)]/50 ring-2 ring-secondary/30"
                            : `${opt.border} ${opt.bg}`
                        }`}
                      >
                        <div>
                          <div
                            className={`text-[11px] font-semibold uppercase ${opt.titleColor}`}
                          >
                            {opt.label}
                          </div>
                          <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs text-[var(--ink)]">
                            {opt.value ?? "—"}
                          </pre>
                        </div>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() =>
                              setChoice(activeConflict.key, opt.choice)
                            }
                            className={`mt-3 w-full rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                              selected
                                ? "bg-secondary text-white"
                                : "border border-[var(--line)] bg-white text-[var(--ink)] hover:border-secondary hover:text-secondary"
                            }`}
                          >
                            {selected ? `✓ Selected` : opt.btnLabel}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="aibox">
                  <div className="eyebrow mb-1">
                    AI Explanation
                  </div>
                  <p className="text-xs leading-relaxed">
                    {activeConflict.note ??
                      "Writing a plain-English explanation of this overlap..."}
                  </p>
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {changes && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="eyebrow">Measure-by-measure comparison</div>
              <h2 className="text-xl font-bold text-[var(--ink)]">
                Score &amp; File Changes
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setDiffMode("list")}
                className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                  diffMode === "list"
                    ? "border-secondary bg-[var(--accent-soft)] text-secondary"
                    : "border-[var(--line)] bg-white"
                }`}
              >
                Changed bars
              </button>
              {canSplitPreview && (
                <button
                  type="button"
                  onClick={() => {
                    setDiffMode("split");
                    if (
                      focusedRangeId === "all" &&
                      measureRangesOnly.length > 0
                    ) {
                      setFocusedRangeId(measureRangesOnly[0].id);
                    }
                  }}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                    diffMode === "split"
                      ? "border-secondary bg-[var(--accent-soft)] text-secondary"
                      : "border-[var(--line)] bg-white"
                  }`}
                >
                  Sheet music view
                </button>
              )}
              <button
                type="button"
                onClick={() => setDiffMode("text")}
                className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                  diffMode === "text"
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
                    pullNumber,
                    measure:
                      activeRange?.from != null && activeRange?.to != null
                        ? activeRange.from === activeRange.to
                          ? String(activeRange.from)
                          : `${activeRange.from}-${activeRange.to}`
                        : undefined,
                    context: { diffMode, diffSide },
                  })
                }
                className="rounded-md border border-[var(--line)] bg-white px-2.5 py-1.5 text-xs font-medium text-[var(--ink-2)] hover:border-secondary hover:text-secondary"
              >
                Report diff issue
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--line)] bg-white px-4 py-3 text-xs">
            <span className="font-semibold">
              {visibleChanges.length} musical change
              {visibleChanges.length === 1 ? "" : "s"}
            </span>
            <span className="rounded bg-[var(--surface-2)] px-2 py-0.5 text-[11px] text-[var(--ink-2)]">
              {formatBasis(changes.score.basis)}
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
            {changes.score.truncated && (
              <span className="rounded bg-[var(--conf-bg)] px-2 py-0.5 text-[11px] text-[var(--conf)]">
                Showing first 500 changes
              </span>
            )}
            {changes.files.added.map((f) => (
              <span
                key={`a-${f}`}
                className="rounded bg-[var(--add-bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--add)]"
              >
                + {f}
              </span>
            ))}
            {changes.files.changed.map((f) => (
              <span
                key={`c-${f}`}
                className="rounded bg-[var(--brass-soft)] px-2 py-0.5 font-mono text-[11px] text-[var(--brass)]"
              >
                ~ {f}
              </span>
            ))}
            {changes.files.removed.map((f) => (
              <span
                key={`r-${f}`}
                className="rounded bg-[var(--del-bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--del)]"
              >
                − {f}
              </span>
            ))}
          </div>

          {visibleChanges.length > 0 && (
            <SemanticDiffSummary
              changes={visibleChanges}
              onJumpToMeasureRange={
                canSplitPreview
                  ? (from, to) => {
                      const match = measureRangesOnly.find(
                        (r) =>
                          r.from !== null &&
                          r.to !== null &&
                          r.from <= from &&
                          r.to >= to,
                      );
                      setFocusedRangeId(match?.id ?? "all");
                      setDiffMode("split");
                    }
                  : undefined
              }
            />
          )}

          {diffMode === "text" ? (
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
          ) : diffMode === "split" && baseXml && headXml ? (
            <div className="space-y-3">
              {measureRangesOnly.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--line)] bg-white px-4 py-2.5 text-xs">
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
                          : "border border-[var(--line)] bg-[var(--surface-2)] text-[var(--ink)] hover:border-secondary"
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
                    Full score
                  </button>
                </div>
              )}

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--line)] bg-white px-3 py-2">
                  <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface-2)] p-0.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setDiffSide("base")}
                      className={`rounded-md px-3 py-1.5 font-semibold transition ${
                        diffSide === "base"
                          ? "bg-[var(--del-bg)] text-[var(--del)] shadow-sm ring-1 ring-[var(--del)]/35"
                          : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                      }`}
                    >
                      Original ({targetLabel})
                    </button>
                    <button
                      type="button"
                      onClick={() => setDiffSide("head")}
                      className={`rounded-md px-3 py-1.5 font-semibold transition ${
                        diffSide === "head"
                          ? "bg-[var(--add-bg)] text-[var(--add)] shadow-sm ring-1 ring-[var(--add)]/35"
                          : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                      }`}
                    >
                      Proposed ({sourceLabel})
                    </button>
                  </div>
                  <span className="text-[11px] text-[var(--ink-3)]">
                    {diffSide === "base"
                      ? "Viewing original version (removed & edited markings in red)"
                      : `Viewing ${sourceLabel} (added & edited markings in green)`}
                  </span>
                </div>
                <ScoreSheetViewer
                  projectId={projectId}
                  sha256={diffSide === "base" ? baseXml.sha256 : headXml.sha256}
                  path={diffSide === "base" ? baseXml.path : headXml.path}
                  audioSettingsUrl={
                    diffSide === "base" ? baseAudioUrl : headAudioUrl
                  }
                  mscxUrl={diffSide === "base" ? baseMscxUrl : headMscxUrl}
                  highlightMeasures={changedMeasureSet}
                  highlightTone={diffSide === "base" ? "removed" : "added"}
                  diffChanges={changes.score.changes}
                  diffSide={diffSide === "base" ? "before" : "after"}
                  peerMeasureCount={
                    diffSide === "base" ? measureCounts.head : measureCounts.base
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
                  threadCountsByMeasure={openThreadsByMeasure}
                  onOpenMeasureThread={handleOpenMeasureThread}
                />
              </div>
            </div>
          ) : changedRanges.length === 0 ? (
            <div className="rounded-xl border border-[var(--line)] bg-white p-6 text-sm text-[var(--ink-2)]">
              {changes.score.basis === "unavailable"
                ? "Bar-by-bar comparison isn't available for these two drafts right now."
                : `No notation differences found between ${targetLabel} and ${sourceLabel}.`}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
              <aside className="rounded-xl border border-[var(--line)] bg-white lg:sticky lg:top-20 lg:self-start">
                <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-2.5 text-xs font-semibold">
                  <span>Changed Bars</span>
                  <span className="font-mono text-[var(--ink-3)]">
                    {changedRanges.length}
                  </span>
                </div>
                <ul className="max-h-96 divide-y divide-[var(--line-2)] overflow-y-auto text-xs">
                  {changedRanges.map((group) => {
                    const canJump = canSplitPreview && group.from !== null;
                    return (
                      <li key={group.id} className="px-4 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-semibold text-[var(--ink)]">
                            {group.label}
                          </div>
                          {canJump && (
                            <button
                              type="button"
                              onClick={() => {
                                setFocusedRangeId(group.id);
                                setDiffMode("split");
                              }}
                              className="shrink-0 font-mono text-[10px] text-secondary hover:underline"
                            >
                              View →
                            </button>
                          )}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[10px] text-[var(--ink-3)]">
                          {group.changes.length} change
                          {group.changes.length === 1 ? "" : "s"}
                          {group.parts.length > 0
                            ? ` · ${group.parts.slice(0, 2).join(", ")}${group.parts.length > 2 ? ` +${group.parts.length - 2}` : ""}`
                            : ""}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </aside>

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
            </div>
          )}

          <ScoreLayerDiffSection
            audio={changes.score.audio}
            metadata={changes.score.metadata}
          />

          {(changes.baseHash || changes.headHash) && (
            <details className="rounded-xl border border-[var(--line)] bg-white px-4 py-3 text-xs text-[var(--ink-3)]">
              <summary className="cursor-pointer select-none font-medium hover:text-[var(--ink)]">
                Technical details
              </summary>
              <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 font-mono text-[11px]">
                {changes.baseHash && (
                  <span>Base version ID: {changes.baseHash.slice(0, 7)}</span>
                )}
                {changes.headHash && (
                  <span>Proposed version ID: {changes.headHash.slice(0, 7)}</span>
                )}
                <span>Comparison mode: {changes.score.basis}</span>
              </div>
            </details>
          )}
        </section>
      )}

      <ThreadReviewDrawer
        open={threadsDrawerOpen}
        onClose={() => setThreadsDrawerOpen(false)}
        projectId={projectId}
        role={role}
        pullNumber={pr.number}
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
