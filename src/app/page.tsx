import { redirect } from "next/navigation";
import InteractiveStaffBackground from "./components/InteractiveStaffBackground";
import SiteLayout from "./components/SiteLayout";
import { heroFont } from "./fonts";
import ProjectsDashboard from "@/components/projects/ProjectsDashboard";
import { getCurrentUser, pageUserHasPassword } from "@/lib/auth/user";
import { SETUP_PASSWORD_PATH } from "@/lib/auth/paths";

export default async function Home() {
  const user = await getCurrentUser();

  if (user) {
    if (!(await pageUserHasPassword())) {
      redirect(SETUP_PASSWORD_PATH);
    }
    return (
      <SiteLayout user={user} padded={false}>
        <div className="relative isolate min-h-[calc(100vh-5rem)]">
          <InteractiveStaffBackground variant="spotlight" mode="sticky" />
          <div className="relative z-10 px-4 py-8 sm:px-6">
            <ProjectsDashboard user={user} />
          </div>
        </div>
      </SiteLayout>
    );
  }

  return (
    <SiteLayout user={null} padded={false}>
      <section
        aria-labelledby="landing-title"
        className="relative isolate flex min-h-[calc(100vh-5rem)] flex-col justify-start overflow-hidden bg-[var(--bg)] px-[3%] pb-10 pt-24 md:pt-[9%]"
      >
        <InteractiveStaffBackground variant="hero" mode="fill" />

        <h1 id="landing-title" className="hero-enter relative z-10 w-full">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/scorecontrol.svg"
            alt="SCORECONTROL"
            className="h-[clamp(1.75rem,10.5vw,11.5rem)] w-auto max-w-full"
          />
        </h1>

        <p
          className={`${heroFont.className} hero-enter hero-enter-tagline relative z-10 mt-4 w-full text-right text-[clamp(1.5rem,3.8vw,4.25rem)] font-semibold leading-tight text-primary`}
        >
          compose together, bar by bar.
        </p>
      </section>
    </SiteLayout>
  );
}
