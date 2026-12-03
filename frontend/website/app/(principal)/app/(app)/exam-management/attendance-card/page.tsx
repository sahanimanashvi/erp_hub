"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ClipboardList, Loader2, Printer } from "lucide-react";
import { Card, ErrorState } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";
import { ExamFilterCard, PAGE_ROWS, SORT_BY } from "@principal/components/ExamFilterCard";
import { useAuth } from "@principal/lib/auth";
import { printIsolated } from "@principal/lib/print";
import type { SittingPlanData } from "@principal/lib/exam-halls";

type Values = Record<string, string | boolean>;
type Row = { student_id: string; student_name: string | null; roll_no: string | null; admission_no: string | null; seat_no?: number };
/** One hall's register: who of this section sits there, with their seat. */
type HallGroup = { hallId: string; hallName: string; building?: string; rows: Row[] };

function fmtDate(d: string | null) {
  if (!d) return "—";
  try { return new Date(d).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" }); } catch { return d; }
}
function fmtTime(t: string | null) {
  if (!t) return "—";
  const [h, m] = t.split(":");
  const hh = Number(h);
  return `${((hh + 11) % 12) + 1}:${m} ${hh < 12 ? "AM" : "PM"}`;
}
const num = (v: string | null) => { const n = Number(v); return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY; };

/** Split the roster the way the printed register is bound: a shorter first
 *  page (it carries the header) and fuller pages after it. */
function paginate<T>(rows: T[], first: number, rest: number): T[][] {
  const pages: T[][] = [];
  if (rows.length === 0) return pages;
  pages.push(rows.slice(0, first));
  for (let i = first; i < rows.length; i += rest) pages.push(rows.slice(i, i + rest));
  return pages;
}

/**
 * The hall register the invigilator carries: one sheet per paper, the section's
 * candidates down the side, a signature box per candidate.
 *
 * Built from the exam's own datesheet and roster — the same read the
 * "Student Exam Attendance" screen marks against, so the sheet and the marks
 * can't list different students.
 *
 * The hall comes from the section's saved Exam Sitting Plan: each hall's sheet
 * lists only the students seated there, with their seat. A hall the section
 * has no seats in has no sheet, and with no hall picked there is one set of
 * sheets per hall the section uses (Principal BUG-94, BUG-95); the hall used to
 * be a label printed over the whole section, or "—".
 */
function AttendanceSheets({ values }: { values: Values }) {
  const { activeSchool } = useAuth();
  const [toast, notify] = useToast();
  const examId = String(values.exam ?? "");
  const sectionId = String(values.section ?? "");
  const classId = String(values.class ?? "");
  const sortBy = String(values.sortBy ?? "Name");
  const firstRows = Number(values.firstPageRows ?? 7) || 7;
  const otherRows = Number(values.otherPageRows ?? 9) || 9;
  const [generated, setGenerated] = useState(false);

  const sheetQ = useQuery({ queryKey: ["exam-attendance", examId], queryFn: () => api.examAttendance(examId), enabled: generated && !!examId });
  const rosterQ = useQuery({ queryKey: ["roster", sectionId], queryFn: () => api.students(sectionId), enabled: generated && !!sectionId });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes(), enabled: generated });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections(), enabled: generated });
  const hallsQ = useQuery({ queryKey: ["records", "exam-hall-detail"], queryFn: () => api.moduleRecords("exam-hall-detail"), enabled: generated && !!values.hall });
  const plansQ = useQuery({ queryKey: ["records", "exam-hall-plan"], queryFn: () => api.moduleRecords("exam-hall-plan"), enabled: generated && !!values.hallPlan });
  const sittingQ = useQuery({ queryKey: ["records", "exam-sitting-plan"], queryFn: () => api.moduleRecords("exam-sitting-plan"), enabled: generated });
  const sitting = useMemo(
    () => (sittingQ.data ?? []).map((r) => r.data as unknown as SittingPlanData).find((p) => p.exam_id === examId && p.section_id === sectionId),
    [sittingQ.data, examId, sectionId],
  );

  const className = classesQ.data?.items.find((c) => c.id === classId)?.name ?? "";
  const sectionName = sectionsQ.data?.items.find((s) => s.id === sectionId)?.name ?? "";
  const hall = hallsQ.data?.find((r) => r.id === values.hall)?.data as { name?: string; building?: string } | undefined;
  const plan = plansQ.data?.find((r) => r.id === values.hallPlan)?.data as { name?: string } | undefined;

  // A class-year exam's register covers every section of the class; this
  // screen prints one section, so narrow to the roster that was picked.
  const rows = useMemo<Row[]>(() => {
    const all = sheetQ.data?.rows ?? [];
    const ids = new Set((rosterQ.data?.items ?? []).map((s) => s.id));
    const mine = rosterQ.data ? all.filter((r) => ids.has(r.student_id)) : all;
    const key = (r: Row) =>
      sortBy === "Roll No" ? num(r.roll_no) : sortBy === "Admission No" ? (r.admission_no ?? "") : (r.student_name ?? "");
    return [...mine].sort((a, b) => {
      const ka = key(a), kb = key(b);
      return typeof ka === "number" && typeof kb === "number" ? ka - kb : String(ka).localeCompare(String(kb));
    });
  }, [sheetQ.data, rosterQ.data, sortBy]);
  const papers = useMemo(
    () => [...(sheetQ.data?.papers ?? [])].sort((a, b) =>
      `${a.paper_date ?? "9999"} ${a.start_time ?? "99"}`.localeCompare(`${b.paper_date ?? "9999"} ${b.start_time ?? "99"}`)),
    [sheetQ.data],
  );
  // Who sits in which hall, from the sitting plan; narrowed to the hall picked.
  const hallId = String(values.hall ?? "");
  const groups = useMemo<HallGroup[]>(() => {
    if (!sitting) return hallId ? [] : [{ hallId: "", hallName: "", rows }];
    const byStudent = new Map(sitting.allocations.map((a) => [a.student_id, a] as const));
    const out: HallGroup[] = [];
    for (const h of sitting.halls) {
      if (hallId && h.id !== hallId) continue;
      const seated = rows
        .filter((r) => byStudent.get(r.student_id)?.hall_id === h.id)
        .map((r) => ({ ...r, seat_no: byStudent.get(r.student_id)!.seat_no }))
        .sort((a, b) => (a.seat_no ?? 0) - (b.seat_no ?? 0));
      const building = (hallsQ.data?.find((x) => x.id === h.id)?.data as { building?: string } | undefined)?.building;
      if (seated.length) out.push({ hallId: h.id, hallName: h.name, building, rows: seated });
    }
    return out;
  }, [sitting, rows, hallId, hallsQ.data]);
  const pagesOf = (g: HallGroup) => paginate(g.rows, firstRows, otherRows);
  const sheetCount = groups.reduce((n, g) => n + pagesOf(g).length, 0) * papers.length;

  if (!generated) {
    return (
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-500">One register per paper, listing every candidate of the section with a signature box.</p>
          <button
            onClick={() => setGenerated(true)}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95"
          >
            <ClipboardList className="h-4 w-4" /> Generate Attendance Sheet
          </button>
        </div>
      </Card>
    );
  }
  if (sheetQ.isError) return <Card><ErrorState message="Couldn't load this exam's datesheet and roster. If the exam module was just deployed, the backend may still be running the previous build." /></Card>;
  if (sheetQ.isLoading || rosterQ.isLoading || sittingQ.isLoading) return <Card><p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Building the register…</p></Card>;
  if (papers.length === 0) return <Card><p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">This exam has no datesheet yet, so there is no paper to take attendance for. Add its papers under <span className="font-semibold">Date Sheet</span> first.</p></Card>;
  if (rows.length === 0) return <Card><p className="py-12 text-center text-sm text-slate-400">No students are enrolled in this section.</p></Card>;
  if (groups.length === 0) {
    return (
      <Card>
        <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
          {sitting
            ? `No student of this section is seated in ${hall?.name ?? "that hall"} for this exam. Pick another hall, or none for every hall the section uses.`
            : `This section has no sitting plan for this exam, so no one is seated in ${hall?.name ?? "that hall"}. Seat the section under Seating Plan first.`}
        </p>
      </Card>
    );
  }

  const school = activeSchool?.school_name ?? "School";
  return (
    <>
      {/* Only the registers go on paper, one page per sheet. */}
      <style>{`@media print {
        .attendance-sheet { break-after: page; box-shadow: none; border-color: #cbd5e1; }
        @page { size: A4; margin: 10mm; }
      }`}</style>
      {!sitting && (
        <Card className="print:hidden"><p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">This section has no sitting plan for this exam yet, so the sheets name no hall. Seat it under Seating Plan to print one register per hall.</p></Card>
      )}
      <Card className="print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">
            <span className="font-semibold text-ink-900">{sheetQ.data?.exam}</span> · {groups.reduce((n, g) => n + g.rows.length, 0)} candidates · {papers.length} {papers.length === 1 ? "paper" : "papers"}{sitting ? ` · ${groups.length} hall${groups.length === 1 ? "" : "s"}` : ""}
          </p>
          <button
            onClick={() => { if (!sheetCount) return notify("Nothing to print"); printIsolated(); }}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95"
          >
            <Printer className="h-4 w-4" /> Print ({sheetCount})
          </button>
        </div>
      </Card>

      <div className="print-root space-y-5" data-testid="attendance-sheets">
        {papers.map((p) => groups.map((g) => {
          const pages = pagesOf(g);
          return pages.map((pageRows, pi) => (
            <section key={`${p.id}-${g.hallId}-${pi}`} className="attendance-sheet rounded-2xl border border-slate-200 bg-white p-6 shadow-sm" data-paper={p.subject_name} data-hall={g.hallName}>
              <header className="border-b-2 border-ink-900 pb-3">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">{school}</p>
                    <h2 className="text-lg font-bold text-ink-900">Exam Attendance Sheet · {sheetQ.data?.exam}</h2>
                  </div>
                  <p className="text-xs text-slate-500">Page {pi + 1} of {pages.length}</p>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
                  <div><dt className="text-xs uppercase tracking-wide text-slate-400">Class</dt><dd className="font-medium text-ink-800">{className}{sectionName ? ` · Section ${sectionName}` : ""}</dd></div>
                  <div><dt className="text-xs uppercase tracking-wide text-slate-400">Paper</dt><dd className="font-medium text-ink-800">{p.subject_name || "—"}</dd></div>
                  <div><dt className="text-xs uppercase tracking-wide text-slate-400">Date &amp; time</dt><dd className="font-medium text-ink-800">{fmtDate(p.paper_date)} · {fmtTime(p.start_time)} – {fmtTime(p.end_time)}</dd></div>
                  <div><dt className="text-xs uppercase tracking-wide text-slate-400">Hall</dt><dd className="font-medium text-ink-800">{g.hallName || p.room || "Not seated yet"}{g.building ? ` · ${g.building}` : ""}{plan?.name ? ` (${plan.name})` : ""}</dd></div>
                </dl>
              </header>
              <table className="mt-4 w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-300 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="py-2 pr-3">{sitting ? "Seat" : "#"}</th>
                    <th className="py-2 pr-3">Roll No</th>
                    <th className="py-2 pr-3">Admission No</th>
                    <th className="py-2 pr-3">Student</th>
                    <th className="py-2 pr-3 w-40">Signature</th>
                    <th className="py-2 w-32">Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r, i) => (
                    <tr key={r.student_id} className="border-b border-slate-200">
                      <td className="py-3 pr-3 text-slate-500">{r.seat_no ?? (pi === 0 ? 0 : firstRows + (pi - 1) * otherRows) + i + 1}</td>
                      <td className="py-3 pr-3 text-ink-700">{r.roll_no ?? "—"}</td>
                      <td className="py-3 pr-3 text-ink-700">{r.admission_no ?? "—"}</td>
                      <td className="py-3 pr-3 font-medium text-ink-800">{r.student_name ?? "—"}</td>
                      <td className="py-3 pr-3"><div className="h-7 border-b border-dotted border-slate-400" /></td>
                      <td className="py-3"><div className="h-7 border-b border-dotted border-slate-400" /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <footer className="mt-6 flex justify-between text-xs text-slate-500">
                <span>Present: ______ &nbsp; Absent: ______</span>
                <span>Invigilator&apos;s signature: ____________________</span>
              </footer>
            </section>
          ));
        }))}
      </div>
      <Toast message={toast} />
    </>
  );
}

