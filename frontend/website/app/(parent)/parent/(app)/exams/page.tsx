"use client";

import Link from "@parent/link";
import { useDates } from "@parent/lib/preferences";

import { useMemo, useState } from "react";
import { CalendarClock, CalendarDays, ChevronDown, ClipboardList, Hourglass, Loader2, UserRound } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Card } from "@parent/components/ui";
import { useChildren } from "@parent/lib/children";
import { ReportCardPanel } from "@parent/components/ReportCardPanel";
import { PHASE_STYLE, examPhase, examSpan, todayIso } from "@parent/lib/exams";


function fmtRange(start: string | null, end: string | null, fmtOne: (d: string) => string): string {
  if (start && end) {
    return start === end ? fmtOne(start) : `${fmtOne(start)} → ${fmtOne(end)}`;
  }
  if (start) return fmtOne(start);
  if (end) return fmtOne(end);
  return "Date to be announced";
}


function fmtTime(t: string | null) {
  if (!t) return "—";
  const [h, m] = t.split(":");
  const hh = Number(h);
  return `${((hh + 11) % 12) + 1}:${m} ${hh < 12 ? "AM" : "PM"}`;
}

/** The datesheet, plus the marks once the school publishes them. */
function ExamDetail({ childId, examId, papers, published }: {
  childId: string;
  examId: string;
  papers: Array<{ subject: string; paper_date: string | null; start_time: string | null; end_time: string | null; room: string | null; max_marks: number }>;
  published: boolean;
}) {
  const dates = useDates();
  const fmtOne = (d: string) => dates.day(d, {}, d);
  const resultQ = useQuery({
    queryKey: ["child-exam-result", childId, examId],
    queryFn: () => api.childExamResult(childId, examId),
    enabled: published,
    retry: false,
  });
  const result = resultQ.data;
  const today = todayIso();

  if (papers.length === 0) {
    return <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-4 text-sm text-slate-400">The datesheet for this exam hasn&apos;t been published yet.</div>;
  }
  return (
    <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-4">
      <h3 className="text-sm font-semibold text-slate-700">Datesheet</h3>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="py-2">Subject</th><th className="py-2">Date</th><th className="py-2">Time</th><th className="py-2">Room</th>
              {published && <th className="py-2 text-right">Marks</th>}
            </tr>
          </thead>
          <tbody>
            {papers.map((pp, i) => {
              const sub = result?.subjects.find((x) => x.subject === pp.subject);
              return (
                <tr key={i} className="border-t border-slate-100">
                  <td className="py-2 font-medium text-ink-800">{pp.subject}</td>
                  <td className="py-2 text-ink-700">
                    {pp.paper_date ? fmtOne(pp.paper_date) : "—"}
                    {/* A paper already sat says so (BUG-033). */}
                    {pp.paper_date && pp.paper_date.slice(0, 10) < today && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">Done</span>}
                    {pp.paper_date && pp.paper_date.slice(0, 10) === today && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">Today</span>}
                  </td>
                  <td className="py-2 text-ink-700">{fmtTime(pp.start_time)} – {fmtTime(pp.end_time)}</td>
                  <td className="py-2 text-ink-700">{pp.room ?? "—"}</td>
                  {published && (
                    <td className="py-2 text-right">
                      {!sub ? <span className="text-slate-300">—</span> : sub.is_absent ? (
                        <span className="font-semibold text-rose-600">Absent</span>
                      ) : (
                        <span className="text-ink-800">
                          {sub.marks_obtained ?? "—"}<span className="text-xs text-slate-400">/{sub.max_marks}</span>
                          {sub.grade_letter && <span className="ml-1.5 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">{sub.grade_letter}</span>}
                        </span>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {published && result?.published && (
        <div className="mt-3 flex flex-wrap items-center gap-4 rounded-xl bg-white p-3.5 text-sm">
          {/* A published exam whose papers are not marked yet used to render
              "Total 0/50" and "0%" — a parent was shown a zero score on every
              exam their child had sat. Say what is actually true instead. */}
          {(result.graded_papers ?? 0) === 0 ? (
            <span className="text-slate-500">Marks for this exam haven&apos;t been entered yet.</span>
          ) : (
            <>
              <span className="font-semibold text-ink-800">Total {result.total_marks}<span className="text-xs font-normal text-slate-400">/{result.total_max}</span></span>
              <span className="text-ink-700">{result.percentage == null ? "—" : `${result.percentage}%`}</span>
              {(result.awaiting_papers ?? 0) > 0 && (
                <span className="text-xs text-amber-600">
                  {result.awaiting_papers} paper{result.awaiting_papers === 1 ? "" : "s"} not marked yet
                </span>
              )}
            </>
          )}
          {/* The case asks that a published exam's marks be reachable; there was
              no way through to the full record from here. */}
          <Link href="/grades" className="ml-auto text-sm font-semibold text-brand-600 transition hover:text-brand-700">
            Full marks sheet →
          </Link>
        </div>
      )}
      {!published && <p className="mt-3 text-xs text-slate-400">Marks appear here once the school publishes the result.</p>}
    </div>
  );
}

export default function ExamsPage() {
  const dates = useDates();
  const fmtOne = (d: string) => dates.day(d, {}, d);
  const { activeChild, isLoading } = useChildren();
  const [openId, setOpenId] = useState<string | null>(null);

  const examsQ = useQuery({
    queryKey: ["child-exams", activeChild?.id],
    queryFn: () => api.childExams(activeChild!.id),
    enabled: !!activeChild,
  });

  const exams = examsQ.data ?? [];
  // One rule with the Dashboard and My Children: an exam is upcoming until its
  // first paper, ongoing until its last, and its days are the datesheet's.
  const stats = useMemo(() => {
    const today = todayIso();
    let upcoming = 0;
    let ongoing = 0;
    let published = 0;
    exams.forEach((e) => {
      const ph = examPhase(e, today);
      if (ph === "upcoming") upcoming += 1;
      if (ph === "ongoing") ongoing += 1;
      if (e.result_status === "published") published += 1;
    });
    return { total: exams.length, upcoming, ongoing, published };
  }, [exams]);

  const childName = activeChild
    ? [activeChild.first_name, activeChild.last_name].filter(Boolean).join(" ")
    : "";

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Exams &amp; Report Cards</h1>
        <p className="mt-1 text-sm text-slate-500">
          {activeChild ? `Exam schedule and results for ${childName}.` : "Exam schedule and results for your child."}
        </p>
      </div>

      {isLoading ? (
        <Card>
          <p className="flex items-center justify-center gap-2 py-16 text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading…
          </p>
        </Card>
      ) : !activeChild ? (
        <Card>
          <p className="flex flex-col items-center gap-2 py-12 text-center text-sm text-slate-500">
            <span className="grid h-12 w-12 place-items-center rounded-xl bg-slate-100 text-slate-400">
              <UserRound className="h-6 w-6" />
            </span>
            No child is linked to your account yet, so we can&apos;t show any exams. Please contact the school office.
          </p>
        </Card>
      ) : (
        <>
          {/* KPIs */}
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="flex items-center gap-4">
              <span className="grid h-12 w-12 place-items-center rounded-xl bg-brand-50 text-brand-600"><ClipboardList className="h-6 w-6" /></span>
              <div><p className="text-2xl font-bold text-ink-900">{stats.total}</p><p className="text-sm text-slate-500">Total exams</p></div>
            </Card>
            <Card className="flex items-center gap-4">
              <span className="grid h-12 w-12 place-items-center rounded-xl bg-amber-50 text-amber-600"><CalendarClock className="h-6 w-6" /></span>
              <div><p className="text-2xl font-bold text-ink-900">{stats.upcoming}</p><p className="text-sm text-slate-500">Upcoming</p></div>
            </Card>
            <Card className="flex items-center gap-4">
              <span className="grid h-12 w-12 place-items-center rounded-xl bg-orange-50 text-orange-600"><Hourglass className="h-6 w-6" /></span>
              <div><p className="text-2xl font-bold text-ink-900">{stats.ongoing}</p><p className="text-sm text-slate-500">Ongoing</p></div>
            </Card>
            <Card className="flex items-center gap-4">
              <span className="grid h-12 w-12 place-items-center rounded-xl bg-emerald-50 text-emerald-600"><CalendarDays className="h-6 w-6" /></span>
              <div><p className="text-2xl font-bold text-ink-900">{stats.published}</p><p className="text-sm text-slate-500">Results published</p></div>
            </Card>
          </div>

          {/* Exams list */}
          <Card className="mt-6 p-0">
            <h2 className="border-b border-slate-100 p-4 font-semibold text-ink-900">Exams</h2>
            {examsQ.isLoading ? (
              <p className="flex items-center justify-center gap-2 py-16 text-slate-400">
                <Loader2 className="h-5 w-5 animate-spin" /> Loading exams…
              </p>
            ) : exams.length === 0 ? (
              <p className="py-14 text-center text-sm text-slate-400">No exams scheduled yet.</p>
            ) : (
              <ul className="divide-y divide-slate-50">
                {exams.map((e, i) => {
                  // Where the exam stands, then whether its result is out: a
                  // half-sat exam read "Pending" (BUG-033).
                  const s = PHASE_STYLE[examPhase(e)];
                  const span = examSpan(e);
                  const open = openId === e.id;
                  return (
                    <li key={e.id ?? i}>
                      <button onClick={() => setOpenId(open ? null : e.id)} className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left hover:bg-slate-50/60">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-ink-800">{e.name}</p>
                          <p className="mt-0.5 text-xs text-slate-500">
                            <span className="capitalize">{e.exam_type.replace(/_/g, " ")}</span>
                            <span className="mx-1.5 text-slate-300">·</span>
                            {fmtRange(span.first, span.last, fmtOne)}
                            {e.papers.length > 0 && <><span className="mx-1.5 text-slate-300">·</span>{e.papers.length} paper{e.papers.length === 1 ? "" : "s"}</>}
                          </p>
                        </div>
                        <span className="flex shrink-0 items-center gap-2">
                          <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.badge}`}>{s.label}</span>
                          {e.result_status === "published" && <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">Result out</span>}
                          <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`} />
                        </span>
                      </button>
                      {open && activeChild && (
                        <ExamDetail childId={activeChild.id} examId={e.id} papers={e.papers} published={e.results_published} />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {activeChild && <ReportCardPanel childId={activeChild.id} />}
        </>
      )}
    </>
  );
}
