"use client";

import type { ReactNode } from "react";
import { cn } from "./lib/cn";

/**
 * A KPI tile that doubles as the filter for the list beneath it.
 *
 * Shared across portals so a screen never restates what a tile means: the count
 * it shows and the rows it reveals come from the caller's one predicate, and the
 * pressed ring is defined here rather than reinvented per page.
 *
 * The card classes match each portal's local `Card` exactly, so a row of these
 * sits in a grid of ordinary cards without looking different.
 */
export function FilterTile<T extends string>({
  value, label, count, active, onPick, tile, ring, icon, hint,
}: {
  /** The filter key this tile selects. */
  value: T;
  label: string;
  count: number | string;
  active: T;
  onPick: (v: T) => void;
  /** Icon chip colours, e.g. "bg-rose-50 text-rose-600". */
  tile: string;
  /** Ring colour when selected, e.g. "ring-rose-400". */
  ring: string;
  icon: ReactNode;
  /** Says what the filter shows when that is not simply "these N rows" — a
   *  count of submissions, say, filtering a list of assignments. */
  hint?: string;
}) {
  const on = active === value;
  return (
    <button
      type="button"
      onClick={() => onPick(value)}
      aria-pressed={on}
      aria-label={`Show ${(hint ?? label).toLowerCase()} (${count})`}
      title={hint}
      className="text-left"
    >
      <div
        className={cn(
          "flex items-center gap-4 rounded-2xl border border-slate-100 bg-white p-6 shadow-soft transition hover:shadow-md",
          on && `ring-2 ${ring}`,
        )}
      >
        <span className={cn("grid h-12 w-12 shrink-0 place-items-center rounded-xl", tile)}>{icon}</span>
        <div className="min-w-0">
          <p className="text-2xl font-bold text-ink-900">{count}</p>
          <p className="truncate text-sm text-slate-500">{label}</p>
        </div>
      </div>
    </button>
  );
}
