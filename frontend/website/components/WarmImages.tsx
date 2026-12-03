"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

/**
 * Fetches the page's lazy images ahead of need.
 *
 * `loading="lazy"` keeps pictures below the fold off the critical path, which
 * is right for the first paint — but the browser only starts one when the
 * reader is nearly there, so a nav link that jumps straight to a section (or
 * a fast scroll) lands on empty boxes that fill in a moment later. Once the
 * page has loaded and the browser is idle, this switches the remaining lazy
 * images to eager, a few at a time, so they are in the cache before anyone
 * gets to them. The hero and anything above the fold have already loaded by
 * then, so nothing competes with them.
 *
 * Skipped when the reader has asked to save data.
 */
export function WarmImages() {
  const pathname = usePathname();

  useEffect(() => {
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (conn?.saveData) return;

    let cancelled = false;
    const timers: number[] = [];

    const warm = () => {
      if (cancelled) return;
      const lazy = [...document.querySelectorAll<HTMLImageElement>('img[loading="lazy"]')];
      lazy.forEach((img, i) => {
        timers.push(
          window.setTimeout(() => {
            if (!cancelled) img.loading = "eager";
          }, i * 150),
        );
      });
    };

    // Safari has no requestIdleCallback; a short delay after load stands in.
    const idle = (cb: () => void) => {
      if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(cb, { timeout: 3000 });
      else timers.push(window.setTimeout(cb, 1500));
    };

    const start = () => idle(warm);
    if (document.readyState === "complete") start();
    else window.addEventListener("load", start, { once: true });

    return () => {
      cancelled = true;
      timers.forEach(clearTimeout);
      window.removeEventListener("load", start);
    };
  }, [pathname]);

  return null;
}
