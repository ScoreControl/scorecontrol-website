import { redirect } from "next/navigation";
import SiteLayout from "../components/SiteLayout";
import SetupPasswordClient from "@/components/auth/SetupPasswordClient";
import {
  getCurrentUser,
  pageUserHasPassword,
  requirePageUser,
} from "@/lib/auth/user";
import { safeReturnPath, SETUP_PASSWORD_PATH } from "@/lib/auth/paths";

export default async function SetupPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  await requirePageUser(SETUP_PASSWORD_PATH, { allowWithoutPassword: true });
  const { next } = await searchParams;
  const target = safeReturnPath(next) ?? "/projects";

  if (await pageUserHasPassword()) {
    redirect(target);
  }

  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  return (
    <SiteLayout user={user}>
      <SetupPasswordClient user={user} nextPath={target} />
    </SiteLayout>
  );
}
