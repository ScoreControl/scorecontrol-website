"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  apiFetch,
  ApiClientError,
  type Branch,
  type Project,
} from "@/lib/ui/api";
import { branchColor, fmtShortDate } from "@/lib/ui/format";
import type { NavUser } from "@/app/components/NavbarUserMenu";

type ProjectWithHead = Project & { head: Branch };

export default function ProjectsDashboard({ user }: { user: NavUser }) {
  const router = useRouter();
  const [projects, setProjects] = useState<ProjectWithHead[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");

  // Username claim banner state (for Google OAuth / pre-username accounts)
  const [username, setUsername] = useState("");
  const [claimingUsername, setClaimingUsername] = useState(false);
  const [usernameError, setUsernameError] = useState("");
  const [usernameClaimed, setUsernameClaimed] = useState(Boolean(user.username));

  // New project modal
  const [modalOpen, setModalOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [format, setFormat] = useState<"MUSICXML" | "MSCZ" | "MXL" | "MSCX">(
    "MUSICXML",
  );
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState("");

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiFetch<{ projects: ProjectWithHead[] }>("/api/projects");
        if (active) setProjects(res.projects);
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : "Could not load projects.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.slug.toLowerCase().includes(q) ||
        (p.description ?? "").toLowerCase().includes(q),
    );
  }, [projects, query]);

  async function handleClaimUsername(event: FormEvent) {
    event.preventDefault();
    if (claimingUsername) return;
    setClaimingUsername(true);
    setUsernameError("");
    try {
      await apiFetch("/api/auth/username", {
        method: "POST",
        body: JSON.stringify({ username: username.trim().toLowerCase() }),
      });
      setUsernameClaimed(true);
      router.refresh();
    } catch (err) {
      setUsernameError(
        err instanceof ApiClientError ? err.message : "Could not save username.",
      );
    } finally {
      setClaimingUsername(false);
    }
  }

  async function handleCreateProject(event: FormEvent) {
    event.preventDefault();
    if (creating) return;
    setCreating(true);
    setCreateError("");
    try {
      const payload: {
        name: string;
        format: "MUSICXML" | "MSCZ" | "MXL" | "MSCX";
        description?: string;
      } = {
        name: name.trim(),
        format,
      };
      if (description.trim()) payload.description = description.trim();

      const res = await apiFetch<{ project: Project; branch: Branch }>(
        "/api/projects",
        {
          method: "POST",
          body: JSON.stringify(payload),
        },
      );
      setModalOpen(false);
      router.push(`/projects/${res.project.id}`);
    } catch (err) {
      setCreateError(
        err instanceof ApiClientError
          ? err.message
          : "Could not create project.",
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl">
      {!usernameClaimed && (
        <form
          onSubmit={handleClaimUsername}
          className="aibox mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <div className="eyebrow">Finish account setup</div>
            <p className="mt-0.5 text-sm">
              Choose a unique username so collaborators can invite you to projects.
            </p>
            {usernameError && (
              <p className="mt-1 text-xs text-[var(--del)]">{usernameError}</p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              required
              placeholder="e.g. maya-okafor"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="h-9 rounded-md border border-[var(--line)] bg-white px-3 font-mono text-xs outline-none focus:border-primary"
            />
            <button
              type="submit"
              disabled={claimingUsername}
              className="h-9 rounded-md bg-secondary px-3 text-xs font-semibold text-white hover:bg-secondary/90 disabled:opacity-60"
            >
              {claimingUsername ? "Saving..." : "Claim"}
            </button>
          </div>
        </form>
      )}

      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="eyebrow">Workspace</div>
          <h1 className="mt-1 text-3xl font-bold text-[var(--ink)]">
            Projects
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter projects..."
            aria-label="Filter projects"
            className="h-9 w-56 rounded-md border border-[var(--line)] bg-white px-3 text-sm outline-none focus:border-primary"
          />
          <a
            href="https://raw.githubusercontent.com/ScoreControl/musescore-plugin/main/ScoreControlPlugin.qml"
            download="ScoreControlPlugin.qml"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-9 items-center gap-1.5 rounded-md border border-secondary/30 bg-[var(--accent-soft)] px-3 text-xs font-semibold text-secondary transition hover:border-secondary"
          >
            ↓ Download Plugin
          </a>
          <button
            type="button"
            onClick={() => {
              setCreateError("");
              setModalOpen(true);
            }}
            className="inline-flex h-9 items-center gap-1.5 rounded-md bg-secondary px-4 text-sm font-semibold text-white transition hover:bg-secondary/90"
          >
            + New Project
          </button>
        </div>
      </div>

      {loading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-40 animate-pulse rounded-xl border border-[var(--line)] bg-white p-5"
            />
          ))}
        </div>
      ) : error ? (
        <div className="rounded-xl border border-[var(--del)]/30 bg-[var(--del-bg)] p-5 text-sm text-[var(--del)]">
          {error}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-[var(--line)] bg-white p-10 text-center">
          <p className="font-display text-lg font-semibold text-[var(--ink)]">
            {projects.length === 0
              ? "No score projects yet"
              : "No projects match your filter"}
          </p>
          <p className="mt-1 text-sm text-[var(--ink-2)]">
            {projects.length === 0
              ? "Create a project to start tracking MusicXML and MuseScore revisions."
              : "Try clearing your search query."}
          </p>
          {projects.length === 0 && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="mt-4 inline-flex items-center rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90"
            >
              + Create your first project
            </button>
          )}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((project) => (
            <Link
              key={project.id}
              href={`/projects/${project.id}`}
              className="group flex flex-col justify-between rounded-xl border border-[var(--line)] bg-white p-5 transition hover:border-primary hover:shadow-md"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-lg font-semibold text-[var(--ink)] group-hover:text-secondary">
                    {project.name}
                  </h2>
                  <span className="rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-0.5 font-mono text-[11px] font-medium uppercase text-[var(--ink-2)]">
                    {project.role}
                  </span>
                </div>
                <div className="mt-1 font-mono text-xs text-[var(--ink-3)]">
                  {project.slug}
                </div>
                {project.description && (
                  <p className="mt-2.5 line-clamp-2 text-sm text-[var(--ink-2)]">
                    {project.description}
                  </p>
                )}
              </div>

              <div className="mt-4 border-t border-[var(--line-2)] pt-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="pill">
                    <span
                      className="inline-block h-2 w-2 rounded-full"
                      style={{ backgroundColor: branchColor(project.head.name) }}
                    />
                    {project.head.name}
                  </span>
                  <span className="font-mono text-[11px] text-[var(--ink-3)]">
                    {fmtShortDate(project.createdAt)}
                  </span>
                </div>
                <p className="mt-2 truncate text-xs text-[var(--ink-2)]">
                  {project.head.headMessage ?? "Empty branch — awaiting first commit"}
                </p>
              </div>
            </Link>
          ))}
        </div>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-[#0a0e1c]/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-project-title"
        >
          <div className="w-full max-w-lg rounded-xl border border-[var(--line)] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-4">
              <div>
                <div className="eyebrow">Repository</div>
                <h2 id="new-project-title" className="text-xl font-bold">
                  New Score Project
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-md border border-[var(--line)] px-2.5 py-1 text-xs text-[var(--ink-2)] hover:text-[var(--ink)]"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleCreateProject} className="space-y-4 p-5">
              <div>
                <label
                  htmlFor="proj-name"
                  className="mb-1.5 block text-xs font-semibold text-[var(--ink)]"
                >
                  Project Name
                </label>
                <input
                  id="proj-name"
                  type="text"
                  required
                  maxLength={100}
                  placeholder="e.g. Lantern Song (SAB)"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="h-10 w-full rounded-md border border-[var(--line)] px-3 text-sm outline-none focus:border-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="proj-desc"
                  className="mb-1.5 block text-xs font-semibold text-[var(--ink)]"
                >
                  Description <span className="font-normal text-[var(--ink-3)]">(optional)</span>
                </label>
                <textarea
                  id="proj-desc"
                  rows={3}
                  maxLength={2000}
                  placeholder="Instrumentation, ensemble, or rehearsal notes..."
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="w-full rounded-md border border-[var(--line)] px-3 py-2 text-sm outline-none focus:border-primary"
                />
              </div>

              <div>
                <label
                  htmlFor="proj-format"
                  className="mb-1.5 block text-xs font-semibold text-[var(--ink)]"
                >
                  Primary Score Format
                </label>
                <select
                  id="proj-format"
                  value={format}
                  onChange={(e) =>
                    setFormat(
                      e.target.value as "MUSICXML" | "MSCZ" | "MXL" | "MSCX",
                    )
                  }
                  className="h-10 w-full rounded-md border border-[var(--line)] bg-white px-3 font-mono text-xs outline-none focus:border-primary"
                >
                  <option value="MUSICXML">MUSICXML (.musicxml)</option>
                  <option value="MXL">MXL (Compressed MusicXML)</option>
                  <option value="MSCZ">MSCZ (MuseScore 4)</option>
                  <option value="MSCX">MSCX (Uncompressed MuseScore)</option>
                </select>
              </div>

              {createError && (
                <p role="alert" className="text-sm text-[var(--del)]">
                  {createError}
                </p>
              )}

              <div className="flex justify-end gap-2 border-t border-[var(--line)] pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-md border border-[var(--line)] px-4 py-2 text-sm font-medium text-[var(--ink)] hover:bg-[var(--surface-2)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90 disabled:opacity-60"
                >
                  {creating ? "Creating..." : "Create Project"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
