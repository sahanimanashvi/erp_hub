import type { Metadata } from "next";
import { Inter, Poppins } from "next/font/google";
import "./globals.css";
// One look for every data table, over each screen's own classes.
import "../../styles/data-table.css";
import { Providers } from "./providers";
import { PortalEmailPrompt } from "@/components/visitors/PortalEmailPrompt";

const inter = Inter({ subsets: ["latin"], variable: "--font-sans" });
// Poppins is the brand's display/button face, the same one the marketing site
// loads. next/font self-hosts it at build time — no CDN request, no flash of
// fallback text — and `font-display` in the shared preset resolves to it.
const poppins = Poppins({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-display",
});

export const metadata: Metadata = {
  title: "Skolar Bot — Staff Portal",
  description: "One portal for every employee — classes, attendance, assignments, leave, salary and communication.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // suppressHydrationWarning: browser extensions (dark mode, translators) add
    // attributes to <html> before React loads. It covers this tag only.
    <html lang="en" className={`${inter.variable} ${poppins.variable}`} suppressHydrationWarning>
      <body className="font-sans">
        <Providers>{children}</Providers>
        <PortalEmailPrompt portal="staff" />
      </body>
    </html>
  );
}
