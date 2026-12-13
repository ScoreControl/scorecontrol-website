"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  apiFetch,
  ApiClientError,
  type Branch,
  type Project,
  type PullRequest,
} from "@/lib/ui/api";
import { hasRole } from "@/lib/ui/format";
import { displayBranch, formatRole } from "@/lib/ui/copy";
import HistoryView from "./HistoryView";
import ScoreView from "./ScoreView";
import VersionTreeView from "./VersionTreeView";
import PullRequestsView from "./PullRequestsView";
import PullRequestDetail from "./PullRequestDetail";
import MembersView from "./MembersView";
import SettingsView from "./SettingsView";
import UploadCommitModal from "./UploadCommitModal";
import ShareReviewLinkModal from "./ShareReviewLinkModal";

type Tab = "history" | "tree" | "pulls" | "members" | "settings";

export default function ProjectWorkspace({
  projectId,
  currentUserId,
}: {
  projectId: string;
  currentUserId: string;
}) {
  const [project, setProject] = useState<Project | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [openPrCount, setOpenPrCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [activeTab, setActiveTab] = useState<Tab>("history");
  const [selectedBranch, setSelectedBranch] = useState("main");
  const [selectedCommitHash, setSelectedCommitHash] = useState<string | null>(
    null,
  );
  const [compareTargetHash, setCompareTargetHash] = useState<string | null>(
    null,
  );
  const [selectedPullNumber, setSelectedPullNumber] = useState<number | null>(
    null,
  );
  const [prPrefill, setPrPrefill] = useState<{
    source: string;
    target: string;
  } | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [newBranchOpen, setNewBranchOpen] = useState(false);
  const [newBranchFromHash, setNewBranchFromHash] = useState<string | null>(
    null,
  );
  const [newBranchName, setNewBranchName] = useState("");
  const [creatingBranch, setCreatingBranch] = useState(false);
  const [branchError, setBranchError] = useState("");

  const [toast, setToast] = useState("");

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3800);
    return () => clearTimeout(t);
  }, [toast]);

  const loadWorkspace = useCallback(async () => {
    try {
      const [projRes, brRes, prRes] = await Promise.all([
        apiFetch<{ project: Project; branches: Branch[] }>(
          `/api/projects/${projectId}`,
        ),
        apiFetch<{ branches: Branch[] }>(
          `/api/projects/${projectId}/branches?includeArchived=1`,
        ),
        apiFetch<{ pullRequests: PullRequest[] }>(
          `/api/projects/${projectId}/pulls?status=open`,
        ).catch(() => ({ pullRequests: [] })),
      ]);
      setProject(projRes.project);
      setBranches(brRes.branches);
      setOpenPrCount(prRes.pullRequests.length);
      setSelectedBranch((prev) =>
        brRes.branches.some((b) => b.name === prev && !b.archived)
          ? prev
          : projRes.project.defaultBranch || "main",
      );
      setError("");
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Could not load project.",
      );
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [projRes, brRes, prRes] = await Promise.all([
          apiFetch<{ project: Project; branches: Branch[] }>(
            `/api/projects/${projectId}`,
          ),
          apiFetch<{ branches: Branch[] }>(
            `/api/projects/${projectId}/branches?includeArchived=1`,
          ),
          apiFetch<{ pullRequests: PullRequest[] }>(
            `/api/projects/${projectId}/pulls?status=open`,
          ).catch(() => ({ pullRequests: [] })),
        ]);
        if (!active) return;
        setProject(projRes.project);
        setBranches(brRes.branches);
        setOpenPrCount(prRes.pullRequests.length);
        setSelectedBranch((prev) =>
          brRes.branches.some((b) => b.name === prev && !b.archived)
            ? prev
            : projRes.project.defaultBranch || "main",
        );
        setError("");
      } catch (err) {
        if (active) {
          setError(
            err instanceof ApiClientError
              ? err.message
              : "Could not load project.",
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

  async function handleCreateBranch(event: FormEvent) {
    event.preventDefault();
    if (creatingBranch) return;
    const currentHead =
      newBranchFromHash ??
      branches.find((b) => b.name === selectedBranch)?.headHash ??
      null;
    if (!currentHead) {
      setBranchError(
        "Save an initial version of your score before creating a separate draft.",
      );
      return;
    }

    setCreatingBranch(true);
    setBranchError("");
    try {
      const res = await apiFetch<{ branch: Branch }>(
        `/api/projects/${projectId}/branches`,
        {
          method: "POST",
          body: JSON.stringify({
            name: newBranchName.trim(),
            fromHash: currentHead,
          }),
        },
      );
      setNewBranchOpen(false);
      setNewBranchName("");
      setNewBranchFromHash(null);
      setSelectedBranch(res.branch.name);
      setActiveTab("history");
      setSelectedCommitHash(null);
      await loadWorkspace();
      setRefreshKey((k) => k + 1);
      showToast(`Created draft "${displayBranch(res.branch.name)}".`);
    } catch (err) {
      setBranchError(
        err instanceof ApiClientError
          ? err.message
          : "Could not create draft.",
      );
    } finally {
      setCreatingBranch(false);
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <div className="h-16 animate-pulse rounded-xl bg-white" />
        <div className="mt-6 h-80 animate-pulse rounded-xl bg-white" />
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-12 sm:px-6">
        <div className="rounded-xl border border-[var(--del)]/30 bg-[var(--del-bg)] p-6 text-sm text-[var(--del)]">
          {error || "Project not found."}
        </div>
        <Link
          href="/projects"
          className="mt-4 inline-block font-mono text-xs text-secondary hover:underline"
        >
          ← Back to Projects
        </Link>
      </div>
    );
  }

  const activeBranches = branches.filter((b) => !b.archived);
  const currentBranchObj = branches.find((b) => b.name === selectedBranch);
  const isEditor = hasRole(project.role, "editor");
  const isAdmin = hasRole(project.role, "admin");

  const tabs: Array<{ id: Tab; label: string; count?: number }> = [
    { id: "history", label: "History" },
    { id: "tree", label: "Version Map" },
    { id: "pulls", label: "Proposals", count: openPrCount },
    { id: "members", label: "Members" },
    ...(isAdmin ? [{ id: "settings" as const, label: "Settings" }] : []),
  ];

  return (
    <div>
      <div className="sticky top-0 z-20 border-b border-[var(--line)] bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <Link
              href="/projects"
              className="text-[var(--ink-2)] hover:text-secondary hover:underline"
            >
              Projects
            </Link>
            <span className="text-[var(--ink-3)]">/</span>
            <span className="truncate font-semibold text-[var(--ink)]">
              {project.name}
            </span>
            <span className="rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-2 py-0.5 font-mono text-[10px] text-[var(--ink-2)]">
              {formatRole(project.role)}
            </span>
          </div>

          <nav
            aria-label="Project sections"
            className="flex items-center gap-1 overflow-x-auto md:ml-4"
          >
            {tabs.map((t) => {
              const current = activeTab === t.id && !selectedCommitHash && !selectedPullNumber;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(t.id);
                    setSelectedCommitHash(null);
                    setCompareTargetHash(null);
                    setSelectedPullNumber(null);
                  }}
                  aria-current={current ? "page" : undefined}
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium transition ${
                    activeTab === t.id
                      ? "bg-[var(--accent-soft)] font-semibold text-secondary"
                      : "text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
                  }`}
                >
                  <span>{t.label}</span>
                  {typeof t.count === "number" && t.count > 0 && (
                    <span className="rounded-full bg-secondary px-1.5 py-0.2 font-mono text-[10px] text-white">
                      {t.count}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <label htmlFor="ws-branch-sel" className="sr-only">
              Current draft
            </label>
            <select
              id="ws-branch-sel"
              value={selectedBranch}
              onChange={(e) => {
                setSelectedBranch(e.target.value);
                setSelectedCommitHash(null);
                setCompareTargetHash(null);
              }}
              className="h-8 rounded-md border border-[var(--line)] bg-white px-2.5 text-xs font-medium"
            >
              {activeBranches.map((b) => (
                <option key={b.name} value={b.name}>
                  {displayBranch(b.name)}
                </option>
              ))}
            </select>

            {isEditor && (
              <>
                <button
                  type="button"
                  onClick={() => setShareOpen(true)}
                  className="h-8 rounded-md border border-[var(--line)] bg-white px-2.5 text-xs font-medium text-secondary hover:border-primary"
                >
                  Share Review Link
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBranchError("");
                    setNewBranchFromHash(null);
                    setNewBranchOpen(true);
                  }}
                  className="h-8 rounded-md border border-[var(--line)] bg-white px-2.5 text-xs font-medium hover:border-primary"
                >
                  + New Draft
                </button>
                <button
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  className="h-8 rounded-md bg-secondary px-3 text-xs font-semibold text-white hover:bg-secondary/90"
                >
                  Upload Version
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {selectedCommitHash ? (
          <ScoreView
            projectId={project.id}
            commitHash={selectedCommitHash}
            branch={selectedBranch}
            branches={branches}
            role={project.role}
            initialCompareHash={compareTargetHash}
            onBack={() => {
              setSelectedCommitHash(null);
              setCompareTargetHash(null);
            }}
            onOpenCommit={(h) => {
              setSelectedCommitHash(h);
              setCompareTargetHash(null);
            }}
            onCreateBranchFrom={(h) => {
              setBranchError("");
              setNewBranchFromHash(h);
              setNewBranchOpen(true);
            }}
            onToast={showToast}
          />
        ) : activeTab === "history" ? (
          <HistoryView
            projectId={project.id}
            branch={selectedBranch}
            branches={branches}
            role={project.role}
            refreshKey={refreshKey}
            onSelectBranch={(name) => setSelectedBranch(name)}
            onOpenCommit={(h) => {
              setSelectedCommitHash(h);
              setCompareTargetHash(null);
            }}
            onStartPullRequest={(from, into) => {
              setPrPrefill({ source: from, target: into });
              setSelectedPullNumber(null);
              setActiveTab("pulls");
            }}
            onBranchesChanged={() => {
              loadWorkspace();
              setRefreshKey((k) => k + 1);
            }}
            onToast={showToast}
          />
        ) : activeTab === "tree" ? (
          <VersionTreeView
            projectId={project.id}
            branches={branches}
            refreshKey={refreshKey}
            onOpenCommit={(h) => {
              setSelectedCommitHash(h);
              setCompareTargetHash(null);
            }}
            onCompareCommits={(firstHash, secondHash) => {
              setSelectedCommitHash(firstHash);
              setCompareTargetHash(secondHash);
            }}
            onStartPullRequest={(from, into) => {
              setPrPrefill({ source: from, target: into });
              setSelectedPullNumber(null);
              setActiveTab("pulls");
            }}
          />
        ) : activeTab === "pulls" ? (
          selectedPullNumber !== null ? (
            <PullRequestDetail
              projectId={project.id}
              pullNumber={selectedPullNumber}
              role={project.role}
              onBack={() => setSelectedPullNumber(null)}
              onOpenCommit={(h) => {
                setSelectedPullNumber(null);
                setSelectedCommitHash(h);
              }}
              onMerged={() => {
                loadWorkspace();
                setRefreshKey((k) => k + 1);
              }}
              onToast={showToast}
            />
          ) : (
            <PullRequestsView
              key={prPrefill ? `${prPrefill.source}:${prPrefill.target}` : "pulls"}
              projectId={project.id}
              branches={branches}
              role={project.role}
              refreshKey={refreshKey}
              prefill={prPrefill}
              onClearPrefill={() => setPrPrefill(null)}
              onOpenPull={(num) => setSelectedPullNumber(num)}
            />
          )
        ) : activeTab === "members" ? (
          <MembersView
            projectId={project.id}
            role={project.role}
            currentUserId={currentUserId}
            onToast={showToast}
          />
        ) : (
          <SettingsView
            project={project}
            onUpdated={(updated) => setProject(updated)}
            onToast={showToast}
          />
        )}
      </div>

      {uploadOpen && (
        <UploadCommitModal
          projectId={project.id}
          branch={selectedBranch}
          parentHash={currentBranchObj?.headHash ?? null}
          onClose={() => setUploadOpen(false)}
          onCommitted={async (res) => {
            setUploadOpen(false);
            setSelectedBranch(res.branch.name);
            await loadWorkspace();
            setRefreshKey((k) => k + 1);
            showToast(
              `Saved new version on ${displayBranch(res.branch.name)}.`,
            );
          }}
        />
      )}

      {newBranchOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-[#0a0e1c]/55 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-branch-title"
        >
          <div className="w-full max-w-md rounded-xl border border-[var(--line)] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-4">
              <div>
                <div className="eyebrow">
                  {newBranchFromHash
                    ? "Starting from selected version"
                    : `Starting from ${displayBranch(selectedBranch)}`}
                </div>
                <h2 id="new-branch-title" className="text-xl font-bold">
                  New Draft
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setNewBranchOpen(false)}
                className="rounded-md border border-[var(--line)] px-2.5 py-1 text-xs text-[var(--ink-2)]"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleCreateBranch} className="space-y-4 p-5">
              <div>
                <label
                  htmlFor="branch-name-input"
                  className="mb-1.5 block text-xs font-semibold"
                >
                  Draft Name
                </label>
                <input
                  id="branch-name-input"
                  type="text"
                  required
                  maxLength={64}
                  placeholder="e.g. brass-arrangement"
                  value={newBranchName}
                  onChange={(e) => setNewBranchName(e.target.value)}
                  className="h-10 w-full rounded-md border border-[var(--line)] px-3 text-xs outline-none focus:border-primary"
                />
                <p className="mt-1 text-[11px] text-[var(--ink-3)]">
                  Use letters, numbers, hyphens, or underscores (no spaces).
                </p>
              </div>
              {branchError && (
                <p role="alert" className="text-sm text-[var(--del)]">
                  {branchError}
                </p>
              )}
              <div className="flex justify-end gap-2 border-t border-[var(--line)] pt-4">
                <button
                  type="button"
                  onClick={() => setNewBranchOpen(false)}
                  className="rounded-md border border-[var(--line)] px-4 py-2 text-sm font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingBranch}
                  className="rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90 disabled:opacity-60"
                >
                  {creatingBranch ? "Creating..." : "Create Draft"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {shareOpen && (
        <ShareReviewLinkModal
          projectId={project.id}
          branchName={selectedBranch}
          commitHash={selectedCommitHash}
          baseCommitHash={compareTargetHash}
          onClose={() => setShareOpen(false)}
          onToast={showToast}
        />
      )}

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-lg bg-[var(--ink)] px-4 py-2.5 text-xs font-medium text-white shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
