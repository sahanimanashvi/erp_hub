"use client";

import { useEffect, useRef } from "react";
import { Contact } from "@/components/sections/Contact";
import { newEventId, track } from "@/lib/track";

/**
 * Book a Demo — the lead form on a URL of its own.
 *
 * The form itself is not new: it is the same <Contact /> section the homepage
 * renders, and it still answers at /#contact for the links that already point
 * there. What this page adds is an address.
 *
 * An anchor cannot be measured. /#contact never registers as a pageview, so
 * GA4 could only ever show submissions with no denominator — no way to tell a
 * traffic problem from a form problem. With a real route, "people who reached
 * the form" and "people who sent it" become two numbers, and the gap between
 * them is the thing worth acting on. It also gives ads and email somewhere to
 * land that is not the middle of the homepage.
 */
export default function BookDemoPage() {
  // Meta's ViewContent: somebody reached the form. Once per page load; the ref
  // keeps a re-render (or React's dev double-effect) from counting it twice.
  // event_id pairs the Pixel's copy with the server's (marketing.py).
  const viewed = useRef(false);
  useEffect(() => {
    if (viewed.current) return;
    viewed.current = true;
    track("book_demo_viewed", { event_id: newEventId() });
  }, []);

  return (
    // No padding of its own: <Contact /> already carries py-24. bg-haze is the
    // same ground /demo uses, so the two demo routes share one surface.
    <div className="bg-haze">
      {/* The section's own heading is an h2 shared with the homepage; the
          page still needs one h1 that says what it is. */}
      <h1 className="sr-only">Book a demo of Skolar Bot — AI-powered School ERP</h1>
      <Contact />
    </div>
  );
}
