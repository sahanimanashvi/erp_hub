"use client";

import { useEffect } from "react";

/**
 * Scroll reveal for the whole marketing site.
 *
 * FAIL-SAFE BY CONSTRUCTION. `[data-reveal]` content is visible in the server
 * HTML and stays visible if this never runs. The only thing that hides an
 * element is the `rv-hide` class, and only this hook adds it — to elements
 * that are still BELOW the screen when it runs. So:
 *
 *   • before hydration, and with JS off, the page is simply all there
 *     (it used to be blank: framer-motion server-rendered opacity:0 on 99
 *     elements of the homepage, navbar and hero included);
 *   • what the visitor is already looking at is never hidden and re-shown;
 *   • a React re-render that resets className can only ever make an element
 *     visible, never strand it at opacity 0.
 *
 * Elements are revealed BEFORE they reach the viewport (the observer's bottom
 * margin is positive), so a fast scroll lands on content, not on blank cards
 * that then fade in.
 *
 * `key` re-arms it: pass the pathname so a client-side navigation picks up the
 * new page's elements.
 */
// How far below the fold an element is revealed, as a fraction of a screen.
//
// 0.35 was too far. Every homepage section is fitted to one screen
// (components/site/ScreenFrame.tsx), so a third of a screen of lead meant the
// next section had already played its entrance before the reader scrolled at
// all — it read as the page advancing on its own rather than as content
// animating in where you arrived.
//
// Not zero: a lead of a few percent still means a fast scroll lands on
// content rather than on blank cards that then fade in, which is what this
// margin is for.
const AHEAD = 0.08;
const MAX_STAGGER_MS = 240;
// An explicit data-reveal-delay may run longer: it is a choreographed sequence
// (heading, then copy, then picture), not an automatic list stagger.
const MAX_DELAY_MS = 600;

export function useReveal(key?: string) {
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let io: IntersectionObserver | null = null;
    // One frame later: on a client navigation the new page's nodes are in the
    // DOM by then, and layout is settled enough to measure.
    const raf = requestAnimationFrame(() => {
      const limit = window.innerHeight * (1 + AHEAD);
      const below = Array.from(document.querySelectorAll<HTMLElement>("[data-reveal]:not(.rv-hide)")).filter(
        (n) => n.getBoundingClientRect().top > limit,
      );
      if (!below.length) return;

      io = new IntersectionObserver(
        (entries) => {
          for (const e of entries) {
            if (!e.isIntersecting) continue;
            const el = e.target as HTMLElement;
            const ms =
              el.dataset.revealDelay != null
                ? Number(el.dataset.revealDelay)
                : Number(el.dataset.revealIndex ?? 0) * 60;
            const cap = el.dataset.revealDelay != null ? MAX_DELAY_MS : MAX_STAGGER_MS;
            el.style.transitionDelay = `${Math.min(Math.max(ms, 0), cap)}ms`;
            el.classList.remove("rv-hide");
            io?.unobserve(el);
          }
        },
        { rootMargin: `0px 0px ${Math.round(AHEAD * 100)}% 0px`, threshold: 0 },
      );
      for (const n of below) {
        n.classList.add("rv-hide");
        io.observe(n);
      }
    });

    return () => {
      cancelAnimationFrame(raf);
      io?.disconnect();
      // Leaving the page (or re-arming): never leave anything hidden behind.
      document.querySelectorAll(".rv-hide").forEach((n) => n.classList.remove("rv-hide"));
    };
  }, [key]);
}
