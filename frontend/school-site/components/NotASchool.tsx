import { ArrowRight } from "lucide-react";

/**
 * The address does not belong to any active school.
 *
 * Covers a typo'd subdomain, a school whose account was suspended or archived,
 * and a direct hit on this app's own host. Deliberately says nothing about
 * whether a given slug exists — an attacker enumerating subdomains should not
 * be able to tell "no such school" from "suspended account" from this page.
 */

const MARKETING_URL = process.env.NEXT_PUBLIC_WEBSITE_URL || "https://skolarbot.com";

export function NotASchool() {
  return (
    <main className="grid min-h-screen place-items-center bg-[#00062B] px-6 text-center text-white">
      <div className="max-w-md">
        <p className="text-xs font-semibold uppercase tracking-widest text-white/40">
          Skolar
        </p>
        <h1 className="mt-4 text-3xl font-bold sm:text-4xl">No school website here</h1>
        <p className="mt-4 text-white/60">
          This address doesn&apos;t match a school on Skolar. Check the link and try
          again — or explore what the platform does.
        </p>
        <a
          href={MARKETING_URL}
          className="group mt-8 inline-flex items-center gap-2 rounded-xl bg-[#F85000] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#C94100]"
        >
          Visit Skolar
          <ArrowRight className="h-4 w-4 transition group-hover:translate-x-0.5" />
        </a>
      </div>
    </main>
  );
}
