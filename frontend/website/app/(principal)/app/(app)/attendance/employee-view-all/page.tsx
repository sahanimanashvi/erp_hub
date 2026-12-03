"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Loader2, Search } from "lucide-react";
import { api, type StaffRecord } from "@skolar/api";
import { FilterBar, FilterSelect } from "@skolar/ui";
import { downloadCsv } from "@principal/components/actions";
import { useDeptDesignation } from "@principal/lib/people-filters";
import { PageTitle } from "@principal/components/shell/PageTitle";
import Link from "@principal/link";
import { ArrowLeft } from "lucide-react";

const inp =
  "rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const fullName = (s: StaffRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

export default function ViewAllEmployeeAttendancePage() {
  const today = new Date().toLocaleDateString("en-CA");
  const monthAgo = new Date(Date.now() - 29 * 864e5).toLocaleDateString("en-CA");
  const [start, setStart] = useState(monthAgo);
  const [end, setEnd] = useState(today);
  const [range, setRange] = useState<{ start: string; end: string } | null>({ start: monthAgo, end: today });

  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const attQ = useQuery({
    queryKey: ["attendance-range", "staff", range?.start, range?.end],
    queryFn: () => api.attendanceRange(range!.start, range!.end, "staff"),
    enabled: !!range,
  });

  // Department -> Designation, on the roster (choices from the staff facets).
  const roles = useDeptDesignation();

  const allRows = useMemo(() => {
    const byPerson = new Map<string, { present: number; late: number; absent: number }>();
    (attQ.data ?? []).forEach((r) => {
      const acc = byPerson.get(r.person_id) ?? { present: 0, late: 0, absent: 0 };
      acc[r.status] += 1;
      byPerson.set(r.person_id, acc);
    });
    return ((staffQ.data?.items ?? []) as StaffRecord[])
      .map((s) => {
        const a = byPerson.get(s.id) ?? { present: 0, late: 0, absent: 0 };
        const marked = a.present + a.late + a.absent;
        const pct = marked ? Math.round((100 * (a.present + a.late)) / marked) : 0;
        // Present counts every day worked, late ones included; Late says how many of
        // those were late (Principal BUG-73: a late day read as 0 present).
        return { id: s.id, staff: s, name: fullName(s), emp: s.employee_no, desig: s.designation || "—", ...a, present: a.present + a.late, marked, pct };
      })
      .sort((x, y) => x.name.localeCompare(y.name));
  }, [staffQ.data, attQ.data]);
  const rows = allRows.filter((r) => roles.passes(r.staff));

  const loading = staffQ.isLoading || attQ.isFetching;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"View All Employee Attendance"}</PageTitle>
      <Link href="/attendance/employee-view" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline"><ArrowLeft className="h-4 w-4" /> One employee</Link>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-1.5"><label className="text-xs font-semibold text-slate-500">Start Date</label><input type="date" value={start} max={end || new Date().toLocaleDateString("en-CA")} onChange={(e) => setStart(e.target.value)} className={inp} /></div>
          <div className="flex flex-col gap-1.5"><label className="text-xs font-semibold text-slate-500">End Date</label><input type="date" value={end} min={start || undefined} max={new Date().toLocaleDateString("en-CA")} onChange={(e) => setEnd(e.target.value)} className={inp} /></div>
          <button onClick={() => setRange({ start, end })} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Search className="h-4 w-4" /> Search</button>
          <button onClick={() => downloadCsv(`employee-attendance-${start}_${end}.csv`, ["Employee", "Emp No", "Designation", "Present (incl. late)", "Of which late", "Absent", "Marked", "%"], rows.map((r) => [r.name, r.emp, r.desig, r.present, r.late, r.absent, r.marked, r.pct]))} disabled={!rows.length} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><Download className="h-4 w-4" /> Download CSV</button>
        </div>
        <FilterBar active={roles.active} onClear={roles.reset} className="mt-4 border-t border-slate-100 pt-4">
          <FilterSelect label="Department" value={roles.dept} onChange={roles.setDept} options={roles.deptOptions} loading={roles.loading} />
          <FilterSelect label="Designation" value={roles.desig} onChange={roles.setDesig} options={roles.desigOptions} loading={roles.loading} />
        </FilterBar>
      </section>

      <section className="rounded-2xl border border-slate-100 bg-white shadow-sm">
        {loading ? (
          <p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3">Employee</th><th className="px-4 py-3">Designation</th>
                  <th className="px-4 py-3 text-right">Present</th><th className="px-4 py-3 text-right" title="Of the present days, how many were late">of which Late</th><th className="px-4 py-3 text-right">Absent</th><th className="px-4 py-3 text-right">Attendance %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {rows.length === 0 ? (
                  <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">{roles.active && allRows.length ? "No employees match these filters." : "No employees / no records in this range."}</td></tr>
                ) : rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3"><p className="font-medium text-ink-800">{r.name}</p><p className="text-xs text-slate-400">{r.emp}</p></td>
                    <td className="px-4 py-3 text-ink-700">{r.desig}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-700">{r.present}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-amber-700">{r.late}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-rose-700">{r.absent}</td>
                    <td className="px-4 py-3 text-right"><span className={`font-semibold ${r.marked === 0 ? "text-slate-400" : r.pct >= 75 ? "text-emerald-700" : r.pct >= 50 ? "text-amber-700" : "text-rose-700"}`}>{r.marked ? `${r.pct}%` : "—"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
