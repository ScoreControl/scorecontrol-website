"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import posthog from "posthog-js";
import { avatarInfo } from "@/lib/ui/format";

const PLUGIN_DOWNLOAD_URL = "/api/plugin/download";

const navActionButtonClass =
  "whitespace-nowrap rounded-md border border-navbar-text/45 px-3.5 py-1.5 font-sans text-sm font-semibold text-white transition hover:border-white/70 hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-60";

function NavSlurArc() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 100 10"
      preserveAspectRatio="none"
      className="pointer-events-none absolute -bottom-0.5 left-1.5 right-1.5 h-2.5 w-[calc(100%-0.75rem)] text-white"
    >
      <path
        d="M 2 2 Q 50 10 98 2"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        className="nav-slur-path"
      />
    </svg>
  );
}

function NavItem({
  href,
  active,
  external,
  download,
  children,
}: {
  href: string;
  active?: boolean;
  external?: boolean;
  download?: string;
  children: ReactNode;
}) {
  const cls = `group relative inline-flex items-center whitespace-nowrap rounded-md px-2.5 py-1.5 font-sans text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 ${
    active ? "text-white" : "text-navbar-text hover:text-white"
  }`;

  const content = (
    <>
      {active && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-white"
        />
      )}
      <span>{children}</span>
      <NavSlurArc />
    </>
  );

  if (external || download) {
    return (
      <a
        href={href}
        download={download}
        {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        className={cls}
      >
        {content}
      </a>
    );
  }

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cls}
    >
      {content}
    </Link>
  );
}

export type NavUser = {
  id: string;
  email: string | null;
  username: string | null;
};

export default function NavbarUserMenu({ user }: { user?: NavUser | null }) {
  const router = useRouter();
  const pathname = usePathname();
  const [signingOut, setSigningOut] = useState(false);

  // Re-attach a restored session (page reload, Google sign-in redirect) to the stable user id.
  // Password login and signup identify directly; the distinct id check keeps this from repeating.
  const userId = user?.id;
  const userEmail = user?.email;
  const userName = user?.username;
  useEffect(() => {
    if (!userId || !posthog.__loaded) return;
    if (posthog.get_distinct_id() === userId) return;
    posthog.identify(userId, {
      ...(userEmail ? { email: userEmail } : {}),
      ...(userName ? { username: userName } : {}),
    });
  }, [userId, userEmail, userName]);

  async function handleSignOut() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      posthog.reset();
      router.push("/");
      router.refresh();
    } finally {
      setSigningOut(false);
    }
  }

  if (!user) {
    return (
      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 sm:gap-x-2">
        <NavItem href="/about" active={pathname === "/about"}>
          About
        </NavItem>
        <NavItem href="/docs" active={pathname === "/docs"}>
          Guide
        </NavItem>
        <NavItem
          href={PLUGIN_DOWNLOAD_URL}
          download="ScoreControlPlugin.qml"
        >
          Download Plugin
        </NavItem>
        <span
          aria-hidden="true"
          className="mx-1 hidden h-4 w-px bg-navbar-text/25 sm:block"
        />
        <NavItem href="/login" active={pathname === "/login"}>
          Sign In
        </NavItem>
        <Link href="/signup" className={navActionButtonClass}>
          Create Account
        </Link>
      </div>
    );
  }

  const label = user.username ? `@${user.username}` : (user.email ?? "Account");
  const av = avatarInfo(user.username ?? user.email);
  const projectsActive = pathname === "/" || pathname.startsWith("/projects");

  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-2 sm:gap-x-2">
      <NavItem href="/projects" active={projectsActive}>
        Projects
      </NavItem>
      <NavItem href="/about" active={pathname === "/about"}>
        About
      </NavItem>
      <NavItem href="/docs" active={pathname === "/docs"}>
        Guide
      </NavItem>
      <NavItem
        href={PLUGIN_DOWNLOAD_URL}
        download="ScoreControlPlugin.qml"
      >
        <span className="hidden md:inline">Download </span>Plugin
      </NavItem>
      <span
        aria-hidden="true"
        className="mx-1 hidden h-4 w-px bg-navbar-text/25 sm:block"
      />
      <Link
        href="/account"
        aria-current={pathname === "/account" ? "page" : undefined}
        className={`group relative flex items-center gap-2 rounded-md px-2 py-1.5 font-sans text-sm font-medium transition ${
          pathname === "/account"
            ? "text-white"
            : "text-navbar-text hover:text-white"
        }`}
        title="Account settings"
      >
        {pathname === "/account" && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-0.5 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full bg-white"
          />
        )}
        <span
          className="inline-grid h-6 w-6 place-items-center rounded-full text-[10px] font-semibold text-white"
          style={{ backgroundColor: av.bg }}
        >
          {av.initials}
        </span>
        <span className="hidden sm:inline">{label}</span>
        <NavSlurArc />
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
