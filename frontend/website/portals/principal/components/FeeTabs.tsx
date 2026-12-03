"use client";

import Link from "@principal/link";
import { CalendarDays, FileSpreadsheet, ListChecks, Wallet } from "lucide-react";

/**
 * Two Fees pages that do one job for two views, joined under one menu entry
 * with a tab each. Each tab keeps its own address, so the old links still open
 * (the same shape as DesignTabs, Principal BUG-143).
 */
type Tab<K extends string> = { key: K; label: string; href: string; icon: typeof Wallet };

function RouteTabs<K extends string>({ label, tabs, current }: { label: string; tabs: Tab<K>[]; current: K }) {
  return (
    <div role="tablist" aria-label={label} className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 print:hidden">
      {tabs.map((t) =>
        t.key === current ? (
          <span key={t.key} role="tab" aria-selected className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-brand-700 shadow-sm">
            <t.icon className="h-4 w-4" /> {t.label}
          </span>
        ) : (
          <Link key={t.key} href={t.href} role="tab" aria-selected={false} className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-slate-500 hover:text-slate-700">
            <t.icon className="h-4 w-4" /> {t.label}
          </Link>
        ),
      )}
    </div>
  );
}

/** Fee Payment: Student Fee Payment and Monthly Fee Payment were two menu entries (sheet round 9, BUG-40). */
export function FeePaymentTabs({ current }: { current: "all" | "monthly" }) {
  return (
    <RouteTabs
      label="Fee payment"
      current={current}
      tabs={[
        { key: "all", label: "All Fees", href: "/payments/student-fee", icon: Wallet },
        { key: "monthly", label: "Monthly Fees", href: "/payments/monthly-fee", icon: CalendarDays },
      ]}
    />
  );
}

/** Due payment Excel: the all-dues and the per-fee-head detail reports were two menu entries (sheet round 9, BUG-48). */
export function DueReportTabs({ current }: { current: "all" | "detail" }) {
  return (
    <RouteTabs
      label="Due payment report"
      current={current}
      tabs={[
        { key: "all", label: "All Due Payments", href: "/reports/due-payment", icon: FileSpreadsheet },
        { key: "detail", label: "Due Detail (by fee head)", href: "/reports/due-payment-detail", icon: ListChecks },
      ]}
    />
  );
}
