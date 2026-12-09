import type { Metadata } from "next";
import Link from "next/link";
import InteractiveStaffBackground from "../components/InteractiveStaffBackground";
import SiteFooter from "../components/SiteFooter";
import SiteLayout from "../components/SiteLayout";
import { heroFont } from "../fonts";
import EngravedDivider from "@/components/ui/EngravedDivider";
import { getCurrentUser } from "@/lib/auth/user";

export const metadata: Metadata = {
  title: "About — MuseScore 4 Collaboration & Sheet Music Version Control",
  description:
    "Learn how ScoreControl brings bar-by-bar score comparison, automatic .mscz merging, and collaborative drafts to MuseScore Studio 4 composers and arrangers.",
  alternates: { canonical: "/about" },
  openGraph: {
    title: "About ScoreControl — MuseScore 4 Version Control",
    description:
      "Compare sheet music bar by bar, combine independent MuseScore 4 edits automatically, and collaborate with arrangers without overwriting work.",
    url: "/about",
  },
};

type TeamMember = { name: string; role: string; lead?: boolean };
type TeamGroup = { group: string; members: TeamMember[] };

const TEAM_GROUPS: TeamGroup[] = [
  {
    group: "Leadership",
    members: [
      { name: "Sharabh Ojha", role: "Founder/Project Lead", lead: true },
      { name: "Vardaan Singhania", role: "Project Facilitator", lead: true },
    ],
  },
  {
    group: "Backend & LLMs",
    members: [
      { name: "Guy Nutman", role: "Backend/LLMs Lead", lead: true },
      { name: "Oliver van der Kouwe", role: "Backend/LLMs" },
    ],
  },
  {
    group: "Merge & Diff Algorithms",
    members: [
      { name: "Michelle Yang", role: "Merge/Diff Algorithms Lead", lead: true },
      { name: "Claire Saputra", role: "Merge/Diff Algorithms" },
      { name: "Surya Gedipudi", role: "Merge/Diff Algorithms" },
    ],
  },
  {
    group: "Plugins",
    members: [
      { name: "Andy Ly", role: "Plugins Lead", lead: true },
      { name: "Rachel Ngo", role: "Plugins" },
    ],
  },
  {
    group: "UI / UX",
    members: [
      { name: "Ryan Co", role: "UI/UX Lead", lead: true },
      { name: "Aimee Azzahra", role: "UI/UX" },
      { name: "James Fan", role: "UI/UX" },
    ],
  },
];

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/);
  return ((parts[0]?.[0] ?? "") + (parts[parts.length - 1]?.[0] ?? "")).toUpperCase();
}

function HeroDiffSvg() {
  return (
    <svg
      viewBox="0 0 440 165"
      role="img"
      aria-label="Measure 12, alto: C4 quarter note changed to E4 quarter note"
      className="h-auto w-full max-w-[520px]"
    >
      <text
        x="30"
        y="14"
        style={{
          font: "500 11px var(--font-mono), monospace",
          fill: "var(--ink-3)",
        }}
      >
        measure 12 — alto voice
      </text>
      {[40, 52, 64, 76, 88].map((y) => (
        <line
          key={y}
          x1="30"
          x2="430"
          y1={y}
          y2={y}
          style={{ stroke: "var(--staff)", strokeWidth: 1.2 }}
        />
      ))}
      <text
        x="8"
        y="70"
        style={{
          font: "600 18px var(--font-mono), monospace",
          fill: "var(--add)",
        }}
      >
        +
      </text>
      <text
        x="9"
        y="96"
        style={{
          font: "600 18px var(--font-mono), monospace",
          fill: "var(--del)",
        }}
      >
        −
      </text>
      <line
        x1="118"
        x2="134"
        y1="100"
        y2="100"
        style={{ stroke: "var(--del)", strokeWidth: 1.4 }}
      />
      <ellipse
        cx="128"
        cy="100"
        rx="7.5"
        ry="5.4"
        transform="rotate(-20 128 100)"
        style={{ fill: "var(--del)" }}
      />
      <line
        x1="135"
        x2="135"
        y1="99"
        y2="58"
        style={{ stroke: "var(--del)", strokeWidth: 1.6 }}
      />
      <ellipse
        cx="300"
        cy="88"
        rx="7.5"
        ry="5.4"
        transform="rotate(-20 300 88)"
        style={{ fill: "var(--add)" }}
      />
      <line
        x1="307"
        x2="307"
        y1="87"
        y2="46"
        style={{ stroke: "var(--add)", strokeWidth: 1.6 }}
      />
      <path
        d="M158 70 Q215 40 272 66"
        fill="none"
        style={{ stroke: "var(--brass)", strokeWidth: 1.8 }}
      />
      <path
        d="M272 66 l-9 -5 m9 5 l-8 6"
        fill="none"
        style={{ stroke: "var(--brass)", strokeWidth: 1.8 }}
      />
      <text
        x="96"
        y="132"
        style={{
          font: "500 11px var(--font-mono), monospace",
          fill: "var(--del)",
        }}
      >
        Before: C4, quarter note
      </text>
      <text
        x="262"
        y="132"
        style={{
          font: "500 11px var(--font-mono), monospace",
          fill: "var(--add)",
        }}
      >
        After: E4, quarter note
      </text>
    </svg>
  );
}

