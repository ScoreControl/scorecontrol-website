"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  apiFetch,
  ApiClientError,
  type Member,
  type MemberRole,
  type ProjectRole,
} from "@/lib/ui/api";
import { avatarInfo, fmtShortDate, hasRole } from "@/lib/ui/format";
import { formatRole, roleDescription } from "@/lib/ui/copy";

export default function MembersView({
  projectId,
  role,
  currentUserId,
  onToast,
}: {
  projectId: string;
  role: ProjectRole;
  currentUserId: string;
  onToast: (msg: string) => void;
}) {
  const router = useRouter();
  const [loadedProjectId, setLoadedProjectId] = useState("");
  const [owner, setOwner] = useState<{ id: string; username: string } | null>(
    null,
  );
  const [members, setMembers] = useState<Member[]>([]);
  const [error, setError] = useState("");
  const loading = loadedProjectId !== projectId;

  const [newUsername, setNewUsername] = useState("");
  const [newRole, setNewRole] = useState<MemberRole>("editor");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState("");

  const isAdmin = hasRole(role, "admin");
  const isOwner = role === "owner";

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{
          owner: { id: string; username: string };
          members: Member[];
        }>(`/api/projects/${projectId}/members`);
        if (active) {
          setOwner(res.owner);
          setMembers(res.members);
          setError("");
          setLoadedProjectId(projectId);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : "Could not load members.",
          );
          setLoadedProjectId(projectId);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [projectId]);

  async function handleAdd(event: FormEvent) {
    event.preventDefault();
    if (adding) return;
    setAdding(true);
    setAddError("");
    try {
      const res = await apiFetch<{ member: Member }>(
        `/api/projects/${projectId}/members`,
        {
          method: "POST",
          body: JSON.stringify({
            username: newUsername.trim().toLowerCase(),
            role: newRole,
          }),
        },
      );
      setMembers((prev) => [...prev, res.member]);
      setNewUsername("");
      onToast(`Added @${res.member.user.username} as ${formatRole(res.member.role)}.`);
    } catch (err) {
      setAddError(
        err instanceof ApiClientError ? err.message : "Could not add member.",
      );
    } finally {
      setAdding(false);
    }
  }

  async function handleRoleChange(userId: string, nextRole: MemberRole) {
    try {
      const res = await apiFetch<{ member: Member }>(
        `/api/projects/${projectId}/members/${userId}`,
        {
          method: "PATCH",
          body: JSON.stringify({ role: nextRole }),
        },
      );
      setMembers((prev) =>
        prev.map((m) => (m.user.id === userId ? res.member : m)),
      );
      onToast(`Updated @${res.member.user.username} to ${formatRole(res.member.role)}.`);
    } catch (err) {
      onToast(
        err instanceof ApiClientError ? err.message : "Could not update role.",
      );
    }
  }

  async function handleRemove(userId: string, username: string) {
    try {
      await apiFetch(`/api/projects/${projectId}/members/${userId}`, {
        method: "DELETE",
      });
      if (userId === currentUserId) {
        router.push("/projects");
        router.refresh();
        return;
      }
      setMembers((prev) => prev.filter((m) => m.user.id !== userId));
      onToast(`Removed @${username} from project.`);
    } catch (err) {
      onToast(
        err instanceof ApiClientError
          ? err.message
          : "Could not remove member.",
      );
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <div className="eyebrow">Collaborators</div>
        <h1 className="mt-1 text-3xl font-bold text-[var(--ink)]">Members</h1>
      </div>

      {isAdmin && (
        <form
          onSubmit={handleAdd}
          className="rounded-xl border border-[var(--line)] bg-white p-5"
        >
          <h2 className="text-base font-semibold">Invite Collaborator</h2>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              required
              placeholder="Username (e.g. john-reyes)"
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              className="h-10 flex-1 rounded-md border border-[var(--line)] px-3 font-mono text-xs outline-none focus:border-primary"
            />
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as MemberRole)}
              className="h-10 rounded-md border border-[var(--line)] bg-white px-3 text-xs"
            >
              <option value="viewer">Viewer (Read-only)</option>
              <option value="editor">Collaborator (Can edit)</option>
              {isOwner && <option value="admin">Manager (Settings &amp; team)</option>}
            </select>
            <button
              type="submit"
              disabled={adding}
              className="h-10 rounded-md bg-secondary px-4 text-xs font-semibold text-white hover:bg-secondary/90 disabled:opacity-60"
            >
              {adding ? "Adding..." : "Add Member"}
            </button>
          </div>
          {addError && (
            <p className="mt-2 text-xs text-[var(--del)]">{addError}</p>
          )}
        </form>
      )}

      {loading ? (
        <div className="h-40 animate-pulse rounded-xl border border-[var(--line)] bg-white" />
      ) : error ? (
        <div className="rounded-xl border border-[var(--del)]/30 bg-[var(--del-bg)] p-5 text-sm text-[var(--del)]">
          {error}
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-[var(--line)] bg-white divide-y divide-[var(--line-2)]">
          {owner && (
            <div className="flex items-center justify-between px-4 py-3.5">
              <div className="flex items-center gap-3">
                <span
                  className="inline-grid h-7 w-7 place-items-center rounded-full text-xs font-semibold text-white"
                  style={{ backgroundColor: avatarInfo(owner.username).bg }}
                >
                  {avatarInfo(owner.username).initials}
                </span>
                <div>
                  <div className="font-mono text-sm font-semibold">
                    @{owner.username}
                  </div>
                  <div className="text-xs text-[var(--ink-3)]">
                    {roleDescription("owner")}
                  </div>
                </div>
              </div>
              <span className="rounded-full bg-[var(--accent-soft)] px-3 py-0.5 text-xs font-semibold text-secondary">
                {formatRole("owner")}
              </span>
            </div>
          )}

          {members.map((m) => {
            const av = avatarInfo(m.user.username);
            const isSelf = m.user.id === currentUserId;
            const canEdit =
              isOwner || (isAdmin && m.role !== "admin" && !isSelf);
            const canRemove = isSelf || canEdit;

            return (
              <div
                key={m.user.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5"
              >
                <div className="flex items-center gap-3">
                  <span
                    className="inline-grid h-7 w-7 place-items-center rounded-full text-xs font-semibold text-white"
                    style={{ backgroundColor: av.bg }}
                  >
                    {av.initials}
                  </span>
                  <div>
                    <div className="font-mono text-sm font-semibold">
                      @{m.user.username}
                      {isSelf && (
                        <span className="ml-2 text-xs font-normal text-[var(--ink-3)]">
                          (you)
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[var(--ink-3)]">
                      {roleDescription(m.role)} · Joined {fmtShortDate(m.createdAt)}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {canEdit ? (
                    <select
                      value={m.role}
                      onChange={(e) =>
                        handleRoleChange(m.user.id, e.target.value as MemberRole)
                      }
                      aria-label={`Permission for ${m.user.username}`}
                      className="h-8 rounded-md border border-[var(--line)] bg-white px-2 text-xs"
                    >
                      <option value="viewer">Viewer</option>
                      <option value="editor">Collaborator</option>
                      {isOwner && <option value="admin">Manager</option>}
                    </select>
                  ) : (
                    <span className="rounded-full border border-[var(--line)] px-3 py-0.5 text-xs text-[var(--ink-2)]">
                      {formatRole(m.role)}
                    </span>
                  )}

                  {canRemove && (
                    <button
                      type="button"
                      onClick={() => handleRemove(m.user.id, m.user.username)}
                      className="h-8 rounded-md border border-[var(--del)]/40 px-2.5 text-xs font-medium text-[var(--del)] hover:bg-[var(--del-bg)]"
                    >
                      {isSelf ? "Leave" : "Remove"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
