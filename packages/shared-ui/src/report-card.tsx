"use client";

/**
 * Report card — one student's card for a term, as the server worked it out
 * (GET /api/erp/report-cards/section/{id}?term=, /mine/card, /child/{id}/card).
 *
 * Nothing is computed here. The server adds up the term's released exams,
 * grades them on the school's grading scheme, decides pass or fail from the
 * papers' pass marks, ranks the section and attaches the co-scholastic grades,
 * the term's remark and attendance — so the office preview, the family's copy
 * and the issued document are the same card. Prints via the browser (the same
 * body-portal + `@media print` pattern as PrintIdCardsModal).
 */

import * as React from "react";
import { createPortal } from "react-dom";
import { GraduationCap, Printer, X } from "lucide-react";
import { cn } from "./lib/cn";
import { useModalA11y } from "./lib/modal-a11y";

/** The server's card (`ReportCard` in @skolar/api), kept structural so this package needs no API client. */
export interface ReportCardFigures {
  student_name: string;
  roll_no: string | null;
  admission_no: string | null;
  subjects: Array<{
    subject: string;
    obtained: number;
    max: number;
    pct: number | null;
    grade: string | null;
    passed: boolean;
    teacher: string | null;
  }>;
  total_obtained: number;
  total_max: number;
  percentage: number | null;
  grade: string | null;
  result: string;
  rank: number | null;
  class_size: number | null;
  attendance_present: number | null;
  attendance_total: number | null;
  attendance_pct: number | null;
  co_scholastic: Array<{ area: string; grade: string }>;
  remark: string | null;
}

export interface ReportCardData {
  school: string;
  term: string;
  classLabel: string;
  classTeacher?: string | null;
  card: ReportCardFigures;
}

const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, ""));

