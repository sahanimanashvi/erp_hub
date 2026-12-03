"use client";

import type { ReactNode } from "react";
import { CalendarCheck, ClipboardList, ListChecks } from "lucide-react";
import Link from "@staff/link";
import { usePathname } from "@staff/navigation";

/*  Attendance is one module with three tabs (Teacher TEST 2 BUG-004 and BUG-005).
 *
 *  Period Attendance and Attendance Records were menu items of their own, two
 *  small modules beside Attendance in the sidebar. They are tabs of it now, one
 *  Attendance entry in the menu. The tabs are routes, so /attendance/periods and
 *  /attendance/records still open where they always did, now inside this layout.  */
const TABS = [
  { href: "/attendance", label: "Mark", hint: "Daily register", icon: CalendarCheck },
  { href: "/attendance/periods", label: "Period", hint: "Your periods", icon: ListChecks },
  { href: "/attendance/records", label: "Records", hint: "Month by month", icon: ClipboardList },
] as const;

export default function AttendanceLayout({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const current = [...TABS].sort((a, b) => b.href.length - a.href.length)
    .find((t) => pathname === t.href || pathname.startsWith(t.href + "/"))?.href ?? "/attendance";

  return (
    <>
      <div className="mb-4">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Attendance</h1>
      </div>
      <nav role="tablist" aria-label="Attendance" className="mb-6 flex gap-1 overflow-x-auto border-b border-slate-200">
        {TABS.map((t) => {
          const on = t.href === current;
          const Icon = t.icon;
          return (
            <Link
              key={t.href}
              href={t.href}
              role="tab"
              aria-selected={on}
              aria-current={on ? "page" : undefined}
              className={`-mb-px inline-flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition ${on ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-ink-800"}`}
            >
              <Icon className="h-4 w-4" />
              {t.label}
              <span className="hidden text-xs font-normal text-slate-400 sm:inline">{t.hint}</span>
            </Link>
          );
        })}
      </nav>
      {children}
    </>
  );
}
