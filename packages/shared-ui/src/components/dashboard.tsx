"use client";

import type { ReactNode } from "react";
import { cn } from "../lib/cn";

/**
 * Dashboard chrome: the pastel canvas and the panel that sits on it.
 *
 * Scoped to dashboards on purpose. The portals' own `Card` is used by every
 * other screen — tables, forms, filter panels — so restyling it would drag the
 * whole product along behind the dashboards. These are separate pieces the
 * dashboard pages opt into.
 */

/**
 * The tinted canvas behind a dashboard.
 *
 * The negative margins cancel the shell's `<main>` padding (px-4 py-6 / sm:px-6
 * sm:py-8 / xl:px-10) and the matching padding puts it back, so the wash bleeds
 * to the window edge instead of sitting in a boxed-in panel. Those values track
 * the shell — if its padding changes, change these with it.
 */
export function DashWash({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "-mx-4 -mt-6 min-h-[calc(100vh-5rem)] px-4 pb-8 pt-6",
        "sm:-mx-6 sm:-mt-8 sm:px-6 sm:pb-10 sm:pt-8 xl:-mx-10 xl:px-10",
        "bg-gradient-to-b from-brand-50 via-sky-50/40 to-transparent",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** A dashboard section: softer, rounder and lighter-edged than the app-wide Card. */
export function DashCard({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        // min-w-0 so a wide table or long value can't stretch the grid track.
        "min-w-0 rounded-3xl border border-white/80 bg-white/85 p-4 shadow-[0_12px_40px_-28px_rgba(30,27,75,0.45)] backdrop-blur-sm sm:p-6",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * A dashboard's title block. `accent` is the small sparkle the reference sets
 * beside the page name — decorative, so it's hidden from screen readers.
 */
export function DashHeading({
  title,
  subtitle,
  action,
  accent,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  accent?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mb-6 flex flex-wrap items-start justify-between gap-3 sm:mb-8 sm:gap-4", className)}>
      <div className="min-w-0">
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">
          <span className="min-w-0 truncate">{title}</span>
          {accent && <span aria-hidden className="shrink-0">{accent}</span>}
        </h1>
        {subtitle && <p className="mt-1.5 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

/**
 * A screen's single main action — the hero's CTA treatment.
 *
 * Orange, not blue, on purpose: the marketing site reserves Primary Orange for
 * "Get Started" and keeps blue for the brand itself. Carrying that split into
 * the product means the one thing a page wants you to do looks the same here as
 * it does on the website.
 */
export const dashPrimaryBtn =
  "inline-flex h-11 items-center gap-2 rounded-full bg-gradient-to-r from-accent-400 to-accent-500 px-5 font-display text-sm font-semibold text-white shadow-[0_12px_30px_-10px_rgba(248,80,0,0.55)] transition hover:brightness-95";

/** Its quieter twin: white, hairline ring, same pill geometry. */
export const dashGhostBtn =
  "inline-flex h-11 items-center gap-2 rounded-full bg-white px-5 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-50 hover:ring-slate-300";

/**
 * Full-width "see everything" link at the foot of a panel. Carries no margin of
 * its own — the panel decides the gap above it.
 */
export const dashFootLink =
  "block rounded-2xl bg-slate-50 py-2.5 text-center text-sm font-semibold text-brand-700 ring-1 ring-slate-100 transition hover:bg-brand-50 hover:ring-brand-200";

/** A row inside a panel — schedule entries, assignments, notices. */
export const dashRow =
  "rounded-2xl border border-slate-100 bg-white transition hover:border-brand-200 hover:bg-brand-50/40";

/** Section title inside a panel. */
export const dashPanelTitle = "text-base font-bold tracking-tight text-ink-900";
