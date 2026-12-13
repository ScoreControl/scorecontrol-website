import Link from "next/link";
import { FooterFeedbackButton } from "@/components/ui/FeedbackModal";

const PLUGIN_REPO_URL = "https://github.com/ScoreControl/musescore-plugin";

export default function SiteFooter() {
  return (
    <footer className="border-t border-[var(--line)] bg-white/90 backdrop-blur-[1px]">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-6 py-8 text-xs text-[var(--ink-2)] sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Link
            href="/"
            className="font-semibold text-secondary hover:underline"
          >
            ScoreControl
          </Link>
          <span aria-hidden="true" className="text-[var(--line)]">
            ·
          </span>
          <span>MuseScore Studio 4 version control for musicians</span>
        </div>

        <nav
          aria-label="Footer navigation"
          className="flex flex-wrap items-center gap-x-5 gap-y-2 font-medium"
        >
          <Link href="/about" className="hover:text-secondary hover:underline">
            About
          </Link>
          <Link href="/docs" className="hover:text-secondary hover:underline">
            MuseScore 4 Guide
          </Link>
          <a
            href="/api/plugin/download"
            download="ScoreControlPlugin.qml"
            className="hover:text-secondary hover:underline"
          >
            Download Plugin
          </a>
          <a
            href={PLUGIN_REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-secondary hover:underline"
          >
            Plugin on GitHub
          </a>
          <a
            href="/soundfonts/MS%20Basic_License.md"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-secondary hover:underline"
          >
            SoundFont License
          </a>
          <Link href="/signup" className="hover:text-secondary hover:underline">
            Create Account
          </Link>
          <FooterFeedbackButton />
        </nav>
      </div>
    </footer>
  );
}
