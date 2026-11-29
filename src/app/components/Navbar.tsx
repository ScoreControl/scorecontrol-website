"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

export default function Navbar() {
  const [scrolled, setScrolled] = useState(false);

  const navTextSize = scrolled ? "text-xl" : "text-2xl sm:text-3xl";

  useEffect(() => {
    function update() {
      setScrolled(window.scrollY > 32);
    }

    update();
    window.addEventListener("scroll", update, { passive: true });
    return () => window.removeEventListener("scroll", update);
  }, []);

  return (
    <header className="sticky top-0 z-50 h-20">
      <nav
        aria-label="Main navigation"
        className={`mx-auto flex items-center justify-between bg-navbar-background px-4 text-navbar-text motion-safe:transition-[width,height,margin-top,border-radius,box-shadow] motion-safe:duration-[450ms] motion-safe:ease-out ${
          scrolled
            ? "mt-2 h-14 w-[min(calc(100%-2rem),56rem)] rounded-full shadow-lg"
            : "mt-0 h-20 w-full rounded-none shadow-none"
        }`}
      >
       <Link
          href="/"
          className="flex h-full shrink-0 items-center gap-2 text-navbar-text focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          <img
            src="/images/navbar_trebleclef.png"
            alt=""
            className={`w-auto shrink-0 object-contain motion-safe:transition-[height] motion-safe:duration-[450ms] motion-safe:ease-out ${
              scrolled ? "h-8" : "h-11 sm:h-14"
            }`}
          />

          <span
            className={`font-hero leading-none hover:underline motion-safe:transition-[font-size] motion-safe:duration-[450ms] motion-safe:ease-out ${navTextSize}`}
          >
            Home
          </span>
        </Link>

       <Link
        href="/login"
        className={`flex h-full shrink-0 items-center font-hero leading-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 ${navTextSize} motion-safe:transition-[font-size] motion-safe:duration-[450ms] motion-safe:ease-out`}
      >
        Sign In
      </Link>
      </nav>
    </header>
  );
}