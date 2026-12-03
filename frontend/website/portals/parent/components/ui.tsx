"use client";

import { AlertCircle, Inbox, Loader2 } from "lucide-react";
import { cn } from "@skolar/ui";
import type { ReactNode } from "react";

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: string; action?: ReactNode }) {
  return (
    <div className="mb-8 flex items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div className={cn("rounded-2xl border border-slate-100 bg-white p-6 shadow-soft", className)}>
      {children}
    </div>
  );
}

export function StatCard({
  label,
  value,
  icon,
  accent = "brand",
}: {
  label: string;
  value: ReactNode;
  icon: ReactNode;
  accent?: "brand" | "green" | "amber";
}) {
  const accents = {
    brand: "bg-brand-50 text-brand-600",
    green: "bg-emerald-50 text-emerald-600",
    amber: "bg-amber-50 text-amber-600",
  } as const;
  return (
    <Card className="flex items-center gap-4">
      <span className={cn("grid h-12 w-12 place-items-center rounded-xl", accents[accent])}>{icon}</span>
      <div>
        <p className="text-2xl font-bold text-ink-900">{value}</p>
        <p className="text-sm text-slate-500">{label}</p>
      </div>
    </Card>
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

/**
 * What a page shows when the server could not be reached.
 *
 * An outage used to be rendered as an absence of data: with the API down,
 * /dashboard, /leave-requests and /documents all said "No child is linked to
 * your account yet", /certificates said "No certificates yet" and /courses
 * "No courses yet" — a parent of two children was told they had none. Only
 * /transport told the truth. Every route that reads the API now distinguishes
 * "nothing here" from "we could not ask".
 */
export function LoadFailed({ what, onRetry }: { what: string; onRetry?: () => void }) {
  return (
    <div className="grid place-items-center rounded-2xl border border-dashed border-red-200 bg-red-50/40 py-16 text-center">
      <AlertCircle className="h-8 w-8 text-red-400" />
      <p className="mt-3 font-medium text-red-800">Could not load {what}.</p>
      <p className="mt-1 text-sm text-red-600">
        This is a connection problem, not an empty record. Please check your network and try again.
      </p>
      {onRetry && (
        <button
          onClick={onRetry}
          className="mt-4 rounded-xl border border-red-200 bg-white px-4 py-2 text-sm font-semibold text-red-700 transition hover:bg-red-50"
        >
          Try again
        </button>
      )}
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
