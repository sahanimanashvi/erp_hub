"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Loader2, Search } from "lucide-react";
import { api, type StudentRecord } from "@skolar/api";
import { downloadCsv } from "@principal/components/actions";
import { SearchSelect } from "@principal/components/SearchSelect";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const fullName = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

export default function DownloadStudentAttendancePage() {
  const today = new Date().toLocaleDateString("en-CA");
  const monthAgo = new Date(Date.now() - 29 * 864e5).toLocaleDateString("en-CA");
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [start, setStart] = useState(monthAgo);
  const [end, setEnd] = useState(today);
  const [range, setRange] = useState<{ start: string; end: string } | null>(null);

  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const attQ = useQuery({
    queryKey: ["attendance-range", "student", range?.start, range?.end],
    queryFn: () => api.attendanceRange(range!.start, range!.end, "student"),
    enabled: !!range,
  });

  const classes = classesQ.data?.items ?? [];
  const sectionsForClass = useMemo(() => (sectionsQ.data?.items ?? []).filter((s) => s.class_id === classId), [sectionsQ.data, classId]);
  const secName = useMemo(() => new Map((sectionsQ.data?.items ?? []).map((s) => [s.id, s.name])), [sectionsQ.data]);

  // Only the sections actually being reported on. Fetching the whole school and
  // filtering here would silently truncate at 100 students — see
  // api.studentsInSections.
  const targetSectionIds = useMemo(
    () => (sectionId ? [sectionId] : sectionsForClass.map((s) => s.id)),
    [sectionId, sectionsForClass],
  );
  const studentsQ = useQuery({
    queryKey: ["students-in-sections", targetSectionIds],
    queryFn: () => api.studentsInSections(targetSectionIds),
    enabled: !!range && targetSectionIds.length > 0,
  });

  const rows = useMemo(() => {
    if (!range || !classId) return [];
    const byPerson = new Map<string, { present: number; late: number; absent: number }>();
    (attQ.data ?? []).forEach((r) => {
      const acc = byPerson.get(r.person_id) ?? { present: 0, late: 0, absent: 0 };
      acc[r.status] += 1; byPerson.set(r.person_id, acc);
    });
    return ((studentsQ.data ?? []) as StudentRecord[])
      .map((s) => {
        const a = byPerson.get(s.id) ?? { present: 0, late: 0, absent: 0 };
        const marked = a.present + a.late + a.absent;
        const pct = marked ? Math.round((100 * (a.present + a.late)) / marked) : 0;
        return { id: s.id, name: fullName(s), roll: s.roll_no ?? "—", adm: s.admission_no ?? "—", sec: s.section_id ? secName.get(s.section_id) ?? "—" : "—", ...a, marked, pct };
      })
      .sort((x, y) => x.name.localeCompare(y.name));
  }, [range, classId, attQ.data, studentsQ.data, secName]);

  const className = classes.find((c) => c.id === classId)?.name ?? "";

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Download / View Student Attendance"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="flex flex-col gap-1.5"><label className="text-xs font-semibold text-slate-500">Class</label>
            <SearchSelect
              value={classId}
              onChange={(v) => { setClassId(v); setSectionId(""); }}
              options={classes.map((c) => ({ value: c.id, label: c.name }))}
              placeholder="Select class…"
              emptyText="No class matches"
            />
          </div>
          <div className="flex flex-col gap-1.5"><label className="text-xs font-semibold text-slate-500">Section</label>
            <SearchSelect
              value={sectionId}
              onChange={setSectionId}
              options={sectionsForClass.map((s) => ({ value: s.id, label: s.name }))}
              placeholder={classId ? "All sections" : "Pick a class"}
              disabled={!classId}
              emptyText="No section matches"
            />
          </div>
          <div className="flex flex-col gap-1.5"><label className="text-xs font-semibold text-slate-500">Start Date</label><input type="date" value={start} max={end || new Date().toLocaleDateString("en-CA")} onChange={(e) => setStart(e.target.value)} className={inp} /></div>
          <div className="flex flex-col gap-1.5"><label className="text-xs font-semibold text-slate-500">End Date</label><input type="date" value={end} min={start || undefined} max={new Date().toLocaleDateString("en-CA")} onChange={(e) => setEnd(e.target.value)} className={inp} /></div>
          <button onClick={() => { if (classId) setRange({ start, end }); }} disabled={!classId} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"><Search className="h-4 w-4" /> Submit</button>
          <button onClick={() => downloadCsv(`student-attendance-${className}-${start}_${end}.csv`, ["Student", "Section", "Roll", "Admission", "Present", "Late", "Absent", "Marked", "%"], rows.map((r) => [r.name, r.sec, r.roll, r.adm, r.present, r.late, r.absent, r.marked, r.pct]))} disabled={!rows.length} className="inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><Download className="h-4 w-4" /> Download CSV</button>
        </div>
      </section>

      {range && (
        <section className="rounded-2xl border border-slate-100 bg-white shadow-sm">
          {attQ.isFetching || studentsQ.isFetching ? (
            <p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead><tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400"><th className="px-4 py-3">Student</th><th className="px-4 py-3">Section</th><th className="px-4 py-3 text-right">Present</th><th className="px-4 py-3 text-right">Late</th><th className="px-4 py-3 text-right">Absent</th><th className="px-4 py-3 text-right">%</th></tr></thead>
                <tbody className="divide-y divide-slate-50">
                  {rows.length === 0 ? (
                    <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">No students / no records in this range.</td></tr>
                  ) : rows.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-3"><p className="font-medium text-ink-800">{r.name}</p><p className="text-xs text-slate-400">{r.roll !== "—" ? `Roll ${r.roll}` : r.adm}</p></td>
                      <td className="px-4 py-3 text-ink-700">{r.sec}</td>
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
      )}
    </div>
  );
}
