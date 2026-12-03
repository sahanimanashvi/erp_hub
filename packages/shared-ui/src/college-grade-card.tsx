"use client";

import { Printer } from "lucide-react";

/**
 * A college student's published results: every semester's courses with grades and credits, SGPA, CGPA and the
 * courses still to clear. Read-only — the student portal shows it for the student, the parent portal for a child.
 * The record is passed in, so this package needs no API client.
 */

export interface GradeCardResult {
  internal: number | null; external: number | null; total: number | null; grade: string | null; grade_point: number | null;
  passed: boolean | null; reason: string | null;
}
export interface GradeCardRecord {
  student: { name: string; admission_no: string | null; university_reg_no: string | null; batch: string | null; programme: string | null; branch: string | null };
  semesters: Array<{
    semester_no: number; sgpa: number | null; credits_registered: number; credits_earned: number;
    courses: Array<{ registration_id: string; code: string; title: string; credits: number; attempt: number; result: GradeCardResult | null }>;
  }>;
  cgpa: number | null;
  credits_earned: number;
  backlogs: Array<{ course_id: string; code: string; title: string; semester_no: number; attempts: number }>;
}

const num = (v: number | null | undefined) => (v === null || v === undefined ? "—" : String(v));

export function CollegeGradeCard({ record }: { record: GradeCardRecord }) {
  const s = record.student;
  const latestFirst = [...record.semesters].sort((a, b) => b.semester_no - a.semester_no);
  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Grade card</p>
            <h2 className="text-xl font-bold text-ink-900">{s.name}</h2>
            <p className="text-sm text-slate-500">{[s.programme, s.branch, s.batch, s.university_reg_no ? `Reg. ${s.university_reg_no}` : s.admission_no].filter(Boolean).join(" · ")}</p>
          </div>
          <button type="button" onClick={() => window.print()} className="inline-flex h-9 shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 print:hidden">
            <Printer className="h-4 w-4" /> Print
          </button>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-3">
          {[
            ["CGPA", record.cgpa?.toFixed(2) ?? "—", ""],
            ["Credits earned", String(record.credits_earned), ""],
            ["Backlogs", String(record.backlogs.length), record.backlogs.length ? "text-rose-600" : ""],
          ].map(([k, v, tone]) => (
            <div key={k} className="rounded-xl bg-slate-50 px-3 py-2.5">
              <p className="text-xs font-medium text-slate-500">{k}</p>
              <p className={`text-lg font-bold text-ink-900 ${tone}`}>{v}</p>
            </div>
          ))}
        </div>
      </div>
      {record.backlogs.length > 0 && (
        <div className="rounded-2xl border border-rose-100 bg-rose-50/50 p-4 text-sm">
          <p className="font-semibold text-rose-700">Courses still to clear</p>
          <ul className="mt-1.5 space-y-1 text-ink-800">
            {record.backlogs.map((b) => (
              <li key={b.course_id}><b className="font-mono">{b.code}</b> {b.title} · semester {b.semester_no} · {b.attempts} attempt{b.attempts > 1 ? "s" : ""}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-rose-600">The college registers you for the next attempt.</p>
        </div>
      )}
      {latestFirst.length === 0 ? (
        <p className="rounded-2xl border border-slate-100 bg-white p-8 text-center text-sm text-slate-500">No courses registered yet.</p>
      ) : latestFirst.map((sem) => {
        const waiting = sem.courses.every((c) => !c.result);
        return (
          <div key={sem.semester_no} className="break-inside-avoid rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-base font-bold text-ink-900">Semester {sem.semester_no}</h3>
              <p className="text-sm text-slate-600">{waiting ? "Results not published yet" : <>SGPA <b className="text-ink-900">{sem.sgpa?.toFixed(2) ?? "—"}</b> · credits {sem.credits_earned}/{sem.credits_registered}</>}</p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead>
                  <tr className="text-left text-xs text-slate-400">
                    <th className="py-1">Course</th><th className="py-1 text-right">Credits</th><th className="py-1 text-right">Internal</th>
                    <th className="py-1 text-right">External</th><th className="py-1 text-right">Total</th><th className="py-1 text-center">Grade</th><th className="py-1 text-right">Points</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {sem.courses.map((c) => (
                    <tr key={c.registration_id}>
                      <td className="py-1.5 text-ink-800"><b className="font-mono text-xs">{c.code}</b> {c.title}{c.attempt > 1 ? <span className="text-xs text-slate-400"> (attempt {c.attempt})</span> : null}</td>
                      <td className="py-1.5 text-right tabular-nums">{c.credits}</td>
                      <td className="py-1.5 text-right tabular-nums">{num(c.result?.internal)}</td>
                      <td className="py-1.5 text-right tabular-nums">{num(c.result?.external)}</td>
                      <td className="py-1.5 text-right tabular-nums">{num(c.result?.total)}</td>
                      <td className={`py-1.5 text-center font-semibold ${c.result && !c.result.passed ? "text-rose-600" : "text-ink-900"}`} title={c.result?.reason ?? undefined}>{c.result?.grade ?? "—"}</td>
                      <td className="py-1.5 text-right tabular-nums">{num(c.result?.grade_point)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}
    </div>
  );
}
