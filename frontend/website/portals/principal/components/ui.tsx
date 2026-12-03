"use client";

import Link from "@principal/link";
import { AlertCircle, Inbox, Loader2, Sparkles, User } from "lucide-react";
import { cn } from "@skolar/ui";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useState, type ReactNode } from "react";

/**
 * Circular avatar. Shows the person's uploaded photo when one exists; otherwise a
 * neutral person icon — no generated or placeholder faces. `seed` is accepted for
 * backward-compatibility with existing call sites but no longer used.
 */
export function Avatar({
  name, photoUrl, className = "h-9 w-9",
}: { name: string; photoUrl?: string | null; seed?: string; className?: string }) {
  const [ok, setOk] = useState(true);
  const showPhoto = !!photoUrl && ok;
  return (
    <span className={cn("relative inline-grid shrink-0 place-items-center overflow-hidden rounded-full bg-slate-100 text-slate-400", className)}>
      {showPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={photoUrl as string}
          alt={name}
          onError={() => setOk(false)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ) : initials(name) ? (
        <span aria-label={name} className="select-none font-semibold uppercase leading-none text-slate-500" style={{ fontSize: "0.42em" }}>{initials(name)}</span>
      ) : (
        <User className="h-1/2 w-1/2" aria-label={name} />
      )}
    </span>
  );
}

/** "Aarav Sharma" → "AS"; used as the avatar when no photo is on record. */
function initials(name: string): string {
  return name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0] ?? "").join("");
}

/**
 * A student's avatar + name that links to their profile (/students/[id]).
 * Use anywhere a real student is listed so the profile is one click away.
 */
export function StudentLink({
  id, name, photoUrl, sub, className = "h-9 w-9",
}: { id: string; name: string; seed?: string; photoUrl?: string | null; sub?: string; className?: string }) {
  return (
    <Link href={`/students/${id}`} className="group flex items-center gap-3" title="Open profile">
      <Avatar name={name} photoUrl={photoUrl} className={className} />
      <div className="min-w-0">
        <p className="truncate font-medium text-ink-800 group-hover:text-brand-700 group-hover:underline">{name}</p>
        {sub && <p className="truncate text-xs text-slate-400">{sub}</p>}
      </div>
    </Link>
  );
}

/**
 * Placeholder for an ERP module that is part of the roadmap but not yet built out.
 * Keeps the full navigation present and honest — each module ships one at a time.
 */
/** The title goes to the top bar (see PageTitle); only the action, if any, stays on the page. */
export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <>
      <PageTitle>{title}</PageTitle>
      {/* The heading itself now lives in the top bar (see PageTitle), but the
          line under it does not: moving the title out dropped the `subtitle`
          this component used to render, and with it the sentence that tells a
          reader what each screen is for. It stays on the page, where it was. */}
      {subtitle && <p className="mb-4 text-sm text-slate-500">{subtitle}</p>}
      {action && <div className="mb-6 flex justify-end">{action}</div>}
    </>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    // min-w-0: as a grid/flex item a card must take the width it's given, never
    // stretch the layout to fit a wide table, chart axis or long unbroken value.
    <div className={cn("min-w-0 rounded-2xl border border-slate-100 bg-white p-4 shadow-soft sm:p-6", className)}>
      {children}
    </div>
  );
}

/**
 * A KPI: the figure over what it counts, in a small card. No icon — the label
 * says what it is. Lay several out in `statGrid`, which tints each card in turn.
 */
export function StatCard({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3">
      <p className="truncate text-xl font-bold leading-tight text-ink-900">{value}</p>
      <p className="mt-0.5 truncate text-xs text-slate-500">{label}</p>
      {hint && <p className="mt-0.5 truncate text-[11px] text-slate-400">{hint}</p>}
    </div>
  );
}

// The cards take the brand blue, the brand orange, then four quieter tints, in turn.
const statTints = [
  "[&>*:nth-child(6n+2)]:border-accent-100 [&>*:nth-child(6n+2)]:bg-accent-50",
  "[&>*:nth-child(6n+3)]:border-emerald-100 [&>*:nth-child(6n+3)]:bg-emerald-50",
  "[&>*:nth-child(6n+4)]:border-violet-100 [&>*:nth-child(6n+4)]:bg-violet-50",
  "[&>*:nth-child(6n+5)]:border-amber-100 [&>*:nth-child(6n+5)]:bg-amber-50",
  "[&>*:nth-child(6n+6)]:border-teal-100 [&>*:nth-child(6n+6)]:bg-teal-50",
].join(" ");

export const statGrid = `grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 ${statTints}`;

/** `statGrid` for the dashboard, whose tiles hold full rupee amounts: one per row on a narrow phone (RPT-032). */
export const dashboardStatGrid = `grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 ${statTints}`;

/**
 * The KPI cards and the page's action buttons on one row — cards from the left,
 * buttons on the right — so neither leaves a row half empty. Wraps on narrow screens.
 */
export function StatsBar({ actions, className, children }: { actions?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-3", className)}>
      {/* One tile per row on a phone. Two-up squeezed each tile to about 90px,
          which truncated every label: "Teaching Staff" and "Non-Teaching
          Staff" both read "8" above "Teac..." and "Non-...", so the principal
          saw five numbers with no way to tell which was which (HR-051, and
          ATT-190 on the attendance tiles). From `sm:` up the auto-fill track
          decides, exactly as before. */}
      <div className={`grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(10.5rem,11.5rem))] ${statTints}`}>
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center justify-end gap-2">{actions}</div>}
    </div>
  );
}

export function Spinner() {
  return (
    <div className="grid place-items-center py-20">
      <Loader2 className="h-7 w-7 animate-spin text-brand-600" />
    </div>
  );
}

export function EmptyState({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="grid place-items-center rounded-2xl border border-dashed border-slate-200 py-16 text-center">
      <Inbox className="h-8 w-8 text-slate-300" />
      <p className="mt-3 font-medium text-slate-700">{title}</p>
      {hint && <p className="mt-1 text-sm text-slate-400">{hint}</p>}
    </div>
  );
}

export function ErrorState({ message }: { message: string }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
      <AlertCircle className="h-5 w-5 shrink-0" />
      {message}
    </div>
  );
}

export function Badge({ children, tone = "slate" }: { children: ReactNode; tone?: "slate" | "green" | "amber" | "brand" }) {
  const tones = {
    slate: "bg-slate-100 text-ink-700",
    green: "bg-emerald-100 text-emerald-700",
    amber: "bg-amber-100 text-amber-700",
    brand: "bg-brand-100 text-brand-700",
  } as const;
  return (
    <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium", tones[tone])}>
      {children}
    </span>
  );
}

export function Button({
  children,
  onClick,
  disabled,
  variant = "primary",
  type = "button",
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: "primary" | "secondary";
  type?: "button" | "submit";
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold transition disabled:opacity-60",
        variant === "primary"
          ? "bg-brand-600 text-white hover:bg-brand-700"
          : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50",
      )}
    >
      {children}
    </button>
  );
}
