"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft, Download, Loader2 } from "lucide-react";
import Link from "@principal/link";
import { api, type StudentRecord } from "@skolar/api";
import { SearchSelect } from "@principal/components/SearchSelect";
import { downloadCsv } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const fullName = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();
const CELL: Record<string, { t: string; c: string }> = {
  present: { t: "P", c: "bg-emerald-100 text-emerald-700" },
  late: { t: "L", c: "bg-amber-100 text-amber-700" },
  absent: { t: "A", c: "bg-rose-100 text-rose-700" },
  // A school holiday with no register: shown as such, never as an absence, and
  // left out of the percentage like any other unmarked day.
  holiday: { t: "H", c: "bg-sky-100 text-sky-700" },
  "": { t: "·", c: "text-slate-300" },
};
const pad = (n: number) => String(n).padStart(2, "0");
const cellOf = (st: string): { t: string; c: string } => CELL[st] ?? { t: "·", c: "text-slate-300" };

export default function AttendanceMonthlyReportPage() {
  const now = new Date();
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [month, setMonth] = useState(`${now.getFullYear()}-${pad(now.getMonth() + 1)}`); // YYYY-MM

  
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const holidaysQ = useQuery({ queryKey: ["holidays"], queryFn: () => api.holidays() });
  const holidayOn = useMemo(() => new Map((holidaysQ.data ?? []).map((h) => [h.date, h.name])), [holidaysQ.data]);

  const y = Number(month.slice(0, 4));
  const m = Number(month.slice(5, 7));
  const daysInMonth = new Date(y, m, 0).getDate();
  const start = `${month}-01`;
  const end = `${month}-${pad(daysInMonth)}`;

  const attQ = useQuery({
    queryKey: ["attendance-range", "student", start, end],
    queryFn: () => api.attendanceRange(start, end, "student"),
    enabled: !!classId,
  });

  const classes = classesQ.data?.items ?? [];
  const sectionsForClass = useMemo(() => (sectionsQ.data?.items ?? []).filter((s) => s.class_id === classId), [sectionsQ.data, classId]);
  // Only the sections in view — api.students() caps at 100, which hid every
  // class past the first 100 students. See api.studentsInSections.
  const targetSectionIds = useMemo(
    () => (sectionId ? [sectionId] : sectionsForClass.map((s) => s.id)),
    [sectionId, sectionsForClass],
  );
  const studentsQ = useQuery({
    queryKey: ["students-in-sections", targetSectionIds],
    queryFn: () => api.studentsInSections(targetSectionIds),
    enabled: targetSectionIds.length > 0,
  });

  const grid = useMemo(() => new Map((attQ.data ?? []).map((r) => [`${r.person_id}|${r.date}`, r.status])), [attQ.data]);
  const days = useMemo(() => Array.from({ length: daysInMonth }, (_, i) => i + 1), [daysInMonth]);

  const roster = useMemo(() => {
    if (!classId) return [];
    return ((studentsQ.data ?? []) as StudentRecord[])
      .sort((a, b) => fullName(a).localeCompare(fullName(b)));
  }, [studentsQ.data, classId]);

  const className = classes.find((c) => c.id === classId)?.name ?? "";
  const sectionName = sectionsForClass.find((s) => s.id === sectionId)?.name ?? "";

  // One pass per student, shared by the grid and the CSV, so the exported file
  // can never disagree with what's on screen. `pct` counts a late as attended,
  // matching the grid's own colouring.
  const reportRows = useMemo(
    () =>
      roster.map((s) => {
        let p = 0, l = 0, a = 0;
        const cells = days.map((d) => {
          const iso = `${month}-${pad(d)}`;
          const marked = grid.get(`${s.id}|${iso}`) ?? "";
          if (marked === "present") p++;
          else if (marked === "late") l++;
          else if (marked === "absent") a++;
          // An unmarked holiday reads "H"; a mark made on a holiday still shows.
          const st = marked || (holidayOn.has(iso) ? "holiday" : "");
          return { d, st, holiday: holidayOn.get(iso) };
        });
        const marked = p + l + a;
        const pct = marked ? Math.round((100 * (p + l)) / marked) : 0;
        return { s, cells, present: p, late: l, absent: a, marked, pct };
      }),
    [roster, days, grid, month],
  );

  const exportCsv = () => {
    // The picker words a class as "Class 5"; a file name wants the class
    // itself. Keeping the picker's wording gave a space and a redundant word
    // in the middle of the name — attendance-monthly-Class 5-A-2026-10.csv —
    // which sorts badly and quotes awkwardly in a shell. A class whose name is
    // not a number keeps it whole: Nursery-A, LKG-B.
    const forFile = (s: string) => s.replace(/^class\s+/i, "").trim().replace(/\s+/g, "-");
    const label = [className, sectionName].map(forFile).filter(Boolean).join("-") || "class";
    downloadCsv(
      `attendance-monthly-${label}-${month}.csv`,
      ["Student", "Roll No", "Admission No", ...days.map(String), "Present", "Late", "Absent", "Marked", "%"],
      reportRows.map((r) => [
        fullName(r.s),
        r.s.roll_no ?? "",
        r.s.admission_no ?? "",
        // Same letters as the grid; a day with no record stays blank rather than
        // carrying the "·" placeholder into a spreadsheet.
        ...r.cells.map(({ st }) => (st ? cellOf(st).t : "")),
        r.present, r.late, r.absent, r.marked,
        r.marked ? `${r.pct}%` : "",
      ]),
    );
  };

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Attendance Monthly Report"}</PageTitle>
      {/* Opened from Attendance Overview, so it leads back there (Principal BUG-65). */}
      <Link href="/attendance" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline">
        <ArrowLeft className="h-4 w-4" /> Back to Attendance Overview
      </Link>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="grid gap-4 sm:grid-cols-3">
          <div className="flex flex-col gap-1.5"><label className="text-xs font-semibold text-slate-500">Class</label>
            <SearchSelect value={classId} onChange={(v) => { setClassId(v); setSectionId(""); }} options={classes.map((c) => ({ value: c.id, label: c.name }))} placeholder="Select class…" emptyText="No class matches" />
          </div>
          <div className="flex flex-col gap-1.5"><label className="text-xs font-semibold text-slate-500">Section</label>
            <SearchSelect value={sectionId} onChange={setSectionId} options={sectionsForClass.map((s) => ({ value: s.id, label: s.name }))} placeholder={classId ? "All sections" : "Pick a class"} disabled={!classId} emptyText="No section matches" />
          </div>
          <div className="flex flex-col gap-1.5"><label className="text-xs font-semibold text-slate-500">Month</label><input type="month" value={month} max={new Date().toLocaleDateString("en-CA").slice(0, 7)} onChange={(e) => setMonth(e.target.value)} className={inp} /></div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3 text-xs text-slate-500">
          <span><b className="text-emerald-700">P</b> present</span><span><b className="text-amber-700">L</b> late</span><span><b className="text-rose-700">A</b> absent</span><span><b className="text-sky-700">H</b> holiday</span><span><b className="text-slate-400">·</b> not marked</span><span className="text-slate-400">— holidays and unmarked days are not counted in the %</span>
        </div>
      </section>

      {classId && (
        <section className="rounded-2xl border border-slate-100 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4 sm:p-5">
            <h2 className="text-base font-bold text-ink-900">{className}{sectionName ? ` · ${sectionName}` : ""} — {new Date(y, m - 1, 1).toLocaleDateString("en-IN", { month: "long", year: "numeric" })}</h2>
            <button
              type="button"
              onClick={exportCsv}
              disabled={!reportRows.length}
              className="inline-flex h-9 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-4 w-4" /> Export CSV
            </button>
          </div>
          {attQ.isFetching || studentsQ.isLoading ? (
            <p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
          ) : roster.length === 0 ? (
            <p className="py-14 text-center text-sm text-slate-500">No students in this class/section.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-100 text-slate-400">
                    <th className="sticky left-0 z-10 bg-white px-3 py-2 text-left font-semibold">Student</th>
                    {days.map((d) => { const h = holidayOn.get(`${month}-${pad(d)}`); return <th key={d} title={h} className={`px-1.5 py-2 text-center font-medium ${h ? "text-sky-600" : ""}`}>{d}</th>; })}
                    <th className="px-2 py-2 text-center font-semibold">%</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {reportRows.map(({ s, cells, marked, pct }) => {
                    return (
                      <tr key={s.id}>
                        <td className="sticky left-0 z-10 whitespace-nowrap bg-white px-3 py-2 font-medium text-ink-800">{fullName(s)}</td>
                        {cells.map(({ d, st, holiday }) => <td key={d} className="px-1 py-1 text-center" title={holiday}><span className={`inline-flex h-6 w-6 items-center justify-center rounded font-semibold ${cellOf(st).c}`}>{cellOf(st).t}</span></td>)}
                        <td className="px-2 py-2 text-center"><span className={`font-semibold ${marked === 0 ? "text-slate-400" : pct >= 75 ? "text-emerald-700" : pct >= 50 ? "text-amber-700" : "text-rose-700"}`}>{marked ? `${pct}%` : "—"}</span></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
