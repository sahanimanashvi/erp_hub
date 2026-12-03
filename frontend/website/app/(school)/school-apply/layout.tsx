import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Admission enquiry",
  description: "Send an admission enquiry to the school.",
};

export default function SchoolApplyLayout({ children }: { children: React.ReactNode }) {
  return children;
}
