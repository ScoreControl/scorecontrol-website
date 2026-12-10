import type { Metadata } from "next";
import Link from "next/link";
import InteractiveStaffBackground from "../components/InteractiveStaffBackground";
import SiteFooter from "../components/SiteFooter";
import SiteLayout from "../components/SiteLayout";
import { heroFont } from "../fonts";
import EngravedDivider from "@/components/ui/EngravedDivider";
import { getCurrentUser } from "@/lib/auth/user";

export const metadata: Metadata = {
  title: "MuseScore 4 Plugin Setup & User Guide",
  description:
    "Step-by-step guide to installing the ScoreControl MuseScore 4 plugin, saving score versions, comparing MusicXML and .mscx + audiosettings.json files bar by bar, and combining drafts.",
  alternates: { canonical: "/docs" },
  openGraph: {
    title: "ScoreControl Guide — Install & Use the MuseScore 4 Plugin",
    description:
      "Install the ScoreControl plugin in MuseScore Studio 4, track score revisions, review bar-by-bar diffs with playback, and merge arrangements cleanly.",
    url: "/docs",
  },
};

export const PLUGIN_DOWNLOAD_URL = "/api/plugin/download";
export const PLUGIN_REPO_URL =
  "https://github.com/ScoreControl/musescore-plugin";

const SECTIONS = [
  { id: "quickstart", label: "Quick Start" },
  { id: "plugin", label: "MuseScore 4 Plugin" },
  { id: "commits", label: "Versions & Drafts" },
  { id: "viewer", label: "Sheet Music & Playback" },
  { id: "pulls", label: "Comparing & Combining" },
  { id: "collaboration", label: "Collaborators & Permissions" },
  { id: "ai", label: "AI Assistant & Personal Key" },
] as const;

