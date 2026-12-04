import { Barlow_Condensed } from "next/font/google";
import Link from "next/link";
import SiteLayout from "../components/SiteLayout";
import { getCurrentUser } from "@/lib/auth/user";

const heroFont = Barlow_Condensed({
  subsets: ["latin"],
  weight: ["600", "700"],
});

export const PLUGIN_DOWNLOAD_URL =
  "https://raw.githubusercontent.com/ScoreControl/musescore-plugin/main/ScoreControlPlugin.qml";
export const PLUGIN_REPO_URL =
  "https://github.com/ScoreControl/musescore-plugin";

const SECTIONS = [
  { id: "quickstart", label: "Quick Start" },
  { id: "plugin", label: "MuseScore 4 Plugin" },
  { id: "commits", label: "Commits & History" },
  { id: "viewer", label: "Score Viewer & Playback" },
  { id: "pulls", label: "Pull Requests & Merging" },
  { id: "collaboration", label: "Collaborators & Roles" },
  { id: "ai", label: "AI & Bring Your Own Key" },
] as const;

export default async function DocsPage() {
  const user = await getCurrentUser();

  return (
    <SiteLayout user={user} padded={false}>
      <div className="border-b border-[var(--line)] bg-white">
        <div className="mx-auto max-w-6xl px-6 py-12">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div className="max-w-2xl">
              <div className="eyebrow">Documentation · User Guide</div>
              <h1
                className={`${heroFont.className} mt-2 text-5xl font-bold tracking-tight text-secondary sm:text-6xl`}
              >
                Using <span className="text-primary">SCORE</span>CONTROL
              </h1>
              <p className="mt-3 text-base leading-relaxed text-[var(--ink-2)]">
                Version control for sheet music: commit from MuseScore Studio 4
                or the browser, inspect measure-by-measure diffs, play back
                revisions, and merge arrangements cleanly with collaborators.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <a
                href={PLUGIN_DOWNLOAD_URL}
                download="ScoreControlPlugin.qml"
                target="_blank"
                rel="noopener noreferrer"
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
                Plugin GitHub
              </a>
            </div>
          </div>
        </div>
      </div>

      <div className="mx-auto grid max-w-6xl grid-cols-1 gap-8 px-6 py-10 lg:grid-cols-[220px_minmax(0,1fr)]">
        <aside className="lg:sticky lg:top-8 lg:self-start">
          <div className="rounded-xl border border-[var(--line)] bg-white p-4">
            <div className="eyebrow mb-2">On this page</div>
            <nav aria-label="Documentation sections" className="space-y-1">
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
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white p-6"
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
                page and pick a unique username (used when collaborators invite
                you to projects).
              </li>
              <li>
                <strong className="text-[var(--ink)]">Create a project</strong>{" "}
                from your{" "}
                <Link href="/projects" className="text-secondary underline">
                  Projects dashboard
                </Link>{" "}
                (each project starts with an empty <code className="hash">main</code>{" "}
                branch).
              </li>
              <li>
                <strong className="text-[var(--ink)]">Push your first score</strong>{" "}
                either directly from <strong>MuseScore Studio 4</strong> using
                the ScoreControl plugin below, or by clicking{" "}
                <strong>Upload Commit</strong> on the website (upload{" "}
                <code className="hash">.musicxml</code> as primary, plus optional{" "}
                <code className="hash">.mscx</code> / <code className="hash">.mscz</code>{" "}
                as native for 3-way merging and MuseScore metadata diffs).
              </li>
            </ol>
          </section>

          {/* MuseScore Plugin */}
          <section
            id="plugin"
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white p-6"
          >
            <div className="eyebrow">2 · MuseScore Studio 4</div>
            <h2
              className={`${heroFont.className} mt-1 text-3xl font-bold tracking-wide text-secondary`}
            >
              Installing &amp; Using the ScoreControl Plugin
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              The ScoreControl plugin lets you sign in, commit, switch branches,
              pull older versions, and open pull requests directly inside{" "}
              <strong className="text-[var(--ink)]">MuseScore Studio 4.x</strong>{" "}
              — no API keys required.
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-3">
              <a
                href={PLUGIN_DOWNLOAD_URL}
                download="ScoreControlPlugin.qml"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 rounded-lg bg-secondary px-4 py-2 text-xs font-semibold text-white transition hover:bg-secondary/90"
              >
                ↓ Download ScoreControlPlugin.qml
              </a>
              <span className="font-mono text-[11px] text-[var(--ink-3)]">
                If your browser opens it as text, right-click → Save link as…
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
                    <code>C:\Users\&lt;you&gt;\Documents\MuseScore4\Plugins\</code>
                  </li>
                  <li>
                    <strong>macOS:</strong>{" "}
                    <code>~/Documents/MuseScore4/Plugins/</code>
                  </li>
                  <li>
                    <strong>Linux:</strong>{" "}
                    <code>~/Documents/MuseScore4/Plugins/</code>
                  </li>
                </ul>
              </li>
              <li>
                Restart MuseScore 4, go to{" "}
                <strong className="text-[var(--ink)]">
                  Home → Plugins
                </strong>{" "}
                (or <strong>Plugins → Manage plugins…</strong>), and enable{" "}
                <strong>ScoreControl</strong>.
              </li>
              <li>
                Open a score and launch the plugin from the{" "}
                <strong className="text-[var(--ink)]">Plugins</strong> menu,
                then sign in with your ScoreControl username/email and password.
              </li>
            </ol>

            <div className="aibox mt-5">
              <div className="eyebrow mb-1">
                Important · Save Once as Uncompressed .mscx
              </div>
              <p className="text-xs leading-relaxed">
                For full MuseScore metadata diffs and automatic 3-way PR
                merging, save a brand-new score <strong>once</strong> via{" "}
                <strong>
                  File → Save As → Save to computer → Uncompressed MuseScore
                  folder (.mscx)
                </strong>
                . After that, keep editing that same file — clicking{" "}
                <strong>Commit</strong> saves in place and uploads both{" "}
                <code className="hash">.musicxml</code> and{" "}
                <code className="hash">.mscx</code> without creating{" "}
                <em>final_v2</em> clutter. Pulling any commit or branch in the
                plugin automatically keeps it as <code className="hash">.mscx</code>.
              </p>
            </div>
          </section>

          {/* Commits & History */}
          <section
            id="commits"
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white p-6"
          >
            <div className="eyebrow">3 · Version History</div>
            <h2
              className={`${heroFont.className} mt-1 text-3xl font-bold tracking-wide text-secondary`}
            >
              Commits, Branches &amp; Version Tree
            </h2>
            <ul className="mt-4 list-disc space-y-2.5 pl-5 text-sm leading-relaxed text-[var(--ink-2)]">
              <li>
                <strong className="text-[var(--ink)]">History tab:</strong>{" "}
                Browse commits grouped by day for any branch, switch branches,
                create new branches from any commit, or click{" "}
                <strong>Open score</strong> to inspect a revision.
              </li>
              <li>
                <strong className="text-[var(--ink)]">Version Tree tab:</strong>{" "}
                Pan-and-zoom visual commit graph across all active branches,
                with search and quick PR creation.
              </li>
              <li>
                <strong className="text-[var(--ink)]">
                  Full Score vs. Diff from previous:
                </strong>{" "}
                When inspecting any commit that has a parent, toggle between{" "}
                <strong>Full Score</strong> and{" "}
                <strong>Diff from previous</strong> to see exactly which
                measures changed in that single commit (both side-by-side visual
                diff and structured change list).
              </li>
            </ul>
          </section>

          {/* Score Viewer & Playback */}
          <section
            id="viewer"
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white p-6"
          >
            <div className="eyebrow">4 · Browser Sheet Music</div>
            <h2
              className={`${heroFont.className} mt-1 text-3xl font-bold tracking-wide text-secondary`}
            >
              Sheet Music Viewer &amp; Web Audio Playback
            </h2>
            <ul className="mt-4 list-disc space-y-2.5 pl-5 text-sm leading-relaxed text-[var(--ink-2)]">
              <li>
                <strong className="text-[var(--ink)]">
                  Engraved rendering:
                </strong>{" "}
                Powered by OpenSheetMusicDisplay (OSMD), supporting{" "}
                <code className="hash">.musicxml</code> and compressed{" "}
                <code className="hash">.mxl</code> scores with percussion,
                glissandos, dynamics, beams, and multi-part staves.
              </li>
              <li>
                <strong className="text-[var(--ink)]">
                  Zoom &amp; Auto Pagination:
                </strong>{" "}
                Use <strong>− / +</strong> to scale (30%–150%) and{" "}
                <strong>Auto | 8 | 16 | 32 | All</strong> to control bars per
                page. <strong>Auto</strong> dynamically sizes each page to fit
                your screen width without horizontal overflow.
              </li>
              <li>
                <strong className="text-[var(--ink)]">
                  Play / Pause / Stop &amp; Click-to-Seek:
                </strong>{" "}
                Hit <strong>▶ Play</strong> on any full score, PR diff, or
                individual merge conflict bar to audition it via the built-in
                Web Audio synth. Click any measure to seek directly to that bar;
                pages prerender in the background and turn automatically during
                playback.
              </li>
            </ul>
          </section>

          {/* Pull Requests & Merging */}
          <section
            id="pulls"
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white p-6"
          >
            <div className="eyebrow">5 · Diffs &amp; 3-Way Merging</div>
            <h2
              className={`${heroFont.className} mt-1 text-3xl font-bold tracking-wide text-secondary`}
            >
              Pull Requests &amp; Conflict Resolution
            </h2>
            <ol className="mt-4 list-decimal space-y-2.5 pl-5 text-sm leading-relaxed text-[var(--ink-2)]">
              <li>
                Click <strong>Open PR</strong> next to any feature branch in the
                History sidebar (or go to the <strong>Pull Requests</strong> tab
                → <strong>New Pull Request</strong>) and choose{" "}
                <code className="hash">source → target</code>.
              </li>
              <li>
                Inspect the <strong className="text-[var(--ink)]">Changes</strong>{" "}
                view: switch between <strong>Changes list</strong> (grouped by
                measure &amp; instrument), <strong>Split score preview</strong>{" "}
                (Base vs. Source side-by-side with highlighted changed bars and
                playback), and{" "}
                <strong>Audio, Soundfonts &amp; Metadata Changes</strong> (from{" "}
                <code className="hash">.mscz</code>/<code className="hash">.mscx</code>).
              </li>
              <li>
                Click <strong className="text-[var(--ink)]">Merge Pull Request</strong>.
                If both branches edited different measures (and include{" "}
                <code className="hash">.mscx</code>/<code className="hash">.mscz</code>),{" "}
                <code className="hash">musicdiff</code> performs an automatic
                3-way merge.
              </li>
              <li>
                If both branches edited the <strong>same measure</strong>,
                ScoreControl displays each conflict with a visual &amp; playable{" "}
                <strong>Ours vs. Theirs</strong> excerpt and Claude AI
                explanations. Pick <strong>Keep Base</strong>,{" "}
                <strong>Keep Ours</strong>, or <strong>Accept Theirs</strong>{" "}
                for each conflict, then click{" "}
                <strong>Apply Resolutions &amp; Merge</strong>.
              </li>
            </ol>
          </section>

          {/* Collaboration */}
          <section
            id="collaboration"
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white p-6"
          >
            <div className="eyebrow">6 · Teams</div>
            <h2
              className={`${heroFont.className} mt-1 text-3xl font-bold tracking-wide text-secondary`}
            >
              Collaborators &amp; Permissions
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              Open the <strong className="text-[var(--ink)]">Members</strong>{" "}
              tab in any project (or the Collaborators screen in the MuseScore
              plugin) to invite teammates by username:
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {[
                {
                  role: "Owner",
                  desc: "Full control, including project deletion and managing admins.",
                },
                {
                  role: "Admin",
                  desc: "Manage editors/viewers, rename project, and archive/restore branches.",
                },
                {
                  role: "Editor",
                  desc: "Commit, create branches, open PRs, resolve conflicts, and merge.",
                },
                {
                  role: "Viewer",
                  desc: "Read-only access to browse scores, history, diffs, and pull commits.",
                },
              ].map((r) => (
                <div
                  key={r.role}
                  className="rounded-lg border border-[var(--line-2)] bg-[var(--surface-2)]/60 p-3.5"
                >
                  <div className="font-mono text-xs font-semibold uppercase text-secondary">
                    {r.role}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--ink-2)]">
                    {r.desc}
                  </p>
                </div>
              ))}
            </div>
          </section>

          {/* AI & BYOK */}
          <section
            id="ai"
            className="scroll-mt-8 rounded-xl border border-[var(--line)] bg-white p-6"
          >
            <div className="eyebrow">7 · AI Assistant</div>
            <h2
              className={`${heroFont.className} mt-1 text-3xl font-bold tracking-wide text-secondary`}
            >
              AI Summaries &amp; Bring Your Own Anthropic Key
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              ScoreControl uses Claude Haiku (with a free rule-based fallback)
              for commit message suggestions, automatic background commit
              summaries (<code className="hash">aiSummary</code>), and
              plain-language merge conflict explanations.
            </p>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              Want to use your own Anthropic API key instead of the shared
              server budget? Visit{" "}
              <Link href="/account" className="text-secondary underline">
                Account → Anthropic API Key (BYOK)
              </Link>{" "}
              and save your <code className="hash">sk-ant-...</code> key. It is
              encrypted at rest with AES-256-GCM in Supabase and automatically
              applies to both website and MuseScore plugin requests.
            </p>
          </section>
        </div>
      </div>
    </SiteLayout>
  );
}
