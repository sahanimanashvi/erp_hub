"use client";

import { useMemo, useState } from "react";
import { Award, ClipboardList, Loader2, Printer, Trophy } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api, type GradeRow } from "@skolar/api";
import { PrintReportCardsModal, type ReportCardData } from "@skolar/ui";
import { Card } from "@student/components/ui";
import { useAuth } from "@student/lib/auth";

// The row shape is the API's, not this page's — a local copy drifted the moment
// formal exam marks started arriving with a null mark for an absentee.
type Grade = GradeRow;

// Grade band → pill colours. A+/A = emerald, B = blue, C = amber, D/F = rose.
const BAND_STYLES: Record<string, string> = {
  A: "bg-emerald-50 text-emerald-700",
  B: "bg-blue-50 text-blue-700",
  C: "bg-amber-50 text-amber-700",
  D: "bg-rose-50 text-rose-700",
  F: "bg-rose-50 text-rose-700",
};

function gradePill(letter: string | null): string {
  const band = (letter ?? "").trim().charAt(0).toUpperCase();
  return BAND_STYLES[band] ?? "bg-slate-100 text-ink-700";
}

function pctOf(marks: number, max: number): number {
  return max > 0 ? Math.round((marks / max) * 100) : 0;
}

function fmtDate(d: string | null): string {
  if (!d) return "—";
  try {
    return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  } catch {
    return d;
  }
}

export default function GradesPage() {
  const gradesQ = useQuery({ queryKey: ["my-grades"], queryFn: () => api.myGrades() });
  const results: Grade[] = gradesQ.data ?? [];

  const { activeSchool } = useAuth();
  // The school releases the report card per term, separately from the marks
  // behind it. The card itself is the server's — the same one the school prints
  // and issues — so the print button waits for a release and then asks for it.
  const cardReleaseQ = useQuery({ queryKey: ["my-report-cards"], queryFn: () => api.myReportCards(), retry: false });
  const releases = cardReleaseQ.data?.items ?? [];
  const [pickedTerm, setPickedTerm] = useState("");
  const term = pickedTerm || releases[releases.length - 1]?.term || "";
  const cardQ = useQuery({ queryKey: ["my-report-card", term], queryFn: () => api.myReportCard(term), enabled: !!term, retry: false });
  const [printOpen, setPrintOpen] = useState(false);

  const reportCard: ReportCardData | null = useMemo(() => {
    const d = cardQ.data;
    const card = d?.cards[0];
    if (!d || !card) return null;
    return { school: activeSchool?.school_name ?? "School", term: d.term, classLabel: d.class_label, classTeacher: d.class_teacher, card };
  }, [cardQ.data, activeSchool]);

  const stats = useMemo(() => {
    const totalMarks = results.reduce((s, r) => s + (r.marks_obtained ?? 0), 0);
    const totalMax = results.reduce((s, r) => s + (r.max_marks ?? 0), 0);
    const overall = totalMax > 0 ? Math.round((totalMarks / totalMax) * 100) : 0;

    // A result with no subject is labelled the way the report card's marksheet
    // already labels it. It used to become a bare "—", so the highest-scoring
    // row winning the card left it reading "Best · —" — a percentage with no
    // subject beside it.
    let best: { subject: string; pct: number } | null = null;
    for (const r of results) {
      const pct = pctOf(r.marks_obtained ?? 0, r.max_marks ?? 0);
      if (!best || pct > best.pct) best = { subject: r.subject ?? "General", pct };
    }

    return { overall, count: results.length, best };
  }, [results]);

  const loading = gradesQ.isLoading;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">Results</h1>
          <p className="mt-1 text-sm text-slate-500">Your exam results, as published by your teachers.</p>
        </div>
        <div className="text-right">
          <div className="flex items-center justify-end gap-2">
            {releases.length > 1 && (
              <select
                aria-label="Report card term"
                value={term}
                onChange={(e) => setPickedTerm(e.target.value)}
                className="h-10 rounded-xl border border-slate-200 px-3 text-sm text-ink-800 outline-none focus:border-brand-500"
              >
                {releases.map((r) => <option key={r.term} value={r.term}>{r.term}</option>)}
              </select>
            )}
            <button
              type="button"
              onClick={() => setPrintOpen(true)}
              disabled={!reportCard}
              title={term ? undefined : "Your school hasn't released your report card yet"}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-100 disabled:opacity-50"
            >
              {cardQ.isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />} Print Report Card
            </button>
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            {!term
              ? "Your report card hasn't been released by the school yet."
              : cardQ.isError
                ? "Couldn't load your report card. Please try again later."
                : `Report card released for ${term}`}
          </p>
        </div>
      </div>

      {loading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading your grades…</p></Card>
      ) : (
        <>
          {/* KPI cards */}
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <Card className="flex items-center gap-4">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><Award className="h-6 w-6" /></span>
              <div><p className="text-2xl font-bold text-ink-900">{stats.overall}%</p><p className="text-sm text-slate-500">Overall</p></div>
            </Card>
            <Card className="flex items-center gap-4">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600"><ClipboardList className="h-6 w-6" /></span>
              <div><p className="text-2xl font-bold text-ink-900">{stats.count}</p><p className="text-sm text-slate-500">Exams graded</p></div>
            </Card>
            <Card className="flex items-center gap-4">
              <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-600"><Trophy className="h-6 w-6" /></span>
              <div className="min-w-0">
                <p className="truncate text-2xl font-bold text-ink-900">{stats.best ? `${stats.best.pct}%` : "—"}</p>
                <p className="truncate text-sm text-slate-500">{stats.best ? `Best · ${stats.best.subject}` : "Best subject"}</p>
              </div>
            </Card>
          </div>

          {/* Results */}
          <Card className="mt-6 p-0">
            <h2 className="border-b border-slate-100 p-4 font-semibold text-ink-900">Exam Results</h2>
            {results.length === 0 ? (
              <p className="py-14 text-center text-sm text-slate-400">No grades published yet</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                      <th className="px-4 py-2 font-medium">Exam</th>
                      <th className="px-4 py-2 font-medium">Subject</th>
                      <th className="px-4 py-2 font-medium">Date</th>
                      <th className="px-4 py-2 font-medium">Marks</th>
                      <th className="px-4 py-2 font-medium">%</th>
                      <th className="px-4 py-2 text-right font-medium">Grade</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results.map((r, i) => {
                      const pct = pctOf(r.marks_obtained ?? 0, r.max_marks ?? 0);
                      return (
                        <tr key={i} className="border-t border-slate-50">
                          <td className="px-4 py-3">
                            <p className="font-medium text-ink-800">{r.exam}</p>
                            {r.remarks && <p className="text-xs text-slate-400">{r.remarks}</p>}
                          </td>
                          <td className="px-4 py-3 text-ink-700">{r.subject ?? "—"}</td>
                          <td className="px-4 py-3 text-ink-700">{fmtDate(r.exam_date)}</td>
                          <td className="px-4 py-3 font-medium text-slate-700">{r.is_absent ? "Absent" : `${r.marks_obtained} / ${r.max_marks}`}</td>
                          <td className="px-4 py-3 font-semibold text-ink-800">{pct}%</td>
                          <td className="px-4 py-3 text-right">
                            <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${gradePill(r.grade_letter)}`}>{r.grade_letter ?? "—"}</span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
      {printOpen && reportCard && <PrintReportCardsModal cards={[reportCard]} onClose={() => setPrintOpen(false)} />}
    </>
  );
}
