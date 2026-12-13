import Link from "next/link";
import { redirect } from "next/navigation";
import InteractiveStaffBackground from "./components/InteractiveStaffBackground";
import SiteFooter from "./components/SiteFooter";
import SiteLayout from "./components/SiteLayout";
import { heroFont } from "./fonts";
import EngravedDivider from "@/components/ui/EngravedDivider";
import InteractiveMergeDemo from "@/components/home/InteractiveMergeDemo";
import ProjectsDashboard from "@/components/projects/ProjectsDashboard";
import { getCurrentUser, pageUserHasPassword } from "@/lib/auth/user";
import { SETUP_PASSWORD_PATH } from "@/lib/auth/paths";
import { SITE_DESCRIPTION, SITE_NAME, SITE_URL } from "@/lib/site";

const LANDING_FAQS = [
  {
    q: "Does ScoreControl work with MuseScore Studio 4?",
    a: "Yes. ScoreControl ships as a lightweight MuseScore Studio 4 plugin (ScoreControlPlugin.qml) for Windows, macOS, and Linux, paired with a browser workspace for bar-by-bar diffs, audio playback, and merge proposals.",
  },
  {
    q: "Which sheet music file formats are supported?",
    a: "ScoreControl supports MusicXML (.musicxml and compressed .mxl) for engraved browser viewing, playback, and bar-by-bar comparisons, plus uncompressed MuseScore folders (.mscx and audiosettings.json) for automatic merging, plugin pull/push, and mixer/layout diffs.",
  },
  {
    q: "How does bar-by-bar score comparison work?",
    a: "ScoreControl parses musical notation at the measure, staff, beat, and engraving level — highlighting exact added, removed, and edited notes, ties, slurs, expressions, and whole measures directly in green and red.",
  },
  {
    q: "Can multiple arrangers edit the same MuseScore project at once?",
    a: "Yes. Collaborators can work in separate drafts (branches), propose combining their changes back into the Main Score, merge non-overlapping bars automatically, and resolve overlapping bar edits with playable previews.",
  },
  {
    q: "Is ScoreControl free to use?",
    a: "Yes — creating an account, installing the MuseScore 4 plugin, and collaborating on score projects is free.",
  },
] as const;

const STRUCTURED_DATA = [
  {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: SITE_NAME,
    applicationCategory: "MultimediaApplication",
    operatingSystem: "Windows, macOS, Linux, Web",
    softwareRequirements: "MuseScore Studio 4",
    url: SITE_URL,
    downloadUrl: `${SITE_URL}/api/plugin/download`,
    description: SITE_DESCRIPTION,
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
    },
  },
  {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: LANDING_FAQS.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.a,
      },
    })),
  },
];

