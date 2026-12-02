import SiteLayout from "@/app/components/SiteLayout";
import AccountClient from "@/components/account/AccountClient";
import { getCurrentUser, requirePageUser } from "@/lib/auth/user";

export default async function AccountPage() {
  await requirePageUser("/account");
  const user = await getCurrentUser();

  return (
    <SiteLayout user={user}>
      {user && <AccountClient user={user} />}
    </SiteLayout>
  );
}
