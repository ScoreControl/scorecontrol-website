import SiteLayout from "@/app/components/SiteLayout";
import ProjectWorkspace from "@/components/workspace/ProjectWorkspace";
import { getCurrentUser, requirePageUser } from "@/lib/auth/user";

export default async function ProjectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  await requirePageUser(`/projects/${id}`);
  const user = await getCurrentUser();

  return (
    <SiteLayout user={user} padded={false}>
      {user && <ProjectWorkspace projectId={id} currentUserId={user.id} />}
    </SiteLayout>
  );
}
