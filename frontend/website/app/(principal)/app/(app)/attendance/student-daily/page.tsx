"use client";

import { Suspense, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import { api, type StudentRecord } from "@skolar/api";
import { useSearchParams } from "@principal/navigation";
import { downloadCsv } from "@principal/components/actions";
import { SearchSelect } from "@principal/components/SearchSelect";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const BADGE: Record<string, string> = {
  present: "bg-emerald-50 text-emerald-700", late: "bg-amber-50 text-amber-700",
  absent: "bg-rose-50 text-rose-700", "": "bg-slate-100 text-slate-400",
};
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "Not marked");
const fullName = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

export default function AllStudentDailyAttendancePage() {
  // useSearchParams needs a Suspense boundary for the production build.
  return (
    <Suspense fallback={<p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>}>
      <AllStudentDailyAttendance />
    </Suspense>
  );
}

function AllStudentDailyAttendance() {
  // Opened from the Attendance Calendar with ?date=yyyy-mm-dd: show that day.
  const params = useSearchParams();
  const linked = params.get("date");
  const linkedDate = linked && /^\d{4}-\d{2}-\d{2}$/.test(linked) ? linked : "";
  const [date, setDate] = useState(() => linkedDate || new Date().toLocaleDateString("en-CA"));
  // The page stays mounted between visits: follow a newly clicked calendar day.
  useEffect(() => { if (linkedDate) setDate(linkedDate); }, [linkedDate]);
  const [classId, setClassId] = useState("");

  // Every student in the school: this sheet defaults to "All classes", and
  // api.students() would have capped it at 100. See api.allStudents.
  const studentsQ = useQuery({ queryKey: ["students", "all"], queryFn: () => api.allStudents() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const attQ = useQuery({ queryKey: ["attendance", "student", date], queryFn: () => api.attendanceOn(date, "student"), enabled: !!date });

  const classes = classesQ.data?.items ?? [];
  const classById = useMemo(() => new Map(classes.map((c) => [c.id, c.name])), [classes]);
  const secLabel = useMemo(() => {
    const m = new Map<string, { cls: string; sec: string; classId: string }>();
    (sectionsQ.data?.items ?? []).forEach((s) => m.set(s.id, { cls: classById.get(s.class_id) ?? "—", sec: s.name, classId: s.class_id }));
    return m;
  }, [sectionsQ.data, classById]);
  const statusOf = useMemo(() => {
    const m = new Map<string, string>();
    (attQ.data ?? []).forEach((r) => m.set(r.person_id, r.status));
    return m;
  }, [attQ.data]);

  const rows = useMemo(() => {
    const list = (studentsQ.data ?? []) as StudentRecord[];
    return list
      .filter((s) => (classId ? (s.section_id ? secLabel.get(s.section_id)?.classId : "") === classId : true))
      .map((s) => {
        const info = s.section_id ? secLabel.get(s.section_id) : undefined;
        return { id: s.id, name: fullName(s), cls: info ? `${info.cls} · ${info.sec}` : "—", roll: s.roll_no ?? "—", adm: s.admission_no ?? "—", status: statusOf.get(s.id) ?? "" };
      })
      .sort((a, b) => a.cls.localeCompare(b.cls) || a.name.localeCompare(b.name));
  }, [studentsQ.data, secLabel, classId, statusOf]);

  const counts = useMemo(() => {
    const c = { present: 0, late: 0, absent: 0, unmarked: 0 };
    rows.forEach((r) => { if (r.status === "present") c.present++; else if (r.status === "late") c.late++; else if (r.status === "absent") c.absent++; else c.unmarked++; });
    return c;
  }, [rows]);

  const loading = studentsQ.isLoading || attQ.isFetching;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Daily Register"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-500">Date</label>
            <input type="date" value={date} max={new Date().toLocaleDateString("en-CA")} onChange={(e) => setDate(e.target.value)} className={inp} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-500">Class</label>
            <SearchSelect
              value={classId}
              onChange={setClassId}
              options={classes.map((c) => ({ value: c.id, label: c.name }))}
              placeholder="All classes"
              emptyText="No class matches"
            />
          </div>
          <div className="flex items-end">
            <button onClick={() => downloadCsv(`student-attendance-${date}.csv`, ["Student", "Class/Section", "Roll", "Admission", "Status"], rows.map((r) => [r.name, r.cls, r.roll, r.adm, cap(r.status)]))} disabled={!rows.length} className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
              <Download className="h-4 w-4" /> Download CSV
            </button>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-100 bg-white shadow-sm">
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 p-4 text-xs sm:p-5">
          <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">Present {counts.present}</span>
          <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-medium text-amber-700">Late {counts.late}</span>
          <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-medium text-rose-700">Absent {counts.absent}</span>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 font-medium text-slate-500">Not marked {counts.unmarked}</span>
        </div>
        {loading ? (
          <p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3">Student</th><th className="px-4 py-3">Class / Section</th><th className="px-4 py-3">Roll</th><th className="px-4 py-3">Admission</th><th className="px-4 py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {rows.length === 0 ? (
                  <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">No students found.</td></tr>
                ) : rows.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                    <td className="px-4 py-3 text-ink-700">{r.cls}</td>
                    <td className="px-4 py-3 text-ink-700">{r.roll}</td>
                    <td className="px-4 py-3 text-ink-700">{r.adm}</td>
                    <td className="px-4 py-3 text-right"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[r.status]}`}>{cap(r.status)}</span></td>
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
