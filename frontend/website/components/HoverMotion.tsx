"use client";

import { useEffect } from "react";
import { animate, motionValue, type MotionValue } from "motion";

/**
 * Pointer motion for the whole marketing site, mounted once in the root layout
 * beside RevealController.
 *
 *   • Spotlight — a card glows softly where the pointer is.
 *   • Magnetic — a pill button leans a few pixels toward the pointer and
 *     springs back (Motion's spring) when it leaves.
 *
 * HOVER ONLY, BY CONSTRUCTION. Nothing here runs on the server or before the
 * pointer moves, so the server HTML, the page with JS off and the page for a
 * finger (coarse pointer) or with reduced motion are exactly as drawn.
 *
 * No markup opts in. One delegated pointermove listener finds the card or
 * button under the pointer by its computed shape, measured once per element
 * and cached, so every page — and content a carousel swaps in later — is
 * covered without touching each component.
 *
 * Nothing it writes collides with the design's own motion: the glow is a
 * ::after the element did not already use, and the magnetic pull moves the
 * individual `translate` property, which composes with Tailwind's hover lift
 * (`transform`) and .sb-press instead of overwriting them.
 */

const PULL = 0.22; // share of the pointer's offset from the button's centre
const MAX_PULL = 7; // px
const SPRING = { type: "spring", stiffness: 260, damping: 18, mass: 0.6 } as const;

const radius = (cs: CSSStyleDeclaration) => parseFloat(cs.borderTopLeftRadius) || 0;
// Channels of a computed rgb()/rgba() colour; [] for anything else.
const channels = (c: string) =>
  (c.match(/rgba?\(([^)]+)\)/)?.[1] ?? "").split(/[ ,/]+/).filter(Boolean).map(parseFloat);
const opaque = (c: string) => {
  const ch = channels(c);
  return ch.length >= 3 && (ch[3] ?? 1) > 0.4;
};
const dark = (c: string) => {
  const [r = 255, g = 255, b = 255] = channels(c);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 110;
};
const outlined = (cs: CSSStyleDeclaration) =>
  parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== "none" && opaque(cs.borderTopColor);

/** A card: rounded, card-sized, drawn (fill, border or shadow), not a pill. */
function isCard(el: HTMLElement): boolean {
  if (el.closest("form, nav, header, footer, [data-no-hover-motion]")) return false;
  const r = el.getBoundingClientRect();
  if (r.width < 180 || r.height < 90 || r.width > window.innerWidth * 0.86) return false;
  const cs = getComputedStyle(el);
  const rad = radius(cs);
  if (rad < 12 || rad >= r.height / 2 - 1) return false;
  const drawn = opaque(cs.backgroundColor) || outlined(cs) || cs.boxShadow !== "none";
  if (!drawn) return false;
  if (getComputedStyle(el, "::after").content !== "none") return false; // its ::after is taken
  if (el.querySelector("input, textarea, select, video, iframe")) return false;
  // A frame round a screenshot is a picture, not a card: no glow over it.
  for (const m of Array.from(el.querySelectorAll("img"))) {
    const b = m.getBoundingClientRect();
    if (b.width * b.height > r.width * r.height * 0.5) return false;
  }
  // The glow needs a positioned box. Making a static card relative is only
  // safe when nothing inside it is absolutely placed against an outer box.
  if (cs.position === "static") {
    const abs = Array.from(el.querySelectorAll<HTMLElement>("*")).some((n) => {
      const p = getComputedStyle(n).position;
      return p === "absolute" || p === "fixed";
    });
    if (abs) return false;
    el.style.position = "relative";
  }
  el.classList.add("sb-spot");
  if (dark(cs.backgroundColor)) el.classList.add("sb-spot-dark");
  return true;
}

/** A button: a link or button drawn as a filled or outlined pill. */
function isMagnetic(el: HTMLElement): boolean {
  if (el.closest("form, [role=tablist], [data-no-hover-motion]")) return false;
  if (el.matches("[role=tab], [aria-pressed], [aria-selected], [aria-expanded]")) return false;
  const r = el.getBoundingClientRect();
  if (r.height < 34 || r.height > 72 || r.width > 380) return false;
  const cs = getComputedStyle(el);
  if (radius(cs) < r.height / 2 - 1) return false;
  return opaque(cs.backgroundColor) || cs.backgroundImage !== "none" || outlined(cs);
}

export function HoverMotion() {
  useEffect(() => {
    if (!window.matchMedia?.("(pointer: fine)").matches) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const cards = new WeakMap<HTMLElement, boolean>();
    const pills = new WeakMap<HTMLElement, boolean>();
    const springs = new WeakMap<HTMLElement, { x: MotionValue<number>; y: MotionValue<number> }>();

    let card: HTMLElement | null = null;
    let pill: HTMLElement | null = null;
    let frame = 0;
    let last: PointerEvent | null = null;

    const classify = <T extends HTMLElement>(map: WeakMap<T, boolean>, el: T, test: (el: T) => boolean) => {
      let v = map.get(el);
      if (v === undefined) {
        v = test(el);
        map.set(el, v);
      }
      return v;
    };

    const findCard = (from: Element | null): HTMLElement | null => {
      for (let n = from as HTMLElement | null; n && n !== document.body; n = n.parentElement) {
        if (classify(cards, n, isCard)) return n;
      }
      return null;
    };

    // One pair of motion values per button: animating a value that is already
    // moving retargets its spring and keeps the velocity, so following the
    // pointer frame by frame stays one smooth motion.
    const pullTo = (el: HTMLElement, x: number, y: number) => {
      let s = springs.get(el);
      if (!s) {
        s = { x: motionValue(0), y: motionValue(0) };
        const { x: mx, y: my } = s;
        const write = () => {
          const [vx, vy] = [mx.get(), my.get()];
          el.style.translate = Math.abs(vx) < 0.05 && Math.abs(vy) < 0.05 ? "" : `${vx.toFixed(2)}px ${vy.toFixed(2)}px`;
        };
        mx.on("change", write);
        my.on("change", write);
        springs.set(el, s);
      }
      animate(s.x, x, SPRING);
      animate(s.y, y, SPRING);
    };

    const paint = () => {
      frame = 0;
      const e = last;
      if (!e) return;
      const target = e.target instanceof Element ? e.target : null;

      const nextCard = findCard(target);
      if (card && card !== nextCard) card.removeAttribute("data-spot");
      card = nextCard;
      if (card) {
        const b = card.getBoundingClientRect();
        card.style.setProperty("--mx", `${e.clientX - b.left}px`);
        card.style.setProperty("--my", `${e.clientY - b.top}px`);
        card.setAttribute("data-spot", "on");
      }

      const btn = target?.closest<HTMLElement>("a[href], button") ?? null;
      const nextPill = btn && classify(pills, btn, isMagnetic) ? btn : null;
      if (pill && pill !== nextPill) pullTo(pill, 0, 0);
      pill = nextPill;
      if (pill) {
        const b = pill.getBoundingClientRect();
        const clamp = (v: number) => Math.max(-MAX_PULL, Math.min(MAX_PULL, v));
        pullTo(pill, clamp((e.clientX - (b.left + b.width / 2)) * PULL), clamp((e.clientY - (b.top + b.height / 2)) * PULL));
      }
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      last = e;
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const onLeave = () => {
      last = null;
      card?.removeAttribute("data-spot");
      if (pill) pullTo(pill, 0, 0);
      card = pill = null;
    };

    document.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", onLeave);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", onLeave);
      onLeave();
    };
  }, []);

  return null;
}
