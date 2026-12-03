"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * One homepage section, kept within one screen on a laptop or desktop (lg and
 * up, landscape): a section taller than the window is zoomed down to fit
 * (never below MIN_ZOOM, so text stays readable). A shorter one is left at its
 * own height — stretching it to a full screen left wide white bands between
 * sections. The sections the nav links to fill the screen themselves.
 *
 * `zoom`, not a scale transform: it changes the layout size too, so the page
 * below closes up instead of leaving the section's old height as a gap, and a
 * width of 100% still fills the window. Phones and portrait tablets are left
 * as they are — there a section is read by scrolling.
 */
const MIN_ZOOM = 0.72;

export function ScreenFrame({ children }: { children: ReactNode }) {
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = frame.current;
    const section = el?.firstElementChild as HTMLElement | null;
    if (!el || !section) return;

    let zoom = 1;
    const fit = () => {
      const on = window.innerWidth >= 1024 && window.innerWidth > window.innerHeight;
      if (!on) {
        if (zoom !== 1) section.style.removeProperty("zoom");
        el.style.removeProperty("min-height");
        zoom = 1;
        return;
      }
      // The rendered height divided by the zoom it already has is its natural height.
      const natural = section.getBoundingClientRect().height / zoom;
      // A couple of pixels in hand, so rounding never lets a sliver of the next section show.
      const next = Math.max(MIN_ZOOM, Math.min(1, (window.innerHeight - 2) / natural));
      if (Math.abs(next - zoom) < 0.005) return;
      zoom = next;
      // A zoomed section is fitted a pixel or two short of the window (see
      // above); the frame keeps the full screen so the next one never peeks.
      if (zoom === 1) {
        section.style.removeProperty("zoom");
        el.style.removeProperty("min-height");
      } else {
        section.style.setProperty("zoom", zoom.toFixed(3));
        el.style.setProperty("min-height", "100vh");
      }
    };

    fit();
    const ro = new ResizeObserver(() => fit());
    ro.observe(section);
    window.addEventListener("resize", fit);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);

  return (
    <div ref={frame}>
      {children}
    </div>
  );
}
