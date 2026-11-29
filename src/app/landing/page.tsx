import { Barlow_Condensed } from "next/font/google";
import Link from "next/link";
import SiteLayout from "../components/SiteLayout";

const heroFont = Barlow_Condensed({
  subsets: ["latin"],
  weight: ["600", "700"],
});

const headphonePosition =
  "hero-enter hero-enter-headphones pointer-events-none absolute left-[14%] top-[5%] h-auto w-[72%] md:left-[13%] md:top-[7%] md:w-[40%]";

export default function LandingPage() {
  return (
    <SiteLayout>
      <section
        aria-labelledby="landing-title"
        className="relative isolate grid min-h-[30rem] grid-cols-1 content-start overflow-hidden bg-[#d7d7d7] px-[3%] pb-10 pt-[25%] md:min-h-[max(36rem,53vw)] md:grid-cols-[55%_45%] md:pt-[9%]"
      >
        <img
          src="/images/headphones.png"
          alt=""
          className={`${headphonePosition} z-0`}
        />

        <h1
          id="landing-title"
          className={`${heroFont.className} hero-enter relative z-10 whitespace-nowrap text-[clamp(1.75rem,12vw,15rem)] font-bold leading-none text-secondary md:col-span-2`}
        >
          <span className="text-primary">SCORE</span>CONTROL
        </h1>

        <img
          src="/images/headphones.png"
          alt=""
          className={`${headphonePosition} z-20 [clip-path:inset(0_0_0_50%)]`}
        />

        <p
          className={`${heroFont.className} hero-enter hero-enter-tagline relative z-30 mt-[40vw] text-center text-[clamp(1.5rem,4vw,4.5rem)] font-semibold leading-tight text-primary md:col-start-2 md:mt-3 md:text-left`}
        >
          open source your sound.
        </p>

        <nav
          aria-label="Explore ScoreControl"
          className="relative z-30 mt-6 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm font-semibold text-secondary md:col-start-2 md:mt-[9vw] md:justify-start md:text-base"
        >
          <Link href="/about" className="hover:underline">
            About
          </Link>
          <span aria-hidden="true">|</span>
          <Link href="/explore" className="hover:underline">
            Explore
          </Link>
          <span aria-hidden="true">|</span>
          <Link href="/contact" className="hover:underline">
            Contact
          </Link>
        </nav>
      </section>

      <section
        id="scorecontrol-features"
        aria-label="Features"
        className="grid min-h-[45vh] place-items-center bg-[#d7d7d7] px-4 py-16"
      >
        <p className="features-reveal rounded-xl border border-secondary/20 bg-white/60 px-8 py-5 text-center font-semibold text-secondary">
          Features not added yet
        </p>
      </section>
    </SiteLayout>
  );
}