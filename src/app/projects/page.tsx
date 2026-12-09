import type { Metadata } from "next";
import InteractiveStaffBackground from "@/app/components/InteractiveStaffBackground";
import SiteLayout from "@/app/components/SiteLayout";
import ProjectsDashboard from "@/components/projects/ProjectsDashboard";
import { getCurrentUser, requirePageUser } from "@/lib/auth/user";

export const metadata: Metadata = {
  title: "Your Score Projects",
  robots: { index: false, follow: false },
};

export default async function ProjectsPage() {
  await requirePageUser("/projects");
  const user = await getCurrentUser();

  return (
    <SiteLayout user={user} padded={false}>
      <div className="relative isolate min-h-[calc(100vh-5rem)]">
        <InteractiveStaffBackground variant="spotlight" mode="sticky" />
        <div className="relative z-10 px-4 py-8 sm:px-6">
          {user && <ProjectsDashboard user={user} />}
        </div>
      </div>
    </SiteLayout>
  );
}
