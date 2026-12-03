"use client";

import Link from "@principal/link";
import { IdCard, UserRound } from "lucide-react";

/**
 * "ID Type: Student / Staff" at the top of ID card printing. Student ID Print
 * and Employee ID Print did the same job for two lists, under two menu entries;
 * the menu has one "ID Card Print" now and this switches between them
 * (Principal BUG-144).
 */
export function IdTypeSwitch({ current }: { current: "student" | "staff" }) {
  const opts = [
    { key: "student" as const, label: "Student", href: "/students/id-print", icon: IdCard },
    { key: "staff" as const, label: "Staff", href: "/staff/id-print", icon: UserRound },
  ];
  return (
    <div className="flex flex-wrap items-center gap-3 print:hidden">
      <span className="text-sm font-semibold text-slate-600">ID Type</span>
      <div role="tablist" aria-label="ID type" className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1">
        {opts.map((o) =>
          o.key === current ? (
            <span key={o.key} role="tab" aria-selected className="inline-flex items-center gap-1.5 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-brand-700 shadow-sm">
              <o.icon className="h-4 w-4" /> {o.label}
            </span>
          ) : (
            <Link key={o.key} href={o.href} role="tab" aria-selected={false} className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold text-slate-500 hover:text-slate-700">
              <o.icon className="h-4 w-4" /> {o.label}
            </Link>
          ),
        )}
      </div>
    </div>
  );
}
