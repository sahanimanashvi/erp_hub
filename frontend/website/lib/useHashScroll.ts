"use client";

import { useEffect } from "react";

/**
 * Re-aims a deep link after the page has settled.
 *
 * The browser jumps to an #anchor as soon as the element exists, which on this
 * page is before the images above it have loaded and before the reveal
 * transitions have run. Anything that changes height above the target then
 * slides it out from under the viewport — /v2#roles landed 400px off, with the
 * section's heading up behind the nav.
 *
 * Two corrections rather than one: a quick one for layout that settles
 * immediately, and a later one for images that arrive over a slow connection.
 * `scrollIntoView` honours the `scroll-padding-top` on <html>, so the offset
 * for the sticky bar stays in CSS rather than being duplicated here.
 *
 * Silent when there is no hash, which is every ordinary visit.
 */
export function useHashScroll() {
  useEffect(() => {
    if (!window.location.hash) return;

    const aim = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      document.getElementById(id)?.scrollIntoView();
    };

    // "auto", not the smooth scroll the page sets: this is a correction to a
    // position the reader is already at, and animating it reads as the page
    // drifting on its own.
    const correct = () => {
      const html = document.documentElement;
      const previous = html.style.scrollBehavior;
      html.style.scrollBehavior = "auto";
      aim();
      html.style.scrollBehavior = previous;
    };

    const timers = [setTimeout(correct, 250), setTimeout(correct, 1200)];
    window.addEventListener("load", correct);
    return () => {
      timers.forEach(clearTimeout);
      window.removeEventListener("load", correct);
    };
  }, []);
}
