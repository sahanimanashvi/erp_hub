"use client";

import { ArrowRight, Headphones, Phone, ShieldCheck, UserRound } from "lucide-react";
import { site } from "@/lib/site";

// The three reassurances the strip carries beside the phone number.
const supportItems = [
  { icon: Headphones, title: "Quick Support", sub: "We're here to help you" },
  { icon: UserRound, title: "Expert Guidance", sub: "Get help from experts" },
  { icon: ShieldCheck, title: "Reliable Assistance", sub: "Support you can trust" },
];

/**
 * The support strip, pinned to the bottom of the viewport.
 *
 * It used to close the hero and scroll away with it; it is now fixed, so the
 * phone number and the contact CTA stay on screen for the whole page. The body
 * carries a matching bottom padding (see app/layout.tsx) so the footer can still
 * be scrolled clear of the bar rather than sitting under it forever.
 *
 * On narrow screens only the phone number and the CTA remain — the three
 * reassurances would take half the viewport height on a phone.
 */
export function SupportBar() {
  return (
    <aside
      aria-label="Support"
      style={{ animationDelay: "0.4s" }}
      className="enter fixed inset-x-0 bottom-0 z-40 px-3 pb-3 sm:px-6 sm:pb-4 lg:px-16 xl:px-24"
    >
      <div className="mx-auto max-w-[1800px] rounded-2xl border border-brand-100 bg-white/90 p-3 shadow-[0_-10px_40px_-20px_rgba(30,42,86,0.45)] backdrop-blur-md sm:p-4">
        <div className="flex items-center gap-4">
          <div className="flex flex-1 items-center gap-4 xl:divide-x xl:divide-brand-100">
            <a href={`tel:${site.phone.replace(/\s/g, "")}`} className="flex shrink-0 items-center gap-3 xl:pr-5">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">
                <Phone className="h-5 w-5" />
              </span>
              <span className="leading-tight">
                <span className="block text-xs font-semibold text-slate-500">Need Help?</span>
                <span className="block text-sm font-bold text-ink-900 sm:text-base">{site.phone}</span>
              </span>
            </a>
            {supportItems.map((s) => (
              <div key={s.title} className="hidden flex-1 items-center gap-3 xl:flex xl:px-5">
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">
                  <s.icon className="h-5 w-5" />
                </span>
                <span className="leading-tight">
                  <span className="block text-sm font-bold text-ink-900">{s.title}</span>
                  <span className="block text-xs text-slate-500">{s.sub}</span>
                </span>
              </div>
            ))}
          </div>
          <a
            href="/#contact"
            className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-700 sm:h-12 sm:px-6"
          >
            <span className="hidden sm:inline">Contact Us Now</span>
            <span className="sm:hidden">Contact</span>
            <ArrowRight className="h-4 w-4" />
          </a>
        </div>
      </div>
    </aside>
  );
}
