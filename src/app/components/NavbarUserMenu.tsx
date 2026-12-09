"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { avatarInfo } from "@/lib/ui/format";

const PLUGIN_DOWNLOAD_URL =
  "https://raw.githubusercontent.com/ScoreControl/musescore-plugin/main/ScoreControlPlugin.qml";

const navLinkClass =
  "whitespace-nowrap rounded-md px-2.5 py-1.5 font-sans text-sm font-medium text-navbar-text transition hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2";

const navActionButtonClass =
  "whitespace-nowrap rounded-md border border-navbar-text/45 px-3.5 py-1.5 font-sans text-sm font-semibold text-white transition hover:border-white/70 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60";

export type NavUser = {
  id: string;
  email: string | null;
  username: string | null;
};

export default function NavbarUserMenu({ user }: { user?: NavUser | null }) {
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      router.push("/");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  if (!user) {
    return (
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 sm:gap-x-2">
        <Link href="/about" className={navLinkClass}>
          About
        </Link>
        <Link href="/docs" className={navLinkClass}>
          Guide
        </Link>
        <a
          href={PLUGIN_DOWNLOAD_URL}
          download="ScoreControlPlugin.qml"
          target="_blank"
          rel="noopener noreferrer"
          className={navLinkClass}
        >
          Download Plugin
        </a>
        <span
          aria-hidden="true"
          className="mx-1 hidden h-4 w-px bg-navbar-text/25 sm:block"
        />
        <Link href="/login" className={navLinkClass}>
          Sign In
        </Link>
        <Link href="/signup" className={navActionButtonClass}>
          Create Account
        </Link>
      </div>
    );
  }

  const label = user.username ? `@${user.username}` : (user.email ?? "Account");
  const av = avatarInfo(user.username ?? user.email);

  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 sm:gap-x-2">
      <Link href="/projects" className={navLinkClass}>
        Projects
      </Link>
      <Link href="/about" className={navLinkClass}>
        About
      </Link>
      <Link href="/docs" className={navLinkClass}>
        Guide
      </Link>
      <a
        href={PLUGIN_DOWNLOAD_URL}
        download="ScoreControlPlugin.qml"
        target="_blank"
        rel="noopener noreferrer"
        className={navLinkClass}
      >
        <span className="hidden md:inline">Download </span>Plugin
      </a>
      <span
        aria-hidden="true"
        className="mx-1 hidden h-4 w-px bg-navbar-text/25 sm:block"
      />
      <Link
        href="/account"
        className="flex items-center gap-2 rounded-md px-2 py-1.5 font-sans text-sm font-medium text-navbar-text transition hover:bg-white/10 hover:text-white"
        title="Account settings"
      >
        <span
          className="inline-grid h-6 w-6 place-items-center rounded-full text-[10px] font-semibold text-white"
          style={{ backgroundColor: av.bg }}
        >
          {av.initials}
        </span>
        <span className="hidden sm:inline">{label}</span>
      </Link>
      <button
        type="button"
        onClick={handleSignOut}
        disabled={signingOut}
        className={navActionButtonClass}
      >
        {signingOut ? "Signing out..." : "Sign Out"}
      </button>
    </div>
  );
}
