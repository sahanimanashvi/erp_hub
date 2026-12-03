import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Download the Skolar Bot App (Android) — School ERP for Principals, Teachers, Students & Parents",
  description:
    "Download the Skolar Bot Android app — one app for the whole school: attendance, fees, homework, results, AI tutor. Google Play and App Store coming soon.",
  alternates: { canonical: "/download" },
};

export default function DownloadLayout({ children }: { children: React.ReactNode }) {
  return children;
}
