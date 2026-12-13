"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  buildMergedDemo,
  DEMO_LIAM_CHANGES,
  DEMO_LIAM_XML,
  DEMO_MAYA_CHANGES,
  DEMO_MAYA_XML,
  type DemoResolution,
} from "@/lib/demo/acappellaDemo";
import EngravingLoader from "@/components/ui/EngravingLoader";

const ScoreSheetViewer = dynamic(
  () => import("@/components/workspace/ScoreSheetViewer"),
  {
    ssr: false,
    loading: () => (
      <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-[var(--line)] bg-white py-14">
        <EngravingLoader />
        <p className="text-xs text-[var(--ink-3)]">
          Engraving interactive SATB demo…
        </p>
      </div>
    ),
  },
);

type DemoTab = "merge" | "maya" | "liam";

export default function InteractiveMergeDemo() {
  const [tab, setTab] = useState<DemoTab>("merge");
  const [bar3Choice, setBar3Choice] = useState<DemoResolution>("maya");
  const [merged, setMerged] = useState(false);

  const mergedState = useMemo(() => buildMergedDemo(bar3Choice), [bar3Choice]);

  const activeViewer = useMemo(() => {
    if (tab === "maya") {
      return {
        id: "demo-maya",
        xml: DEMO_MAYA_XML,
        changes: DEMO_MAYA_CHANGES,
        highlights: new Set([2, 3]),
        tone: "added" as const,
        side: "after" as const,
        caption:
          "Maya's draft (soprano-lift): lifted Soprano descant in Bar 2 and bright Fadd9 harmony in Bar 3.",
      };
    }
    if (tab === "liam") {
      return {
        id: "demo-liam",
        xml: DEMO_LIAM_XML,
        changes: DEMO_LIAM_CHANGES,
        highlights: new Set([3, 4]),
        tone: "added" as const,
        side: "after" as const,
        caption:
          "Liam's draft (bass-groove): rhythmic Dm7/F pickup in Bar 3 and walking quarter-note Bass turnaround in Bar 4.",
      };
    }
    return {
      id: `demo-merged-${bar3Choice}`,
      xml: mergedState.musicXml,
      changes: mergedState.changes,
      highlights: mergedState.highlightMeasures,
      tone: merged ? ("added" as const) : ("conflict" as const),
      side: "after" as const,
      caption: `Combined SATB preview: Bar 2 (Maya) + Bar 4 (Liam) auto-merged, with ${mergedState.resolutionLabel} selected for Bar 3.`,
    };
  }, [tab, bar3Choice, mergedState, merged]);

  return (
    <div
      id="live-demo"
      className="rounded-2xl border border-[var(--line)] bg-white p-5 shadow-sm sm:p-7"
    >
      {/* Top header & view switcher */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="eyebrow">Try It Live · No Login Required</span>
            <span className="rounded-full bg-[var(--add-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--add)]">
              SATB A Cappella · Real Playback
            </span>
          </div>
          <h3 className="mt-1.5 text-xl font-bold text-secondary sm:text-2xl">
            Two arrangers edited the same chorus — hear the diff &amp; resolve
            Bar 3
          </h3>
          <p className="mt-1 text-sm text-[var(--ink-2)]">
            Maya updated <strong>Bars 2 &amp; 3</strong> while Liam updated{" "}
            <strong>Bars 3 &amp; 4</strong>. ScoreControl merges Bars 2 &amp; 4
            automatically and lets you audition both options for Bar 3.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Interactive demo views"
          className="inline-flex shrink-0 flex-wrap rounded-xl border border-[var(--line)] bg-[var(--surface-2)] p-1 text-xs"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "maya"}
            onClick={() => setTab("maya")}
            className={`rounded-lg px-3 py-1.5 font-semibold transition ${
              tab === "maya"
                ? "bg-white text-secondary shadow-2xs"
                : "text-[var(--ink-2)] hover:text-[var(--ink)]"
            }`}
          >
            Maya&apos;s Draft
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "liam"}
            onClick={() => setTab("liam")}
            className={`rounded-lg px-3 py-1.5 font-semibold transition ${
              tab === "liam"
                ? "bg-white text-secondary shadow-2xs"
                : "text-[var(--ink-2)] hover:text-[var(--ink)]"
            }`}
          >
            Liam&apos;s Draft
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "merge"}
            onClick={() => setTab("merge")}
            className={`rounded-lg px-3 py-1.5 font-semibold transition ${
              tab === "merge"
                ? "bg-secondary text-white shadow-2xs"
                : "text-[var(--ink-2)] hover:text-[var(--ink)]"
            }`}
          >
            Combine &amp; Resolve
          </button>
        </div>
      </div>

      {/* Merge planner strip (shown on the Combine & Resolve tab) */}
      {tab === "merge" && (
        <div className="mt-5 grid gap-4 lg:grid-cols-12">
          {/* Auto-merged bars */}
          <div className="rounded-xl border border-[var(--add)]/30 bg-[var(--add-bg)]/45 p-4 lg:col-span-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--add)]">
                Auto-merged cleanly
              </span>
              <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-[var(--add)]">
                2 bars
              </span>
            </div>
            <ul className="mt-2.5 space-y-2 text-xs text-[var(--ink)]">
              <li className="flex items-start gap-2">
                <span aria-hidden="true" className="font-bold text-[var(--add)]">
                  ✓
                </span>
                <span>
                  <strong>Bar 2 (Soprano):</strong> Maya&apos;s soaring descant (
                  <code className="hash">E5–G5–E5</code>)
                </span>
              </li>
              <li className="flex items-start gap-2">
                <span aria-hidden="true" className="font-bold text-[var(--add)]">
                  ✓
                </span>
                <span>
                  <strong>Bar 4 (Bass):</strong> Liam&apos;s walking turnaround (
                  <code className="hash">G2–A2–B2–D3</code>)
                </span>
              </li>
            </ul>
          </div>

          {/* Conflict resolution card */}
          <div className="rounded-xl border border-[var(--conf)]/35 bg-[var(--conf-bg)]/50 p-4 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-[var(--conf)]">
                {merged
                  ? "Bar 3 Conflict Resolved ✓"
                  : "1 Overlapping Bar — Pick a Bar 3 Voicing"}
              </span>
              <span className="text-[11px] text-[var(--ink-2)]">
                Click either option, then press <strong>Play</strong> below
              </span>
            </div>

            <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => {
                  setBar3Choice("maya");
                  setMerged(false);
                }}
                aria-pressed={bar3Choice === "maya"}
                className={`rounded-lg border p-3 text-left transition ${
                  bar3Choice === "maya"
                    ? "border-secondary bg-white ring-2 ring-secondary/20"
                    : "border-[var(--line)] bg-white/80 hover:border-primary"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-secondary">
                    Keep Maya&apos;s Bar 3
                  </span>
                  {bar3Choice === "maya" && (
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold text-white">
                      Selected
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-2)]">
                  Bright <strong>Fadd9</strong> suspended lift in Soprano &amp;
                  Alto.
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setBar3Choice("liam");
                  setMerged(false);
                }}
                aria-pressed={bar3Choice === "liam"}
                className={`rounded-lg border p-3 text-left transition ${
                  bar3Choice === "liam"
                    ? "border-secondary bg-white ring-2 ring-secondary/20"
                    : "border-[var(--line)] bg-white/80 hover:border-primary"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-secondary">
                    Keep Liam&apos;s Bar 3
                  </span>
                  {bar3Choice === "liam" && (
                    <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold text-white">
                      Selected
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-[var(--ink-2)]">
                  Warm <strong>Dm7/F</strong> rhythmic pickup in Tenor &amp;
                  Bass.
                </p>
              </button>
            </div>

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-[var(--ink-2)]">
                Previewing:{" "}
                <strong className="text-[var(--ink)]">
                  {mergedState.resolutionLabel}
                </strong>
              </span>
              <button
                type="button"
                onClick={() => setMerged(true)}
                className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition ${
                  merged
                    ? "bg-[var(--add)] text-white"
                    : "bg-secondary text-white hover:bg-secondary/90"
                }`}
              >
                {merged ? "Merged into Main Score ✓" : "Complete Merge"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Celebratory CTA after completing the demo merge */}
      {tab === "merge" && merged && (
        <div
          role="status"
          className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--add)]/35 bg-[var(--add-bg)]/60 px-4 py-3 text-xs text-[var(--ink)]"
        >
          <div>
            <strong className="text-[var(--add)]">
              Drafts combined cleanly!
            </strong>{" "}
            Ready to try this on your ensemble&apos;s own MuseScore 4 charts?
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/signup"
              className="rounded-md bg-secondary px-3 py-1.5 font-semibold text-white hover:bg-secondary/90"
            >
              Create Free Account
            </Link>
            <a
              href="/api/plugin/download"
              download="ScoreControlPlugin.qml"
              className="rounded-md border border-[var(--line)] bg-white px-3 py-1.5 font-semibold text-secondary hover:border-primary"
            >
              ↓ Download Plugin
            </a>
          </div>
        </div>
      )}

      {/* Engraved score + live Web Audio playback */}
      <div className="mt-5">
        <p className="mb-2 text-xs text-[var(--ink-2)]">
          {activeViewer.caption}
        </p>
        <ScoreSheetViewer
          projectId="homepage-demo"
          sha256={activeViewer.id}
          path="midnight-harmony.musicxml"
          musicXml={activeViewer.xml}
          highlightMeasures={activeViewer.highlights}
          highlightTone={activeViewer.tone}
          diffChanges={activeViewer.changes}
          diffSide={activeViewer.side}
          compact
        />
      </div>
    </div>
  );
}
