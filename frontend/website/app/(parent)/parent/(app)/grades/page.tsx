"use client";

import { useMemo } from "react";
import { Award, BarChart3, ClipboardList, Loader2 } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Card } from "@parent/components/ui";
import { useDates } from "@parent/lib/preferences";
import { useChildren } from "@parent/lib/children";
import { AssignmentGrades, ReportCardPanel } from "@parent/components/ReportCardPanel";

const GRADE_STYLES: Record<string, string> = {
  A: "bg-emerald-50 text-emerald-700",
  B: "bg-blue-50 text-blue-700",
  C: "bg-amber-50 text-amber-700",
  D: "bg-rose-50 text-rose-700",
  F: "bg-rose-50 text-rose-700",
};

function gradeBadge(grade: string | null): string {
  if (!grade) return "bg-slate-100 text-ink-700";
  const key = grade.trim().charAt(0).toUpperCase();
  return GRADE_STYLES[key] ?? "bg-slate-100 text-ink-700";
}

function pctOf(obtained: number, max: number): number {
  return max > 0 ? Math.round((obtained / max) * 100) : 0;
}


export default function GradesPage() {
  const dates = useDates();
  const fmtDate = (d: string | null) => dates.day(d);
  const { activeChild, isLoading: childLoading } = useChildren();

  const gradesQ = useQuery({
    queryKey: ["child-grades", activeChild?.id],
    queryFn: () => api.childGrades(activeChild!.id),
    enabled: !!activeChild,
  });

  const records = gradesQ.data ?? [];

  const stats = useMemo(() => {
    let totalObtained = 0;
    let totalMax = 0;
    let best: { name: string; pct: number } | null = null;
    for (const r of records) {
      // An absence carries a null mark: nothing earned, but the paper's maximum
      // still counts against the total.
      totalObtained += r.marks_obtained ?? 0;
      totalMax += r.max_marks ?? 0;
      if ((r.max_marks ?? 0) > 0) {
        const pct = pctOf(r.marks_obtained ?? 0, r.max_marks ?? 0);
        const name = r.subject ?? r.exam;
        if (!best || pct > best.pct) best = { name, pct };
      }
    }
    return {
      // "0%" before anything is marked read as a child who scored nothing (BUG-027).
      overall: totalMax > 0 ? Math.round((totalObtained / totalMax) * 100) : null,
      count: records.length,
      best,
    };
  }, [records]);

  const childName = activeChild
    ? `${activeChild.first_name}${activeChild.last_name ? ` ${activeChild.last_name}` : ""}`
    : "";
  const loading = childLoading || (!!activeChild && gradesQ.isLoading);
  const noChild = !childLoading && !activeChild;

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Results</h1>
        <p className="mt-1 text-sm text-slate-500">
          {childName ? `${childName}'s exam results, as published by their teachers.` : "Your child's exam results, as published by their teachers."}
        </p>
      </div>

      {noChild ? (
        <Card><p className="py-10 text-center text-sm text-slate-500">No child is linked to your account yet — please contact the school office.</p></Card>
      ) : loading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading grades…</p></Card>
      ) : (
        <>
          {/* KPIs */}
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <Card className="flex items-center gap-4"><span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><BarChart3 className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{stats.overall == null ? "—" : `${stats.overall}%`}</p><p className="text-sm text-slate-500">{stats.overall == null ? "Overall · no exam marked yet" : "Overall, exams"}</p></div></Card>
            <Card className="flex items-center gap-4"><span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-blue-50 text-blue-600"><ClipboardList className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{stats.count}</p><p className="text-sm text-slate-500">Papers graded</p></div></Card>
            <Card className="flex items-center gap-4"><span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600"><Award className="h-6 w-6" /></span><div className="min-w-0"><p className="truncate text-xl font-bold text-ink-900">{stats.best ? stats.best.name : "—"}</p><p className="text-sm text-slate-500">{stats.best ? `Best subject · ${stats.best.pct}%` : "Best subject"}</p></div></Card>
          </div>

          {/* Results */}
          <Card className="mt-6 p-0">
            <h2 className="border-b border-slate-100 p-4 font-semibold text-ink-900">Exam Results</h2>
            {records.length === 0 ? (
              <p className="py-14 text-center text-sm text-slate-400">No grades published yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <th className="py-2.5 pl-4">Exam</th>
                      <th className="py-2.5 pr-4">Subject</th>
                      <th className="py-2.5 pr-4">Date</th>
                      <th className="py-2.5 pr-4">Marks</th>
                      <th className="py-2.5 pr-4">%</th>
                      <th className="py-2.5 pr-4">Grade</th>
                    </tr>
                  </thead>
                  <tbody>
                    {records.map((r, i) => (
                      <tr key={i} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/50">
                        <td className="py-3 pl-4">
                          <p className="font-semibold text-ink-800">{r.exam}</p>
                          {r.exam_type ? <p className="text-xs text-slate-400">{r.exam_type}</p> : null}
                        </td>
                        <td className="py-3 pr-4 text-ink-700">{r.subject ?? "—"}</td>
                        <td className="py-3 pr-4 text-ink-700">{fmtDate(r.exam_date)}</td>
                        <td className="py-3 pr-4 font-medium text-slate-700">{r.is_absent ? "Absent" : `${r.marks_obtained} / ${r.max_marks}`}</td>
                        <td className="py-3 pr-4 font-semibold text-slate-700">{pctOf(r.marks_obtained ?? 0, r.max_marks ?? 0)}%</td>
                        <td className="py-3 pr-4">
                          <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${gradeBadge(r.grade_letter)}`}>{r.grade_letter ?? "—"}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Assignment grades: marks a teacher gave on homework, which the exam
              tables above never showed (BUG-028). */}
          <AssignmentGrades childId={activeChild!.id} />

          {/* Report card — only once the school has released it */}
          <ReportCardPanel childId={activeChild!.id} />
        </>
      )}

    </>
  );
}
