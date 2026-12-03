"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Loader2, Search, Users } from "lucide-react";
import Link from "@principal/link";
import { api, type StaffRecord } from "@skolar/api";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const BADGE: Record<string, string> = {
  present: "bg-emerald-50 text-emerald-700", late: "bg-amber-50 text-amber-700", absent: "bg-rose-50 text-rose-700",
};
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const fullName = (s: StaffRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();
const fmt = (d: string) => new Date(d + "T00:00").toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });

export default function ViewEmployeeAttendancePage() {
  const today = new Date().toLocaleDateString("en-CA");
  const monthAgo = new Date(Date.now() - 29 * 864e5).toLocaleDateString("en-CA");
  const [employee, setEmployee] = useState("");
  const [start, setStart] = useState(monthAgo);
  const [end, setEnd] = useState(today);
  const [query, setQuery] = useState<{ id: string; start: string; end: string } | null>(null);

  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  // Late-in / early-out entries (Attendance → Late/Early) for the same person,
  // keyed by day, so the record shows the time behind a Late mark.
  const lateEarlyQ = useQuery({ queryKey: ["records", "attendance-late-early"], queryFn: () => api.moduleRecords("attendance-late-early") });
  const attQ = useQuery({
    queryKey: ["attendance-range", "staff", query?.start, query?.end],
    queryFn: () => api.attendanceRange(query!.start, query!.end, "staff"),
    enabled: !!query,
  });

  const staff = (staffQ.data?.items ?? []) as StaffRecord[];
  const selected = staff.find((s) => s.id === query?.id) ?? null;

  const records = useMemo(() => {
    if (!query) return [];
    return (attQ.data ?? []).filter((r) => r.person_id === query.id).sort((a, b) => b.date.localeCompare(a.date));
  }, [attQ.data, query]);

  const counts = useMemo(() => {
    const c = { present: 0, late: 0, absent: 0 };
    records.forEach((r) => { c[r.status] += 1; });
    return c;
  }, [records]);
  const notesOn = useMemo(() => {
    const m = new Map<string, string[]>();
    (lateEarlyQ.data ?? []).forEach((r) => {
      const d = r.data as Record<string, unknown>;
      if (String(d.person_id ?? "") !== query?.id) return;
      const key = String(d.date ?? "");
      const note = `${String(d.type ?? "")}${d.time ? ` ${String(d.time)}` : ""}${d.reason ? ` · ${String(d.reason)}` : ""}`.trim();
      m.set(key, [...(m.get(key) ?? []), note]);
    });
    return m;
  }, [lateEarlyQ.data, query]);

  function run() {
    if (!employee) return;
    setQuery({ id: employee, start, end });
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Staff Attendance Report"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">Search Employee Attendance</h2>
          {/* One page for one employee or all of them (Principal BUG-75). */}
          <Link href="/attendance/employee-view-all" className="inline-flex h-10 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><Users className="h-4 w-4" /> All employees</Link>
        </div>
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-500">Employee</label>
            <div className="relative">
              <select value={employee} onChange={(e) => setEmployee(e.target.value)} className={`${inp} w-full appearance-none pr-9 ${employee ? "" : "text-slate-400"}`}>
                <option value="">Select employee…</option>
                {staff.map((s) => <option key={s.id} value={s.id} className="text-ink-800">{fullName(s)}{s.employee_no ? ` (${s.employee_no})` : ""}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            </div>
          </div>
          <div className="flex flex-col gap-1.5"><label className="text-xs font-semibold text-slate-500">Start Date</label><input type="date" value={start} max={end || new Date().toLocaleDateString("en-CA")} onChange={(e) => setStart(e.target.value)} className={inp} /></div>
          <div className="flex flex-col gap-1.5"><label className="text-xs font-semibold text-slate-500">End Date</label><input type="date" value={end} min={start || undefined} max={new Date().toLocaleDateString("en-CA")} onChange={(e) => setEnd(e.target.value)} className={inp} /></div>
          <button onClick={run} disabled={!employee} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"><Search className="h-4 w-4" /> Submit</button>
        </div>
      </section>

      {query && (
        <section className="rounded-2xl border border-slate-100 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4 sm:p-5">
            <h2 className="text-base font-bold text-ink-900">{selected ? fullName(selected) : "Employee"}</h2>
            <div className="flex items-center gap-2 text-xs">
              {/* Late days are days worked: counted as present, and shown as late too. */}
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">Present {counts.present + counts.late}</span>
              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-medium text-amber-700">of which late {counts.late}</span>
              <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-medium text-rose-700">Absent {counts.absent}</span>
            </div>
          </div>
          {attQ.isFetching ? (
            <p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead><tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400"><th className="px-4 py-3">Date</th><th className="px-4 py-3">Late / Early</th><th className="px-4 py-3 text-right">Status</th></tr></thead>
                <tbody className="divide-y divide-slate-50">
                  {records.length === 0 ? (
                    <tr><td colSpan={3} className="px-4 py-10 text-center text-slate-400">No attendance recorded in this range.</td></tr>
                  ) : records.map((r) => (
                    <tr key={r.id}><td className="px-4 py-3 text-slate-700">{fmt(r.date)}</td><td className="px-4 py-3 text-xs text-slate-500">{(notesOn.get(r.date) ?? []).join("; ") || "—"}</td><td className="px-4 py-3 text-right"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[r.status]}`}>{cap(r.status)}</span></td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
