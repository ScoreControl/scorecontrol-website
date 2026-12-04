"use client";

import { useState, type FormEvent } from "react";
import {
  apiFetch,
  ApiClientError,
  type Branch,
  type CommitSummary,
  type SuggestionResponse,
} from "@/lib/ui/api";

export default function UploadCommitModal({
  projectId,
  branch,
  parentHash,
  onClose,
  onCommitted,
}: {
  projectId: string;
  branch: string;
  parentHash: string | null;
  onClose: () => void;
  onCommitted: (result: { commit: CommitSummary; branch: Branch }) => void;
}) {
  const [primaryFile, setPrimaryFile] = useState<File | null>(null);
  const [nativeFile, setNativeFile] = useState<File | null>(null);
  const [message, setMessage] = useState("");
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [suggestInfo, setSuggestInfo] = useState<{
    model: string;
    basis: string;
  } | null>(null);
  const [suggesting, setSuggesting] = useState(false);

  const [newBranchName, setNewBranchName] = useState("");
  const [useNewBranch, setUseNewBranch] = useState(false);
  const [staleInfo, setStaleInfo] = useState<{
    headMessage: string | null;
    commitsAhead: number | null;
  } | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  function detectNativeFormat(file: File): "MSCZ" | "MSCX" {
    return file.name.toLowerCase().endsWith(".mscx") ? "MSCX" : "MSCZ";
  }

  function buildFormData(includeMessage: boolean): FormData {
    if (!primaryFile && !nativeFile) {
      throw new Error("Select a MusicXML/MXL score or a native .mscz/.mscx file.");
    }
    const files: Array<{
      field: string;
      path: string;
      format: string;
      role: string;
    }> = [];
    const form = new FormData();

    if (primaryFile) {
      const ext = primaryFile.name.toLowerCase().endsWith(".mxl")
        ? "MXL"
        : "MUSICXML";
      files.push({
        field: "f0",
        path: primaryFile.name,
        format: ext,
        role: "primary",
      });
      form.append("f0", primaryFile);

      if (nativeFile) {
        files.push({
          field: "f1",
          path: nativeFile.name,
          format: detectNativeFormat(nativeFile),
          role: "native",
        });
        form.append("f1", nativeFile);
      }
    } else if (nativeFile) {
      files.push({
        field: "f0",
        path: nativeFile.name,
        format: detectNativeFormat(nativeFile),
        role: "primary",
      });
      form.append("f0", nativeFile);
    }

    const meta = includeMessage
      ? {
          branch,
          parentHash,
          message: message.trim(),
          newBranch:
            useNewBranch && newBranchName.trim()
              ? { name: newBranchName.trim() }
              : null,
          ...(aiSummary ? { aiSummary } : {}),
          files,
        }
      : {
          branch,
          parentHash,
          files,
        };

    form.append("metadata", JSON.stringify(meta));
    return form;
  }

  async function handleSuggest() {
    if (!primaryFile && !nativeFile) {
      setError("Select a score file first.");
      return;
    }
    setSuggesting(true);
    setError("");
    try {
      const res = await apiFetch<SuggestionResponse>(
        `/api/projects/${projectId}/commit-message-suggestions`,
        {
          method: "POST",
          body: buildFormData(false),
        },
      );
      setMessage(res.suggestion);
      setAiSummary(res.summary);
      setSuggestInfo({ model: res.model, basis: res.basis });
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Could not generate commit message suggestion.",
      );
    } finally {
      setSuggesting(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    if (!primaryFile && !nativeFile) {
      setError("Select a MusicXML/MXL score or a native .mscz/.mscx file.");
      return;
    }
    if (!message.trim()) {
      setError("Enter a commit message.");
      return;
    }

    setSubmitting(true);
    setError("");
    setStaleInfo(null);
    try {
      const res = await apiFetch<{
        commit: CommitSummary;
        branch: Branch & { created: boolean };
      }>(`/api/projects/${projectId}/commits`, {
        method: "POST",
        body: buildFormData(true),
      });
      onCommitted({ commit: res.commit, branch: res.branch });
    } catch (err) {
      if (err instanceof ApiClientError && err.code === "STALE_PARENT") {
        const d = err.details ?? {};
        setStaleInfo({
          headMessage:
            typeof d.headMessage === "string" ? d.headMessage : null,
          commitsAhead:
            typeof d.commitsAhead === "number" ? d.commitsAhead : null,
        });
        setUseNewBranch(true);
        setError(
          "This branch has newer commits. Create a new branch below to fork your changes without losing them.",
        );
      } else {
        setError(
          err instanceof ApiClientError ? err.message : "Commit upload failed.",
        );
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-[#0a0e1c]/55 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-commit-title"
    >
      <div className="w-full max-w-xl rounded-xl border border-[var(--line)] bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-4">
          <div>
            <div className="eyebrow">Branch · {branch}</div>
            <h2 id="upload-commit-title" className="text-xl font-bold">
              Upload Score Commit
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-[var(--line)] px-2.5 py-1 text-xs text-[var(--ink-2)] hover:text-[var(--ink)]"
          >
            Close
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div>
            <label
              htmlFor="commit-primary"
              className="mb-1.5 block text-xs font-semibold"
            >
              Score Preview File (.musicxml or .mxl){" "}
              <span className="font-normal text-[var(--ink-3)]">
                (recommended — enables browser sheet music &amp; diffs)
              </span>
            </label>
            <input
              id="commit-primary"
              type="file"
              accept=".musicxml,.xml,.mxl"
              onChange={(e) => {
                setPrimaryFile(e.target.files?.[0] ?? null);
                setError("");
              }}
              className="block w-full rounded-md border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 text-xs file:mr-3 file:rounded file:border-0 file:bg-secondary file:px-3 file:py-1 file:text-xs file:font-semibold file:text-white"
            />
          </div>

          <div>
            <label
              htmlFor="commit-native"
              className="mb-1.5 block text-xs font-semibold"
            >
              Native MuseScore File (.mscz or .mscx){" "}
              <span className="font-normal text-[var(--ink-3)]">
                (enables automatic 3-way merge &amp; audio/metadata diffs)
              </span>
            </label>
            <input
              id="commit-native"
              type="file"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                if (f && !/\.(mscz|mscx)$/i.test(f.name)) {
                  setNativeFile(null);
                  setError("Native file must be a .mscz or .mscx file.");
                  e.target.value = "";
                  return;
                }
                setNativeFile(f);
                setError("");
              }}
              className="block w-full rounded-md border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 text-xs file:mr-3 file:rounded file:border-0 file:bg-[var(--ink-2)] file:px-3 file:py-1 file:text-xs file:font-semibold file:text-white"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="commit-msg" className="text-xs font-semibold">
                Commit Message
              </label>
              <button
                type="button"
                onClick={handleSuggest}
                disabled={suggesting || (!primaryFile && !nativeFile)}
                className="rounded-md border border-[var(--brass)]/40 bg-[var(--brass-soft)] px-2.5 py-1 font-mono text-[11px] font-medium text-[var(--brass)] hover:brightness-95 disabled:opacity-50"
              >
                {suggesting ? "Drafting..." : "✨ Suggest with AI"}
              </button>
            </div>
            <textarea
              id="commit-msg"
              rows={3}
              required
              placeholder="Describe the musical changes in this version..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full rounded-md border border-[var(--line)] px-3 py-2 font-mono text-xs outline-none focus:border-primary"
            />
            {suggestInfo && (
              <p className="mt-1 font-mono text-[11px] text-[var(--ink-3)]">
                Drafted via {suggestInfo.model} ({suggestInfo.basis})
              </p>
            )}
          </div>

          {staleInfo && (
            <div className="aibox space-y-2 text-xs">
              <div className="eyebrow">Branch ahead</div>
              <p>
                {branch} has {staleInfo.commitsAhead ?? "newer"} commit(s)
                {staleInfo.headMessage
                  ? ` (latest: "${staleInfo.headMessage}")`
                  : ""}
                . Fork to a new branch:
              </p>
              <input
                type="text"
                required
                placeholder="new-branch-name"
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                className="h-9 w-full rounded-md border border-[var(--line)] bg-white px-3 font-mono text-xs"
              />
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm text-[var(--del)]">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 border-t border-[var(--line)] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-[var(--line)] px-4 py-2 text-sm font-medium hover:bg-[var(--surface-2)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-md bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90 disabled:opacity-60"
            >
              {submitting ? "Committing..." : "Commit Score"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