export default async function AboutPage() {
  const user = await getCurrentUser();

  return (
    <SiteLayout user={user} padded={false}>
      <div className="relative isolate min-h-[calc(100vh-5rem)]">
        <InteractiveStaffBackground variant="subtle" mode="sticky" />

        <div className="relative z-10">
          <div className="border-b border-[var(--line)] bg-white/75 backdrop-blur-[1px]">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-6 py-14 lg:grid-cols-12 lg:py-20">
          <div className="lg:col-span-7">
            <div className="eyebrow">Built for composers &amp; arrangers</div>
            <h1 className="mt-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/scorecontrol.svg"
                alt="SCORECONTROL"
                className="h-11 w-auto max-w-full sm:h-14"
              />
            </h1>
            <p
              className={`${heroFont.className} mt-4 max-w-xl text-2xl font-semibold leading-snug text-[var(--ink-2)] sm:text-3xl`}
            >
              See exactly which bars changed, combine independent edits
              automatically, and choose the one note that overlaps.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              {user ? (
                <Link
                  href="/projects"
                  className="rounded-lg bg-secondary px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-secondary/90"
                >
                  Go to Projects
                </Link>
              ) : (
                <>
                  <Link
                    href="/signup"
                    className="rounded-lg bg-secondary px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-secondary/90"
                  >
                    Create an Account
                  </Link>
                  <Link
                    href="/login"
                    className="rounded-lg border border-[var(--line)] bg-white px-5 py-2.5 text-sm font-semibold text-[var(--ink)] transition hover:border-primary"
                  >
                    Sign In
                  </Link>
                </>
              )}
              <a
                href="/api/plugin/download"
                download="ScoreControlPlugin.qml"
                className="inline-flex items-center gap-1.5 rounded-lg border border-secondary/30 bg-[var(--accent-soft)] px-4 py-2.5 text-sm font-semibold text-secondary transition hover:border-secondary"
              >
                ↓ Download Plugin
              </a>
              <Link
                href="/docs"
                className="rounded-lg border border-[var(--line)] bg-white px-4 py-2.5 text-sm font-semibold text-[var(--ink-2)] transition hover:border-primary hover:text-[var(--ink)]"
              >
                Read Guide
              </Link>
            </div>
          </div>

          <div className="rounded-2xl border border-[var(--line)] bg-[var(--surface-2)]/95 p-6 shadow-sm lg:col-span-5">
            <HeroDiffSvg />
          </div>
        </div>
      </div>

      <section className="mx-auto max-w-6xl px-6 py-12">
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[var(--line)] bg-white/90 p-6 backdrop-blur-[1px]">
            <div className="eyebrow">Bar-by-Bar Comparison</div>
            <h2
              className={`${heroFont.className} mt-2 text-2xl font-bold tracking-wide text-secondary`}
            >
              Measure-by-measure clarity
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              Compare any two versions of a score by part, staff, measure, beat,
              dynamics, instrumentation, and playback settings.
            </p>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-white/90 p-6 backdrop-blur-[1px]">
            <div className="eyebrow">Smart Combining</div>
            <h2
              className={`${heroFont.className} mt-2 text-2xl font-bold tracking-wide text-secondary`}
            >
              Explore drafts &amp; combine cleanly
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              Try alternate arrangements in separate drafts, combine edits from
              different parts automatically, and get plain-English explanations
              whenever two arrangers edit the same bar.
            </p>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-white/90 p-6 backdrop-blur-[1px]">
            <div className="eyebrow">MuseScore 4 + Web</div>
            <h2
              className={`${heroFont.className} mt-2 text-2xl font-bold tracking-wide text-secondary`}
            >
              Save versions right inside MuseScore
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              Save new versions directly from the ScoreControl MuseScore plugin,
              view and listen to sheet music in your browser, and always stay in
              sync with collaborators.
            </p>
          </div>
          <div className="rounded-xl border border-[var(--line)] bg-white/90 p-6 backdrop-blur-[1px]">
            <div className="eyebrow">Collaboration</div>
            <h2
              className={`${heroFont.className} mt-2 text-2xl font-bold tracking-wide text-secondary`}
            >
              Arrange together seamlessly
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              Invite bandmates, arrangers, and conductors to the same score
              project with clear permissions (Owner, Manager, Collaborator,
              Viewer) so everyone can experiment without overwriting each
              other&apos;s work.
            </p>
          </div>
        </div>
      </section>

      <section className="border-t border-[var(--line)] bg-white/78 backdrop-blur-[1px]">
        <div className="mx-auto max-w-6xl px-6 py-14">
          <div className="max-w-2xl">
            <div className="eyebrow">The Team · UCLA</div>
            <h2
              className={`${heroFont.className} mt-2 text-4xl font-bold tracking-wide text-secondary`}
            >
              Built for musicians&apos; daily workflows
            </h2>
            <p className="mt-3 text-base leading-relaxed text-[var(--ink-2)]">
              We are a team of students at UCLA dedicated to building tools
              integrating seamlessly with musicians&apos; daily workflows.
            </p>
          </div>

          <div className="mt-8 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {TEAM_GROUPS.map((section) => (
              <div
                key={section.group}
                className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/60 p-5"
              >
                <div className="eyebrow border-b border-[var(--line-2)] pb-2">
                  {section.group}
                </div>
                <ul className="mt-3 space-y-3">
                  {section.members.map((member) => (
                    <li
                      key={member.name}
                      className="flex items-center gap-3"
                    >
                      <span
                        aria-hidden="true"
                        className={`inline-grid h-8 w-8 shrink-0 place-items-center rounded-full font-mono text-[11px] font-semibold text-white ${
                          member.lead ? "bg-secondary" : "bg-primary"
                        }`}
                      >
                        {initialsOf(member.name)}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-sm font-semibold text-[var(--ink)]">
                          {member.name}
                        </div>
                        <div className="truncate font-mono text-[11px] text-[var(--ink-2)]">
                          {member.role}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <EngravedDivider className="mt-12" />
        </div>
      </section>
      <SiteFooter />
        </div>
      </div>
    </SiteLayout>
  );
}
