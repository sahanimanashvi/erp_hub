"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Mouse parallax, for the desktop only.
 *
 * The pointer's distance from the centre of this box is published as two CSS
 * variables on the wrapper; anything inside with `.sb-par` moves by them,
 * scaled by its own `--pd` depth. So the effect is opt-in per element, costs
 * one style write per frame however many elements read it, and no element
 * needs a React re-render to move.
 *
 * Off where it would be wrong rather than merely unnoticed: a coarse pointer
 * (a finger has no hover position to read), and reduced motion.
 */
export function ParallaxScope({
  children,
  className = "",
  strength = 14,
}: {
  children: ReactNode;
  /** Largest travel in px, at --pd: 1. */
  strength?: number;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!window.matchMedia?.("(pointer: fine)").matches) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let frame = 0;
    let x = 0;
    let y = 0;
    const paint = () => {
      frame = 0;
      el.style.setProperty("--px", `${x.toFixed(2)}px`);
      el.style.setProperty("--py", `${y.toFixed(2)}px`);
    };
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      // −1 … 1 from the centre, so the travel is symmetrical whatever the size.
      x = ((e.clientX - (r.left + r.width / 2)) / (r.width / 2)) * strength;
      y = ((e.clientY - (r.top + r.height / 2)) / (r.height / 2)) * strength;
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const onLeave = () => {
      x = 0;
      y = 0;
      if (!frame) frame = requestAnimationFrame(paint);
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    el.addEventListener("pointerleave", onLeave);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerleave", onLeave);
    };
  }, [strength]);

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  );
}
