import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Get the App — Skolar Bot",
  description:
    "Download the Skolar Bot Android apps — ERP, AI Tutor, Live Learning Workspace, Kids Learning and AI Lab. Google Play and App Store versions coming soon.",
  alternates: { canonical: "/apps" },
};

export default function AppsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
