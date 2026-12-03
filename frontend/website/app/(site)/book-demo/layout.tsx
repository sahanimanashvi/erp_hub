import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Book a Demo — Skolar Bot School ERP",
  description:
    "Book a personalised walkthrough of Skolar Bot — AI-powered School ERP, AI Tutor and Live Learning Workspace for Indian schools. We reply within 24 hours.",
  alternates: { canonical: "/book-demo" },
};

export default function BookDemoLayout({ children }: { children: React.ReactNode }) {
  return children;
}