export default async function Home() {
  const user = await getCurrentUser();

  if (user) {
    if (!(await pageUserHasPassword())) {
      redirect(SETUP_PASSWORD_PATH);
    }
    return (
      <SiteLayout user={user} padded={false}>
        <div className="relative isolate min-h-[calc(100vh-5rem)]">
          <InteractiveStaffBackground variant="spotlight" mode="sticky" />
          <div className="relative z-10 px-4 py-8 sm:px-6">
            <ProjectsDashboard user={user} />
          </div>
        </div>
      </SiteLayout>
    );
  }

  return (
    <SiteLayout user={null} padded={false}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(STRUCTURED_DATA) }}
      />

      <section
        aria-labelledby="landing-title"
        className="relative isolate flex min-h-[calc(100vh-5rem)] flex-col overflow-hidden bg-[var(--bg)] px-[4%] pb-5 pt-6 sm:pb-6 sm:pt-8"
      >
        <InteractiveStaffBackground variant="hero" mode="fill" />

        <div className="relative z-10 flex w-full flex-1 flex-col justify-center py-8 sm:py-12">
          <h1 id="landing-title" className="hero-enter w-full">
            <span className="sr-only">
              ScoreControl — MuseScore 4 Version Control Plugin for Sheet Music
            </span>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/scorecontrol.svg"
              alt="SCORECONTROL"
              className="h-[clamp(1.75rem,10.5vw,11.5rem)] w-auto max-w-full"
            />
          </h1>

          <p
            className={`${heroFont.className} hero-enter hero-enter-tagline mt-4 w-full text-right text-[clamp(1.5rem,3.8vw,4.25rem)] font-semibold leading-tight text-primary`}
          >
            compose together, bar by bar.
          </p>
        </div>

        <div className="relative z-10 flex shrink-0 flex-col items-center gap-4">
          <div className="hero-enter hero-enter-tagline mx-auto w-full max-w-6xl rounded-2xl border border-[var(--line)] bg-white/82 px-6 py-5 shadow-sm backdrop-blur-sm sm:px-8 sm:py-6">
            <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
              <div className="max-w-2xl">
                <div className="eyebrow">
                  MuseScore Studio 4 Plugin · Version Control for Sheet Music
                </div>
                <p
                  className={`${heroFont.className} mt-1.5 text-2xl font-bold tracking-tight text-secondary sm:text-3xl`}
                >
                  Built for MuseScore 4 — save versions, compare bars, and
                  combine arrangements without overwriting work.
                </p>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--ink-2)]">
                  Install the free ScoreControl plugin inside MuseScore Studio 4
                  to track every revision, explore alternate drafts, and review
                  bar-by-bar diffs with playback in your browser.
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-3">
                <a
                  href="/api/plugin/download"
                  download="ScoreControlPlugin.qml"
                  className="inline-flex items-center gap-2 rounded-lg bg-secondary px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition hover:bg-secondary/90"
                >
                  ↓ Download MuseScore 4 Plugin
                </a>
                <Link
                  href="/signup"
                  className="rounded-lg border border-[var(--line)] bg-white px-4 py-2.5 text-sm font-semibold text-secondary transition hover:border-primary"
                >
                  Create Account
                </Link>
                <Link
                  href="/docs"
                  className="px-2 py-2 text-sm font-medium text-[var(--ink-2)] transition hover:text-secondary hover:underline"
                >
                  Setup Guide →
                </Link>
              </div>
            </div>
          </div>

          <a
            href="#demo-heading"
            aria-label="Scroll down to try the live diff and merge demo"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[var(--line)] bg-white/90 text-secondary shadow-xs backdrop-blur-sm transition hover:border-primary hover:bg-white motion-safe:animate-bounce"
          >
            <svg
              aria-hidden="true"
              viewBox="0 0 20 20"
              fill="none"
              className="h-4 w-4"
            >
              <path
                d="M5 7.5L10 12.5L15 7.5"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </a>
        </div>
      </section>

      {/* Interactive no-login diff & merge demo */}
      <section
        aria-labelledby="demo-heading"
        className="border-t border-[var(--line)] bg-[var(--bg)]"
      >
        <div className="mx-auto max-w-6xl px-6 py-14">
          <h2 id="demo-heading" className="sr-only">
            Interactive Diff and Merge Demo
          </h2>
          <InteractiveMergeDemo />
        </div>
      </section>

      {/* Below-the-fold overview & FAQ for organic discovery */}
      <section
        aria-labelledby="workflow-heading"
        className="border-t border-[var(--line)] bg-white"
      >
        <div className="mx-auto max-w-6xl px-6 py-14">
          <div className="max-w-2xl">
            <div className="eyebrow">How It Works with MuseScore 4</div>
            <h2
              id="workflow-heading"
              className={`${heroFont.className} mt-2 text-4xl font-bold tracking-wide text-secondary`}
            >
              Version control designed for composers &amp; arrangers
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
              Stop juggling <code className="hash">arrangement_final_v4.mscz</code>{" "}
              copies over email. ScoreControl gives your ensemble a single live
              history connected straight to MuseScore Studio 4.
            </p>
          </div>

          <div className="mt-8 grid gap-5 md:grid-cols-3">
            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/65 p-6">
              <div className="eyebrow">01 · MuseScore 4 Plugin</div>
              <h3
                className={`${heroFont.className} mt-2 text-2xl font-bold tracking-wide text-secondary`}
              >
                Save versions without leaving MuseScore
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
                Drop <code className="hash">ScoreControlPlugin.qml</code> into
                your MuseScore 4 Plugins folder, sign in once, and save
                snapshots or switch drafts right from the dock.
              </p>
            </div>

            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/65 p-6">
              <div className="eyebrow">02 · Bar-by-Bar Diffs</div>
              <h3
                className={`${heroFont.className} mt-2 text-2xl font-bold tracking-wide text-secondary`}
              >
                See &amp; hear every note that changed
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
                Compare any two versions in your browser — edited notes, ties,
                slurs, dynamics, and added or removed bars are colored directly
                on the sheet music with built-in audio playback.
              </p>
            </div>

            <div className="rounded-xl border border-[var(--line)] bg-[var(--surface-2)]/65 p-6">
              <div className="eyebrow">03 · Drafts &amp; Combining</div>
              <h3
                className={`${heroFont.className} mt-2 text-2xl font-bold tracking-wide text-secondary`}
              >
                Merge independent edits automatically
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
                Try alternate horn voicings or tempo ideas in a separate draft,
                combine non-overlapping bars automatically, and pick which
                version to keep whenever two arrangers edit the same measure.
              </p>
            </div>
          </div>
        </div>
      </section>

      <section
        aria-labelledby="faq-heading"
        className="border-t border-[var(--line)] bg-[var(--bg)]"
      >
        <div className="mx-auto max-w-6xl px-6 py-14">
          <div className="max-w-2xl">
            <div className="eyebrow">Common Questions</div>
            <h2
              id="faq-heading"
              className={`${heroFont.className} mt-2 text-4xl font-bold tracking-wide text-secondary`}
            >
              MuseScore 4 Version Control FAQ
            </h2>
          </div>

          <div className="mt-8 grid gap-4 md:grid-cols-2">
            {LANDING_FAQS.map((item) => (
              <div
                key={item.q}
                className="rounded-xl border border-[var(--line)] bg-white p-5"
              >
                <h3 className="text-base font-semibold text-[var(--ink)]">
                  {item.q}
                </h3>
                <p className="mt-2 text-sm leading-relaxed text-[var(--ink-2)]">
                  {item.a}
                </p>
              </div>
            ))}
          </div>

          <EngravedDivider className="mt-12" />
        </div>
      </section>

      <SiteFooter />
    </SiteLayout>
  );
}
