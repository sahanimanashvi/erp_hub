"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { api } from "@skolar/api";
import { Card } from "@staff/components/ui";
import { useMyClasses } from "@staff/lib/my-classes";

const MARK: Record<string, { short: string; cls: string }> = {
  present: { short: "P", cls: "bg-emerald-50 text-emerald-700" },
  late: { short: "L", cls: "bg-amber-50 text-amber-700" },
  absent: { short: "A", cls: "bg-rose-50 text-rose-700" },
};

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/**
 * Attendance Records: what has been marked for a class, a month at a time
 * (Teacher BUG-001). Marking lives on Attendance; this is where a teacher
 * looks back: each student's marks by day, their days present out of days
 * marked, and the class's average. Only the teacher's own classes, which the
 * API enforces too. The Records tab of Attendance (Teacher TEST 2 BUG-004);
 * the tabs and the heading are attendance/layout.tsx.
 */
export default function AttendanceRecordsPage() {
  const mine = useMyClasses();
  const [sectionId, setSectionId] = useState("");
  const [month, setMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const first = iso(month);
  const last = iso(new Date(month.getFullYear(), month.getMonth() + 1, 0));
  const thisMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime();

  const studentsQ = useQuery({ queryKey: ["students", sectionId], queryFn: () => api.students(sectionId), enabled: !!sectionId });
  const marksQ = useQuery({ queryKey: ["attendance-range", first, last], queryFn: () => api.attendanceRange(first, last, "student"), enabled: !!sectionId });

  const students = useMemo(() => [...(studentsQ.data?.items ?? [])].sort((a, b) =>
    (a.roll_no ?? "").localeCompare(b.roll_no ?? "", undefined, { numeric: true }) || a.first_name.localeCompare(b.first_name)), [studentsQ.data]);
  const { byStudent, days } = useMemo(() => {
    const ids = new Set(students.map((s) => s.id));
    const by = new Map<string, Map<string, string>>();
    const ds = new Set<string>();
    for (const r of marksQ.data ?? []) {
      if (!ids.has(r.person_id) || (r.section_id && r.section_id !== sectionId)) continue;
      const day = String(r.date).slice(0, 10);
      ds.add(day);
      if (!by.has(r.person_id)) by.set(r.person_id, new Map());
      by.get(r.person_id)!.set(day, r.status);
    }
    return { byStudent: by, days: [...ds].sort() };
  }, [marksQ.data, students, sectionId]);

  const pct = (id: string) => {
    const m = byStudent.get(id);
    if (!m || m.size === 0) return null;
    const ok = [...m.values()].filter((s) => s === "present" || s === "late").length;
    return Math.round((ok / m.size) * 100);
  };
  const avg = useMemo(() => {
    const vals = students.map((s) => pct(s.id)).filter((v): v is number => v !== null);
    return vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [students, byStudent]);
  const loading = studentsQ.isLoading || marksQ.isLoading;

  return (
    <>
      <p className="mb-4 text-sm text-slate-500">What has been marked for your classes, a month at a time. Mark today&apos;s register on the Mark tab.</p>

      <Card className="mb-6 flex flex-wrap items-end gap-4">
        <label className="text-sm font-semibold text-slate-700">Class
          <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className="mt-1 block min-w-[14rem] rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500">
            <option value="">{mine.options.length ? "Choose a class" : "No classes assigned to you yet"}</option>
            {mine.options.map((c) => <option key={c.sectionId} value={c.sectionId}>{c.label}</option>)}
          </select>
        </label>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))} aria-label="Previous month" className="grid h-10 w-10 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"><ChevronLeft className="h-4 w-4" /></button>
          <span className="min-w-[9rem] text-center text-sm font-semibold text-ink-800">{month.toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</span>
          <button type="button" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))} disabled={month.getTime() >= thisMonth} aria-label="Next month" className="grid h-10 w-10 place-items-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
        </div>
        {sectionId && !loading && (
          <p className="text-sm text-slate-500">{days.length} day{days.length === 1 ? "" : "s"} marked{avg !== null ? ` · class average ${avg}%` : ""}</p>
        )}
      </Card>

      <Card className="p-0">
        {!sectionId ? (
          <p className="py-14 text-center text-sm text-slate-400">Choose a class to see its attendance.</p>
        ) : loading ? (
          <p className="flex items-center justify-center gap-2 py-14 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : marksQ.isError ? (
          <p className="py-14 text-center text-sm text-rose-600">Couldn&apos;t load the attendance.</p>
        ) : days.length === 0 ? (
          <p className="py-14 text-center text-sm text-slate-400">No attendance marked for this class in {month.toLocaleDateString("en-IN", { month: "long" })}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-100 text-left text-slate-400">
                  <th className="sticky left-0 bg-white px-4 py-2.5 font-semibold">Student</th>
                  {days.map((d) => <th key={d} className="px-1.5 py-2.5 text-center font-semibold">{Number(d.slice(8))}</th>)}
                  <th className="px-4 py-2.5 text-right font-semibold">Present</th>
                </tr>
              </thead>
              <tbody>
                {students.map((s) => {
                  const m = byStudent.get(s.id);
                  const p = pct(s.id);
                  return (
                    <tr key={s.id} className="border-b border-slate-50 last:border-0">
                      <td className="sticky left-0 whitespace-nowrap bg-white px-4 py-2 font-medium text-ink-800">{s.roll_no ? `${s.roll_no}. ` : ""}{`${s.first_name} ${s.last_name ?? ""}`.trim()}</td>
                      {days.map((d) => {
                        const st = m?.get(d);
                        const k = st ? MARK[st] : null;
                        return <td key={d} className="px-1 py-1.5 text-center">{k ? <span className={`inline-grid h-6 w-6 place-items-center rounded font-semibold ${k.cls}`} title={st}>{k.short}</span> : <span className="text-slate-200">·</span>}</td>;
                      })}
                      <td className={`px-4 py-2 text-right font-semibold ${p !== null && p < 75 ? "text-rose-600" : "text-ink-800"}`}>{p === null ? "—" : `${p}%`}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
