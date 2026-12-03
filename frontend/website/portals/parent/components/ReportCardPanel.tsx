"use client";

import { useMemo, useState } from "react";
import { BarChart3, FileText, Loader2, Lock, NotebookPen, Printer } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { PrintReportCardsModal, ReportCardView, type ReportCardData } from "@skolar/ui";
import { Card } from "@parent/components/ui";
import { useAuth } from "@parent/lib/auth";
import { useDates } from "@parent/lib/preferences";

/**
 * The child's report card, once the school releases it. Shown on Grades and on
 * Exams & Report Cards, which named it in the sidebar and never showed it
 * (Parent BUG-034).
 */
export function ReportCardPanel({ childId }: { childId: string }) {
  // The report card is released by the school separately from the marks behind
  // it — before that, a parent sees the results but not the card.
  const releaseQ = useQuery({
    queryKey: ["child-report-cards", childId],
    queryFn: () => api.childReportCards(childId),
    retry: false,
  });
  const releases = releaseQ.data?.items ?? [];
  const [pickedTerm, setPickedTerm] = useState("");
  const term = releases.some((r) => r.term === pickedTerm) ? pickedTerm : releases[releases.length - 1]?.term ?? "";
  // The card is the server's — the same one the school prints and issues.
  const cardQ = useQuery({
    queryKey: ["child-report-card", childId, term],
    queryFn: () => api.childReportCard(childId, term),
    enabled: !!term,
    retry: false,
  });
  const { activeSchool } = useAuth();
  const [printOpen, setPrintOpen] = useState(false);

  const reportCard: ReportCardData | null = useMemo(() => {
    const d = cardQ.data;
    const card = d?.cards[0];
    if (!d || !card) return null;
    return { school: activeSchool?.school_name ?? "School", term: d.term, classLabel: d.class_label, classTeacher: d.class_teacher, card };
  }, [cardQ.data, activeSchool]);


  return (
    <>
      {/* Report card — only once the school has released it */}
          <Card className="mt-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <h2 className="flex items-center gap-2 font-semibold text-ink-900"><FileText className="h-4 w-4 text-brand-600" /> Report Card</h2>
              {term ? (
                <div className="flex items-center gap-2">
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
                    className="inline-flex h-10 items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-100 disabled:opacity-50"
                  >
                    <Printer className="h-4 w-4" /> Print Report Card
                  </button>
                </div>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-700">
                  <Lock className="h-3.5 w-3.5" /> Not released yet
                </span>
              )}
            </div>
            {term ? (
              cardQ.isLoading ? (
                <p className="flex items-center justify-center gap-2 py-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading the report card…</p>
              ) : reportCard ? (
                <div className="flex justify-center overflow-x-auto">
                  <ReportCardView {...reportCard} />
                </div>
              ) : (
                <p className="py-10 text-center text-sm text-rose-600">Couldn&apos;t load the report card. Please try again later.</p>
              )
            ) : (
              <p className="py-10 text-center text-sm text-slate-400">
                The school hasn&apos;t released this term&apos;s report card yet. You will see it here as soon as it is published.
              </p>
            )}
          </Card>
      {printOpen && reportCard && <PrintReportCardsModal cards={[reportCard]} onClose={() => setPrintOpen(false)} />}
    </>
  );
}

/**
 * Every marked assignment: homework and LMS course work alike, with the score
 * a teacher gave and their remark, newest hand-in first (BUG-028). This used to
 * read only homework with a grade typed in, so course assignments marked in
 * points, and numeric marks with no grade string, never showed. The count and
 * average are the assignments' own; the exam Overall above does not include them.
 */
export function AssignmentGrades({ childId }: { childId: string }) {
  const dates = useDates();
  const q = useQuery({ queryKey: ["child-assignment-grades", childId], queryFn: () => api.childAssignmentGrades(childId) });
  const rows = q.data?.items ?? [];
  const summary = q.data?.summary;
  return (
    <Card className="mt-6 p-0">
      <h2 className="flex items-center gap-2 border-b border-slate-100 p-4 font-semibold text-ink-900"><NotebookPen className="h-4 w-4 text-brand-600" /> Assignment Grades</h2>
      {q.isLoading ? (
        <p className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
      ) : q.isError ? (
        <p className="py-10 text-center text-sm text-slate-500">Couldn&apos;t load assignment grades. Please try again later.</p>
      ) : rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-400">No assignment has been graded yet.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-4 border-b border-slate-100 bg-slate-50/60 px-4 py-3">
            <div className="flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><BarChart3 className="h-5 w-5" /></span>
              <div>
                <p className="text-xl font-bold text-ink-900">{summary?.average_percent == null ? "—" : `${Math.round(summary.average_percent)}%`}</p>
                <p className="text-xs text-slate-500">
                  Average of {summary?.scored ?? 0} scored assignment{summary?.scored === 1 ? "" : "s"}
                </p>
              </div>
            </div>
            <div>
              <p className="text-xl font-bold text-ink-900">{summary?.graded ?? rows.length}</p>
              <p className="text-xs text-slate-500">Assignments marked</p>
            </div>
            <p className="min-w-[12rem] flex-1 text-xs text-slate-500">
              Assignments are scored separately; they are not part of the exam Overall above.
            </p>
          </div>
          <ul className="divide-y divide-slate-50">
            {rows.map((t) => (
              <li key={`${t.source}-${t.id}`} className="flex items-start justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-ink-800">{t.title}</p>
                  <p className="text-xs text-slate-500">
                    {t.subject ?? t.task_type}
                    {t.source === "course" && <> · course assignment</>}
                    {t.submitted_at && <> · handed in {dates.day(t.submitted_at)}</>}
                    {t.is_late && <span className="ml-1 font-semibold text-amber-600">(late)</span>}
                  </p>
                  {t.provisional && <p className="mt-1 text-xs text-amber-700">Checked by the AI; the teacher hasn&apos;t confirmed this mark yet.</p>}
                  {t.feedback && <p className="mt-1 text-xs text-slate-600">&ldquo;{t.feedback}&rdquo;</p>}
                </div>
                <div className="shrink-0 text-right">
                  <span className={`rounded-full px-2.5 py-0.5 text-sm font-semibold ${t.provisional ? "bg-amber-50 text-amber-700" : "bg-brand-50 text-brand-700"}`}>{t.grade}</span>
                  {t.percent != null && <p className="mt-1 text-xs text-slate-500">{Math.round(t.percent)}%</p>}
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Card>
  );
}
