import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./(site)/globals.css";
import { Chrome } from "@/components/layout/Chrome";
import NotFound from "./(site)/not-found";

// An address nothing here serves. The website and every portal are separate
// root layouts in this one app (app/(site), app/(student), ...), so no layout
// wraps an unknown URL; Next renders this page for it instead (globalNotFound
// in next.config.mjs). It is the website's own 404, header and footer included.
const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: "Page not found | Skolar Bot",
};

export default function GlobalNotFound() {
  return (
    <html lang="en" className={jakarta.variable} suppressHydrationWarning>
      <body className="font-sans">
        <Chrome>
          <NotFound />
        </Chrome>
      </body>
    </html>
  );
}
