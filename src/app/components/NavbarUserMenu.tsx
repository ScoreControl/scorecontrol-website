"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { avatarInfo } from "@/lib/ui/format";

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
      <div className="flex items-center gap-4">
        <Link
          href="/docs"
          className="font-mono text-sm text-navbar-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 sm:text-base"
        >
          Guide
        </Link>
        <Link
          href="/login"
          className="font-mono text-sm text-navbar-text hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 sm:text-base"
        >
          Sign In
        </Link>
        <Link
          href="/signup"
          className="rounded-md border border-navbar-text/40 px-3 py-1.5 font-mono text-sm text-navbar-text transition hover:bg-white/10"
        >
          Create Account
        </Link>
      </div>
    );
  }

  const label = user.username ? `@${user.username}` : (user.email ?? "Account");
  const av = avatarInfo(user.username ?? user.email);

  return (
    <div className="flex items-center gap-3 sm:gap-5">
      <Link
        href="/projects"
        className="font-mono text-sm text-navbar-text hover:underline sm:text-base"
      >
        Projects
      </Link>
      <Link
        href="/docs"
        className="font-mono text-sm text-navbar-text hover:underline sm:text-base"
      >
        Docs
      </Link>
      <Link
        href="/account"
        className="flex items-center gap-2 font-mono text-sm text-navbar-text hover:underline"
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
        className="rounded-md border border-navbar-text/40 px-3 py-1 font-mono text-xs text-navbar-text transition hover:bg-white/10 disabled:opacity-60 sm:text-sm"
      >
        {signingOut ? "Signing out..." : "Sign Out"}
      </button>
    </div>
  );
}
