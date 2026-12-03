import type { Metadata } from "next";

// Not for search engines and not for the marketing chrome: the page is a
// private dashboard behind a key, so it carries noindex and renders bare.
export const metadata: Metadata = {
  title: "Marketing admin — Skolar Bot",
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
