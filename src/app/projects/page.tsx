import SiteLayout from "@/app/components/SiteLayout";
import ProjectsDashboard from "@/components/projects/ProjectsDashboard";
import { getCurrentUser, requirePageUser } from "@/lib/auth/user";

export default async function ProjectsPage() {
  await requirePageUser("/projects");
  const user = await getCurrentUser();

  return (
    <SiteLayout user={user}>
      {user && <ProjectsDashboard user={user} />}
    </SiteLayout>
  );
}
