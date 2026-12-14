"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import type { PublicReviewPayload } from "@/lib/review/service";
import type { ScoreChange } from "@/lib/ui/api";
import { displayBranch, formatBasis } from "@/lib/ui/copy";
import { fmtShortDate } from "@/lib/ui/format";
import { groupChangesByMeasureRange } from "@/lib/ui/diffRanges";
import ScoreLayerDiffSection from "@/components/workspace/ScoreLayerDiffSection";
import SemanticDiffSummary from "@/components/workspace/SemanticDiffSummary";
import EngravingLoader from "@/components/ui/EngravingLoader";

const ScoreSheetViewer = dynamic(
  () => import("@/components/workspace/ScoreSheetViewer"),
  { ssr: false },
);

export default function PublicReviewClient({
  token,
  isSignedIn,
}: {
  token: string;
  isSignedIn: boolean;
}) {
  const [data, setData] = useState<PublicReviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [viewMode, setViewMode] = useState<"diff" | "score">("diff");
  const [signupPromptAction, setSignupPromptAction] = useState<
    "comment" | "save" | null
  >(null);
  const [clickedMeasure, setClickedMeasure] = useState<{
    part: string;
    measure: number;
  } | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/review/${encodeURIComponent(token)}`, {
          cache: "no-store",
        });
        const body = await res.json().catch(() => null);
        if (!res.ok) {
          throw new Error(
            body?.error?.message ||
              "This review link is invalid, expired, or has been revoked.",
          );
        }
        if (active) {
          const payload = (body?.data ?? body) as PublicReviewPayload;
          setData(payload);
          if (
            !payload.baseCommit ||
            payload.diff.score.basis !== "structural_diff"
          ) {
            setViewMode("score");
          }
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : "Could not load this review link.",
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  const changes: ScoreChange[] = useMemo(
    () => data?.diff.score.changes ?? [],
    [data],
  );
  const changedMeasures = useMemo(() => {
    const s = new Set<number>();
    for (const c of changes) {
      if (c.measure) {
        const n = Number.parseInt(c.measure, 10);
        if (Number.isFinite(n) && n > 0) s.add(n);
      }
    }
    return s;
  }, [changes]);

  const barGroups = useMemo(() => groupChangesByMeasureRange(changes), [changes]);

  if (loading) {
    return (
      <div className="mx-auto flex max-w-5xl flex-col items-center gap-3 px-4 py-16">
        <EngravingLoader />
        <p className="text-xs text-[var(--ink-3)]">Loading shared score review…</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="mx-auto max-w-xl px-4 py-20 text-center">
        <div className="rounded-2xl border border-[var(--line)] bg-white p-8 shadow-xs">
          <div className="eyebrow">Review Link Unavailable</div>
          <h1 className="mt-2 text-2xl font-bold text-secondary">
            This review link can&apos;t be opened
          </h1>
          <p className="mt-2 text-sm text-[var(--ink-2)]">
            {error ||
              "It may have expired or been revoked by the project owner."}
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-3">
            <Link
              href="/"
              className="rounded-lg bg-secondary px-4 py-2 text-sm font-semibold text-white hover:bg-secondary/90"
            >
              Explore ScoreControl
            </Link>
            <Link
              href="/login"
              className="rounded-lg border border-[var(--line)] bg-white px-4 py-2 text-sm font-semibold text-secondary hover:border-primary"
            >
              Sign In
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const primary = data.commit.primaryFile;
  const hasDiff =
    Boolean(data.baseCommit) &&
    data.diff.score.basis === "structural_diff" &&
    changes.length > 0;
  const signupUrl = `/signup?next=${encodeURIComponent(`/review/${token}`)}`;
  const loginUrl = `/login?next=${encodeURIComponent(`/review/${token}`)}`;

  return (
    <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
      {/* Top read-only banner */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/25 bg-[var(--accent-soft)]/70 px-4 py-3 text-xs text-[var(--ink)]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="rounded-full bg-secondary px-2.5 py-0.5 text-[11px] font-semibold text-white">
            Read-only review link
          </span>
          <span className="text-[var(--ink-2)]">
            View the engraved score, hear playback, and inspect bar-by-bar
            changes — no account needed.
          </span>
        </div>
        {!isSignedIn && (
          <div className="flex items-center gap-2">
            <Link
              href={signupUrl}
              className="rounded-md bg-secondary px-3 py-1.5 font-semibold text-white hover:bg-secondary/90"
            >
              Sign Up Free
            </Link>
          </div>
        )}
      </div>

      {/* Header card */}
      <div className="rounded-2xl border border-[var(--line)] bg-white p-6 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="eyebrow">Shared Score Review</span>
              <span className="rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-0.5 text-xs font-medium text-[var(--ink)]">
                {displayBranch(data.link.branchName)}
              </span>
              <code className="hash text-xs">{data.commit.shortHash}</code>
            </div>

            <h1 className="mt-1.5 text-2xl font-bold text-secondary">
              {data.project.name}
            </h1>

            {data.link.label && (
              <p className="mt-2 rounded-lg border border-primary/20 bg-[var(--surface-2)] px-3 py-2 text-sm text-[var(--ink)]">
                <strong className="font-semibold text-secondary">
                  Reviewer note:
                </strong>{" "}
                {data.link.label}
              </p>
            )}

            <p className="mt-2 text-sm text-[var(--ink-2)]">
              <span className="font-medium text-[var(--ink)]">
                {data.commit.message}
              </span>{" "}
              ·{" "}
              {data.commit.author
                ? data.commit.author.displayName || `@${data.commit.author.username}`
                : "Collaborator"}{" "}
              · {fmtShortDate(data.commit.createdAt)}
            </p>

            {data.commit.aiSummary && (
              <p className="mt-2 text-xs leading-relaxed text-[var(--ink-2)]">
                {data.commit.aiSummary}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setClickedMeasure(null);
                setSignupPromptAction("comment");
              }}
              className="rounded-lg border border-[var(--line)] bg-white px-3.5 py-2 text-xs font-semibold text-secondary transition hover:border-primary"
            >
              Add Comment
            </button>
            <button
              type="button"
              onClick={() => setSignupPromptAction("save")}
              className="rounded-lg bg-secondary px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-secondary/90"
            >
              Save a Version
            </button>
          </div>
        </div>

        {/* Mode tabs */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--line)] pt-4">
          <div className="inline-flex rounded-lg border border-[var(--line)] bg-[var(--surface-2)] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setViewMode("diff")}
              disabled={!hasDiff}
              className={`rounded-md px-3 py-1.5 font-medium transition ${
                viewMode === "diff"
                  ? "bg-white text-secondary shadow-2xs"
                  : "text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-40"
              }`}
            >
              Compare changes
              {hasDiff ? ` (${changes.length})` : ""}
            </button>
            <button
              type="button"
              onClick={() => setViewMode("score")}
              className={`rounded-md px-3 py-1.5 font-medium transition ${
                viewMode === "score"
                  ? "bg-white text-secondary shadow-2xs"
                  : "text-[var(--ink-2)] hover:text-[var(--ink)]"
              }`}
            >
              Clean score
            </button>
          </div>

          <div className="text-xs text-[var(--ink-3)]">
            {data.baseCommit ? (
              <>
                Compared against{" "}
                <code className="hash">{data.baseCommit.shortHash}</code> ·{" "}
                {formatBasis(data.diff.score.basis)}
              </>
            ) : (
              "Initial saved version"
            )}
          </div>
        </div>
      </div>

      {/* Engraved score + playback */}
      <div className="mt-6">
        {primary ? (
          <ScoreSheetViewer
            projectId={`review-${token}`}
            sha256={primary.sha256}
            path={primary.path}
            blobUrl={`/api/review/${encodeURIComponent(token)}/blobs/${primary.sha256}`}
            fallbackTitle={data.project.name}
            highlightMeasures={
              viewMode === "diff" && hasDiff ? changedMeasures : undefined
            }
            highlightTone="added"
            diffChanges={viewMode === "diff" && hasDiff ? changes : undefined}
            diffSide="after"
            onOpenMeasureThread={(info) => {
              setClickedMeasure(info);
              setSignupPromptAction("comment");
            }}
          />
        ) : (
          <div className="rounded-xl border border-[var(--line)] bg-white p-8 text-center text-sm text-[var(--ink-2)]">
            This version does not include a MusicXML file for browser engraving.
          </div>
        )}
      </div>

      {/* Bar-by-bar change summary */}
      {hasDiff && (
        <div className="mt-6 rounded-2xl border border-[var(--line)] bg-white p-6 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="eyebrow">Bar-by-Bar Summary</div>
              <h2 className="mt-0.5 text-base font-semibold text-[var(--ink)]">
                {changes.length} musical{" "}
                {changes.length === 1 ? "change" : "changes"} across{" "}
                {changedMeasures.size}{" "}
                {changedMeasures.size === 1 ? "bar" : "bars"}
              </h2>
            </div>
          </div>

          <div className="mt-4">
            <SemanticDiffSummary changes={changes} />
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {barGroups.map((group) => (
              <div
                key={group.label}
                className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/65 p-3.5"
              >
                <div className="text-xs font-semibold text-secondary">
                  {group.label}
                </div>
                <ul className="mt-1.5 space-y-1 text-xs text-[var(--ink-2)]">
                  {group.changes.slice(0, 4).map((ch, idx) => (
                    <li key={idx} className="truncate">
                      <span className="font-medium text-[var(--ink)]">
                        {ch.partName || (ch.staff ? `Staff ${ch.staff}` : "Score")}
                      </span>
                      : {ch.kind}
                      {ch.after ? ` → ${ch.after}` : ""}
                    </li>
                  ))}
                  {group.changes.length > 4 && (
                    <li className="text-[11px] text-[var(--ink-3)]">
                      +{group.changes.length - 4} more in this section
                    </li>
                  )}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Playback / audio & metadata layer diffs when available */}
      {(data.diff.score.audio || data.diff.score.metadata) && (
        <div className="mt-6">
          <ScoreLayerDiffSection
            audio={data.diff.score.audio ?? null}
            metadata={data.diff.score.metadata ?? null}
          />
        </div>
      )}

      {/* Signup gate modal (only shown when clicking Comment or Save a Version) */}
      {signupPromptAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-signup-gate-title"
        >
          <div className="w-full max-w-md rounded-2xl border border-[var(--line)] bg-white p-6 shadow-xl">
            <div className="eyebrow">Collaborate on ScoreControl</div>
            <h2
              id="review-signup-gate-title"
              className="mt-1 text-lg font-semibold text-[var(--ink)]"
            >
              {signupPromptAction === "comment"
                ? clickedMeasure
                  ? `Sign up to comment on Bar ${clickedMeasure.measure}${clickedMeasure.part && clickedMeasure.part !== "Score" ? ` (${clickedMeasure.part})` : ""}`
                  : "Sign up to leave bar-pinned review comments"
                : "Sign up to save a new version"}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              {isSignedIn
                ? "Ask the project owner to add you as a collaborator so you can save versions and merge drafts on this project."
                : "Viewing and playing scores is always free without an account. Create a free ScoreControl account to collaborate, save versions from MuseScore 4, and combine drafts."}
            </p>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setSignupPromptAction(null)}
                className="rounded-lg border border-[var(--line)] bg-white px-3.5 py-2 text-xs font-semibold text-[var(--ink-2)] hover:border-primary"
              >
                Keep Reviewing
              </button>
              {!isSignedIn && (
                <>
                  <Link
                    href={loginUrl}
                    className="rounded-lg border border-[var(--line)] bg-white px-3.5 py-2 text-xs font-semibold text-secondary hover:border-primary"
                  >
                    Sign In
                  </Link>
                  <Link
                    href={signupUrl}
                    className="rounded-lg bg-secondary px-4 py-2 text-xs font-semibold text-white hover:bg-secondary/90"
                  >
                    Create Free Account
                  </Link>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
