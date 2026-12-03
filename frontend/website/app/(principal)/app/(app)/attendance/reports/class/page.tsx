"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Layers, ChevronRight, Loader2 } from "lucide-react";
import { Card, PageHeader, Spinner, ErrorState } from "@principal/components/ui";
import { compareClasses } from "@principal/lib/class-order";

const pad = (n: number) => String(n).padStart(2, "0");
const pctCls = (marked: number, pct: number) =>
  marked === 0 ? "text-slate-400" : pct >= 75 ? "text-emerald-700" : pct >= 50 ? "text-amber-700" : "text-rose-700";

export default function ClassAttendanceReportPage() {
  const now = new Date();
  const [month, setMonth] = useState(`${now.getFullYear()}-${pad(now.getMonth() + 1)}`); // YYYY-MM

  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  // School-wide roll-up, so it needs every student, not the first 100.
  const studentsQ = useQuery({ queryKey: ["students", "all"], queryFn: () => api.allStudents() });

  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const start = `${month}-01`;
  const end = `${month}-${pad(new Date(y, m, 0).getDate())}`;
  // The same rows the monthly report reads, so the two agree by construction.
  const attQ = useQuery({
    queryKey: ["attendance-range", "student", start, end],
    queryFn: () => api.attendanceRange(start, end, "student"),
    enabled: !!month,
  });

  const rows = useMemo(() => {
    const classes = classesQ.data?.items ?? [];
    const sections = sectionsQ.data?.items ?? [];
    const students = studentsQ.data ?? [];
    const secByClass = new Map<string, number>();
    const studByClass = new Map<string, number>();
    sections.forEach((s) => secByClass.set(s.class_id, (secByClass.get(s.class_id) ?? 0) + 1));
    const classIdOf = new Map(sections.map((s) => [s.id, s.class_id] as const));
    const classOfStudent = new Map<string, string>();
    students.forEach((st) => {
      const cid = st.section_id ? classIdOf.get(st.section_id) : undefined;
      if (cid) {
        studByClass.set(cid, (studByClass.get(cid) ?? 0) + 1);
        classOfStudent.set(st.id, cid);
      }
    });
    // Per-class tallies. A record is attributed by the student's class rather
    // than the record's section_id, which can be null for older marks.
    const tally = new Map<string, { present: number; late: number; absent: number }>();
    (attQ.data ?? []).forEach((r) => {
      const cid = classOfStudent.get(r.person_id) ?? (r.section_id ? classIdOf.get(r.section_id) : undefined);
      if (!cid) return;
      const t = tally.get(cid) ?? { present: 0, late: 0, absent: 0 };
      t[r.status] += 1;
      tally.set(cid, t);
    });
    return classes
      .slice()
      .sort(compareClasses)
      .map((c) => {
        const t = tally.get(c.id) ?? { present: 0, late: 0, absent: 0 };
        const marked = t.present + t.late + t.absent;
        // Late counts as attended — the same rule as the monthly report's %.
        const pct = marked ? Math.round((100 * (t.present + t.late)) / marked) : 0;
        return { id: c.id, name: c.name, sections: secByClass.get(c.id) ?? 0, students: studByClass.get(c.id) ?? 0, ...t, marked, pct };
      });
  }, [classesQ.data, sectionsQ.data, studentsQ.data, attQ.data]);

  const school = useMemo(() => {
    const t = rows.reduce((a, r) => ({ present: a.present + r.present, late: a.late + r.late, absent: a.absent + r.absent }), { present: 0, late: 0, absent: 0 });
    const marked = t.present + t.late + t.absent;
    return { ...t, marked, pct: marked ? Math.round((100 * (t.present + t.late)) / marked) : 0 };
  }, [rows]);

  if (classesQ.isLoading) return <Spinner />;
  if (classesQ.isError) return <ErrorState message="Could not load classes." />;

  const monthLabel = new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageHeader title="Class Attendance Report" />
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">Month</label>
          <input type="month" value={month} max={new Date().toLocaleDateString("en-CA").slice(0, 7)} onChange={(e) => setMonth(e.target.value)} className="rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
        </div>
      </div>

      <Card className="p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <h2 className="text-base font-bold text-ink-900">{monthLabel}</h2>
          <div className="flex items-center gap-2 text-xs">
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">Present {school.present}</span>
            <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-medium text-amber-700">Late {school.late}</span>
            <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-medium text-rose-700">Absent {school.absent}</span>
            <span className={`rounded-full bg-slate-100 px-2.5 py-0.5 font-semibold ${pctCls(school.marked, school.pct)}`}>School {school.marked ? `${school.pct}%` : "—"}</span>
          </div>
        </div>
        {attQ.isFetching || studentsQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-5 py-3 font-semibold">Class</th>
                  <th className="px-5 py-3 font-semibold">Sections</th>
                  <th className="px-5 py-3 font-semibold">Students</th>
                  <th className="px-5 py-3 text-right font-semibold">Present</th>
                  <th className="px-5 py-3 text-right font-semibold">Late</th>
                  <th className="px-5 py-3 text-right font-semibold">Absent</th>
                  <th className="px-5 py-3 text-right font-semibold">Attendance %</th>
                  <th className="px-5 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/50" data-class-row={r.name}>
                    <td className="px-5 py-3 font-semibold text-ink-800">{r.name}</td>
                    <td className="px-5 py-3 tabular-nums text-ink-700">{r.sections}</td>
                    <td className="px-5 py-3 tabular-nums text-ink-700">{r.students}</td>
                    <td className="px-5 py-3 text-right tabular-nums text-emerald-700">{r.present}</td>
                    <td className="px-5 py-3 text-right tabular-nums text-amber-700">{r.late}</td>
                    <td className="px-5 py-3 text-right tabular-nums text-rose-700">{r.absent}</td>
                    <td className="px-5 py-3 text-right"><span className={`font-semibold ${pctCls(r.marked, r.pct)}`}>{r.marked ? `${r.pct}%` : "—"}</span></td>
                    <td className="px-5 py-3 text-right">
                      <Link href="/attendance/monthly-report" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700">Monthly report <ChevronRight className="h-3.5 w-3.5" /></Link>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={8} className="px-5 py-10 text-center text-sm text-slate-400">No classes configured yet.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <p className="flex items-center gap-2 text-xs text-slate-400"><Layers className="h-3.5 w-3.5" /> % = (present + late) ÷ marked days, the same rule as the monthly report; unmarked days and holidays are not counted.</p>
    </div>
  );
}
