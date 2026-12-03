"use client";

import { useEffect, useState } from "react";
import { CalendarDays, Phone } from "lucide-react";
import { site } from "@/lib/site";
import { utmQuery } from "@/lib/track";

/**
 * /book-demo with this visit's campaign tags on it, so a lead that came
 * through /demo is still credited to the ad that brought it.
 *
 * The server renders the plain path; the tags are only known in the browser
 * (sessionStorage), so they are added after hydration.
 */
function useBookDemoHref(): string {
  const [href, setHref] = useState("/book-demo");
  useEffect(() => setHref(`/book-demo${utmQuery()}`), []);
  return href;
}

/** The primary "Book a guided demo" button at the top of /demo. */
export function BookDemoButton() {
  const href = useBookDemoHref();
  return (
    <a
      href={href}
      className="inline-flex h-12 items-center justify-center gap-2 rounded-xl bg-brand-600 px-6 text-base font-semibold text-white shadow-[0_14px_30px_-14px_rgba(10,85,235,.7)] transition-colors hover:bg-brand-700"
    >
      <CalendarDays className="h-4.5 w-4.5" /> Book a guided demo
    </a>
  );
}

/**
 * The same button, pinned to the bottom of the screen on phones — where the
 * portal tiles push the page's own button out of view within one scroll. It
 * stands in for the SupportBar on /demo at that width (see Chrome.tsx), so the
 * two never stack. That bar is the only place the site shows its phone
 * number, so the call button comes along with it.
 */
export function BookDemoStickyBar() {
  const href = useBookDemoHref();
  return (
    <aside aria-label="Book a demo" className="fixed inset-x-0 bottom-0 z-40 px-3 pb-3 sm:hidden">
      <div className="flex items-center gap-3 rounded-2xl border border-brand-100 bg-white/90 p-3 shadow-[0_-10px_40px_-20px_rgba(30,42,86,0.45)] backdrop-blur-md">
        <a
          href={`tel:${site.phone.replace(/\s/g, "")}`}
          aria-label={`Call ${site.phone}`}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"
        >
          <Phone className="h-5 w-5" />
        </a>
        <a
          href={href}
          className="inline-flex h-11 flex-1 items-center justify-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-brand-700"
        >
          <CalendarDays className="h-4 w-4" /> Book a guided demo
        </a>
      </div>
    </aside>
  );
}
