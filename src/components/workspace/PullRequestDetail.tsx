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
import ScoreSheetViewer from "./ScoreSheetViewer";

type LayerBucket = { label: string; items: unknown[] };

function extractLayerBuckets(
  raw: Record<string, unknown> | null | undefined,
  fields: [string, string][],
): { total: number; buckets: LayerBucket[] } {
  if (!raw || raw.available === false) return { total: 0, buckets: [] };
  const buckets: LayerBucket[] = [];
  let count = 0;
  for (const [key, label] of fields) {
    const val = raw[key];
    if (Array.isArray(val) && val.length > 0) {
      buckets.push({ label, items: val });
      count += val.length;
    } else if (val && typeof val === "object" && !Array.isArray(val)) {
      const entries = Object.entries(val as Record<string, unknown>);
      if (entries.length > 0) {
        buckets.push({
          label,
          items: entries.map(([k, v]) =>
            v && typeof v === "object" && !Array.isArray(v)
              ? { key: k, ...(v as Record<string, unknown>) }
              : { key: k, value: v },
          ),
        });
        count += entries.length;
      }
    }
  }
  const total =
    typeof raw.total_changes === "number" ? raw.total_changes : count;
  return { total, buckets };
}

function fmtVal(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}

function LayerDiffCard({
  eyebrow,
  title,
  buckets,
  total,
}: {
  eyebrow: string;
  title: string;
  buckets: LayerBucket[];
  total: number;
}) {
  if (buckets.length === 0) return null;
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-white">
      <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--surface-2)] px-4 py-2.5">
        <div>
          <div className="eyebrow">{eyebrow}</div>
          <h3 className="text-sm font-bold text-[var(--ink)]">{title}</h3>
        </div>
        <span className="rounded bg-[var(--accent-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-secondary">
          {total} change{total === 1 ? "" : "s"}
        </span>
      </div>
      <div className="divide-y divide-[var(--line-2)]">
        {buckets.map((bucket) => (
          <div key={bucket.label}>
            <div className="bg-[var(--accent-soft)]/50 px-4 py-1.5 font-mono text-[11px] font-semibold text-secondary">
              {bucket.label} ({bucket.items.length})
            </div>
            <div className="divide-y divide-[var(--line-2)]">
              {bucket.items.map((item, idx) => {
                if (typeof item === "string") {
                  return (
                    <div
                      key={idx}
                      className="px-4 py-2 font-mono text-xs text-[var(--ink)]"
                    >
                      {item}
                    </div>
                  );
                }
                const obj = (item ?? {}) as Record<string, unknown>;
                const heading =
                  fmtVal(
                    obj.track ??
                      obj.part ??
                      obj.path ??
                      obj.field ??
                      obj.tag ??
                      obj.name ??
                      obj.key ??
                      obj.location ??
                      obj.type,
                  ) || `Change ${idx + 1}`;
                const before = fmtVal(obj.before ?? obj.old ?? obj.from ?? obj.left);
                const after = fmtVal(obj.after ?? obj.new ?? obj.to ?? obj.right);
                const desc = fmtVal(obj.description ?? obj.summary ?? obj.value);
                const hasPair = before !== "" || after !== "";
                return (
                  <div key={idx} className="text-xs">
                    <div className="flex items-center justify-between bg-[var(--surface-2)]/60 px-4 py-1.5 font-mono text-[11px] text-[var(--ink-2)]">
                      <span className="font-semibold text-[var(--ink)]">
                        {heading}
                      </span>
                      {desc && !hasPair && (
                        <span className="truncate text-[var(--ink-2)]">
                          {desc}
                        </span>
                      )}
                    </div>
                    {desc && hasPair && (
                      <div className="px-4 py-1 text-[11px] text-[var(--ink-2)]">
                        {desc}
                      </div>
                    )}
                    {before && (
                      <div className="flex gap-2 bg-[var(--del-bg)] px-4 py-1 font-mono text-[var(--del)]">
                        <span className="font-bold">−</span>
                        <span className="break-all">{before}</span>
                      </div>
                    )}
                    {after && (
                      <div className="flex gap-2 bg-[var(--add-bg)] px-4 py-1 font-mono text-[var(--add)]">
                        <span className="font-bold">+</span>
                        <span className="break-all">{after}</span>
                      </div>
                    )}
                    {!hasPair && !desc && (
                      <div className="px-4 py-1.5 font-mono text-[11px] text-[var(--ink-2)]">
                        {fmtVal(item)}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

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
  const fetchKey = `${projectId}:${pullNumber}`;
  const [loadedKey, setLoadedKey] = useState("");
  const [pr, setPr] = useState<PullRequest | null>(null);
  const [changes, setChanges] = useState<PullChangesResponse | null>(null);
  const [baseCommit, setBaseCommit] = useState<CommitDetail | null>(null);
  const [headCommit, setHeadCommit] = useState<CommitDetail | null>(null);
  const [targetCommit, setTargetCommit] = useState<CommitDetail | null>(null);
  const [error, setError] = useState("");
  const loading = loadedKey !== fetchKey;

  const [diffMode, setDiffMode] = useState<"list" | "split">("list");
  const [showMeasureOps, setShowMeasureOps] = useState(false);
  const [focusedMeasure, setFocusedMeasure] = useState<number | "all">("all");
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState("");
  const [manualMergeMsg, setManualMergeMsg] = useState("");
  const [mergeResult, setMergeResult] = useState<MergeResponse | null>(null);
  const [selectedConflictIdx, setSelectedConflictIdx] = useState(0);
  const [resolutions, setResolutions] = useState<
    Record<string, "ours" | "theirs" | "base">
  >({});
  const [updatingStatus, setUpdatingStatus] = useState(false);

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
        setFocusedMeasure("all");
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
              : "Could not load pull request.",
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
          ? "Conflicts resolved and pull request merged."
          : "Pull request merged cleanly.",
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
          "Automatic 3-way merge found conflicts. Choose which version to keep for each conflict below, then click Apply Resolutions & Merge.",
        );
      } else if (
        err instanceof ApiClientError &&
        err.code === "NEEDS_MANUAL_MERGE"
      ) {
        setManualMergeMsg(err.message);
      } else {
        setMergeError(
          err instanceof ApiClientError ? err.message : "Merge failed.",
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
          ? "Pull request closed."
          : "Pull request reopened.",
      );
      onMerged();
    } catch (err) {
      onToast(
        err instanceof ApiClientError
          ? err.message
          : "Could not update pull request.",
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

  const changedMeasures = useMemo(() => {
    const nums = new Set<number>();
    for (const ch of visibleChanges) {
      const parsed = ch.measure ? Number.parseInt(ch.measure, 10) : Number.NaN;
      if (Number.isFinite(parsed) && parsed > 0) nums.add(parsed);
    }
    return Array.from(nums).sort((a, b) => a - b);
  }, [visibleChanges]);

  const changedMeasureSet = useMemo(
    () => new Set(changedMeasures),
    [changedMeasures],
  );

  const groupedChanges = useMemo(() => {
    const groups = new Map<string, ScoreChange[]>();
    for (const ch of visibleChanges) {
      const mLabel = ch.measure ? `Measure ${ch.measure}` : "Score-level";
      const sLabel =
        ch.partName ?? (ch.staff && ch.staff > 0 ? `Staff ${ch.staff}` : "All");
      const key = `${mLabel} · ${sLabel}`;
      const arr = groups.get(key) ?? [];
      arr.push(ch);
      groups.set(key, arr);
    }
    return Array.from(groups.entries());
  }, [visibleChanges]);

  const conflicts: PullConflict[] = pr?.conflicts ?? [];
  const activeConflict = conflicts[selectedConflictIdx] ?? null;
  const conflictHighlightSet = useMemo(
    () =>
      activeConflict && activeConflict.measure !== null
        ? new Set([activeConflict.measure])
        : new Set<number>(),
    [activeConflict],
  );

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-[var(--line)] bg-white py-20 text-center">
        <span className="inline-block h-7 w-7 animate-spin rounded-full border-[3px] border-secondary border-t-transparent" />
        <div>
          <div className="text-sm font-semibold text-[var(--ink)]">
            Loading pull request &amp; computing musical diff...
          </div>
          <div className="mt-0.5 font-mono text-xs text-[var(--ink-3)]">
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
          ← Back to Pull Requests
        </button>
        <div className="rounded-xl border border-[var(--del)]/30 bg-[var(--del-bg)] p-5 text-sm text-[var(--del)]">
          {error || "Pull request not found."}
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
  const canSplitPreview = Boolean(baseXml && headXml);
  const activeDiffMeasure =
    focusedMeasure === "all" ? null : focusedMeasure;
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="mb-2 font-mono text-xs text-[var(--ink-2)] hover:text-secondary hover:underline"
          >
            ← All Pull Requests
          </button>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold text-[var(--ink)] sm:text-3xl">
              #{pr.number} {pr.title}
            </h1>
            <span
              className={`rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold uppercase ${
                pr.status === "open"
                  ? "bg-[var(--add-bg)] text-[var(--add)]"
                  : pr.status === "merged"
                    ? "bg-[var(--accent-soft)] text-secondary"
                    : "bg-[var(--surface-2)] text-[var(--ink-2)]"
              }`}
            >
              {pr.status}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-2)]">
            <span className="pill">
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: branchColor(pr.source ?? "deleted") }}
              />
              {pr.source ?? "deleted"}
            </span>
            <span>→</span>
            <span className="pill">
              <span
                className="inline-block h-2 w-2 rounded-full"
                style={{ backgroundColor: branchColor(pr.target ?? "deleted") }}
              />
              {pr.target ?? "deleted"}
            </span>
            <span>· Opened {fmtShortDate(pr.createdAt)}</span>
          </div>
          {pr.description && (
            <p className="mt-3 max-w-2xl text-sm text-[var(--ink-2)]">
              {pr.description}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pr.status !== "merged" && hasRole(role, "editor") && (
            <button
              type="button"
              onClick={handleToggleStatus}
              disabled={updatingStatus}
              className="rounded-md border border-[var(--line)] bg-white px-3 py-2 text-xs font-semibold hover:border-primary"
            >
              {pr.status === "open" ? "Close PR" : "Reopen PR"}
            </button>
          )}
          {pr.status === "open" && hasRole(role, "editor") && (
            <button
              type="button"
              onClick={() => handleMerge()}
              disabled={merging}
              className="rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90 disabled:opacity-60"
            >
              {merging ? "Merging..." : "Merge Pull Request"}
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
                Merge complete
              </h2>
              <p className="mt-1 text-sm text-[var(--ink-2)]">
                Created{" "}
                <span className="hash">{mergeResult.commit.shortHash}</span> (
                {mergeResult.fastForward ? "fast-forward" : "3-way merge"}).
              </p>
              <button
                type="button"
                onClick={() => onOpenCommit(mergeResult.commit.hash)}
                className="mt-3 rounded-md bg-secondary px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-secondary/90"
              >
                Open merged commit
              </button>
            </div>
          </div>
        </div>
      )}

      {pr.status === "merged" && !mergeResult && pr.mergeCommitHash && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--line)] bg-white px-5 py-4">
          <div className="text-sm">
            Merged into <strong>{pr.target}</strong> at commit{" "}
            <span className="hash">{pr.mergeCommitHash.slice(0, 7)}</span>.
          </div>
          <button
            type="button"
            onClick={() => onOpenCommit(pr.mergeCommitHash!)}
            className="rounded-md border border-[var(--line)] px-3 py-1.5 text-xs font-semibold hover:border-primary"
          >
            Inspect merge commit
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
          <div className="eyebrow">Manual Merge Required</div>
          <p className="mt-1 text-sm text-[var(--ink)]">{manualMergeMsg}</p>
          <p className="mt-1 text-xs text-[var(--ink-2)]">
            Automatic 3-way merging requires a native `.mscz` or `.mscx` file on
            base, source, and target commits. Resolve in MuseScore 4 and commit
            to {pr.source}.
          </p>
        </div>
      )}

      {conflicts.length > 0 && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="eyebrow">3-Way Merge Conflicts</div>
              <h2 className="text-xl font-bold text-[var(--ink)]">
                {conflicts.length} conflict{conflicts.length === 1 ? "" : "s"}{" "}
                detected
                {canEdit && (
                  <span className="ml-2 font-mono text-xs font-normal text-[var(--ink-2)]">
                    ({resolvedCount}/{conflicts.length} resolved)
                  </span>
                )}
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {hasPendingNotes && (
                <span className="font-mono text-xs text-[var(--brass)]">
                  Generating Claude AI conflict explanations...
                </span>
              )}
              {canEdit && (
                <>
                  <button
                    type="button"
                    onClick={() => setAllChoices("ours")}
                    disabled={merging}
                    className="rounded-md border border-[var(--line)] bg-white px-2.5 py-1.5 text-xs font-medium hover:border-primary disabled:opacity-50"
                  >
                    Keep all Ours
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllChoices("theirs")}
                    disabled={merging}
                    className="rounded-md border border-[var(--line)] bg-white px-2.5 py-1.5 text-xs font-medium hover:border-primary disabled:opacity-50"
                  >
                    Accept all Theirs
                  </button>
                  <button
                    type="button"
                    onClick={() => handleMerge(resolutions)}
                    disabled={!allResolved || merging}
                    className="rounded-md bg-secondary px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-secondary/90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {merging
                      ? "Applying & Merging..."
                      : `Apply Resolutions & Merge (${resolvedCount}/${conflicts.length})`}
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
            <aside className="overflow-hidden rounded-xl border border-[var(--line)] bg-white">
              <div className="border-b border-[var(--line)] px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-[var(--ink-2)]">
                Conflicts ({conflicts.length})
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
                        <div className="mt-0.5 font-mono text-[10px] text-[var(--ink-3)]">
                          {cf.layer}
                          {cf.measure !== null ? ` · m.${cf.measure}` : ""}
                          {cf.staff ? ` · ${cf.staff}` : ""}
                          {chosen ? ` · ${chosen}` : ""}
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
                      Conflict {selectedConflictIdx + 1} of {conflicts.length} ·{" "}
                      {activeConflict.layer}
                    </div>
                    <h3 className="mt-0.5 text-lg font-bold">
                      {activeConflict.location}
                    </h3>
                  </div>
                  {resolutions[activeConflict.key] ? (
                    <span className="rounded bg-[var(--add-bg)] px-2.5 py-1 font-mono text-[11px] font-semibold uppercase text-[var(--add)]">
                      ✓ {resolutions[activeConflict.key]}
                    </span>
                  ) : (
                    <span className="rounded bg-[var(--conf-bg)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--conf)]">
                      NEEDS DECISION
                    </span>
                  )}
                </div>

                <p className="text-sm text-[var(--ink-2)]">
                  {activeConflict.description}
                </p>

                {activeConflict.measure !== null && targetXml && headXml && (
                  <div className="space-y-2">
                    <div className="eyebrow">
                      Visual Measure Comparison · m.
                      {Math.max(1, activeConflict.measure - 1)}–
                      {activeConflict.measure + 1} (conflict in m.
                      {activeConflict.measure})
                    </div>
                    <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                      <div className="space-y-1.5">
                        <div className="rounded-md border border-[var(--del)]/30 bg-[var(--del-bg)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--del)]">
                          Ours ({pr.target ?? "target"})
                        </div>
                        <ScoreSheetViewer
                          projectId={projectId}
                          sha256={targetXml.sha256}
                          path={targetXml.path}
                          highlightMeasures={conflictHighlightSet}
                          highlightTone="conflict"
                          fromMeasure={Math.max(1, activeConflict.measure - 1)}
                          toMeasure={activeConflict.measure + 1}
                          compact
                        />
                      </div>
                      <div className="space-y-1.5">
                        <div className="rounded-md border border-[var(--add)]/30 bg-[var(--add-bg)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--add)]">
                          Theirs ({pr.source ?? "source"})
                        </div>
                        <ScoreSheetViewer
                          projectId={projectId}
                          sha256={headXml.sha256}
                          path={headXml.path}
                          highlightMeasures={conflictHighlightSet}
                          highlightTone="conflict"
                          fromMeasure={Math.max(1, activeConflict.measure - 1)}
                          toMeasure={activeConflict.measure + 1}
                          compact
                        />
                      </div>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  {(
                    [
                      {
                        choice: "base" as const,
                        label: "Base (ancestor)",
                        btnLabel: "Keep Base",
                        value: activeConflict.base,
                        border: "border-[var(--line)]",
                        bg: "bg-[var(--surface-2)]",
                        titleColor: "text-[var(--ink-3)]",
                      },
                      {
                        choice: "ours" as const,
                        label: `Ours (${pr.target ?? "target"})`,
                        btnLabel: "Keep Ours",
                        value: activeConflict.ours,
                        border: "border-[var(--del)]/30",
                        bg: "bg-[var(--del-bg)]/40",
                        titleColor: "text-[var(--del)]",
                      },
                      {
                        choice: "theirs" as const,
                        label: `Theirs (${pr.source ?? "source"})`,
                        btnLabel: "Accept Theirs",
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
                            className={`font-mono text-[11px] font-semibold uppercase ${opt.titleColor}`}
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
                            {selected ? `✓ Selected (${opt.choice})` : opt.btnLabel}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="aibox">
                  <div className="eyebrow mb-1">
                    AI Conflict Note · advisory only
                  </div>
                  <p className="text-xs leading-relaxed">
                    {activeConflict.note ??
                      "Waiting for Claude AI explanation..."}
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
              <div className="eyebrow">Semantic diff · musicdiff</div>
              <h2 className="text-xl font-bold text-[var(--ink)]">
                Score &amp; File Changes
              </h2>
            </div>

            {canSplitPreview && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setDiffMode("list")}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                    diffMode === "list"
                      ? "border-secondary bg-[var(--accent-soft)] text-secondary"
                      : "border-[var(--line)] bg-white"
                  }`}
                >
                  Changes list
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDiffMode("split");
                    if (focusedMeasure === "all" && changedMeasures.length > 0) {
                      setFocusedMeasure(changedMeasures[0]);
                    }
                  }}
                  className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                    diffMode === "split"
                      ? "border-secondary bg-[var(--accent-soft)] text-secondary"
                      : "border-[var(--line)] bg-white"
                  }`}
                >
                  Split score preview
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[var(--line)] bg-white px-4 py-3 text-xs">
            <span className="font-semibold">
              {visibleChanges.length} musical change
              {visibleChanges.length === 1 ? "" : "s"}
            </span>
            <span className="rounded bg-[var(--surface-2)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-2)]">
              basis: {changes.score.basis}
            </span>
            {(hiddenMeasureOps > 0 || showMeasureOps) && (
              <button
                type="button"
                onClick={() => setShowMeasureOps((s) => !s)}
                className="rounded border border-[var(--line)] bg-[var(--surface-2)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-2)] hover:border-secondary hover:text-secondary"
              >
                {showMeasureOps
                  ? "Hide measure-alignment ops"
                  : `+ ${hiddenMeasureOps} measure-alignment ops hidden`}
              </button>
            )}
            {changes.score.truncated && (
              <span className="rounded bg-[var(--conf-bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--conf)]">
                truncated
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

          {diffMode === "split" && baseXml && headXml ? (
            <div className="space-y-3">
              {changedMeasures.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--line)] bg-white px-4 py-2.5 text-xs">
                  <span className="mr-1 font-mono text-[11px] font-semibold uppercase text-[var(--ink-2)]">
                    Changed bars:
                  </span>
                  {changedMeasures.map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setFocusedMeasure(m)}
                      className={`rounded px-2 py-0.5 font-mono text-[11px] transition ${
                        focusedMeasure === m
                          ? "bg-secondary font-semibold text-white"
                          : "border border-[var(--line)] bg-[var(--surface-2)] text-[var(--ink)] hover:border-secondary"
                      }`}
                    >
                      m.{m}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => setFocusedMeasure("all")}
                    className={`ml-auto rounded px-2.5 py-0.5 font-mono text-[11px] transition ${
                      focusedMeasure === "all"
                        ? "bg-secondary font-semibold text-white"
                        : "border border-[var(--line)] bg-white text-[var(--ink-2)] hover:border-secondary"
                    }`}
                  >
                    Full score
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                <div className="space-y-2">
                  <div className="rounded-lg border border-[var(--del)]/30 bg-[var(--del-bg)] px-3 py-1.5 font-mono text-xs font-semibold text-[var(--del)]">
                    − Base ({changes.baseHash?.slice(0, 7)})
                  </div>
                  <ScoreSheetViewer
                    projectId={projectId}
                    sha256={baseXml.sha256}
                    path={baseXml.path}
                    highlightMeasures={changedMeasureSet}
                    highlightTone="removed"
                    fromMeasure={
                      activeDiffMeasure !== null
                        ? Math.max(1, activeDiffMeasure - 1)
                        : undefined
                    }
                    toMeasure={
                      activeDiffMeasure !== null
                        ? activeDiffMeasure + 1
                        : undefined
                    }
                    compact
                  />
                </div>
                <div className="space-y-2">
                  <div className="rounded-lg border border-[var(--add)]/30 bg-[var(--add-bg)] px-3 py-1.5 font-mono text-xs font-semibold text-[var(--add)]">
                    + Source ({changes.headHash?.slice(0, 7)})
                  </div>
                  <ScoreSheetViewer
                    projectId={projectId}
                    sha256={headXml.sha256}
                    path={headXml.path}
                    highlightMeasures={changedMeasureSet}
                    highlightTone="added"
                    fromMeasure={
                      activeDiffMeasure !== null
                        ? Math.max(1, activeDiffMeasure - 1)
                        : undefined
                    }
                    toMeasure={
                      activeDiffMeasure !== null
                        ? activeDiffMeasure + 1
                        : undefined
                    }
                    compact
                  />
                </div>
              </div>
            </div>
          ) : groupedChanges.length === 0 ? (
            <div className="rounded-xl border border-[var(--line)] bg-white p-6 text-sm text-[var(--ink-2)]">
              {changes.score.basis === "unavailable"
                ? "Structural musical diff is unavailable for this pair (for example, missing MusicXML or unreachable diff engine)."
                : "No structural musical differences detected between base and source."}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_minmax(0,1fr)]">
              <aside className="rounded-xl border border-[var(--line)] bg-white lg:sticky lg:top-20 lg:self-start">
                <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-2.5 text-xs font-semibold">
                  <span>Changed Locations</span>
                  <span className="font-mono text-[var(--ink-3)]">
                    {groupedChanges.length}
                  </span>
                </div>
                <ul className="max-h-96 divide-y divide-[var(--line-2)] overflow-y-auto text-xs">
                  {groupedChanges.map(([label, items]) => {
                    const mNum = items[0]?.measure
                      ? Number.parseInt(items[0].measure, 10)
                      : Number.NaN;
                    const canJump = canSplitPreview && Number.isFinite(mNum) && mNum > 0;
                    return (
                      <li key={label} className="px-4 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="font-semibold text-[var(--ink)]">
                            {label}
                          </div>
                          {canJump && (
                            <button
                              type="button"
                              onClick={() => {
                                setFocusedMeasure(mNum);
                                setDiffMode("split");
                              }}
                              className="shrink-0 font-mono text-[10px] text-secondary hover:underline"
                            >
                              View →
                            </button>
                          )}
                        </div>
                        <div className="font-mono text-[10px] text-[var(--ink-3)]">
                          {items.length} change{items.length === 1 ? "" : "s"}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </aside>

              <div className="space-y-3">
                {groupedChanges.map(([label, items]) => (
                  <div
                    key={label}
                    className="overflow-hidden rounded-xl border border-[var(--line)] bg-white"
                  >
                    <div className="bg-[var(--accent-soft)] px-4 py-2 font-mono text-xs font-semibold text-secondary">
                      @@ {label} @@
                    </div>
                    <div className="divide-y divide-[var(--line-2)]">
                      {items.map((ch, idx) => (
                        <div key={idx} className="text-xs">
                          <div className="flex items-center justify-between bg-[var(--surface-2)] px-4 py-1.5 font-mono text-[11px] text-[var(--ink-2)]">
                            <span>{ch.kind}</span>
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

          {(() => {
            const audioDiff = extractLayerBuckets(changes.score.audio, [
              ["soundfont_changes", "Soundfonts & Presets"],
              ["mixer_changes", "Mixer Levels, Mute & FX"],
              ["track_changes", "Audio Tracks"],
              ["global_changes", "Global Audio / Master Bus"],
            ]);
            const metaDiff = extractLayerBuckets(changes.score.metadata, [
              ["metadata_changes", "Score Metadata (<metaTag>)"],
              ["part_changes", "Parts & Instruments"],
              ["style_changes", "Engraving Style (score_style.mss)"],
              ["automation_changes", "Playback Automation"],
            ]);
            if (audioDiff.buckets.length === 0 && metaDiff.buckets.length === 0) {
              return null;
            }
            return (
              <div className="space-y-3 pt-2">
                <div>
                  <div className="eyebrow">MuseScore Native Layers · .mscz / .mscx</div>
                  <h3 className="text-lg font-bold text-[var(--ink)]">
                    Audio, Soundfonts &amp; Metadata Changes
                  </h3>
                </div>
                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                  <LayerDiffCard
                    eyebrow="audiosettings.json"
                    title="Audio, Soundfonts & Mixer"
                    buckets={audioDiff.buckets}
                    total={audioDiff.total}
                  />
                  <LayerDiffCard
                    eyebrow="score metadata & style"
                    title="Metadata, Instruments & Engraving Style"
                    buckets={metaDiff.buckets}
                    total={metaDiff.total}
                  />
                </div>
              </div>
            );
          })()}
        </section>
      )}
    </div>
  );
}
