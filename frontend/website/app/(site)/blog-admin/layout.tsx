import type { Metadata } from "next";

// The writers' editor: not for search engines and not for the site chrome
// (it draws its own header). Signing in is the gate, not this layout.
export const metadata: Metadata = {
  title: "Blog editor — Skolar Bot",
  robots: { index: false, follow: false },
};

export default function BlogAdminLayout({ children }: { children: React.ReactNode }) {
  return children;
}