/** One printable report card. Purely presentational. */
export function ReportCardView({
  school, term, classLabel, classTeacher, card: c, className, emptyNote,
}: ReportCardData & {
  className?: string;
  /** What an empty marksheet says. The default is "nothing released yet", which
   *  is wrong when the office has narrowed the card with "Include exams" - the
   *  results are released, they were left out (EXM-104). */
  emptyNote?: string;
}) {
  const resultTone =
    c.result === "Pass" ? "text-emerald-700 bg-emerald-50" : c.result === "Fail" ? "text-rose-700 bg-rose-50" : "text-slate-500 bg-slate-50";
  const withTeachers = c.subjects.some((s) => s.teacher);
  return (
    <div className={cn("w-[560px] max-w-full rounded-xl border border-slate-300 bg-white p-6", className)}>
      <div className="mb-4 border-b border-slate-200 pb-3 text-center">
        <p className="text-lg font-bold tracking-tight text-ink-900">{school}</p>
        <p className="text-xs uppercase tracking-wide text-slate-500">Progress Report Card · {term}</p>
      </div>
      <div className="mb-3 flex flex-wrap justify-between gap-x-6 gap-y-1 text-sm">
        <p className="font-semibold text-ink-800">{c.student_name}</p>
        <p className="text-ink-700">{classLabel}{c.roll_no ? ` · Roll ${c.roll_no}` : ""}</p>
        {c.admission_no && <p className="text-slate-500">Adm. {c.admission_no}</p>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[440px] text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400">
              <th className="py-2">Subject</th>
              {withTeachers && <th className="py-2">Teacher</th>}
              <th className="py-2 text-right">Marks</th>
              <th className="py-2 text-right">%</th>
              <th className="py-2 text-right">Grade</th>
            </tr>
          </thead>
          <tbody>
            {c.subjects.length === 0 ? (
              <tr><td colSpan={withTeachers ? 5 : 4} className="py-4 text-center text-slate-400">{emptyNote ?? "No released results for this term yet."}</td></tr>
            ) : (
              c.subjects.map((s) => (
                <tr key={s.subject} className="border-b border-slate-50 last:border-0">
                  <td className="py-2 font-medium text-ink-800">{s.subject}</td>
                  {withTeachers && <td className="py-2 text-xs text-slate-500">{s.teacher ?? ""}</td>}
                  <td className="py-2 text-right tabular-nums text-ink-700">{num(s.obtained)}/{num(s.max)}</td>
                  <td className="py-2 text-right tabular-nums text-ink-700">{s.pct == null ? "—" : `${num(s.pct)}%`}</td>
                  <td className={cn("py-2 text-right font-semibold", s.passed ? "text-slate-700" : "text-rose-600")}>{s.grade ?? "—"}</td>
                </tr>
              ))
            )}
            {c.subjects.length > 0 && (
              <tr className="border-t-2 border-slate-200 font-bold text-ink-900">
                <td className="py-2" colSpan={withTeachers ? 2 : 1}>Overall</td>
                <td className="py-2 text-right tabular-nums">{num(c.total_obtained)}/{num(c.total_max)}</td>
                <td className="py-2 text-right tabular-nums">{c.percentage == null ? "—" : `${num(c.percentage)}%`}</td>
                <td className="py-2 text-right">{c.grade ?? "—"}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {c.co_scholastic.length > 0 && (
        <table className="mt-4 w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs uppercase tracking-wide text-slate-400">
              <th className="py-2">Co-scholastic area</th>
              <th className="py-2 text-right">Grade</th>
            </tr>
          </thead>
          <tbody>
            {c.co_scholastic.map((a) => (
              <tr key={a.area} className="border-b border-slate-50 last:border-0">
                <td className="py-1.5 text-ink-800">{a.area}</td>
                <td className="py-1.5 text-right font-semibold text-slate-700">{a.grade}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div className="mt-4 flex flex-wrap items-center gap-2 text-xs">
        {c.result && <span className={cn("rounded-full px-2.5 py-1 font-semibold", resultTone)}>Result: {c.result}</span>}
        {c.rank != null && (
          <span className="rounded-full bg-brand-50 px-2.5 py-1 font-semibold text-brand-700">
            Rank {c.rank}{c.class_size ? ` / ${c.class_size}` : ""}
          </span>
        )}
        {c.attendance_pct != null && (
          <span className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-ink-700">
            Attendance {c.attendance_present}/{c.attendance_total} days ({c.attendance_pct}%)
          </span>
        )}
      </div>
      {c.remark && <p className="mt-3 border-t border-slate-100 pt-3 text-xs text-ink-700"><span className="font-semibold text-slate-700">Remark:</span> {c.remark}</p>}
      {classTeacher && <p className="mt-2 text-xs text-slate-500">Class teacher: {classTeacher}</p>}
    </div>
  );
}

/** Print-ready sheet of report cards — one per student, one per page. */
export function PrintReportCardsModal({ cards, onClose }: { cards: ReportCardData[]; onClose: () => void }) {
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  // Focus in, Tab trapped, Escape closes, focus restored. Declared before the
  // `mounted` bail-out so the hook order is stable, and gated on `mounted` so it
  // re-runs once the portal has actually put the element in the DOM.
  const dialogRef = useModalA11y<HTMLDivElement>(onClose, { enabled: mounted });
  if (!mounted) return null;
  return createPortal(
    <div ref={dialogRef} className="rc-print-root fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] print:top-0 print:left-0 z-50 flex flex-col bg-slate-900/60 backdrop-blur-sm print:bg-white" role="dialog" aria-modal="true" aria-label="Print report cards">
      <style>{`@media print { body > *:not(.rc-print-root) { display: none !important; } .rc-print-root { position: static !important; background: #fff !important; } .rc-print-toolbar { display: none !important; } .rc-card { break-inside: avoid; break-after: page; } }`}</style>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="rc-print-toolbar flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-3">
          <div>
            <p className="text-sm font-bold text-ink-900">Print Report Cards</p>
            <p className="text-xs text-slate-500">{cards.length} card{cards.length === 1 ? "" : "s"}</p>
          </div>
          <div className="flex items-center gap-3">
            <button type="button" onClick={() => window.print()} className="inline-flex h-9 items-center gap-2 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"><Printer className="h-4 w-4" /> Print</button>
            <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100"><X className="h-5 w-5" /></button>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto bg-slate-100 p-6 print:bg-white print:p-0">
          <div className="mx-auto flex max-w-3xl flex-col items-center gap-6">
            {cards.map((c, i) => (
              <div key={i} className="rc-card">
                <ReportCardView {...c} />
              </div>
            ))}
            {cards.length === 0 && (
              <p className="flex items-center gap-2 py-16 text-sm text-slate-500"><GraduationCap className="h-5 w-5" /> No students selected.</p>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
