import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admissions Enquiry — Skolar Bot",
  description: "Apply or enquire for admission at a school running on Skolar Bot.",
  alternates: { canonical: "/apply" },
};

export default function ApplyLayout({ children }: { children: React.ReactNode }) {
  return children;
}
