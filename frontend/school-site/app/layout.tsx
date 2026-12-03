import type { Metadata } from "next";
import { Inter, Lora } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans" });
// The "heritage" template's serif face. Self-hosted by next/font at build time,
// so it costs nothing on the templates that don't use it.
const lora = Lora({ subsets: ["latin"], weight: ["400", "600"], variable: "--font-display" });

// Per-school metadata is set by the page itself via generateMetadata; this is
// only the fallback for the coming-soon and not-found states.
export const metadata: Metadata = {
  title: "School Website",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: browser extensions (dark mode, translators) add
    // attributes to <html> before React loads. It covers this tag only.
    <html lang="en" className={`${inter.variable} ${lora.variable}`} suppressHydrationWarning>
      <body className="font-sans">{children}</body>
    </html>
  );
}
