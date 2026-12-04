"use client";

import { useEffect, useMemo, useState } from "react";
import {
  apiFetch,
  ApiClientError,
  type CommitDetail,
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
  fmtTime,
  hasRole,
} from "@/lib/ui/format";
import {
  formatDiffAsText,
  groupChangesByMeasureRange,
} from "@/lib/ui/diffRanges";
import ScoreSheetViewer from "./ScoreSheetViewer";

export default function ScoreView({
  projectId,
  commitHash,
  branch,
  role,
  onBack,
  onOpenCommit,
  onCreateBranchFrom,
  onToast,
}: {
  projectId: string;
  commitHash: string;
  branch: string;
  role: ProjectRole;
  onBack: () => void;
  onOpenCommit: (hash: string) => void;
  onCreateBranchFrom: (hash: string) => void;
  onToast: (msg: string) => void;
}) {
  const fetchKey = `${projectId}:${commitHash}`;
  const [loadedKey, setLoadedKey] = useState("");
  const [commit, setCommit] = useState<CommitDetail | null>(null);
  const [error, setError] = useState("");
  const [selectedMeasure, setSelectedMeasure] = useState<{
    part: string;
    measure: number;
  } | null>(null);
  const [viewMode, setViewMode] = useState<"score" | "diff">("score");
  const [diffLoadedKey, setDiffLoadedKey] = useState("");
  const [diffData, setDiffData] = useState<CommitDiffData | null>(null);
  const [parentCommit, setParentCommit] = useState<CommitDetail | null>(null);
  const [diffError, setDiffError] = useState("");
  const [diffDisplay, setDiffDisplay] = useState<"split" | "list" | "text">("split");
  const [diffSide, setDiffSide] = useState<"before" | "after">("after");
  const [showMeasureOps, setShowMeasureOps] = useState(false);
  const [focusedRangeId, setFocusedRangeId] = useState<string>("all");
  const loading = loadedKey !== fetchKey;
  const diffLoading = viewMode === "diff" && diffLoadedKey !== fetchKey;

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
          setViewMode("score");
          setDiffData(null);
          setParentCommit(null);
          setDiffError("");
          setDiffSide("after");
          setFocusedRangeId("all");
          setLoadedKey(fetchKey);
        }
      } catch (err) {
        if (active) {
          setCommit(null);
          setError(
            err instanceof ApiClientError
              ? err.message
              : "Could not load commit details.",
          );
          setLoadedKey(fetchKey);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId, commitHash, fetchKey]);

  const parentHash = commit?.parents[0] ?? null;

  useEffect(() => {
    if (viewMode !== "diff" || !parentHash || diffLoadedKey === fetchKey) return;
    let active = true;
    (async () => {
      try {
        const [dRes, pRes] = await Promise.all([
          apiFetch<CommitDiffData>(
            `/api/projects/${projectId}/commits/${commitHash}/diff`,
          ),
          apiFetch<{ commit: CommitDetail }>(
            `/api/projects/${projectId}/commits/${parentHash}`,
          ).catch(() => null),
        ]);
        if (!active) return;
        setDiffData(dRes);
        setParentCommit(pRes?.commit ?? null);
        setDiffError("");
        const nonMeasure = dRes.score.changes.filter(
          (c) => c.kind.toLowerCase() !== "measure",
        );
        const firstRanges = groupChangesByMeasureRange(
          nonMeasure.length > 0 ? nonMeasure : dRes.score.changes,
        ).filter((g) => g.from !== null);
        setFocusedRangeId(firstRanges[0]?.id ?? "all");
        setDiffLoadedKey(fetchKey);
      } catch (err) {
        if (!active) return;
        setDiffError(
          err instanceof ApiClientError
            ? err.message
            : "Could not load diff from parent commit.",
        );
        setDiffLoadedKey(fetchKey);
      }
    })();
    return () => {
      active = false;
    };
  }, [viewMode, parentHash, projectId, commitHash, fetchKey, diffLoadedKey]);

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
        fromLabel: `Previous (${parentHash?.slice(0, 7) ?? "parent"})`,
        toLabel: `Commit (${commit?.shortHash ?? commitHash.slice(0, 7)})`,
      }),
    [changedRanges, parentHash, commit?.shortHash, commitHash],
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
          {error || "Commit not found."}
        </div>
      </div>
    );
  }

  const authorLabel = commit.author?.username ?? "deleted";
  const av = avatarInfo(authorLabel);
  const musicXmlFile =
    commit.files.find(
      (f) => f.role === "primary" && (f.format === "MUSICXML" || f.format === "MXL"),
    ) ??
    commit.files.find((f) => f.format === "MUSICXML" || f.format === "MXL") ??
    null;
  const nativeFile =
    commit.files.find((f) => f.format === "MSCZ" || f.format === "MSCX") ?? null;
  const parentMusicXmlFile =
    parentCommit?.files.find(
      (f) => f.role === "primary" && (f.format === "MUSICXML" || f.format === "MXL"),
    ) ??
    parentCommit?.files.find((f) => f.format === "MUSICXML" || f.format === "MXL") ??
    null;
  const canVisualDiff = Boolean(parentMusicXmlFile && musicXmlFile);
  const activeRange =
    focusedRangeId === "all"
      ? null
      : measureRangesOnly.find((r) => r.id === focusedRangeId) ?? null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="eyebrow">Committed version · {commit.shortHash}</div>
          <h1 className="mt-1 text-2xl font-bold text-[var(--ink)] sm:text-3xl">
            {commit.message}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="rounded-md border border-[var(--line)] bg-white px-3 py-1.5 text-sm font-medium hover:border-primary"
          >
            ← History
          </button>
          {hasRole(role, "editor") && (
            <button
              type="button"
              onClick={() => onCreateBranchFrom(commit.hash)}
              className="rounded-md border border-[var(--line)] bg-white px-3 py-1.5 text-sm font-medium hover:border-primary"
            >
              + Branch from here
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-3">
          {parentHash && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-[var(--line)] bg-white p-1 text-xs font-medium">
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
                <button
                  type="button"
                  onClick={() => setViewMode("diff")}
                  className={`rounded-md px-3 py-1.5 transition ${
                    viewMode === "diff"
                      ? "bg-secondary font-semibold text-white"
                      : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                  }`}
                >
                  Diff from previous ({parentHash.slice(0, 7)})
                </button>
              </div>
              {viewMode === "diff" && diffData && (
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
                      Visual diff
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
                    Ranges ({changedRanges.length})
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
                    Text diff
                  </button>
                </div>
              )}
            </div>
          )}

          {viewMode === "diff" && parentHash ? (
            diffLoading ? (
              <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-[var(--line)] bg-white py-16 text-center">
                <span className="inline-block h-7 w-7 animate-spin rounded-full border-[3px] border-secondary border-t-transparent" />
                <div>
                  <div className="text-sm font-semibold text-[var(--ink)]">
                    Computing musical diff...
                  </div>
                  <div className="mt-0.5 font-mono text-xs text-[var(--ink-3)]">
                    Comparing score notation and metadata with musicdiff
                  </div>
                </div>
              </div>
            ) : diffError || !diffData ? (
              <div className="rounded-xl border border-[var(--del)]/30 bg-[var(--del-bg)] p-5 text-sm text-[var(--del)]">
                {diffError || "Could not load diff."}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--line)] bg-white px-4 py-2.5 text-xs">
                  <span className="font-semibold">
                    {visibleDiffChanges.length} musical change
                    {visibleDiffChanges.length === 1 ? "" : "s"}
                  </span>
                  <span className="rounded bg-[var(--surface-2)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-2)]">
                    basis: {diffData.score.basis}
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

                {diffDisplay === "text" ? (
                  <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-white">
                    <div className="flex items-center justify-between border-b border-[var(--line)] bg-[var(--surface-2)] px-4 py-2 font-mono text-xs">
                      <span className="font-semibold text-[var(--ink)]">
                        Unified Musical Diff · Plain Text
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(diffTextOutput);
                          onToast("Copied diff text.");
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
                ) : diffDisplay === "split" && canVisualDiff && parentMusicXmlFile && musicXmlFile ? (
                  <div className="space-y-3">
                    {measureRangesOnly.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--line)] bg-white px-4 py-2 text-xs">
                        <span className="mr-1 font-mono text-[11px] font-semibold uppercase text-[var(--ink-2)]">
                          Changed ranges:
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
                        <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface-2)] p-0.5 font-mono text-xs">
                          <button
                            type="button"
                            onClick={() => setDiffSide("before")}
                            className={`rounded-md px-3 py-1.5 font-semibold transition ${
                              diffSide === "before"
                                ? "bg-[var(--del-bg)] text-[var(--del)] shadow-sm ring-1 ring-[var(--del)]/35"
                                : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                            }`}
                          >
                            − Previous ({parentHash.slice(0, 7)})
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
                            + This commit ({commit.shortHash})
                          </button>
                        </div>
                        <span className="font-mono text-[11px] text-[var(--ink-3)]">
                          {diffSide === "before"
                            ? "Viewing previous version (changed measures highlighted in red)"
                            : "Viewing this commit (changed measures highlighted in green)"}
                        </span>
                      </div>
                      <ScoreSheetViewer
                        projectId={projectId}
                        sha256={
                          diffSide === "before"
                            ? parentMusicXmlFile.sha256
                            : musicXmlFile.sha256
                        }
                        path={
                          diffSide === "before"
                            ? parentMusicXmlFile.path
                            : musicXmlFile.path
                        }
                        highlightMeasures={changedMeasureSet}
                        highlightTone={diffSide === "before" ? "removed" : "added"}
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
                      />
                    </div>
                  </div>
                ) : changedRanges.length === 0 ? (
                  <div className="rounded-xl border border-[var(--line)] bg-white p-6 text-sm text-[var(--ink-2)]">
                    {diffData.score.basis === "unavailable"
                      ? "Structural musical diff is unavailable for this commit pair."
                      : "No structural musical changes between the previous commit and this commit."}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {changedRanges.map((group) => (
                      <div
                        key={group.id}
                        className="overflow-hidden rounded-xl border border-[var(--line)] bg-white"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--accent-soft)] px-4 py-2 font-mono text-xs font-semibold text-secondary">
                          <span>@@ {group.label} @@</span>
                          <span className="text-[11px] font-normal text-[var(--ink-2)]">
                            {group.parts.join(", ")}
                          </span>
                        </div>
                        <div className="divide-y divide-[var(--line-2)]">
                          {group.changes.map((ch, idx) => (
                            <div key={idx} className="text-xs">
                              <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--surface-2)] px-4 py-1.5 font-mono text-[11px] text-[var(--ink-2)]">
                                <span>
                                  {ch.measure ? `m.${ch.measure} · ` : ""}
                                  {ch.partName ??
                                    (ch.staff && ch.staff > 0
                                      ? `Staff ${ch.staff}`
                                      : "All")}{" "}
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
              </div>
            )
          ) : musicXmlFile ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-[var(--ink-2)]">
                <span>Click any measure to inspect its coordinates.</span>
                {selectedMeasure && (
                  <button
                    type="button"
                    onClick={() => setSelectedMeasure(null)}
                    className="font-mono text-secondary hover:underline"
                  >
                    Selected: {selectedMeasure.part} m.{selectedMeasure.measure}{" "}
                    (clear)
                  </button>
                )}
              </div>
              <ScoreSheetViewer
                projectId={projectId}
                sha256={musicXmlFile.sha256}
                path={musicXmlFile.path}
                selectedMeasure={selectedMeasure}
                onSelectMeasure={setSelectedMeasure}
              />
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--line)] bg-white p-8 text-center">
              <div className="eyebrow">Engine Merge Snapshot</div>
              <h2 className="mt-2 text-xl font-semibold">
                MuseScore archive only (.mscz)
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-[var(--ink-2)]">
                This commit was produced by an automatic 3-way merge on the
                server. Open the merged <code>.mscz</code> in MuseScore 4 and
                push a commit to refresh the browser MusicXML preview.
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

              <dt className="font-mono text-[11px] font-medium uppercase text-[var(--ink-3)]">
                Branch
              </dt>
              <dd>
                <span className="pill">
                  <span
                    className="inline-block h-2 w-2 rounded-full"
                    style={{ backgroundColor: branchColor(branch) }}
                  />
                  {branch}
                </span>
              </dd>

              <dt className="font-mono text-[11px] font-medium uppercase text-[var(--ink-3)]">
                Commit
              </dt>
              <dd className="flex items-center gap-2">
                <span className="hash">{commit.shortHash}</span>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard?.writeText(commit.hash);
                    onToast("Copied full commit hash.");
                  }}
                  className="font-mono text-[11px] text-secondary hover:underline"
                >
                  Copy
                </button>
              </dd>

              <dt className="font-mono text-[11px] font-medium uppercase text-[var(--ink-3)]">
                Parents
              </dt>
              <dd className="flex flex-wrap gap-1.5">
                {commit.parents.length === 0 ? (
                  <span className="text-xs text-[var(--ink-2)]">
                    none (initial commit)
                  </span>
                ) : (
                  commit.parents.map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => onOpenCommit(p)}
                      className="rounded border border-[var(--line)] bg-[var(--surface-2)] px-2 py-0.5 font-mono text-xs hover:border-primary hover:text-secondary"
                    >
                      {p.slice(0, 7)}
                    </button>
                  ))
                )}
              </dd>

              <dt className="font-mono text-[11px] font-medium uppercase text-[var(--ink-3)]">
                When
              </dt>
              <dd className="text-xs text-[var(--ink-2)]">
                {fmtDay(commit.createdAt)}, {fmtTime(commit.createdAt)}
              </dd>
            </dl>

            {commit.aiSummary && (
              <div className="aibox mt-4">
                <div className="eyebrow mb-1">AI Commit Summary</div>
                <p className="text-xs leading-relaxed">{commit.aiSummary}</p>
              </div>
            )}
          </div>

          <div className="rounded-xl border border-[var(--line)] bg-white">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
              <h2 className="text-sm font-semibold">Snapshot Files</h2>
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
                    <div className="truncate font-mono font-medium text-[var(--ink)]">
                      {f.path}
                    </div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px] text-[var(--ink-3)]">
                      <span>{f.format}</span>
                      <span>·</span>
                      <span>{f.role}</span>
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
    </div>
  );
}
