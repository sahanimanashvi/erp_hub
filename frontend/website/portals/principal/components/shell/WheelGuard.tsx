"use client";

import { useEffect } from "react";

/**
 * The mouse wheel scrolls the page, everywhere in the portal (Principal BUG-001).
 *
 * A number box that has focus takes the wheel for itself in Chrome and Edge:
 * scrolling down a form with the pointer resting on "Max marks", "Capacity" or
 * "Amount" changed the number instead of moving the page, and nothing on screen
 * said why the page would not scroll. The portal has close to a hundred such
 * boxes, so this is applied from the shell once rather than per field: a wheel
 * turned over a focused number box leaves the box (keeping the value as it
 * was) and the page scrolls as it does over any other field. The arrow keys
 * still step the number.
 *
 * Its partner is in globals.css: dialogs, option lists and menus keep their own
 * scrolling, so reaching the end of one no longer carries on scrolling the page
 * behind it to the bottom.
 */
export function WheelGuard() {
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      const el = e.target;
      if (el instanceof HTMLInputElement && el.type === "number" && el === document.activeElement) el.blur();
    };
    // Passive: the page's own scroll must never wait on this listener.
    document.addEventListener("wheel", onWheel, { capture: true, passive: true });
    return () => document.removeEventListener("wheel", onWheel, { capture: true });
  }, []);
  return null;
}
