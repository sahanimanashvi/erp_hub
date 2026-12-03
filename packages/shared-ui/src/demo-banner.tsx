"use client";

/**
 * The wrapper the demo runs inside.
 *
 * A demo session signs in against the real backend as a real seeded user, so
 * from the dashboard down it is indistinguishable from a school's own login —
 * which is the point when you are showing the product, and a problem the moment
 * a visitor forgets which one they are looking at. They edit a mark, wonder
 * whether they just changed something real, and stop clicking; or they take the
 * seeded roster for their own data. This strip is the standing answer to "whose
 * school am I in?", and the way back out.
 *
 * It renders in every portal from the shared package rather than four times in
 * four shells, because a demo that says something different depending on which
 * portal you opened is the thing that makes a visitor doubt all four.
 */

import * as React from "react";
import { LogOut } from "lucide-react";
import { hubUrl, isDemoSession } from "./hub";

export function DemoBanner({
  onExit,
  note = "sample data — click anything, it's a sandbox",
}: {
  /**
   * How this portal ends a demo. Usually `logout` from its auth provider, which
   * already returns to the hub for sessions that began there. Left out, the
   * strip just navigates back to the hub and leaves the session alone.
   */
  onExit?: () => void;
  note?: string;
}) {
  // An effect, not a render-time read: sessionStorage does not exist on the
  // server, so asking during render renders `false` on the server and `true` on
  // the client — a hydration mismatch on every demo page load. Starting `false`
  // and flipping after mount costs one frame and is always correct.
  const [on, setOn] = React.useState(false);
  React.useEffect(() => setOn(isDemoSession()), []);

  if (!on) return null;

  return (
    <div
      role="status"
      className="flex h-9 items-center justify-between gap-3 border-b border-amber-200/80 bg-amber-50 px-4 text-amber-900 sm:px-6"
    >
      <p className="flex min-w-0 items-center gap-2 text-xs font-semibold">
        {/* A live dot rather than an icon: the one thing this strip has to say
            is that something is switched ON right now. */}
        <span className="relative flex h-2 w-2 shrink-0">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-500 opacity-60" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-amber-500" />
        </span>
        <span className="truncate">
          Demo mode
          {/* Dropped on a phone, where the strip has room for the state or the
              explanation but not both — and the state is the part that matters. */}
          <span className="hidden font-normal text-amber-700 sm:inline"> · {note}</span>
        </span>
      </p>

      <button
        type="button"
        onClick={() => {
          if (onExit) {
            onExit();
            return;
          }
          window.location.href = hubUrl();
        }}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold text-amber-800 transition hover:bg-amber-100 hover:text-amber-900"
      >
        Exit demo <LogOut className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
