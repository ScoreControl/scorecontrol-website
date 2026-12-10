"use client";

import { useState, type FormEvent } from "react";
import {
  apiFetch,
  ApiClientError,
  type Branch,
  type CommitSummary,
  type SuggestionResponse,
} from "@/lib/ui/api";
import { displayBranch, formatSuggestionSource } from "@/lib/ui/copy";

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
  const [audioSettingsFile, setAudioSettingsFile] = useState<File | null>(null);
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

  function buildFormData(includeMessage: boolean): FormData {
    if (!primaryFile && !nativeFile) {
      throw new Error(
        "Select a sheet music file (.musicxml or .mxl) or an uncompressed MuseScore file (.mscx).",
      );
    }
    const files: Array<{
      field: string;
      path: string;
      format: string;
      role: string;
    }> = [];
    const form = new FormData();
    let nextField = 0;

    if (primaryFile) {
      const ext = primaryFile.name.toLowerCase().endsWith(".mxl")
        ? "MXL"
        : "MUSICXML";
      const f = `f${nextField++}`;
      files.push({
        field: f,
        path: primaryFile.name,
        format: ext,
        role: "primary",
      });
      form.append(f, primaryFile);

      if (nativeFile) {
        const nf = `f${nextField++}`;
        files.push({
          field: nf,
          path: nativeFile.name,
          format: "MSCX",
          role: "native",
        });
        form.append(nf, nativeFile);
      }
    } else if (nativeFile) {
      const nf = `f${nextField++}`;
      files.push({
        field: nf,
        path: nativeFile.name,
        format: "MSCX",
        role: "primary",
      });
      form.append(nf, nativeFile);
    }

    if (audioSettingsFile) {
      const af = `f${nextField++}`;
      files.push({
        field: af,
        path: "audiosettings.json",
        format: "OTHER",
        role: "attachment",
      });
      form.append(af, audioSettingsFile);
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
          : "Could not suggest a version note right now.",
      );
    } finally {
      setSuggesting(false);
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitting) return;
    if (!primaryFile && !nativeFile) {
      setError(
        "Select a sheet music file (.musicxml or .mxl) or an uncompressed MuseScore file (.mscx).",
      );
      return;
    }
    if (!message.trim()) {
      setError("Enter a short note describing what changed in this version.");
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
          "A newer version was saved to this draft while you were working. Give your version a new draft name below so nothing is overwritten.",
        );
      } else {
        setError(
          err instanceof ApiClientError ? err.message : "Could not upload this version.",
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
            <div className="eyebrow">Draft · {displayBranch(branch)}</div>
            <h2 id="upload-commit-title" className="text-xl font-bold">
              Upload New Version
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
              Sheet Music Preview (.musicxml or .mxl){" "}
              <span className="font-normal text-[var(--ink-3)]">
                (recommended — lets everyone view, listen, and compare bars online)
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
              MuseScore Project File (.mscx){" "}
              <span className="font-normal text-[var(--ink-3)]">
                (optional — from an Uncompressed MuseScore folder; enables automatic combining &amp; plugin pulls)
              </span>
            </label>
            <input
              id="commit-native"
              type="file"
              accept=".mscx"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                if (f && /\.mscz$/i.test(f.name)) {
                  setNativeFile(null);
                  setError(
                    "Please upload an uncompressed .mscx file instead of .mscz (in MuseScore 4: File → Save As → Uncompressed MuseScore folder) so it stays compatible with the MuseScore plugin.",
                  );
                  e.target.value = "";
                  return;
                }
                if (f && !/\.mscx$/i.test(f.name)) {
                  setNativeFile(null);
                  setError("Please select an uncompressed MuseScore file (.mscx).");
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
            <label
              htmlFor="commit-audio-settings"
              className="mb-1.5 block text-xs font-semibold"
            >
              Audio &amp; Mixer Settings (audiosettings.json){" "}
              <span className="font-normal text-[var(--ink-3)]">
                (optional — from the same Uncompressed MuseScore folder; enables soundfont &amp; mixer diffs)
              </span>
            </label>
            <input
              id="commit-audio-settings"
              type="file"
              accept=".json,application/json"
              onChange={(e) => {
                const f = e.target.files?.[0] ?? null;
                if (f && !/\.json$/i.test(f.name)) {
                  setAudioSettingsFile(null);
                  setError("Please select the audiosettings.json file from your Uncompressed MuseScore folder.");
                  e.target.value = "";
                  return;
                }
                setAudioSettingsFile(f);
                setError("");
              }}
              className="block w-full rounded-md border border-[var(--line)] bg-[var(--surface-2)] px-3 py-2 text-xs file:mr-3 file:rounded file:border-0 file:bg-[var(--ink-2)] file:px-3 file:py-1 file:text-xs file:font-semibold file:text-white"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="commit-msg" className="text-xs font-semibold">
                Version Note
              </label>
              <button
                type="button"
                onClick={handleSuggest}
                disabled={suggesting || (!primaryFile && !nativeFile)}
                className="rounded-md border border-[var(--brass)]/40 bg-[var(--brass-soft)] px-2.5 py-1 text-[11px] font-medium text-[var(--brass)] hover:brightness-95 disabled:opacity-50"
              >
                {suggesting ? "Writing..." : "✨ Suggest Note"}
              </button>
            </div>
            <textarea
              id="commit-msg"
              rows={3}
              required
              placeholder="Describe the musical changes in this version..."
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full rounded-md border border-[var(--line)] px-3 py-2 text-xs outline-none focus:border-primary"
            />
            {suggestInfo && (
              <p className="mt-1 text-[11px] text-[var(--ink-3)]">
                {formatSuggestionSource(suggestInfo.model, suggestInfo.basis)}
              </p>
            )}
          </div>

          {staleInfo && (
            <div className="aibox space-y-2 text-xs">
              <div className="eyebrow">Newer version available</div>
              <p>
                {displayBranch(branch)} has {staleInfo.commitsAhead ?? "newer"} newer
                version{staleInfo.commitsAhead === 1 ? "" : "s"}
                {staleInfo.headMessage
                  ? ` (latest: "${staleInfo.headMessage}")`
                  : ""}
                . Save your upload as a separate draft:
              </p>
              <input
                type="text"
                required
                placeholder="e.g. strings-revoice"
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                className="h-9 w-full rounded-md border border-[var(--line)] bg-white px-3 text-xs"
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
              {submitting ? "Uploading..." : "Save Version"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