export default async function DocsPage() {
  const user = await getCurrentUser();

  return (
    <SiteLayout user={user} padded={false}>
      <div className="relative isolate min-h-[calc(100vh-5rem)]">
        <InteractiveStaffBackground variant="subtle" mode="sticky" />

        <div className="relative z-10">
          <div className="border-b border-[var(--line)] bg-white/75 backdrop-blur-[1px]">
        <div className="mx-auto max-w-6xl px-6 py-12">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div className="max-w-2xl">
              <div className="eyebrow">User Guide</div>
              <h1
                className={`${heroFont.className} mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-2 text-5xl font-bold tracking-tight text-secondary sm:text-6xl`}
              >
                <span>Using</span>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/scorecontrol.svg"
                  alt="SCORECONTROL"
                  className="h-[0.72em] w-auto max-w-full translate-y-[0.02em]"
                />
              </h1>
              <p className="mt-3 text-base leading-relaxed text-[var(--ink-2)]">
                Save every stage of a piece, try alternate arrangements in
                separate drafts, compare changes bar by bar with audio playback,
                and combine edits cleanly with collaborators — right from
                MuseScore Studio 4 or your browser.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <a
                href={PLUGIN_DOWNLOAD_URL}
                download="ScoreControlPlugin.qml"
                className="inline-flex items-center gap-2 rounded-lg bg-secondary px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-secondary/90"
              >
                ↓ Download MuseScore Plugin
              </a>
              <a
                href={PLUGIN_REPO_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="rounded-lg border border-[var(--line)] bg-white px-4 py-2.5 text-sm font-semibold text-[var(--ink)] transition hover:border-primary"
              >
                Plugin Page
              </a>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-8 px-6 py-10 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="lg:sticky lg:top-8 lg:self-start">
          <div className="rounded-xl border border-[var(--line)] bg-white/92 p-4 backdrop-blur-[1px]">
            <div className="eyebrow mb-2">On this page</div>
            <nav aria-label="Guide sections" className="space-y-1">
              {SECTIONS.map((s) => (
                <a
                  key={s.id}
                  href={`#${s.id}`}
                  className="block rounded-md px-2.5 py-1.5 text-xs font-medium text-[var(--ink-2)] transition hover:bg-[var(--surface-2)] hover:text-secondary"
                >
                  {s.label}
                </a>
              ))}
            </nav>
          </div>
        </aside>

        <div className="space-y-8">
          {/* Quick Start */}
          <section
            id="quickstart"
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white/92 p-6 backdrop-blur-[1px]"
          >
            <div className="eyebrow">1 · Getting Started</div>
            <h2
              className={`${heroFont.className} mt-1 text-3xl font-bold tracking-wide text-secondary`}
            >
              Quick Start
            </h2>
            <ol className="mt-4 list-decimal space-y-2.5 pl-5 text-sm leading-relaxed text-[var(--ink-2)]">
              <li>
                <strong className="text-[var(--ink)]">Create an account</strong>{" "}
                on the{" "}
                <Link href="/signup" className="text-secondary underline">
                  Sign Up
                </Link>{" "}
                page and pick a unique username so collaborators can invite you
                to score projects.
              </li>
              <li>
                <strong className="text-[var(--ink)]">
                  Create a score project
                </strong>{" "}
                from your{" "}
                <Link href="/projects" className="text-secondary underline">
                  Projects dashboard
                </Link>
                . Every new project starts with your{" "}
                <strong className="text-[var(--ink)]">Main Score</strong> ready
                for its first saved version.
              </li>
              <li>
                <strong className="text-[var(--ink)]">
                  Save your first version
                </strong>{" "}
                either directly inside <strong>MuseScore Studio 4</strong> using
                the ScoreControl plugin below (save your score as an{" "}
                <strong>Uncompressed MuseScore folder</strong> so the plugin
                automatically includes <code className="hash">.mscx</code> and{" "}
                <code className="hash">audiosettings.json</code>), or by
                clicking <strong>Upload Version</strong> on the website (upload
                your <code className="hash">.musicxml</code> /{" "}
                <code className="hash">.mxl</code> file for browser sheet music
                &amp; comparisons, plus your <code className="hash">.mscx</code>{" "}
                and <code className="hash">audiosettings.json</code> from your
                Uncompressed MuseScore folder for automatic combining and
                playback/mixer diffs).
              </li>
            </ol>
          </section>

          {/* MuseScore Plugin */}
          <section
            id="plugin"
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white/92 p-6 backdrop-blur-[1px]"
          >
            <div className="eyebrow">2 · MuseScore Studio 4</div>
            <h2
              className={`${heroFont.className} mt-1 text-3xl font-bold tracking-wide text-secondary`}
            >
              Installing &amp; Using the ScoreControl Plugin
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              The ScoreControl plugin lets you sign in, save versions, switch
              between drafts, open older versions, and combine arrangements
              directly inside{" "}
              <strong className="text-[var(--ink)]">MuseScore Studio 4</strong>.
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <a
                href={PLUGIN_DOWNLOAD_URL}
                download="ScoreControlPlugin.qml"
                className="inline-flex items-center gap-2 rounded-lg bg-secondary px-4 py-2 text-xs font-semibold text-white transition hover:bg-secondary/90"
              >
                ↓ Download Plugin File
              </a>
              <span className="text-xs text-[var(--ink-3)]">
                Downloads <code className="hash">ScoreControlPlugin.qml</code>{" "}
                directly.
              </span>
            </div>

            <ol className="mt-5 list-decimal space-y-2.5 pl-5 text-sm leading-relaxed text-[var(--ink-2)]">
              <li>
                Create a folder named <code className="hash">ScoreControl</code>{" "}
                inside your MuseScore 4 Plugins folder and place{" "}
                <code className="hash">ScoreControlPlugin.qml</code> inside it:
                <ul className="mt-2 space-y-1 font-mono text-xs text-[var(--ink)]">
                  <li>
                    <strong>Windows:</strong>{" "}
                    <code>
                      C:\Users\YourName\Documents\MuseScore4\Plugins\
                    </code>
                  </li>
                  <li>
                    <strong>macOS:</strong>{" "}
                    <code>
                      /Users/YourName/Documents/MuseScore4/Plugins/
                    </code>
                  </li>
                  <li>
                    <strong>Linux:</strong>{" "}
                    <code>~/Documents/MuseScore4/Plugins/</code>
                  </li>
                </ul>
              </li>
              <li>
                Restart MuseScore 4, go to{" "}
                <strong className="text-[var(--ink)]">Home → Plugins</strong>{" "}
                (or <strong>Plugins → Manage plugins…</strong>), and enable{" "}
                <strong>ScoreControl</strong>.
              </li>
              <li>
                Open a score, launch <strong>Plugins → ScoreControl</strong>,
                and sign in with your ScoreControl username/email and password.
              </li>
            </ol>

            <div className="aibox mt-5">
              <div className="eyebrow mb-1">
                One-Time Tip · Enable Automatic Combining in MuseScore
              </div>
              <p className="text-xs leading-relaxed">
                To let ScoreControl combine edits automatically and track mixer
                &amp; page-layout changes, save a brand-new score{" "}
                <strong>once</strong> via{" "}
                <strong>
                  File → Save As → Save to computer → Uncompressed MuseScore
                  folder (.mscx)
                </strong>
                . After that, just keep working in that same file — clicking{" "}
                <strong>Save Version</strong> updates it in place without
                creating <em>final_v2</em> file clutter. Whenever you open a
                version from the plugin, it stays in this format automatically.
              </p>
            </div>
          </section>

          {/* Versions & Drafts */}
          <section
            id="commits"
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white/92 p-6 backdrop-blur-[1px]"
          >
            <div className="eyebrow">3 · Version History</div>
            <h2
              className={`${heroFont.className} mt-1 text-3xl font-bold tracking-wide text-secondary`}
            >
              Versions, Drafts &amp; Version Map
            </h2>
            <ul className="mt-4 list-disc space-y-2.5 pl-5 text-sm leading-relaxed text-[var(--ink-2)]">
              <li>
                <strong className="text-[var(--ink)]">History tab:</strong>{" "}
                Browse every saved version grouped by day, switch between drafts
                (like <em>Main Score</em> or an alternate arrangement), start a
                new draft from any point in history, or click{" "}
                <strong>Open score</strong> to view and listen to a version.
              </li>
              <li>
                <strong className="text-[var(--ink)]">Version Map tab:</strong>{" "}
                Pan and zoom across a visual timeline of every draft and saved
                version in your piece, with search and one-click merge
                proposals.
              </li>
              <li>
                <strong className="text-[var(--ink)]">
                  Full Score vs. Compare with previous:
                </strong>{" "}
                When viewing any saved version, toggle between{" "}
                <strong>Full Score</strong> and{" "}
                <strong>Compare with previous</strong> to see exactly which bars
                changed in that edit (both highlighted sheet music and a clear
                bar-by-bar list).
              </li>
            </ul>
          </section>

          {/* Sheet Music & Playback */}
          <section
            id="viewer"
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white/92 p-6 backdrop-blur-[1px]"
          >
            <div className="eyebrow">4 · Browser Sheet Music</div>
            <h2
              className={`${heroFont.className} mt-1 text-3xl font-bold tracking-wide text-secondary`}
            >
              Sheet Music Viewer &amp; Playback
            </h2>
            <ul className="mt-4 list-disc space-y-2.5 pl-5 text-sm leading-relaxed text-[var(--ink-2)]">
              <li>
                <strong className="text-[var(--ink)]">
                  Engraved sheet music in your browser:
                </strong>{" "}
                View <code className="hash">.musicxml</code> and{" "}
                <code className="hash">.mxl</code> scores directly online with
                percussion, glissandos, dynamics, beams, and multi-part staves.
              </li>
              <li>
                <strong className="text-[var(--ink)]">
                  Zoom &amp; Page Layout:
                </strong>{" "}
                Use <strong>− / +</strong> to zoom (30%–150%) and{" "}
                <strong>Auto | 8 | 16 | 32 | All</strong> to choose how many
                bars appear per page. <strong>Auto</strong> fits bars neatly to
                your screen width.
              </li>
              <li>
                <strong className="text-[var(--ink)]">
                  Built-in Playback &amp; Click-to-Seek:
                </strong>{" "}
                Click <strong>▶ Play</strong> on any full score, bar comparison,
                or overlapping edit to hear it immediately. Click any bar to
                jump playback straight there; pages turn automatically as the
                music plays.
              </li>
            </ul>
          </section>

          {/* Comparing & Combining */}
          <section
            id="pulls"
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white/92 p-6 backdrop-blur-[1px]"
          >
            <div className="eyebrow">5 · Comparing &amp; Combining</div>
            <h2
              className={`${heroFont.className} mt-1 text-3xl font-bold tracking-wide text-secondary`}
            >
              Merge Proposals &amp; Resolving Overlapping Edits
            </h2>
            <ol className="mt-4 list-decimal space-y-2.5 pl-5 text-sm leading-relaxed text-[var(--ink-2)]">
              <li>
                Click <strong>Propose combining</strong> next to any draft in
                the History sidebar (or go to the <strong>Proposals</strong> tab
                → <strong>+ New Proposal</strong>) and choose which draft you
                want to fold into another (for example,{" "}
                <em>brass-arrangement → Main Score</em>).
              </li>
              <li>
                Review the changes: switch between <strong>Changed bars</strong>{" "}
                (grouped by bar range and instrument),{" "}
                <strong>Sheet music view</strong> (compare the original and
                proposed versions with highlighted bars and playback), and{" "}
                <strong>Playback, Instrumentation &amp; Page Layout</strong>{" "}
                changes when MuseScore files are included.
              </li>
              <li>
                Click <strong className="text-[var(--ink)]">Combine Drafts</strong>.
                If both drafts edited different bars (and include MuseScore
                files), ScoreControl combines them automatically.
              </li>
              <li>
                If both drafts edited the <strong>same bar</strong>,
                ScoreControl shows each overlap with a playable preview of both
                versions and a plain-English AI explanation. Pick which draft to
                keep for each overlap (or keep the original), then click{" "}
                <strong>Combine with My Choices</strong>.
              </li>
            </ol>
          </section>

          {/* Collaboration */}
          <section
            id="collaboration"
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white/92 p-6 backdrop-blur-[1px]"
          >
            <div className="eyebrow">6 · Teams</div>
            <h2
              className={`${heroFont.className} mt-1 text-3xl font-bold tracking-wide text-secondary`}
            >
              Collaborators &amp; Permissions
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              Open the <strong className="text-[var(--ink)]">Members</strong>{" "}
              tab in any project (or the Members screen in the MuseScore plugin)
              to invite teammates by username:
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {[
                {
                  role: "Owner",
                  desc: "Full control over the project, including deleting the project and managing Managers.",
                },
                {
                  role: "Manager",
                  desc: "Invite or remove collaborators, rename the project, and archive or restore drafts.",
                },
                {
                  role: "Collaborator",
                  desc: "Save versions, create drafts, open merge proposals, choose between overlapping edits, and combine drafts.",
                },
                {
                  role: "Viewer",
                  desc: "Read-only access to view scores, listen to playback, compare changes, and download versions.",
                },
              ].map((r) => (
                <div
                  key={r.role}
                  className="rounded-lg border border-[var(--line-2)] bg-[var(--surface-2)]/60 p-3.5"
                >
                  <div className="text-xs font-semibold uppercase tracking-wide text-secondary">
                    {r.role}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
                    {r.desc}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* AI Assistant */}
          <section
            id="ai"
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white/92 p-6 backdrop-blur-[1px]"
          >
            <div className="eyebrow">7 · AI Assistant</div>
            <h2
              className={`${heroFont.className} mt-1 text-3xl font-bold tracking-wide text-secondary`}
            >
              AI Summaries &amp; Personal AI Key
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              ScoreControl can automatically suggest version notes, write short
              summaries of what changed in each saved version, and explain
              overlapping edits in plain musical language.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              If you&apos;d like unlimited AI usage on your own billing, you can
              optionally add a personal Claude (Anthropic) key under{" "}
              <Link href="/account" className="text-secondary underline">
                Account → Personal AI Key
              </Link>
              . Your key is stored encrypted and works automatically across both
              the website and the MuseScore plugin.
            </p>
          </section>

          <EngravedDivider className="pt-2" />
        </div>
      </div>
      <SiteFooter />
        </div>
      </div>
    </SiteLayout>
  );
}
