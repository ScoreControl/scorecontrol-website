import Link from "next/link";
import NavbarUserMenu, { type NavUser } from "./NavbarUserMenu";

export default function Navbar({ user }: { user?: NavUser | null }) {
  return (
    <header className="relative z-30 bg-navbar-background">
      <nav
        aria-label="Main navigation"
        className="mx-auto flex h-20 max-w-7xl items-center justify-between px-4 sm:px-6"
      >
        <Link
          href={user ? "/projects" : "/"}
          className="relative block h-20 w-40 shrink-0 text-navbar-text focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <img
            src="/images/navbar_trebleclef.png"
            alt=""
            className="absolute inset-0 h-full w-full object-contain"
          />

          <span className="absolute inset-y-0 left-[30px] right-1 flex items-center justify-center font-mono text-base hover:underline">
            {user ? "ScoreControl" : "Home"}
          </span>
        </Link>
        <NavbarUserMenu user={user} />
      </nav>
    </header>
  );
}
