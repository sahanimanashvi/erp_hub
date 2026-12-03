"use client";

/**
 * The shell's own "something is loading" indicator.
 *
 * `loading.tsx` covers the gap between clicking a nav item and the route
 * mounting, and a screen with a skeleton of its own covers its first fetch. But
 * plenty of screens fetch after they have already rendered their header — Student
 * Fee Payment, Student Attendance, View Report Card and the rest of the
 * filter-first pages — and on a slow connection those sat as a title and an
 * expanse of nothing, with no sign that anything was happening. Re-running a
 * filter on an already-loaded page had the same silence.
 *
 * Rather than add a spinner to fifty screens, the shell shows one: a slim
 * indeterminate bar under the top bar for as long as react-query has a request
 * in flight, announced once to assistive technology. A short delay before it
 * appears keeps a fast response from flashing it.
 */

import { useEffect, useState } from "react";
import { useIsFetching, useIsMutating } from "@tanstack/react-query";

/** Don't flash the bar for a request that answers almost immediately. */
const SHOW_AFTER_MS = 180;

export function LoadingBar() {
  const busy = useIsFetching() + useIsMutating() > 0;
  const [show, setShow] = useState(false);

  useEffect(() => {
    if (!busy) {
      setShow(false);
      return;
    }
    const t = setTimeout(() => setShow(true), SHOW_AFTER_MS);
    return () => clearTimeout(t);
  }, [busy]);

  if (!show) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="loading-bar"
      className="pointer-events-none sticky top-16 z-20 -mb-0.5 h-0.5 w-full overflow-hidden bg-brand-100 print:hidden"
    >
      <span className="block h-full w-1/3 animate-[loading-sweep_1.1s_ease-in-out_infinite] rounded-full bg-gradient-to-r from-brand-400 to-brand-600" />
      <span className="sr-only">Loading…</span>
    </div>
  );
}
