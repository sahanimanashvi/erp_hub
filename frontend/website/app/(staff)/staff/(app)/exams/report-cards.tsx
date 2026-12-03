"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileText, Loader2, Lock, Printer, Send } from "lucide-react";
import { api, type ReportCard } from "@skolar/api";
import { PrintReportCardsModal, ReportCardView, type ReportCardData } from "@skolar/ui";
import { Card, EmptyState } from "@staff/components/ui";
import { useAuth } from "@staff/lib/auth";
import type { MyClassOption } from "@staff/lib/my-classes";

const TERMS = ["Term 1", "Term 2", "Term 3", "Annual"];
const sel = "h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

function fmt(d: string | null) {
  if (!d) return "";
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? "" : t.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
}

/**
 * The report cards of the sections this teacher teaches, to view and print.
 *
 * The cards are the server's (GET /report-cards/section/{id}?term=), the same
 * computation the office previews, issues and releases to families, and the
 * server refuses a section the teacher does not teach. Numbering and releasing
 * cards stay with the office (Result Management > Report Cards): this is the
 * class's working copy, so the page says whether families can see it yet.
 */
export function TeacherReportCards({ sections }: { sections: MyClassOption[] }) {
  const { activeSchool } = useAuth();
  const [sectionId, setSectionId] = useState("");
  const [term, setTerm] = useState("Term 1");
  const [printOpen, setPrintOpen] = useState(false);

  // One class taught: open on it rather than on an empty picker.
  useEffect(() => {
    const only = sections.length === 1 ? sections[0] : undefined;
    if (!sectionId && only) setSectionId(only.sectionId);
  }, [sections, sectionId]);

  const q = useQuery({
    queryKey: ["section-report-cards", sectionId, term],
    queryFn: () => api.sectionReportCards(sectionId, term),
    enabled: !!sectionId,
    retry: false,
  });
  const data = q.data;

  const cards: (ReportCardData & { studentId: string; hasResults: boolean })[] = useMemo(
    () =>
      (data?.cards ?? []).map((c: ReportCard) => ({
        studentId: c.student_id,
        hasResults: c.subjects.length > 0,
        school: activeSchool?.school_name ?? "School",
        term: data!.term,
        classLabel: data!.class_label,
        classTeacher: data!.class_teacher,
        card: c,
      })),
    [data, activeSchool],
  );
  const withResults = cards.filter((c) => c.hasResults);
  const preview = withResults[0] ?? null;

  return (
    <Card className="mt-6 p-0">
      <div className="flex flex-wrap items-center justify-between gap-3 p-5 pb-3">
        <div className="flex items-center gap-2">
          <FileText className="h-5 w-5 text-brand-600" />
          <h2 className="font-semibold text-ink-900">Report Cards</h2>
          <span className="text-xs text-slate-400">— your classes, from released results</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Class & section" value={sectionId} onChange={(e) => setSectionId(e.target.value)} className={sel}>
            <option value="">Pick a class &amp; section</option>
            {sections.map((s) => <option key={s.sectionId} value={s.sectionId}>{s.label}</option>)}
          </select>
          <select aria-label="Term" value={term} onChange={(e) => setTerm(e.target.value)} className={sel}>
            {TERMS.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
          <button
            type="button"
            onClick={() => setPrintOpen(true)}
            disabled={withResults.length === 0}
            title={withResults.length === 0 ? "No released results on these cards yet" : undefined}
            className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
          >
            <Printer className="h-4 w-4" /> Print
          </button>
        </div>
      </div>

      {sections.length === 0 ? (
        <div className="px-5 pb-5"><EmptyState title="No classes assigned yet" hint="Report cards show here for the sections you teach." /></div>
      ) : !sectionId ? (
        <p className="px-5 pb-6 text-sm text-slate-500">Pick one of your classes to see its report cards for the term.</p>
      ) : q.isLoading ? (
        <p className="flex items-center gap-2 px-5 pb-6 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Working out the report cards…</p>
      ) : q.isError ? (
        <p className="px-5 pb-6 text-sm text-rose-600">
          {q.error instanceof Error ? q.error.message : "Couldn't load the report cards."}{" "}
          <button type="button" onClick={() => q.refetch()} className="font-semibold underline">Try again</button>
        </p>
      ) : data ? (
        <>
          <div className="space-y-2 px-5 pb-4 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${data.published_at ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                {data.published_at
                  ? <><Send className="h-3.5 w-3.5" /> Released to families {fmt(data.published_at)}</>
                  : <><Lock className="h-3.5 w-3.5" /> Not released to families yet</>}
              </span>
              <span className="text-slate-500">
                {data.exams.length
                  ? <>Built from {data.exams.join(", ")}.</>
                  : <>No released exam of {data.class_label} is set to {term} yet.</>}
              </span>
            </div>
            {data.held_back.length > 0 && (
              <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-amber-800">
                Not on these cards yet — results the office has not released: {data.held_back.join(", ")}.
              </p>
            )}
          </div>

          {cards.length === 0 ? (
            <p className="px-5 pb-6 text-sm text-slate-500">No students in {data.class_label}.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="border-y border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="py-2.5 pl-5">Student</th>
                    <th className="py-2.5 pr-4 text-right">Total</th>
                    <th className="py-2.5 pr-4 text-right">%</th>
                    <th className="py-2.5 pr-4 text-right">Grade</th>
                    <th className="py-2.5 pr-4 text-right">Result</th>
                    <th className="py-2.5 pr-5 text-right">Rank</th>
                  </tr>
                </thead>
                <tbody>
                  {cards.map(({ studentId, card: c }) => (
                    <tr key={studentId} className="border-b border-slate-50 last:border-0">
                      <td className="py-3 pl-5 font-medium text-ink-800">{c.student_name}</td>
                      <td className="py-3 pr-4 text-right tabular-nums text-ink-700">{c.subjects.length ? `${c.total_obtained}/${c.total_max}` : "—"}</td>
                      <td className="py-3 pr-4 text-right tabular-nums text-ink-700">{c.percentage == null ? "—" : `${c.percentage}%`}</td>
                      <td className="py-3 pr-4 text-right font-semibold text-slate-700">{c.grade ?? "—"}</td>
                      <td className="py-3 pr-4 text-right">
                        <span className={c.result === "Pass" ? "text-emerald-600" : c.result === "Fail" ? "text-rose-600" : "text-slate-400"}>{c.result || "—"}</span>
                      </td>
                      <td className="py-3 pr-5 text-right tabular-nums text-slate-500">{c.rank ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {preview && (
            <div className="flex justify-center overflow-x-auto border-t border-slate-100 p-5">
              <ReportCardView {...preview} />
            </div>
          )}
        </>
      ) : null}

      {printOpen && <PrintReportCardsModal cards={withResults} onClose={() => setPrintOpen(false)} />}
    </Card>
  );
}
