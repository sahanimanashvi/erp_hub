import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Live Demo — Try the Skolar Bot School ERP & AI Tutor",
  description:
    "Open every Skolar Bot product live — the School ERP's principal, staff, student and parent portals pre-signed-in, plus the AI Tutor student and parent apps and the AI Master teacher app. No sign-up.",
  alternates: { canonical: "/demo" },
};

export default function DemoLayout({ children }: { children: React.ReactNode }) {
  return children;
}