export default function ExamAttendanceCardPage() {
  return (
    <ExamFilterCard
      heading="Exam Attendance Sheet"
      cardTitle="Exam Attendance"
      note="[This process may take several time to process student images]"
      fields={[
        { kind: "select", key: "session", label: "Session", source: "sessions", required: true },
        { kind: "select", key: "class", label: "Class", source: "classes", required: true },
        { kind: "select", key: "section", label: "Section", source: "sections", required: true },
        { kind: "select", key: "hallPlan", label: "Exam Hall Plan", source: "hallPlans" },
        { kind: "select", key: "hall", label: "Exam Hall", source: "halls" },
        { kind: "select", key: "sortBy", label: "Sort By", options: SORT_BY, default: "Name" },
        { kind: "select", key: "firstPageRows", label: "1st Page Rows", options: PAGE_ROWS, default: "7" },
        { kind: "select", key: "otherPageRows", label: "Other Page Rows", options: PAGE_ROWS, default: "9" },
        { kind: "select", key: "exam", label: "Exam", source: "exams", required: true },
      ]}
    >
      {({ values, ready }) =>
        ready ? (
          // Keyed on the selection so a new exam or section starts from "Generate" again.
          <AttendanceSheets key={`${values.exam}-${values.section}`} values={values} />
        ) : (
          <Card><p className="py-10 text-center text-sm text-slate-400">Pick a session, class, section and exam to build the attendance sheet.</p></Card>
        )
      }
    </ExamFilterCard>
  );
}
