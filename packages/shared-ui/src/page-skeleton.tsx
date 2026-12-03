import { cn } from "./lib/cn";

/**
 * What a route renders while its chunk and data are loading.
 *
 * Without a `loading.tsx` in the App Router, Next keeps the *previous* page on
 * screen until the next one is fully ready — so a sidebar click looks like
 * nothing happened for a beat, then the whole page swaps. This gives the
 * navigation an immediate response instead.
 *
 * Deliberately generic: one skeleton serves every route in a portal, so it
 * shapes like a heading, a row of tiles and a table without pretending to know
 * which page is coming.
 */
export function PageSkeleton({
  tiles = 4,
  rows = 6,
  className,
}: {
  /** Stat tiles above the panel. 0 hides the row. */
  tiles?: number;
  /** Placeholder table rows. */
  rows?: number;
  className?: string;
}) {
  return (
    <div className={cn("w-full animate-pulse space-y-6", className)} aria-hidden>
      {/* Heading */}
      <div className="space-y-2">
        <div className="h-7 w-56 rounded-lg bg-slate-200" />
        <div className="h-4 w-80 rounded bg-slate-100" />
      </div>

      {tiles > 0 && (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: tiles }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 rounded-2xl border border-slate-100 bg-white p-5">
              <div className="h-12 w-12 shrink-0 rounded-xl bg-slate-100" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-6 w-16 rounded bg-slate-200" />
                <div className="h-3 w-24 rounded bg-slate-100" />
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-2xl border border-slate-100 bg-white">
        <div className="border-b border-slate-100 px-5 py-4">
          <div className="h-5 w-40 rounded bg-slate-200" />
        </div>
        <div className="divide-y divide-slate-50">
          {Array.from({ length: rows }).map((_, i) => (
            <div key={i} className="flex items-center gap-4 px-5 py-3.5">
              <div className="h-9 w-9 shrink-0 rounded-lg bg-slate-100" />
              <div className="min-w-0 flex-1 space-y-2">
                {/* Staggered widths so the block doesn't read as a solid slab. */}
                <div className="h-4 rounded bg-slate-200" style={{ width: `${55 - (i % 3) * 12}%` }} />
                <div className="h-3 w-24 rounded bg-slate-100" />
              </div>
              <div className="h-6 w-20 shrink-0 rounded-full bg-slate-100" />
            </div>
          ))}
        </div>
      </div>

      <span className="sr-only">Loading…</span>
    </div>
  );
}
