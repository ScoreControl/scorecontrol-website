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
  const [error, setError] = useState("");
  const loading = loadedKey !== fetchKey;

  const [diffMode, setDiffMode] = useState<"list" | "split">("list");
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState("");
  const [manualMergeMsg, setManualMergeMsg] = useState("");
  const [mergeResult, setMergeResult] = useState<MergeResponse | null>(null);
  const [selectedConflictIdx, setSelectedConflictIdx] = useState(0);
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
        setBaseCommit(null);
        setHeadCommit(null);
        setLoadedKey(fetchKey);

        if (chRes.baseHash && chRes.headHash) {
          const [bRes, hRes] = await Promise.all([
            apiFetch<{ commit: CommitDetail }>(
              `/api/projects/${projectId}/commits/${chRes.baseHash}`,
            ).catch(() => null),
            apiFetch<{ commit: CommitDetail }>(
              `/api/projects/${projectId}/commits/${chRes.headHash}`,
            ).catch(() => null),
          ]);
          if (active) {
            setBaseCommit(bRes?.commit ?? null);
            setHeadCommit(hRes?.commit ?? null);
          }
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

  async function handleMerge() {
    if (merging) return;
    setMerging(true);
    setMergeError("");
    setManualMergeMsg("");
    try {
      const res = await apiFetch<MergeResponse>(
        `/api/projects/${projectId}/pulls/${pullNumber}/merge`,
        { method: "POST" },
      );
      setMergeResult(res);
      setPr(res.pullRequest);
      onToast("Pull request merged cleanly.");
      onMerged();
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "MERGE_CONFLICTS") {
        const refreshed = await apiFetch<{ pullRequest: PullRequest }>(
          `/api/projects/${projectId}/pulls/${pullNumber}`,
        ).catch(() => null);
        if (refreshed) setPr(refreshed.pullRequest);
        setSelectedConflictIdx(0);
        setMergeError(
          "Automatic 3-way merge found conflicts. Review each conflict and Claude's AI notes below.",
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

  const groupedChanges = useMemo(() => {
    const list = changes?.score.changes ?? [];
    const groups = new Map<string, ScoreChange[]>();
    for (const ch of list) {
      const mLabel = ch.measure ? `Measure ${ch.measure}` : "Score-level";
      const sLabel =
        ch.partName ?? (ch.staff && ch.staff > 0 ? `Staff ${ch.staff}` : "All");
      const key = `${mLabel} · ${sLabel}`;
      const arr = groups.get(key) ?? [];
      arr.push(ch);
      groups.set(key, arr);
    }
    return Array.from(groups.entries());
  }, [changes]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-14 w-80 animate-pulse rounded-lg bg-white" />
        <div className="h-80 animate-pulse rounded-xl border border-[var(--line)] bg-white" />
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
  const canSplitPreview = Boolean(baseXml && headXml);

  const conflicts: PullConflict[] = pr.conflicts ?? [];
  const activeConflict = conflicts[selectedConflictIdx] ?? null;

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
              onClick={handleMerge}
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
            Automatic 3-way `.mscz` merging requires a native `.mscz` file on
            base, source, and target commits. Resolve in MuseScore 4 and commit
            to {pr.source}.
          </p>
        </div>
      )}

      {conflicts.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <div className="eyebrow">3-Way Merge Conflicts</div>
              <h2 className="text-xl font-bold text-[var(--ink)]">
                {conflicts.length} conflict{conflicts.length === 1 ? "" : "s"}{" "}
                detected
              </h2>
            </div>
            {hasPendingNotes && (
              <span className="font-mono text-xs text-[var(--brass)]">
                Generating Claude AI conflict explanations...
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
            <aside className="overflow-hidden rounded-xl border border-[var(--line)] bg-white">
              <div className="border-b border-[var(--line)] px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-[var(--ink-2)]">
                Conflicts ({conflicts.length})
              </div>
              <div className="divide-y divide-[var(--line-2)]">
                {conflicts.map((cf, idx) => (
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
                    <span className="font-mono text-[var(--conf)]">!</span>
                    <div className="min-w-0">
                      <div className="truncate">{cf.location}</div>
                      <div className="mt-0.5 font-mono text-[10px] text-[var(--ink-3)]">
                        {cf.layer}
                        {cf.measure !== null ? ` · m.${cf.measure}` : ""}
                        {cf.staff ? ` · ${cf.staff}` : ""}
                      </div>
                    </div>
                  </button>
                ))}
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
                  <span className="rounded bg-[var(--conf-bg)] px-2.5 py-1 font-mono text-[11px] font-semibold text-[var(--conf)]">
                    NEEDS DECISION
                  </span>
                </div>

                <p className="text-sm text-[var(--ink-2)]">
                  {activeConflict.description}
                </p>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-2)] p-3">
                    <div className="font-mono text-[11px] font-semibold uppercase text-[var(--ink-3)]">
                      Base (ancestor)
                    </div>
                    <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs text-[var(--ink)]">
                      {activeConflict.base ?? "—"}
                    </pre>
                  </div>
                  <div className="rounded-lg border border-[var(--del)]/30 bg-[var(--del-bg)]/40 p-3">
                    <div className="font-mono text-[11px] font-semibold uppercase text-[var(--del)]">
                      Ours ({pr.target})
                    </div>
                    <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs text-[var(--ink)]">
                      {activeConflict.ours ?? "—"}
                    </pre>
                  </div>
                  <div className="rounded-lg border border-[var(--add)]/30 bg-[var(--add-bg)]/40 p-3">
                    <div className="font-mono text-[11px] font-semibold uppercase text-[var(--add)]">
                      Theirs ({pr.source})
                    </div>
                    <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs text-[var(--ink)]">
                      {activeConflict.theirs ?? "—"}
                    </pre>
                  </div>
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
                  onClick={() => setDiffMode("split")}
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
              {changes.score.changes.length} musical change
              {changes.score.changes.length === 1 ? "" : "s"}
            </span>
            <span className="rounded bg-[var(--surface-2)] px-2 py-0.5 font-mono text-[11px] text-[var(--ink-2)]">
              basis: {changes.score.basis}
            </span>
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
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
              <div className="space-y-2">
                <div className="rounded-lg border border-[var(--del)]/30 bg-[var(--del-bg)] px-3 py-1.5 font-mono text-xs font-semibold text-[var(--del)]">
                  − Base ({changes.baseHash?.slice(0, 7)})
                </div>
                <ScoreSheetViewer
                  projectId={projectId}
                  sha256={baseXml.sha256}
                  path={baseXml.path}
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
                />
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
                  {groupedChanges.map(([label, items]) => (
                    <li key={label} className="px-4 py-2">
                      <div className="font-semibold text-[var(--ink)]">
                        {label}
                      </div>
                      <div className="font-mono text-[10px] text-[var(--ink-3)]">
                        {items.length} change{items.length === 1 ? "" : "s"}
                      </div>
                    </li>
                  ))}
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
        </section>
      )}
    </div>
  );
}
