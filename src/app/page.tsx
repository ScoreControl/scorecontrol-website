import { Barlow_Condensed } from "next/font/google";
import Link from "next/link";
import { redirect } from "next/navigation";
import InteractiveStaffBackground from "./components/InteractiveStaffBackground";
import SiteLayout from "./components/SiteLayout";
import ProjectsDashboard from "@/components/projects/ProjectsDashboard";
import { getCurrentUser, pageUserHasPassword } from "@/lib/auth/user";
import { SETUP_PASSWORD_PATH } from "@/lib/auth/paths";

const heroFont = Barlow_Condensed({
  subsets: ["latin"],
  weight: ["600", "700"],
});

export default async function Home() {
  const user = await getCurrentUser();

  if (user) {
    if (!(await pageUserHasPassword())) {
      redirect(SETUP_PASSWORD_PATH);
    }
    return (
      <SiteLayout user={user}>
        <ProjectsDashboard user={user} />
      </SiteLayout>
    );
  }

  return (
    <SiteLayout user={null} padded={false}>
      <section
        aria-labelledby="landing-title"
        className="relative isolate grid min-h-[calc(100vh-5rem)] grid-cols-1 content-start overflow-hidden bg-[var(--bg)] px-[3%] pb-10 pt-24 md:grid-cols-[55%_45%] md:pt-[9%]"
      >
        <InteractiveStaffBackground variant="hero" mode="fill" />

        <h1
          id="landing-title"
          className={`${heroFont.className} hero-enter relative z-10 whitespace-nowrap text-[clamp(1.75rem,12vw,15rem)] font-bold leading-none text-secondary md:col-span-2`}
        >
          <span className="text-primary">SCORE</span>CONTROL
        </h1>

        <p
          className={`${heroFont.className} hero-enter hero-enter-tagline relative z-10 mt-6 text-center text-[clamp(1.5rem,4vw,4.5rem)] font-semibold leading-tight text-primary md:col-start-2 md:mt-3 md:text-left`}
        >
          compose together, bar by bar.
        </p>

        <nav
          aria-label="Explore ScoreControl"
          className="relative z-10 mt-8 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm font-semibold text-secondary md:col-start-2 md:mt-[9vw] md:justify-start md:text-base"
        >
          <Link href="/about" className="hover:underline">
            About
          </Link>
          <span aria-hidden="true">|</span>
          <Link href="/docs" className="hover:underline">
            Guide
          </Link>
          <span aria-hidden="true">|</span>
          <a
            href="https://raw.githubusercontent.com/ScoreControl/musescore-plugin/main/ScoreControlPlugin.qml"
            download="ScoreControlPlugin.qml"
            target="_blank"
            rel="noopener noreferrer"
            className="hover:underline"
          >
            Download Plugin
          </a>
        </nav>
      </section>
    </SiteLayout>
  );
}
