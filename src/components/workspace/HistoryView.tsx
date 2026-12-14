"use client";

import { useEffect, useState } from "react";
import {
  apiFetch,
  ApiClientError,
  type Branch,
  type CommitSummary,
  type ProjectRole,
} from "@/lib/ui/api";
import { avatarInfo, branchColor, fmtDay, fmtTime, hasRole } from "@/lib/ui/format";
import { displayBranch } from "@/lib/ui/copy";
import HelpTip from "@/components/ui/HelpTip";

export default function HistoryView({
  projectId,
  branch,
  branches,
  role,
  refreshKey,
  onSelectBranch,
  onOpenCommit,
  onStartPullRequest,
  onShareReviewLink,
  onBranchesChanged,
  onToast,
}: {
  projectId: string;
  branch: string;
  branches: Branch[];
  role: ProjectRole;
  refreshKey: number;
  onSelectBranch: (name: string) => void;
  onOpenCommit: (hash: string) => void;
  onStartPullRequest: (fromBranch: string, intoBranch: string) => void;
  onShareReviewLink?: () => void;
  onBranchesChanged: () => void;
  onToast: (msg: string) => void;
}) {
  const fetchKey = `${projectId}:${branch}:${refreshKey}`;
  const [loadedKey, setLoadedKey] = useState("");
  const [commits, setCommits] = useState<CommitSummary[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const loading = loadedKey !== fetchKey;

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{
          commits: CommitSummary[];
          nextCursor: string | null;
        }>(
          `/api/projects/${projectId}/branches/${encodeURIComponent(branch)}/commits?limit=30`,
        );
        if (active) {
          setCommits(res.commits);
          setNextCursor(res.nextCursor);
          setError("");
          setLoadedKey(fetchKey);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : "Could not load version history.",
          );
          setLoadedKey(fetchKey);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId, branch, fetchKey]);

  async function handleLoadMore() {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const res = await apiFetch<{
        commits: CommitSummary[];
        nextCursor: string | null;
      }>(
        `/api/projects/${projectId}/branches/${encodeURIComponent(branch)}/commits?limit=30&cursor=${encodeURIComponent(nextCursor)}`,
      );
      setCommits((prev) => [...prev, ...res.commits]);
      setNextCursor(res.nextCursor);
    } catch (err) {
      onToast(
        err instanceof ApiClientError ? err.message : "Could not load older versions.",
      );
    } finally {
      setLoadingMore(false);
    }
  }

  async function handleToggleArchive(b: Branch) {
    try {
      await apiFetch(
        `/api/projects/${projectId}/branches/${encodeURIComponent(b.name)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ archived: !b.archived }),
        },
      );
      onToast(
        b.archived
          ? `Restored draft "${displayBranch(b.name)}".`
          : `Archived draft "${displayBranch(b.name)}".`,
      );
      onBranchesChanged();
    } catch (err) {
      onToast(
        err instanceof ApiClientError
          ? err.message
          : "Could not update draft.",
      );
    }
  }

  const grouped: Array<{ day: string; items: CommitSummary[] }> = [];
  for (const c of commits) {
    const day = fmtDay(c.createdAt);
    const existing = grouped.find((g) => g.day === day);
    if (existing) existing.items.push(c);
    else grouped.push({ day, items: [c] });
  }

  const activeBranchObj = branches.find((b) => b.name === branch);
  const visibleBranches = showArchived
    ? branches
    : branches.filter((b) => !b.archived);
  const isAdmin = hasRole(role, "admin");
  const isEditor = hasRole(role, "editor");

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="eyebrow">
            Draft · {displayBranch(branch)} · {commits.length} version
            {commits.length === 1 ? "" : "s"}
          </div>
          <h1 className="mt-1 text-3xl font-bold text-[var(--ink)]">History</h1>
        </div>
        {(isEditor && onShareReviewLink) || activeBranchObj?.headHash ? (
          <div className="flex flex-wrap items-center gap-2">
            {isEditor && onShareReviewLink && (
              <div className="inline-flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={onShareReviewLink}
                  className="rounded-md border border-[var(--line)] bg-white px-4 py-2 text-sm font-semibold text-secondary hover:border-primary"
                >
                  Share Review Link
                </button>
                <HelpTip
                  label="How Share Review Link works"
                  title="No-login review links"
                  content="Creates a revocable, read-only link anyone can open to view the engraved score, hear playback, and inspect bar-by-bar changes without creating an account."
                />
              </div>
            )}
            {activeBranchObj?.headHash && (
              <button
                type="button"
                onClick={() => onOpenCommit(activeBranchObj.headHash!)}
                className="rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90"
              >
                Open latest on {displayBranch(branch)}
              </button>
            )}
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div>
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div
                  key={i}
                  className="h-20 animate-pulse rounded-xl border border-[var(--line)] bg-white"
                />
              ))}
            </div>
          ) : error ? (
            <div className="rounded-xl border border-[var(--del)]/30 bg-[var(--del-bg)] p-5 text-sm text-[var(--del)]">
              {error}
            </div>
          ) : commits.length === 0 ? (
            <div className="rounded-xl border border-[var(--line)] bg-white p-8 text-center">
              <p className="font-display text-lg font-semibold">
                No saved versions on {displayBranch(branch)} yet
              </p>
              <p className="mt-1 text-sm text-[var(--ink-2)]">
                Save a score from the MuseScore 4 plugin or click{" "}
                <strong>Upload Version</strong> above.
              </p>
            </div>
          ) : (
            <div className="space-y-5">
              {grouped.map((g) => (
                <div key={g.day}>
                  <div className="mb-2 font-mono text-[11px] font-medium uppercase tracking-wider text-[var(--ink-3)]">
                    {g.day}
                  </div>
                  <ul className="overflow-hidden rounded-xl border border-[var(--line)] bg-white divide-y divide-[var(--line-2)]">
                    {g.items.map((c) => {
                      const authorLabel = c.author?.username ?? "Former member";
                      const av = avatarInfo(authorLabel);
                      const isHead = activeBranchObj?.headHash === c.hash;
                      return (
                        <li
                          key={c.hash}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-[var(--surface-2)]"
                        >
                          <div className="flex min-w-0 flex-1 items-start gap-3">
                            <span
                              className="mt-1.5 h-3 w-3 shrink-0 rounded-full border-[3px] bg-white"
                              style={{ borderColor: branchColor(branch) }}
                            />
                            <div className="min-w-0">
                              <button
                                type="button"
                                onClick={() => onOpenCommit(c.hash)}
                                className="text-left font-display text-base font-semibold text-[var(--ink)] hover:text-secondary hover:underline"
                              >
                                {c.message}
                              </button>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-2)]">
                                <span
                                  className="inline-grid h-5 w-5 place-items-center rounded-full text-[9px] font-semibold text-white"
                                  style={{ backgroundColor: av.bg }}
                                >
                                  {av.initials}
                                </span>
                                <span>{authorLabel}</span>
                                {c.parents.length > 1 && (
                                  <span className="rounded bg-[var(--brass-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--brass)]">
                                    Combined
                                  </span>
                                )}
                                {isHead && (
                                  <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-secondary">
                                    Latest
                                  </span>
                                )}
                                <span>{fmtTime(c.createdAt)}</span>
                              </div>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => onOpenCommit(c.hash)}
                            className="shrink-0 rounded-md border border-[var(--line)] bg-white px-3 py-1.5 text-xs font-medium text-[var(--ink)] hover:border-primary"
                          >
                            Open score
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}

              {nextCursor && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    onClick={handleLoadMore}
                    disabled={loadingMore}
                    className="rounded-md border border-[var(--line)] bg-white px-4 py-2 text-xs font-semibold hover:border-primary disabled:opacity-50"
                  >
                    {loadingMore ? "Loading..." : "Load older versions"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <aside className="rounded-xl border border-[var(--line)] bg-white">
          <div className="flex items-center justify-between border-b border-[var(--line)] px-4 py-3">
            <h2 className="text-base font-semibold">Drafts</h2>
            {branches.some((b) => b.archived) && (
              <button
                type="button"
                onClick={() => setShowArchived((s) => !s)}
                className="text-xs font-medium text-[var(--ink-2)] hover:underline"
              >
                {showArchived ? "Hide archived" : "Show archived"}
              </button>
            )}
          </div>
          <div className="divide-y divide-[var(--line-2)]">
            {visibleBranches.map((b) => (
              <div
                key={b.name}
                className="flex items-start justify-between gap-2 px-4 py-3"
              >
                <div className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onSelectBranch(b.name)}
                    className="pill hover:border-primary"
                  >
                    <span
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: branchColor(b.name) }}
                    />
                    {displayBranch(b.name)}
                  </button>
                  <p className="mt-1.5 truncate text-xs text-[var(--ink-2)]">
                    {b.headMessage ?? "No versions yet"}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {b.name !== "main" && !b.archived && b.headHash && (
                    <button
                      type="button"
                      onClick={() => onStartPullRequest(b.name, "main")}
                      className="rounded border border-[var(--line)] px-2 py-1 text-[11px] font-medium hover:border-primary"
                    >
                      Propose combining
                    </button>
                  )}
                  {isAdmin && b.name !== "main" && (
                    <button
                      type="button"
                      onClick={() => handleToggleArchive(b)}
                      className="font-mono text-[10px] text-[var(--ink-3)] hover:text-[var(--ink)]"
                    >
                      {b.archived ? "Restore" : "Archive"}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </div>
  );
}
