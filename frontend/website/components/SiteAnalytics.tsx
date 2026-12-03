"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { track } from "@/lib/track";

/**
 * One "pageview" per route change, to GTM, GA4 and the platform's event sink,
 * and one "cta_click" for every Book a demo button on the site.
 *
 * The App Router navigates without reloading, so a plain page-load hook would
 * count the landing page and nothing after it. Mounted once in the root
 * layout; renders nothing.
 */
export function SiteAnalytics() {
  const pathname = usePathname();
  useEffect(() => {
    if (!pathname) return;
    track("pageview", {
      path: pathname,
      page_path: pathname,
      page_location: window.location.href,
      page_title: document.title,
    });
  }, [pathname]);

  // Every link to /book-demo, anywhere on the site, counted the same way. One
  // listener rather than an onClick on a dozen buttons: the pages that hold
  // them are server components, and the next CTA somebody adds is counted
  // without remembering to wire it up.
  useEffect(() => {
    function onClick(e: MouseEvent) {
      const link = (e.target as HTMLElement | null)?.closest?.("a[href]");
      const href = link?.getAttribute("href") ?? "";
      if (!href.startsWith("/book-demo")) return;
      track("cta_click", { cta_name: "book_demo", location: sectionOf(link as HTMLElement) });
    }
    document.addEventListener("click", onClick, { capture: true });
    return () => document.removeEventListener("click", onClick, { capture: true });
  }, []);
  return null;
}

/** Where on the page the button was: the section's id, label or heading. */
function sectionOf(element: HTMLElement): string {
  const section = element.closest("section, header, footer, aside, nav, main");
  if (!section) return "page";
  const name =
    section.id ||
    section.getAttribute("aria-label") ||
    section.querySelector("h1, h2, h3")?.textContent ||
    section.tagName.toLowerCase();
  return name.trim().slice(0, 60).toLowerCase().replace(/\s+/g, "_");
}
