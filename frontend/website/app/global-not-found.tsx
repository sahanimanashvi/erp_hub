import type { Metadata } from "next";
import Link from "next/link";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./(school)/globals.css";

// An address nothing here serves. Every portal and the sign-in are separate
// root layouts in this one app (app/(school), app/(staff), ...), so no layout
// wraps an unknown URL; Next renders this page for it instead (globalNotFound
// in next.config.mjs).
const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-sans",
});

export const metadata: Metadata = {
  title: "Page not found | Skolar",
  robots: { index: false, follow: false },
};

export default function GlobalNotFound() {
  return (
    <html lang="en" className={jakarta.variable} suppressHydrationWarning>
      <body className="font-sans">
        <main className="flex min-h-screen items-center justify-center bg-haze px-6">
          <div className="text-center">
            <p className="text-gradient text-[7rem] font-black leading-none">404</p>
            <h1 className="mt-2 text-2xl font-bold text-slate-900">This page could not be found</h1>
            <p className="mx-auto mt-3 max-w-md text-slate-500">
              The address may be mistyped, or the page has moved.
            </p>
            <Link
              href="/login"
              className="mt-8 inline-flex h-12 items-center rounded-2xl bg-brand-600 px-6 text-base font-semibold text-white shadow-soft transition-all hover:bg-brand-700"
            >
              Go to sign in
            </Link>
          </div>
        </main>
      </body>
    </html>
  );
}
