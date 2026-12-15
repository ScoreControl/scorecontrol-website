"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";
import {
  apiFetch,
  ApiClientError,
  type ProjectRole,
} from "@/lib/ui/api";
import type { ListMembersResponse } from "@/lib/api/contract";
import { avatarInfo, fmtShortDate, hasRole } from "@/lib/ui/format";
import type {
  CommentThreadItem,
  ListThreadsResponse,
} from "@/lib/threads/schemas";
import HelpTip from "@/components/ui/HelpTip";

type MentionMember = {
  id: string;
  username: string;
  roleLabel: string;
};

function renderBodyWithMentions(body: string, mentions: string[]) {
  if (!mentions.length) return body;
  const mentionSet = new Set(mentions.map((m) => m.toLowerCase()));
  const parts = body.split(/(@[a-zA-Z0-9][a-zA-Z0-9_-]{0,38}\b)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("@") && mentionSet.has(part.slice(1).toLowerCase())) {
      return (
        <span
          key={idx}
          className="rounded bg-[var(--accent-soft)] px-1 py-0.5 font-semibold text-secondary"
        >
          {part}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function MentionTextarea({
  value,
  onChange,
  members,
  placeholder,
  rows = 3,
  disabled = false,
  ariaLabel,
  id,
}: {
  value: string;
  onChange: (next: string) => void;
  members: MentionMember[];
  placeholder: string;
  rows?: number;
  disabled?: boolean;
  ariaLabel: string;
  id?: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [mentionQuery, setMentionQuery] = useState<{
    start: number;
    end: number;
    query: string;
  } | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);

  const suggestions = useMemo(() => {
    if (!mentionQuery) return [];
    const q = mentionQuery.query.toLowerCase();
    return members
      .filter((m) => m.username.toLowerCase().includes(q))
      .slice(0, 6);
  }, [members, mentionQuery]);

  const updateMentionContext = (text: string, caret: number) => {
    const before = text.slice(0, caret);
    const match = /(?:^|[\s([{"'])@([a-zA-Z0-9_-]{0,39})$/.exec(before);
    if (!match) {
      setMentionQuery(null);
      return;
    }
    const q = match[1] ?? "";
    const start = caret - q.length - 1;
    setMentionQuery({ start, end: caret, query: q });
    setActiveIndex(0);
  };

  const applyMention = (username: string) => {
    if (!mentionQuery) return;
    const next = `${value.slice(0, mentionQuery.start)}@${username} ${value.slice(mentionQuery.end)}`;
    onChange(next);
    const nextCaret = mentionQuery.start + username.length + 2;
    setMentionQuery(null);
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(nextCaret, nextCaret);
      }
    });
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!mentionQuery || suggestions.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % suggestions.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + suggestions.length) % suggestions.length);
    } else if (e.key === "Enter" || e.key === "Tab") {
      e.preventDefault();
      const chosen = suggestions[activeIndex] ?? suggestions[0];
      if (chosen) applyMention(chosen.username);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setMentionQuery(null);
    }
  };

  return (
    <div className="relative">
      <textarea
        ref={textareaRef}
        id={id}
        rows={rows}
        value={value}
        disabled={disabled}
        aria-label={ariaLabel}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          updateMentionContext(e.target.value, e.target.selectionStart ?? e.target.value.length);
        }}
        onClick={(e) =>
          updateMentionContext(
            e.currentTarget.value,
            e.currentTarget.selectionStart ?? e.currentTarget.value.length,
          )
        }
        onKeyDown={handleKeyDown}
        onBlur={() => {
          // Delay briefly so suggestion click registers before closing
          setTimeout(() => setMentionQuery(null), 150);
        }}
        className="w-full rounded-lg border border-[var(--line)] bg-white px-3 py-2 text-xs text-[var(--ink)] placeholder:text-[var(--ink-3)] focus:border-secondary focus:outline-none disabled:opacity-60"
      />
      {mentionQuery && suggestions.length > 0 && (
        <ul
          role="listbox"
          aria-label="Mention a collaborator"
          className="absolute bottom-full left-0 z-20 mb-1 max-h-44 w-full overflow-y-auto rounded-lg border border-[var(--line)] bg-white py-1 shadow-lg"
        >
          {suggestions.map((m, idx) => (
            <li key={m.id} role="option" aria-selected={idx === activeIndex}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  applyMention(m.username);
                }}
                className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-xs transition ${
                  idx === activeIndex
                    ? "bg-[var(--accent-soft)] text-secondary"
                    : "text-[var(--ink)] hover:bg-[var(--surface-2)]"
                }`}
              >
                <span className="font-semibold">@{m.username}</span>
                <span className="text-[10px] text-[var(--ink-3)]">
                  {m.roleLabel}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function ThreadReviewDrawer({
  open,
  onClose,
  projectId,
  role,
  commitHash,
  pullNumber,
  targetMeasure,
  onClearTargetMeasure,
  threads,
  loading,
  onThreadsUpdated,
  onToast,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  role: ProjectRole;
  commitHash?: string;
  pullNumber?: number;
  targetMeasure?: { measure: number; staff?: string | null } | null;
  onClearTargetMeasure?: () => void;
  threads: CommentThreadItem[];
  loading: boolean;
  onThreadsUpdated: (next: ListThreadsResponse) => void;
  onToast: (msg: string) => void;
}) {
  const canWrite = hasRole(role, "editor");
  const [statusFilter, setStatusFilter] = useState<"open" | "resolved" | "all">("open");
  const [members, setMembers] = useState<MentionMember[]>([]);

  // New thread composer (automatically tracks clicked targetMeasure unless overridden by user input)
  const targetKey = targetMeasure
    ? `${targetMeasure.measure}:${targetMeasure.staff ?? ""}`
    : "default";
  const [composerTarget, setComposerTarget] = useState<{
    key: string;
    measure: number;
    staff: string;
  }>({
    key: targetKey,
    measure: targetMeasure?.measure ?? 1,
    staff: targetMeasure?.staff ?? "",
  });
  const newMeasure =
    composerTarget.key === targetKey
      ? composerTarget.measure
      : (targetMeasure?.measure ?? 1);
  const newStaff =
    composerTarget.key === targetKey
      ? composerTarget.staff
      : (targetMeasure?.staff ?? "");
  const setNewMeasure = (m: number) =>
    setComposerTarget({ key: targetKey, measure: m, staff: newStaff });
  const setNewStaff = (s: string) =>
    setComposerTarget({ key: targetKey, measure: newMeasure, staff: s });

  const [newBody, setNewBody] = useState("");
  const [creating, setCreating] = useState(false);

  // Per-thread reply drafts & busy flags
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [busyThreadId, setBusyThreadId] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<ListMembersResponse>(
          `/api/projects/${projectId}/members`,
        );
        if (!active) return;
        const list: MentionMember[] = [
          {
            id: res.owner.id,
            username: res.owner.username,
            roleLabel: "Owner",
          },
          ...res.members.map((m) => ({
            id: m.user.id,
            username: m.user.username,
            roleLabel: m.role,
          })),
        ];
        setMembers(list);
      } catch {
        // Non-blocking: @mention autocomplete simply stays empty if members call fails
      }
    })();
    return () => {
      active = false;
    };
  }, [open, projectId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const reloadThreads = async () => {
    const qs = new URLSearchParams({ status: "all" });
    if (commitHash) qs.set("commitHash", commitHash);
    if (pullNumber !== undefined) qs.set("pullNumber", String(pullNumber));
    const fresh = await apiFetch<ListThreadsResponse>(
      `/api/projects/${projectId}/threads?${qs.toString()}`,
    );
    onThreadsUpdated(fresh);
  };

  const openCount = useMemo(
    () => threads.filter((t) => t.status === "open").length,
    [threads],
  );
  const resolvedCount = useMemo(
    () => threads.filter((t) => t.status === "resolved").length,
    [threads],
  );

  const visibleThreads = useMemo(() => {
    return threads.filter((t) => {
      if (statusFilter !== "all" && t.status !== statusFilter) return false;
      if (targetMeasure && t.measure !== targetMeasure.measure) return false;
      return true;
    });
  }, [threads, statusFilter, targetMeasure]);

  if (!open) return null;

  async function handleCreateThread(e: FormEvent) {
    e.preventDefault();
    if (!canWrite || !newBody.trim()) return;
    setCreating(true);
    setError("");
    try {
      await apiFetch(`/api/projects/${projectId}/threads`, {
        method: "POST",
        body: JSON.stringify({
          ...(commitHash ? { commitHash } : {}),
          ...(pullNumber !== undefined ? { pullNumber } : {}),
          measure: Math.max(0, Math.floor(newMeasure || 1)),
          ...(newStaff.trim() ? { staff: newStaff.trim() } : {}),
          body: newBody.trim(),
        }),
      });
      setNewBody("");
      setStatusFilter("open");
      await reloadThreads();
      onToast(`Comment pinned to Bar ${Math.max(0, Math.floor(newMeasure || 1))}.`);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not post comment thread.",
      );
    } finally {
      setCreating(false);
    }
  }

  async function handleReply(threadId: string) {
    const body = (replyDrafts[threadId] ?? "").trim();
    if (!canWrite || !body) return;
    setBusyThreadId(threadId);
    setError("");
    try {
      await apiFetch(`/api/projects/${projectId}/threads/${threadId}`, {
        method: "POST",
        body: JSON.stringify({ body }),
      });
      setReplyDrafts((prev) => ({ ...prev, [threadId]: "" }));
      await reloadThreads();
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Could not post reply.",
      );
    } finally {
      setBusyThreadId(null);
    }
  }

  async function handleToggleStatus(thread: CommentThreadItem) {
    if (!canWrite) return;
    const nextStatus = thread.status === "open" ? "resolved" : "open";
    setBusyThreadId(thread.id);
    setError("");
    try {
      await apiFetch(`/api/projects/${projectId}/threads/${thread.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus }),
      });
      await reloadThreads();
      onToast(
        nextStatus === "resolved"
          ? `Resolved thread on Bar ${thread.measure}.`
          : `Reopened thread on Bar ${thread.measure}.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not update thread status.",
      );
    } finally {
      setBusyThreadId(null);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/35 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="thread-drawer-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-md flex-col border-l border-[var(--line)] bg-white shadow-2xl">
        {/* Drawer header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--line)] bg-[var(--surface-2)] px-5 py-4">
          <div>
            <div className="eyebrow">Bar-Pinned Review</div>
            <div className="mt-0.5 flex items-center gap-1.5">
              <h2
                id="thread-drawer-title"
                className="text-base font-semibold text-[var(--ink)]"
              >
                Review Threads
              </h2>
              <HelpTip
                label="How Review Threads and @mentions work"
                title="Bar-pinned threads & @mentions"
                content="Threads attach to a specific bar and optional part. Open threads display a numbered badge on the score. Type @ to autocomplete project members, and click Resolve once feedback is addressed."
              />
            </div>
            {targetMeasure && (
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="rounded-full bg-secondary px-2 py-0.5 font-mono text-[11px] font-semibold text-white">
                  Bar {targetMeasure.measure}
                  {targetMeasure.staff ? ` · ${targetMeasure.staff}` : ""}
                </span>
                {onClearTargetMeasure && (
                  <button
                    type="button"
                    onClick={onClearTargetMeasure}
                    className="text-[11px] font-medium text-secondary hover:underline"
                  >
                    Show all bars
                  </button>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close review threads"
            className="rounded-md border border-[var(--line)] bg-white px-2.5 py-1 text-xs font-medium text-[var(--ink-2)] hover:border-secondary hover:text-secondary"
          >
            ✕
          </button>
        </div>

        {/* Status filters */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--line-2)] px-5 py-2.5 text-xs">
          <div
            className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface-2)] p-0.5"
            role="tablist"
            aria-label="Filter threads by status"
          >
            {(
              [
                { id: "open", label: `Open (${openCount})` },
                { id: "resolved", label: `Resolved (${resolvedCount})` },
                { id: "all", label: `All (${threads.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={statusFilter === tab.id}
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                  statusFilter === tab.id
                    ? "bg-white text-secondary shadow-2xs"
                    : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-[11px] text-[var(--ink-3)]">
            Type <code>@</code> to mention
          </span>
        </div>

        {/* Scrollable body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {error && (
            <div className="rounded-lg border border-[var(--del)]/30 bg-[var(--del-bg)] px-3 py-2 text-xs text-[var(--del)]">
              {error}
            </div>
          )}

          {/* New thread composer */}
          {canWrite ? (
            <form
              onSubmit={handleCreateThread}
              className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/65 p-3.5"
            >
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="inline-flex items-center gap-1.5 font-medium text-[var(--ink-2)]">
                  <span>Bar</span>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={newMeasure}
                    onChange={(e) =>
                      setNewMeasure(Math.max(0, Number.parseInt(e.target.value, 10) || 0))
                    }
                    className="w-16 rounded border border-[var(--line)] bg-white px-2 py-1 font-mono text-xs text-[var(--ink)]"
                  />
                </label>
                <label className="inline-flex flex-1 items-center gap-1.5 font-medium text-[var(--ink-2)]">
                  <span>Part</span>
                  <input
                    type="text"
                    maxLength={120}
                    value={newStaff}
                    onChange={(e) => setNewStaff(e.target.value)}
                    placeholder="Optional (e.g. Soprano)"
                    className="min-w-0 flex-1 rounded border border-[var(--line)] bg-white px-2 py-1 text-xs text-[var(--ink)] placeholder:text-[var(--ink-3)]"
                  />
                </label>
              </div>
              <div className="mt-2.5">
                <MentionTextarea
                  id="new-thread-body"
                  value={newBody}
                  onChange={setNewBody}
                  members={members}
                  rows={3}
                  disabled={creating}
                  ariaLabel="New bar-pinned comment"
                  placeholder="Leave a note on this bar… use @username to mention a collaborator"
                />
              </div>
              <div className="mt-2 flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--ink-3)]">
                  Right-click any bar on the score to pin a thread.
                </span>
                <button
                  type="submit"
                  disabled={creating || !newBody.trim()}
                  className="rounded-md bg-secondary px-3 py-1.5 text-xs font-semibold text-white hover:bg-secondary/90 disabled:opacity-50"
                >
                  {creating ? "Posting…" : "Post Thread"}
                </button>
              </div>
            </form>
          ) : (
            <div className="rounded-lg border border-[var(--line)] bg-[var(--surface-2)] px-3.5 py-2.5 text-xs text-[var(--ink-2)]">
              You have read-only access on this project. Collaborators and
              owners can start threads, reply, and resolve notes.
            </div>
          )}

          {/* Thread list */}
          {loading ? (
            <div className="space-y-2.5">
              <div className="h-24 animate-pulse rounded-xl bg-[var(--surface-2)]" />
              <div className="h-24 animate-pulse rounded-xl bg-[var(--surface-2)]" />
            </div>
          ) : visibleThreads.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--line)] p-6 text-center text-xs text-[var(--ink-3)]">
              {targetMeasure
                ? `No ${statusFilter === "all" ? "" : `${statusFilter} `}threads on Bar ${targetMeasure.measure} yet.`
                : `No ${statusFilter === "all" ? "" : `${statusFilter} `}review threads yet.`}
            </div>
          ) : (
            <div className="space-y-3">
              {visibleThreads.map((thread) => {
                const isBusy = busyThreadId === thread.id;
                const draft = replyDrafts[thread.id] ?? "";
                return (
                  <article
                    key={thread.id}
                    className="overflow-hidden rounded-xl border border-[var(--line)] bg-white"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--line-2)] bg-[var(--surface-2)] px-3.5 py-2 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-secondary/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-secondary">
                          {thread.measure === 0 ? "Score" : `Bar ${thread.measure}`}
                        </span>
                        {thread.staff && (
                          <span className="font-medium text-[var(--ink)]">
                            {thread.staff}
                          </span>
                        )}
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            thread.status === "open"
                              ? "bg-[var(--add-bg)] text-[var(--add)]"
                              : "bg-[var(--surface)] text-[var(--ink-3)] ring-1 ring-[var(--line)]"
                          }`}
                        >
                          {thread.status === "open" ? "Open" : "Resolved"}
                        </span>
                      </div>
                      {canWrite && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleToggleStatus(thread)}
                          className="rounded border border-[var(--line)] bg-white px-2 py-0.5 text-[11px] font-medium text-secondary hover:border-secondary disabled:opacity-50"
                        >
                          {thread.status === "open" ? "Resolve" : "Reopen"}
                        </button>
                      )}
                    </div>

                    <div className="divide-y divide-[var(--line-2)]">
                      {thread.comments.map((c) => {
                        const handle = c.author?.username ?? "Former member";
                        const av = avatarInfo(handle);
                        return (
                          <div key={c.id} className="px-3.5 py-2.5 text-xs">
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span
                                  className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold text-white"
                                  style={{ backgroundColor: av.bg }}
                                >
                                  {av.initials}
                                </span>
                                <span className="font-semibold text-[var(--ink)]">
                                  @{handle}
                                </span>
                              </div>
                              <span className="text-[10px] text-[var(--ink-3)]">
                                {fmtShortDate(c.createdAt)}
                              </span>
                            </div>
                            <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-[var(--ink)]">
                              {renderBodyWithMentions(c.body, c.mentions)}
                            </p>
                          </div>
                        );
                      })}
                    </div>

                    {thread.status === "resolved" && thread.resolvedBy && (
                      <div className="border-t border-[var(--line-2)] bg-[var(--surface-2)]/50 px-3.5 py-1.5 text-[11px] text-[var(--ink-3)]">
                        Resolved by @{thread.resolvedBy.username}
                        {thread.resolvedAt ? ` · ${fmtShortDate(thread.resolvedAt)}` : ""}
                      </div>
                    )}

                    {canWrite && (
                      <div className="border-t border-[var(--line-2)] bg-[var(--surface-2)]/40 p-3">
                        <MentionTextarea
                          value={draft}
                          onChange={(next) =>
                            setReplyDrafts((prev) => ({
                              ...prev,
                              [thread.id]: next,
                            }))
                          }
                          members={members}
                          rows={2}
                          disabled={isBusy}
                          ariaLabel={`Reply to Bar ${thread.measure} thread`}
                          placeholder="Reply… (@username to mention)"
                        />
                        <div className="mt-1.5 flex justify-end">
                          <button
                            type="button"
                            disabled={isBusy || !draft.trim()}
                            onClick={() => handleReply(thread.id)}
                            className="rounded border border-secondary bg-white px-2.5 py-1 text-[11px] font-semibold text-secondary hover:bg-[var(--accent-soft)] disabled:opacity-50"
                          >
                            {isBusy ? "Sending…" : "Reply"}
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
