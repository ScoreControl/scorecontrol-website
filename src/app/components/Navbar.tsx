import Link from "next/link";
import { heroFont } from "../fonts";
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
          className="group inline-flex h-20 shrink-0 items-center gap-1.5 text-navbar-text focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <img
            src="/images/navbar_trebleclef.png"
            alt=""
            className="h-12 w-12 shrink-0 object-contain"
          />

          <span
            className={`${heroFont.className} text-2xl font-bold tracking-wide text-white transition group-hover:text-navbar-text`}
          >
            SCORECONTROL
          </span>
        </Link>
        <NavbarUserMenu user={user} />
      </nav>
    </header>
  );
}
