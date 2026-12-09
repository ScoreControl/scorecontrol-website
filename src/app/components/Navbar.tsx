import Link from "next/link";
import NavbarUserMenu, { type NavUser } from "./NavbarUserMenu";

export default function Navbar({ user }: { user?: NavUser | null }) {
  return (
    <header className="relative z-30 bg-navbar-background">
      <nav
        aria-label="Main navigation"
        className="mx-auto flex min-h-20 max-w-7xl flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2 sm:flex-nowrap sm:px-6 sm:py-0"
      >
        <Link
          href={user ? "/projects" : "/"}
          className="group inline-flex h-20 shrink-0 items-center text-navbar-text focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/scorecontrol-white.svg"
            alt="SCORECONTROL"
            className="h-6 w-auto transition group-hover:opacity-85 sm:h-7"
          />
        </Link>
        <NavbarUserMenu user={user} />
      </nav>
    </header>
  );
}
