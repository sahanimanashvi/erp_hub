"use client";

import { useEffect, useRef } from "react";

/**
 * How far down the page the reader is, as a hairline across the top.
 *
 * Written straight to a CSS variable on one element rather than held in React
 * state: a scroll handler that calls setState re-renders the homepage on every
 * frame of every scroll, which is the one thing a progress bar must not cost.
 *
 * It renders at zero width and only ever grows, so before hydration — or if
 * this never runs — there is nothing on screen to be wrong.
 */
export function ScrollProgress() {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let frame = 0;
    const paint = () => {
      frame = 0;
      const doc = document.documentElement;
      // The scrollable distance, which is zero on a page shorter than the
      // window — dividing by it would put the bar at NaN and show it full.
      const room = doc.scrollHeight - window.innerHeight;
      const read = room > 0 ? Math.min(Math.max(window.scrollY / room, 0), 1) : 0;
      el.style.setProperty("--sb-read", read.toFixed(4));
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };

    paint();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
  }, []);

  return <div ref={ref} aria-hidden className="sb-progress" />;
}
