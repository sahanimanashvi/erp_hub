"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Download, Loader2, Medal } from "lucide-react";
import { Card, ErrorState, PageHeader, StatCard, statGrid } from "@principal/components/ui";
import { Toast, useToast, downloadCsv } from "@principal/components/actions";
import { compareClasses } from "@principal/lib/class-order";

/** A student's result: Pass, Fail, or Not ready while marks are still to come (Principal BUG-105). */
function outcome(r: { result?: "pass" | "fail" | "pending"; passed: boolean; subjects: Array<{ marks_obtained: number | null; is_absent: boolean }> }) {
  if (r.result) return r.result;
  return r.subjects.length && r.subjects.every((s) => s.is_absent || s.marks_obtained !== null) ? (r.passed ? "pass" : "fail") : "pending";
}
const OUTCOME = {
  pass: { label: "Pass", cls: "bg-emerald-50 text-emerald-700" },
  fail: { label: "Fail", cls: "bg-rose-50 text-rose-700" },
  pending: { label: "Not ready", cls: "bg-slate-100 text-slate-500" },
} as const;

const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

export default function ViewAllExamResultPage() {
  const [toast, notify] = useToast();
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [examId, setExamId] = useState("");

  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const classes = useMemo(() => [...(classesQ.data?.items ?? [])].sort(compareClasses), [classesQ.data]);
  const sections = useMemo(() => (sectionsQ.data?.items ?? []).filter((s) => !classId || s.class_id === classId), [sectionsQ.data, classId]);

  const examsQ = useQuery({ queryKey: ["exams", sectionId], queryFn: () => api.formalExams({ section_id: sectionId }), enabled: !!sectionId });
  const exams = useMemo(() => examsQ.data?.items ?? [], [examsQ.data]);
  const exam = exams.find((e) => e.id === examId);

  const resultsQ = useQuery({ queryKey: ["exam-results", examId], queryFn: () => api.formalExamResults(examId), enabled: !!examId });
  const rows = useMemo(() => resultsQ.data ?? [], [resultsQ.data]);
  // Every paper on the datesheet, in the order the first student's card lists them.
  const papers = rows[0]?.subjects ?? [];

  const stats = useMemo(() => {
    const marked = rows.filter((r) => r.percentage !== null);
    return {
      students: rows.length,
      passed: rows.filter((r) => outcome(r) === "pass").length,
      pending: rows.filter((r) => outcome(r) === "pending").length,
      avg: marked.length ? Math.round(marked.reduce((n, r) => n + (r.percentage ?? 0), 0) / marked.length * 10) / 10 : null,
      top: marked.length ? Math.max(...marked.map((r) => r.percentage ?? 0)) : null,
    };
  }, [rows]);

  function exportCsv() {
    downloadCsv(
      `results-${(exam?.name ?? "exam").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      ["Rank", "Roll No", "Student", ...papers.map((p) => p.subject), "Total", "Max", "%", "Grade", "Result"],
      rows.map((r) => [
        r.rank ?? "",
        r.roll_no ?? r.admission_no ?? "",
        r.student_name ?? "",
        ...r.subjects.map((s) => (s.is_absent ? "AB" : s.marks_obtained ?? "")),
        r.total_marks,
        r.total_max,
        r.percentage ?? "",
        r.grade_letter ?? "",
        OUTCOME[outcome(r)].label,
      ]),
    );
    notify("Result sheet exported ✓");
  }

  return (
    <div className="w-full space-y-6">
      <PageHeader title="Results" />

      <Card>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-500">Class <span className="text-rose-500">*</span></label>
            <select value={classId} onChange={(e) => { setClassId(e.target.value); setSectionId(""); setExamId(""); }} className={inp}>
              <option value="">Select class…</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-500">Section <span className="text-rose-500">*</span></label>
            <select value={sectionId} onChange={(e) => { setSectionId(e.target.value); setExamId(""); }} disabled={!classId} className={inp}>
              <option value="">{classId ? "Select section…" : "Pick a class first"}</option>
              {sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-500">Exam <span className="text-rose-500">*</span></label>
            <select value={examId} onChange={(e) => setExamId(e.target.value)} disabled={!sectionId} className={inp}>
              <option value="">{sectionId ? (exams.length ? "Select exam…" : "No exams") : "Pick a section first"}</option>
              {exams.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
            </select>
          </div>
        </div>
      </Card>

      {examId && (
        <>
          <div className={statGrid}>
            <StatCard label="Students" value={stats.students} />
            <StatCard label="Passed all papers" value={<span className="text-emerald-600">{stats.passed}</span>} hint={stats.pending ? `${stats.pending} with marks still to come` : undefined} />
            <StatCard label="Class average" value={stats.avg === null ? "—" : `${stats.avg}%`} />
            <StatCard label="Highest" value={stats.top === null ? "—" : `${stats.top}%`} />
          </div>

          <Card className="p-0">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
              <h2 className="font-semibold text-ink-900">
                {exam?.name}
                {exam?.result_status !== "published" && (
                  <span className="ml-2 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-700">Not published — students can&apos;t see this yet</span>
                )}
              </h2>
              <button onClick={exportCsv} disabled={rows.length === 0} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
                <Download className="h-4 w-4" /> Export CSV
              </button>
            </div>

            {resultsQ.isError ? (
              <div className="p-5"><ErrorState message="Couldn't load the results. If the exam module was just deployed, the backend may still be running the previous build." /></div>
            ) : resultsQ.isLoading ? (
              <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading results…</p>
            ) : rows.length === 0 ? (
              <p className="px-5 py-12 text-center text-sm text-slate-400">No students in this section.</p>
            ) : papers.length === 0 ? (
              <p className="px-5 py-12 text-center text-sm text-slate-400">This exam has no datesheet yet, so there is nothing to mark.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm" style={{ minWidth: 560 + papers.length * 90 }}>
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <th className="px-4 py-3">Rank</th>
                      <th className="px-4 py-3">Roll</th>
                      <th className="px-4 py-3">Student</th>
                      {papers.map((p) => <th key={p.paper_id} className="px-3 py-3 text-center">{p.subject}<span className="block font-normal normal-case text-slate-300">/{p.max_marks}</span></th>)}
                      <th className="px-4 py-3 text-center">Total</th>
                      <th className="px-4 py-3 text-center">%</th>
                      <th className="px-4 py-3 text-center">Grade</th>
                      <th className="px-4 py-3 text-center">Result</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {rows.map((r) => (
                      <tr key={r.student_id} className="hover:bg-slate-50/50">
                        <td className="px-4 py-2.5">
                          {r.rank === null ? <span className="text-slate-300">—</span> : (
                            <span className={`inline-flex items-center gap-1 font-semibold ${r.rank <= 3 ? "text-amber-600" : "text-slate-500"}`}>
                              {r.rank <= 3 && <Medal className="h-3.5 w-3.5" />}{r.rank}
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-slate-500">{r.roll_no ?? r.admission_no ?? "—"}</td>
                        <td className="px-4 py-2.5 font-medium text-ink-800">{r.student_name ?? "—"}</td>
                        {r.subjects.map((s) => (
                          <td key={s.paper_id} className={`px-3 py-2.5 text-center ${s.is_absent ? "text-rose-500" : s.marks_obtained === null ? "text-slate-300" : s.passed ? "text-slate-700" : "text-amber-600 font-semibold"}`}>
                            {s.is_absent ? "AB" : s.marks_obtained ?? "—"}
                          </td>
                        ))}
                        <td className="px-4 py-2.5 text-center font-semibold text-ink-800">{r.total_marks}<span className="text-xs font-normal text-slate-400">/{r.total_max}</span></td>
                        <td className="px-4 py-2.5 text-center text-slate-700">{r.percentage === null ? "—" : `${r.percentage}%`}</td>
                        <td className="px-4 py-2.5 text-center">{r.grade_letter ? <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-700">{r.grade_letter}</span> : "—"}</td>
                        <td className="px-4 py-2.5 text-center">
                          <span title={outcome(r) === "pending" ? "Marks are still to be entered for this student" : undefined} className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${OUTCOME[outcome(r)].cls}`}>{OUTCOME[outcome(r)].label}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      <Toast message={toast} />
    </div>
  );
}
