import type { Metadata } from "next";
import SiteLayout from "@/app/components/SiteLayout";
import SiteFooter from "@/app/components/SiteFooter";
import PublicReviewClient from "@/components/review/PublicReviewClient";
import { getCurrentUser } from "@/lib/auth/user";

export const metadata: Metadata = {
  title: "Shared Score Review",
  description:
    "View an engraved score, hear playback, and inspect bar-by-bar musical changes on ScoreControl without logging in.",
  robots: {
    index: false,
    follow: false,
  },
};

export default async function PublicReviewPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const [{ token }, user] = await Promise.all([params, getCurrentUser()]);

  return (
    <SiteLayout user={user} padded={false}>
      <div className="min-h-[calc(100vh-5rem)] bg-[var(--bg)]">
        <PublicReviewClient token={token} isSignedIn={Boolean(user)} />
      </div>
      <SiteFooter />
    </SiteLayout>
  );
}
