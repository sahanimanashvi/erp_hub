"use client";

import type { MouseEvent, ReactNode } from "react";
import { cn } from "../lib/cn";

/**
 * The KPI card every portal's dashboard is built from.
 *
 * Each portal used to hand-roll its own — a white box, a tinted icon square, a
 * number — so six dashboards drifted into six slightly different cards. This is
 * the one card: a pastel wash, the icon on a raised white tile, and room for a
 * caption and a trend line under the figure.
 *
 * The sparkline only draws when real `spark` data is handed to it. A curve is
 * read as history, so an invented one would be a lie about the data; a card
 * without a series simply doesn't get one.
 */
export type StatTone = "violet" | "sky" | "emerald" | "amber" | "rose" | "slate";

const TONES: Record<StatTone, { wash: string; ring: string; icon: string; delta: string; stroke: string }> = {
  violet: { wash: "from-brand-100 via-brand-50 to-white", ring: "ring-brand-100", icon: "text-brand-600", delta: "text-brand-700", stroke: "#0054F8" },
  sky: { wash: "from-sky-100 via-sky-50 to-white", ring: "ring-sky-100", icon: "text-sky-600", delta: "text-sky-700", stroke: "#0284c7" },
  emerald: { wash: "from-emerald-100 via-emerald-50 to-white", ring: "ring-emerald-100", icon: "text-emerald-600", delta: "text-emerald-700", stroke: "#059669" },
  amber: { wash: "from-amber-100 via-amber-50 to-white", ring: "ring-amber-100", icon: "text-amber-600", delta: "text-amber-700", stroke: "#d97706" },
  rose: { wash: "from-rose-100 via-rose-50 to-white", ring: "ring-rose-100", icon: "text-rose-600", delta: "text-rose-700", stroke: "#e11d48" },
  slate: { wash: "from-slate-100 via-slate-50 to-white", ring: "ring-slate-200", icon: "text-ink-700", delta: "text-ink-700", stroke: "#64748b" },
};

/** A trend curve over `values`, normalised to the box. Flat series draw flat. */
function Spark({ values, stroke }: { values: number[]; stroke: string }) {
  if (values.length < 2) return null;
  const w = 68;
  const h = 26;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const pts = values.map((v, i) => {
    const x = (i / (values.length - 1)) * w;
    const y = h - ((v - lo) / span) * (h - 4) - 2;
    return [x, y] as const;
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`).join(" ");
  const id = `sp-${stroke.replace("#", "")}`;
  return (
    <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} className="pointer-events-none absolute bottom-3 right-3 opacity-90" aria-hidden>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.28" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line} L${w} ${h} L0 ${h} Z`} fill={`url(#${id})`} />
      <path d={line} fill="none" stroke={stroke} strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function StatTile({
  label,
  value,
  icon,
  tone = "violet",
  delta,
  spark,
  loading = false,
  className,
  href,
  onNavigate,
}: {
  label: string;
  value: ReactNode;
  icon: ReactNode;
  tone?: StatTone;
  /** Short caption under the figure — what it counts, or how it moved. */
  delta?: string;
  /** Real series behind the figure. Omit and no curve is drawn. */
  spark?: number[];
  loading?: boolean;
  className?: string;
  /**
   * The module this figure was counted from. Set it and the tile becomes a way
   * in: a count is a question — "391 students, which ones?" — and the answer is
   * always a page the portal already has. Leave it off for a figure with no
   * list behind it, so the tile stays honestly inert rather than tempting a
   * click that goes nowhere.
   *
   * Route names differ per portal, so the host owns the mapping — this package
   * has no Next dependency and cannot know them.
   */
  href?: string;
  /**
   * Client-side navigation (e.g. next/navigation's router.push), same
   * convention as NotificationBell. Without it the anchor still works, it just
   * costs a full page load.
   */
  onNavigate?: (href: string) => void;
}) {
  const t = TONES[tone];
  // A real <a> when it leads somewhere, so the whole card is one target and
  // middle-click, ⌘-click, Tab and a screen reader all behave the way they do
  // on any link. onNavigate only intercepts a PLAIN left click — modified
  // clicks fall through to the browser, or "open in new tab" would silently
  // navigate this one instead.
  const Tag = href ? "a" : "div";
  return (
    <Tag
      {...(href
        ? {
            href,
            onClick: (e: MouseEvent) => {
              if (!onNavigate) return;
              if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
              e.preventDefault();
              onNavigate(href);
            },
          }
        : {})}
      className={cn(
        // min-w-0: as a grid item the card takes the width it is given, so a long
        // value like "₹1,86,000" never stretches the row.
        "relative min-w-0 overflow-hidden rounded-3xl bg-gradient-to-br p-4 ring-1 transition sm:p-5",
        "hover:-translate-y-0.5 hover:shadow-soft",
        // Only a tile that goes somewhere says so — the lift above is on every
        // tile, but the pointer and the focus ring are the parts that promise a
        // destination.
        href && "cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2",
        t.wash,
        t.ring,
        className,
      )}
    >
      <div className="flex items-center gap-2.5 sm:gap-3.5">
        <span className={cn("grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-white/90 shadow-sm sm:h-12 sm:w-12 sm:rounded-2xl", t.icon)}>
          {icon}
        </span>
        <div className="min-w-0">
          {loading ? (
            // Same element and type classes as the figure below, so the line box
            // is the exact height the value will take: the tile must not grow
            // (and shove the page down) the moment its number arrives.
            <p className="truncate text-lg font-bold leading-tight sm:text-2xl">
              <span className="inline-block h-[1em] w-16 animate-pulse rounded-lg bg-white/70 align-middle" />
            </p>
          ) : (
            // Step the figure down on narrow screens before truncating it: a
            // two-up grid on a 390px phone leaves ~170px per tile, and
            // "₹39,82,000" at text-2xl clipped to "₹39,…". A money figure is the
            // one thing on a tile that must never be half-shown; `title` keeps
            // the full value reachable if it still overflows.
            <p
              title={typeof value === "string" ? value : undefined}
              className="truncate text-lg font-bold leading-tight text-ink-900 sm:text-2xl"
            >
              {value}
            </p>
          )}
          <p className="truncate text-xs text-ink-700 sm:text-sm">{label}</p>
        </div>
      </div>
      {delta && <p className={cn("mt-2 truncate text-[11px] font-semibold sm:text-xs", t.delta)}>{delta}</p>}
      {spark && spark.length > 1 && <Spark values={spark} stroke={t.stroke} />}
    </Tag>
  );
}
