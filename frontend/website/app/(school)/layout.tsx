import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

// The sign-in page on a school's own address (and on the administrators'),
// without the marketing site's header and footer: their links are the platform's
// pages, which a school's address does not serve (middleware.ts).
const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: "Sign in",
  // A school's sign-in page is not something to index.
  robots: { index: false, follow: false },
};

export default function SchoolLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={jakarta.variable} suppressHydrationWarning>
      <body className="font-sans">{children}</body>
    </html>
  );
}
