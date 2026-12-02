import type { ReactNode } from "react";
import Navbar from "./Navbar";
import type { NavUser } from "./NavbarUserMenu";

export default function SiteLayout({
  children,
  user,
  padded = true,
}: {
  children: ReactNode;
  user?: NavUser | null;
  padded?: boolean;
}) {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] text-[var(--ink)]">
      <Navbar user={user} />
      <main className={padded ? "flex-1 px-4 py-8 sm:px-6" : "flex-1"}>
        {children}
      </main>
    </div>
  );
}
