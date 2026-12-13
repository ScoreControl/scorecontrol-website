"use client";

import { useEffect, useState, type FormEvent } from "react";
import { apiFetch, ApiClientError } from "@/lib/ui/api";
import { displayBranch } from "@/lib/ui/copy";
import { fmtShortDate } from "@/lib/ui/format";

export type ReviewLinkItem = {
  id: string;
  token: string;
  branchName: string | null;
  commitHash: string | null;
  baseCommitHash: string | null;
  label: string | null;
  expiresAt: string | null;
  createdAt: string;
  createdBy: { username: string; displayName: string | null } | null;
};

export default function ShareReviewLinkModal({
  projectId,
  branchName,
  commitHash,
  baseCommitHash,
  onClose,
  onToast,
}: {
  projectId: string;
  branchName: string;
  commitHash?: string | null;
  baseCommitHash?: string | null;
  onClose: () => void;
  onToast: (msg: string) => void;
}) {
  const [links, setLinks] = useState<ReviewLinkItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [label, setLabel] = useState("");
  const [pinCommit, setPinCommit] = useState(Boolean(commitHash));
  const [expiresInDays, setExpiresInDays] = useState<string>("14");
  const [creating, setCreating] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{ reviewLinks: ReviewLinkItem[] }>(
          `/api/projects/${projectId}/review-links`,
        );
        if (active) {
          setLinks(res.reviewLinks);
          setError("");
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : "Could not load review links.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId]);

  const buildUrl = (token: string) =>
    typeof window !== "undefined"
      ? `${window.location.origin}/review/${token}`
      : `/review/${token}`;

  const copyLink = async (item: ReviewLinkItem) => {
    const url = buildUrl(item.token);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(item.id);
      onToast("Review link copied to clipboard.");
      setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 2500);
    } catch {
      onToast("Copy failed — select and copy the link manually.");
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError("");
    try {
      const days =
        expiresInDays && expiresInDays !== "never"
          ? Number.parseInt(expiresInDays, 10)
          : undefined;
      const res = await apiFetch<{ reviewLink: ReviewLinkItem }>(
        `/api/projects/${projectId}/review-links`,
        {
          method: "POST",
          body: JSON.stringify({
            branchName,
            ...(pinCommit && commitHash ? { commitHash } : {}),
            ...(pinCommit && baseCommitHash ? { baseCommitHash } : {}),
            ...(label.trim() ? { label: label.trim() } : {}),
            ...(days ? { expiresInDays: days } : {}),
          }),
        },
      );
      setLinks((prev) => [res.reviewLink, ...prev]);
      setLabel("");
      await copyLink(res.reviewLink);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not create review link.",
      );
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (linkId: string) => {
    setRevokingId(linkId);
    try {
      await apiFetch(`/api/projects/${projectId}/review-links/${linkId}`, {
        method: "DELETE",
      });
      setLinks((prev) => prev.filter((l) => l.id !== linkId));
      onToast("Review link revoked.");
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not revoke review link.",
      );
    } finally {
      setRevokingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-review-title"
    >
      <div className="w-full max-w-xl rounded-2xl border border-[var(--line)] bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="eyebrow">No-Login Sharing</div>
            <h2
              id="share-review-title"
              className="mt-1 text-lg font-semibold text-[var(--ink)]"
            >
              Share a read-only review link
            </h2>
            <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
              Anyone with the link can view the engraved score, hear playback,
              and inspect bar-by-bar changes without signing in.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close share dialog"
            className="rounded-md px-2 py-1 text-sm text-[var(--ink-3)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleCreate} className="mt-5 space-y-3.5">
          <div>
            <label
              htmlFor="review-link-label"
              className="block text-xs font-medium text-[var(--ink)]"
            >
              Reviewer note <span className="text-[var(--ink-3)]">(optional)</span>
            </label>
            <input
              id="review-link-label"
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={160}
              placeholder="e.g. Check the new chorus voicings in bars 12–16"
              className="mt-1 w-full rounded-lg border border-[var(--line)] bg-white px-3 py-2 text-sm text-[var(--ink)] outline-none focus:border-primary"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs text-[var(--ink-2)]">
              <span>Target:</span>
              <span className="rounded-md border border-[var(--line)] bg-[var(--surface-2)] px-2 py-0.5 font-medium text-[var(--ink)]">
                {displayBranch(branchName)}
              </span>
              {commitHash && (
                <label className="ml-1 inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={pinCommit}
                    onChange={(e) => setPinCommit(e.target.checked)}
                    className="rounded border-[var(--line)]"
                  />
                  <span>Pin version {commitHash.slice(0, 7)}</span>
                </label>
              )}
            </div>

            <div className="flex items-center gap-2 text-xs">
              <label htmlFor="review-link-expiry" className="text-[var(--ink-2)]">
                Expires:
              </label>
              <select
                id="review-link-expiry"
                value={expiresInDays}
                onChange={(e) => setExpiresInDays(e.target.value)}
                className="rounded-md border border-[var(--line)] bg-white px-2 py-1 text-xs"
              >
                <option value="7">7 days</option>
                <option value="14">14 days</option>
                <option value="30">30 days</option>
                <option value="never">Never</option>
              </select>
            </div>
          </div>

          {error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {error}
            </p>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={creating}
              className="rounded-lg bg-secondary px-4 py-2 text-xs font-semibold text-white transition hover:bg-secondary/90 disabled:opacity-50"
            >
              {creating ? "Creating link…" : "Create & Copy Review Link"}
            </button>
          </div>
        </form>

        <div className="mt-6 border-t border-[var(--line)] pt-4">
          <div className="text-xs font-semibold text-[var(--ink)]">
            Active review links ({links.length})
          </div>
          {loading ? (
            <p className="mt-2 text-xs text-[var(--ink-3)]">Loading…</p>
          ) : links.length === 0 ? (
            <p className="mt-2 text-xs text-[var(--ink-3)]">
              No active review links yet. Create one above to share with your ensemble.
            </p>
          ) : (
            <ul className="mt-2.5 max-h-56 space-y-2 overflow-y-auto pr-1">
              {links.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[var(--line)] bg-[var(--surface-2)]/70 px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-medium text-[var(--ink)]">
                      {item.label ||
                        `${displayBranch(item.branchName ?? "main")}${
                          item.commitHash ? ` · ${item.commitHash.slice(0, 7)}` : " · latest"
                        }`}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-[var(--ink-3)]">
                      {buildUrl(item.token)}
                    </div>
                    <div className="mt-0.5 text-[11px] text-[var(--ink-3)]">
                      Created {fmtShortDate(item.createdAt)}
                      {item.expiresAt
                        ? ` · expires ${new Date(item.expiresAt).toLocaleDateString()}`
                        : " · no expiration"}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void copyLink(item)}
                      className="rounded-md border border-[var(--line)] bg-white px-2.5 py-1 text-xs font-medium text-secondary hover:border-primary"
                    >
                      {copiedId === item.id ? "Copied ✓" : "Copy"}
                    </button>
                    <button
                      type="button"
                      disabled={revokingId === item.id}
                      onClick={() => void handleRevoke(item.id)}
                      className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                    >
                      {revokingId === item.id ? "…" : "Revoke"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
