"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, ApiClientError, type Project } from "@/lib/ui/api";
import { hasRole } from "@/lib/ui/format";

export default function SettingsView({
  project,
  onUpdated,
  onToast,
}: {
  project: Project;
  onUpdated: (project: Project) => void;
  onToast: (msg: string) => void;
}) {
  const router = useRouter();
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [deleteSlug, setDeleteSlug] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  const isAdmin = hasRole(project.role, "admin");
  const isOwner = project.role === "owner";

  async function handleSave(event: FormEvent) {
    event.preventDefault();
    if (saving || !isAdmin) return;
    setSaving(true);
    setError("");
    try {
      const res = await apiFetch<{ project: Project }>(
        `/api/projects/${project.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: name.trim(),
            description: description.trim() ? description.trim() : null,
          }),
        },
      );
      onUpdated(res.project);
      onToast("Project settings saved.");
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Could not save settings.",
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(event: FormEvent) {
    event.preventDefault();
    if (deleting || !isOwner) return;
    const typed = deleteSlug.trim();
    if (typed !== project.name && typed !== project.slug) {
      setDeleteError(`Type "${project.name}" to confirm deletion.`);
      return;
    }
    setDeleting(true);
    setDeleteError("");
    try {
      await apiFetch(`/api/projects/${project.id}`, { method: "DELETE" });
      router.push("/projects");
      router.refresh();
    } catch (err) {
      setDeleteError(
        err instanceof ApiClientError
          ? err.message
          : "Could not delete project.",
      );
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <div>
        <div className="eyebrow">Project configuration</div>
        <h1 className="mt-1 text-3xl font-bold text-[var(--ink)]">Settings</h1>
      </div>

      <form
        onSubmit={handleSave}
        className="space-y-4 rounded-xl border border-[var(--line)] bg-white p-6"
      >
        <h2 className="text-lg font-semibold">General</h2>
        <div>
          <label htmlFor="set-name" className="mb-1 block text-xs font-semibold">
            Project Name
          </label>
          <input
            id="set-name"
            type="text"
            required
            disabled={!isAdmin}
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="h-10 w-full rounded-md border border-[var(--line)] px-3 text-sm outline-none focus:border-primary disabled:bg-[var(--surface-2)]"
          />
        </div>
        <div>
          <label htmlFor="set-desc" className="mb-1 block text-xs font-semibold">
            Description
          </label>
          <textarea
            id="set-desc"
            rows={3}
            disabled={!isAdmin}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-md border border-[var(--line)] px-3 py-2 text-sm outline-none focus:border-primary disabled:bg-[var(--surface-2)]"
          />
        </div>
        {error && <p className="text-sm text-[var(--del)]">{error}</p>}
        {isAdmin && (
          <button
            type="submit"
            disabled={saving}
            className="rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90 disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save Changes"}
          </button>
        )}
      </form>

      {isOwner && (
        <section className="rounded-xl border border-[var(--del)]/35 bg-white p-6">
          <h2 className="text-lg font-semibold text-[var(--del)]">
            Delete Project
          </h2>
          <p className="mt-1 text-sm text-[var(--ink-2)]">
            Permanently delete this project, all drafts, saved versions, merge
            proposals, and score files.
          </p>
          <form
            onSubmit={handleDelete}
            className="mt-4 flex flex-col gap-3 sm:flex-row"
          >
            <input
              type="text"
              placeholder={`Type "${project.name}" to confirm`}
              value={deleteSlug}
              onChange={(e) => setDeleteSlug(e.target.value)}
              className="h-10 flex-1 rounded-md border border-[var(--line)] px-3 text-xs outline-none focus:border-[var(--del)]"
            />
            <button
              type="submit"
              disabled={deleting}
              className="h-10 rounded-md border border-[var(--del)] px-4 text-sm font-semibold text-[var(--del)] hover:bg-[var(--del-bg)] disabled:opacity-60"
            >
              {deleting ? "Deleting..." : "Delete Project"}
            </button>
          </form>
          {deleteError && (
            <p className="mt-2 text-sm text-[var(--del)]">{deleteError}</p>
          )}
        </section>
      )}
    </div>
  );
}
