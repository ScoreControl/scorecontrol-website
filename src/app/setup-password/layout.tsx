import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "Set Up Password",
  robots: { index: false, follow: false },
};

export default function SetupPasswordLayout({
  children,
}: {
  children: ReactNode;
}) {
  return children;
}
