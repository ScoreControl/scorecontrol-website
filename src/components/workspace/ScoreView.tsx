"use client";

import { useEffect, useState } from "react";
import {
  apiFetch,
  ApiClientError,
  type CommitDetail,
  type ProjectRole,
} from "@/lib/ui/api";
import {
  avatarInfo,
  branchColor,
  fmtBytes,
  fmtDay,
  fmtTime,
  hasRole,
} from "@/lib/ui/format";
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
  const loading = loadedKey !== fetchKey;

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
        <div>
          {musicXmlFile ? (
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
