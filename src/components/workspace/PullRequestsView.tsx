"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  apiFetch,
  ApiClientError,
  type Branch,
  type ProjectRole,
  type PullRequest,
} from "@/lib/ui/api";
import { avatarInfo, branchColor, fmtShortDate, hasRole } from "@/lib/ui/format";
import { displayBranch, formatPullStatus } from "@/lib/ui/copy";

export default function PullRequestsView({
  projectId,
  branches,
  role,
  refreshKey,
  prefill,
  onClearPrefill,
  onOpenPull,
}: {
  projectId: string;
  branches: Branch[];
  role: ProjectRole;
  refreshKey: number;
  prefill?: { source: string; target: string } | null;
  onClearPrefill: () => void;
  onOpenPull: (number: number) => void;
}) {
  const [statusFilter, setStatusFilter] = useState<
    "open" | "merged" | "closed" | "all"
  >("open");
  const fetchKey = `${projectId}:${statusFilter}:${refreshKey}`;
  const [loadedKey, setLoadedKey] = useState("");
  const [pulls, setPulls] = useState<PullRequest[]>([]);
  const [error, setError] = useState("");
  const loading = loadedKey !== fetchKey;

  const activeBranches = branches.filter((b) => !b.archived);
  const [modalOpen, setModalOpen] = useState(Boolean(prefill));
  const [source, setSource] = useState(
    prefill?.source ??
      activeBranches.find((b) => b.name !== "main")?.name ??
      "main",
  );
  const [target, setTarget] = useState(prefill?.target ?? "main");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{ pullRequests: PullRequest[] }>(
          `/api/projects/${projectId}/pulls?status=${statusFilter}`,
        );
        if (active) {
          setPulls(res.pullRequests);
          setError("");
          setLoadedKey(fetchKey);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : "Could not load merge proposals.",
          );
          setLoadedKey(fetchKey);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId, statusFilter, fetchKey]);

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (creating) return;
    setCreating(true);
    setCreateError("");
    try {
      const res = await apiFetch<{ pullRequest: PullRequest }>(
        `/api/projects/${projectId}/pulls`,
        {
          method: "POST",
          body: JSON.stringify({
            title: title.trim(),
            description: description.trim() || null,
            source,
            target,
          }),
        },
      );
      setModalOpen(false);
      onClearPrefill();
      onOpenPull(res.pullRequest.number);
    } catch (err) {
      setCreateError(
        err instanceof ApiClientError
          ? err.message
          : "Could not create merge proposal.",
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="eyebrow">Compare &amp; combine drafts</div>
          <h1 className="mt-1 text-3xl font-bold text-[var(--ink)]">
            Merge Proposals
          </h1>
        </div>
        {hasRole(role, "editor") && (
          <button
            type="button"
            disabled={activeBranches.length < 2}
            onClick={() => {
              setCreateError("");
              setModalOpen(true);
            }}
            className="rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90 disabled:opacity-50"
          >
            + New Proposal
          </button>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        {(["open", "merged", "closed", "all"] as const).map((st) => (
          <button
            key={st}
            type="button"
            onClick={() => setStatusFilter(st)}
            className={`rounded-full border px-3 py-1 font-mono text-xs capitalize transition ${
              statusFilter === st
                ? "border-secondary bg-[var(--accent-soft)] font-semibold text-secondary"
                : "border-[var(--line)] bg-white text-[var(--ink-2)] hover:border-primary"
            }`}
          >
            {formatPullStatus(st)}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2].map((i) => (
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
      ) : pulls.length === 0 ? (
        <div className="rounded-xl border border-[var(--line)] bg-white p-10 text-center">
          <p className="font-display text-lg font-semibold">
            No {statusFilter === "all" ? "" : formatPullStatus(statusFilter).toLowerCase()} proposals
          </p>
          <p className="mt-1 text-sm text-[var(--ink-2)]">
            Compare two drafts bar by bar and combine independent edits automatically.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--line-2)] overflow-hidden rounded-xl border border-[var(--line)] bg-white">
          {pulls.map((pr) => {
            const authorName = pr.author?.username ?? "Former member";
            const av = avatarInfo(authorName);
            const badgeStyle =
              pr.status === "open"
                ? "bg-[var(--add-bg)] text-[var(--add)]"
                : pr.status === "merged"
                  ? "bg-[var(--accent-soft)] text-secondary"
                  : "bg-[var(--surface-2)] text-[var(--ink-2)]";

            return (
              <li
                key={pr.number}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-[var(--surface-2)]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${badgeStyle}`}
                    >
                      {formatPullStatus(pr.status)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenPull(pr.number)}
                      className="text-left font-display text-base font-semibold text-[var(--ink)] hover:text-secondary hover:underline"
                    >
                      #{pr.number} {pr.title}
                    </button>
                    {pr.conflicts && pr.conflicts.length > 0 && (
                      <span className="rounded-full bg-[var(--conf-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--conf)]">
                        {pr.conflicts.length} overlapping edit
                        {pr.conflicts.length === 1 ? "" : "s"}
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-[var(--ink-2)]">
                    <span className="pill">
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{
                          backgroundColor: branchColor(pr.source ?? "deleted"),
                        }}
                      />
                      {displayBranch(pr.source)}
                    </span>
                    <span>→</span>
                    <span className="pill">
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{
                          backgroundColor: branchColor(pr.target ?? "deleted"),
                        }}
                      />
                      {displayBranch(pr.target)}
                    </span>
                    <span
                      className="inline-grid h-5 w-5 place-items-center rounded-full text-[9px] font-semibold text-white"
                      style={{ backgroundColor: av.bg }}
                    >
                      {av.initials}
                    </span>
                    <span>{authorName}</span>
                    <span>·</span>
                    <span>{fmtShortDate(pr.createdAt)}</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenPull(pr.number)}
                  className="shrink-0 rounded-md border border-[var(--line)] bg-white px-3 py-1.5 text-xs font-medium hover:border-primary"
                >
                  Review &amp; Combine
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-[#0a0e1c]/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-pr-title"
        >
          <div className="w-full max-w-lg rounded-xl border border-[var(--line)] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-4">
              <div>
                <div className="eyebrow">Compare drafts</div>
                <h2 id="new-pr-title" className="text-xl font-bold">
                  New Merge Proposal
                </h2>
              </div>
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  onClearPrefill();
                }}
                className="rounded-md border border-[var(--line)] px-2.5 py-1 text-xs text-[var(--ink-2)]"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-4 p-5">
              <div className="grid grid-cols-1 items-end gap-3 sm:grid-cols-[1fr_auto_1fr]">
                <div>
                  <label
                    htmlFor="pr-source"
                    className="mb-1 block text-xs font-semibold"
                  >
                    From draft (changes)
                  </label>
                  <select
                    id="pr-source"
                    value={source}
                    onChange={(e) => setSource(e.target.value)}
                    className="h-10 w-full rounded-md border border-[var(--line)] bg-white px-2.5 text-xs"
                  >
                    {activeBranches.map((b) => (
                      <option key={b.name} value={b.name}>
                        {displayBranch(b.name)}
                      </option>
                    ))}
                  </select>
                </div>
                <span className="pb-2 text-center font-mono text-xs text-[var(--ink-3)]">
                  →
                </span>
                <div>
                  <label
                    htmlFor="pr-target"
                    className="mb-1 block text-xs font-semibold"
                  >
                    Into draft
                  </label>
                  <select
                    id="pr-target"
                    value={target}
                    onChange={(e) => setTarget(e.target.value)}
                    className="h-10 w-full rounded-md border border-[var(--line)] bg-white px-2.5 text-xs"
                  >
                    {activeBranches.map((b) => (
                      <option key={b.name} value={b.name}>
                        {displayBranch(b.name)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="pr-title"
                  className="mb-1 block text-xs font-semibold"
                >
                  Title
                </label>
                <input
                  id="pr-title"
                  type="text"
                  required
                  maxLength={200}
                  placeholder="e.g. Re-voice alto in bridge"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  className="h-10 w-full rounded-md border border-[var(--line)] px-3 text-sm outline-none focus:border-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="pr-desc"
                  className="mb-1 block text-xs font-semibold"
                >
                  Description{" "}
                  <span className="font-normal text-[var(--ink-3)]">
                    (optional)
                  </span>
                </label>
                <textarea
                  id="pr-desc"
                  rows={3}
                  maxLength={5000}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-md border border-[var(--line)] px-3 py-2 text-sm outline-none focus:border-primary"
                />
              </div>

              {createError && (
                <p role="alert" className="text-sm text-[var(--del)]">
                  {createError}
                </p>
              )}

              <div className="flex justify-end gap-2 border-t border-[var(--line)] pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setModalOpen(false);
                    onClearPrefill();
                  }}
                  className="rounded-md border border-[var(--line)] px-4 py-2 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90 disabled:opacity-60"
                >
                  {creating ? "Creating..." : "Create Proposal"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
