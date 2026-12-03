"use client";

/** Shared bits for the control-plane pages: Servers, Subscriptions, AI. */

import type { ReactNode } from "react";

export const inp =
  "h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-ink-800 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-50";
export const btnPrimary =
  "inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50";
export const btnGhost =
  "inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50";
export const btnSmall =
  "inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50";

/** A labelled control. An `error` replaces the hint while it applies. */
export function Field({
  label, hint, error, children,
}: { label: string; hint?: string; error?: string | null; children: ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</label>
      {children}
      {error
        ? <p className="mt-1 text-xs font-medium text-rose-600" role="alert">{error}</p>
        : hint && <p className="mt-1 text-xs text-slate-400">{hint}</p>}
    </div>
  );
}

/** The red outline for a control whose value is refused. */
export const inpBad = "border-rose-300 focus:border-rose-400 focus:ring-rose-100";

/** 1234567 -> "1.23M"; tokens are read in millions, not digits. */
export function fmtTokens(n: number): string {
  if (!n) return "0";
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

/** Millionths of a dollar -> "$12.34". */
export function fmtUsd(micros: number): string {
  const usd = micros / 1_000_000;
  if (usd > 0 && usd < 0.01) return "< $0.01";
  return `$${usd.toFixed(2)}`;
}

export function fmtDate(s: string | null | undefined): string {
  if (!s) return "—";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function fmtWhen(s: string | null | undefined): string {
  if (!s) return "never";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function errorText(e: unknown, fallback = "That didn't work. Try again."): string {
  return e instanceof Error && e.message ? e.message : fallback;
}

/** A thin bar showing used against a cap (0 cap = no limit). */
export function UsageBar({ used, cap }: { used: number; cap: number }) {
  if (!cap) return <span className="text-xs text-slate-500">{fmtTokens(used)} · no limit</span>;
  const pct = Math.min(100, Math.round((used / cap) * 100));
  return (
    <div className="min-w-[120px]">
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full rounded-full ${pct >= 90 ? "bg-rose-500" : pct >= 70 ? "bg-amber-500" : "bg-brand-500"}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1 text-xs text-slate-500">{fmtTokens(used)} of {fmtTokens(cap)}</p>
    </div>
  );
}
