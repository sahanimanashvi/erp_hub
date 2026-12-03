"use client";

/**
 * My Attendance: the employee's own marked days, month by month, and the late
 * arrivals and early departures the office logged on Late / Early Management,
 * with their time and reason (Principal BUG-63). Read-only; the office marks.
 */

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarCheck, CalendarX, Clock } from "lucide-react";
import { api } from "@skolar/api";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Spinner, StatCard } from "@staff/components/ui";

const pad = (n: number) => String(n).padStart(2, "0");
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const monthLabel = (m: string) => new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });
const dayLabel = (iso: string) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short" }) : "—");
const TONE: Record<string, "green" | "amber" | "slate"> = { present: "green", late: "amber", absent: "slate" };
const LABEL: Record<string, string> = { present: "Present", late: "Late", absent: "Absent" };

export default function MyAttendancePage() {
  const q = useQuery({ queryKey: ["my-staff-attendance"], queryFn: () => api.myStaffAttendance() });
  const [month, setMonth] = useState(thisMonth());

  const days = useMemo(() => (q.data?.days ?? []).filter((d) => d.date.startsWith(month)), [q.data, month]);
  const entries = useMemo(() => (q.data?.late_early ?? []).filter((e) => e.date.startsWith(month)), [q.data, month]);
  const count = (s: string) => days.filter((d) => d.status === s).length;
  // A late day is a day worked: it counts as attended.
  const attended = count("present") + count("late");

  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState message="Could not load your attendance." />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Attendance"
        subtitle="Your days as the school marked them, and any late arrival or early departure it logged."
        action={<input type="month" value={month} max={thisMonth()} onChange={(e) => setMonth(e.target.value || thisMonth())} aria-label="Month" className="h-11 rounded-xl border border-slate-200 px-3.5 text-sm outline-none focus:border-brand-500" />}
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label={`Days attended in ${monthLabel(month)}`} value={`${attended} / ${days.length}`} icon={<CalendarCheck className="h-6 w-6" />} accent="green" />
        <StatCard label="Late days" value={count("late")} icon={<Clock className="h-6 w-6" />} accent="amber" />
        <StatCard label="Absent days" value={count("absent")} icon={<CalendarX className="h-6 w-6" />} />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <h2 className="mb-3 font-semibold text-ink-900">Days</h2>
          {days.length === 0 ? (
            <EmptyState title="Nothing marked this month" hint="Days appear here once the office marks staff attendance." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {days.map((d) => (
                <li key={d.date} className="flex items-center justify-between py-2.5 text-sm">
                  <span className="text-ink-800">{dayLabel(d.date)}</span>
                  <Badge tone={TONE[d.status] ?? "slate"}>{LABEL[d.status] ?? d.status}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <h2 className="mb-3 font-semibold text-ink-900">Late arrivals and early departures</h2>
          {entries.length === 0 ? (
            <EmptyState title="None this month" hint="Late arrivals and early departures logged by the office show here." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {entries.map((e, i) => (
                <li key={`${e.date}-${e.time}-${i}`} className="py-2.5 text-sm">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-ink-800">{dayLabel(e.date)} · <span className="tabular-nums">{e.time || "—"}</span></span>
                    <Badge tone={e.type === "Late In" ? "amber" : "brand"}>{e.type || "—"}</Badge>
                  </div>
                  {(e.reason || e.marked) && (
                    <p className="mt-0.5 text-xs text-slate-500">{[e.reason, e.marked && `day marked ${e.marked}`].filter(Boolean).join(" · ")}</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
