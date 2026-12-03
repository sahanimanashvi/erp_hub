"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertCircle, CalendarCheck, CalendarClock, CheckCircle2, ChevronDown, ClipboardList, Loader2, Printer, Trophy, UserRound, X } from "lucide-react";
import { useMutation } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Card } from "@student/components/ui";
import { FilterTile } from "@skolar/ui";
import { escapeHtml as esc, printDocument } from "@/lib/safe-document";

/** Where an exam sits relative to today — the exam's own dates, not the marks. */
type When = "upcoming" | "running" | "done";
const WHEN: Record<When, { label: string; badge: string }> = {
  upcoming: { label: "Upcoming", badge: "bg-blue-50 text-blue-700" },
  running: { label: "In progress", badge: "bg-amber-50 text-amber-700" },
  done: { label: "Held", badge: "bg-slate-100 text-ink-700" },
};

function fmt(d: string | null) {
  if (!d) return null;
  try { return new Date(d).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short" }); } catch { return d; }
}
function range(start: string | null, end: string | null) {
  const a = fmt(start);
  const b = fmt(end);
  if (a && b && a !== b) return `${a} – ${b}`;
  return a ?? b ?? "Dates to be announced";
}
function whenOf(start: string | null, end: string | null): When {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const s = start ? new Date(start) : null;
  const e = end ? new Date(end) : s;
  if (s && s > today) return "upcoming";
  if (e && e < today) return "done";
  return s ? "running" : "upcoming";
}

function fmtTime(t: string | null) {
  if (!t) return "—";
  const [h, m] = t.split(":");
  const hh = Number(h);
  return `${((hh + 11) % 12) + 1}:${m} ${hh < 12 ? "AM" : "PM"}`;
}

/** The papers, the admit card and the result — everything for one exam. */
function ExamDetail({ examId, published }: { examId: string; published: boolean }) {
  const papersOwner = useQuery({ queryKey: ["my-formal-exams"], queryFn: () => api.myFormalExams() });
  const exam = (papersOwner.data ?? []).find((e) => e.id === examId);
  const resultQ = useQuery({
    queryKey: ["my-exam-result", examId],
    queryFn: () => api.myExamResult(examId),
    enabled: published,
    retry: false,
  });
  // window.open returns null when a pop-up blocker stops it, which on a phone is
  // the ordinary case. The click used to do nothing whatever — no window, no
  // message, nothing in the console — so a student had no way to know why the
  // hall ticket never appeared (SP-091).
  const [popupBlocked, setPopupBlocked] = useState(false);
  const ticketMut = useMutation({
    mutationFn: () => api.myHallTicket(examId),
    onSuccess: (t) => {
      // Every value is escaped: the student's name, the exam's name, the rooms
      // and the instructions are data, and the student's name can come from the
      // public admission enquiry form. It used to be interpolated raw into a
      // document.write()n same-origin window, where <img onerror=...> as a name
      // ran in the student's session. Printed from a hidden script-less frame
      // now (lib/safe-document), so the card is the only thing on the page and
      // there is no pop-up for a blocker to stop.
      const rows = t.papers.map((p) => `<tr><td>${esc(p.subject)}</td><td>${esc(p.paper_date ?? "—")}</td><td>${esc(fmtTime(p.start_time))} – ${esc(fmtTime(p.end_time))}</td><td>${esc(p.room ?? "—")}</td><td style="text-align:right">${esc(p.max_marks)}</td></tr>`).join("");
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>Hall Ticket · ${esc(t.exam)}</title><style>
        body{font-family:system-ui,sans-serif;padding:32px;color:#0f172a}
        h1{margin:0 0 4px;font-size:20px} .muted{color:#64748b;font-size:13px}
        table{width:100%;border-collapse:collapse;margin-top:16px;font-size:14px}
        th,td{border-bottom:1px solid #e2e8f0;padding:8px;text-align:left}
        th{font-size:11px;text-transform:uppercase;letter-spacing:.05em;color:#64748b}
        .head{display:flex;justify-content:space-between;border-bottom:2px solid #0f172a;padding-bottom:12px}
      </style></head><body>
        <div class="head"><div><p class="muted">HALL TICKET</p><h1>${esc(t.exam)}</h1><p class="muted">${esc(t.exam_type.replace(/_/g, " "))}</p></div>
        <div style="text-align:right"><strong>${esc(t.student_name ?? "")}</strong><p class="muted">Roll No: ${esc(t.roll_no ?? "—")}<br/>Adm. No: ${esc(t.admission_no ?? "—")}<br/>${esc(t.class_name ?? "")} ${t.section ? "· Section " + esc(t.section) : ""}</p></div></div>
        <table><thead><tr><th>Subject</th><th>Date</th><th>Time</th><th>Room</th><th style="text-align:right">Max</th></tr></thead><tbody>${rows}</tbody></table>
        ${t.instructions ? `<p class="muted" style="margin-top:20px;white-space:pre-wrap"><strong>Instructions</strong><br/>${esc(t.instructions)}</p>` : ""}
      </body></html>`;
      setPopupBlocked(!printDocument(html));
    },
  });

  const papers = exam?.papers ?? [];
  const result = resultQ.data;

  return (
    <div className="border-t border-slate-100 bg-slate-50/60 px-4 py-4">
      {papers.length === 0 ? (
        <p className="text-sm text-slate-400">The datesheet for this exam hasn&apos;t been published yet.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-slate-700">Datesheet</h3>
            <button onClick={() => ticketMut.mutate()} disabled={ticketMut.isPending} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-ink-700 transition hover:bg-brand-50 hover:text-brand-700 disabled:opacity-60">
              {ticketMut.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Printer className="h-3.5 w-3.5" />} Hall ticket
            </button>
          </div>
          {popupBlocked && (
            <p className="mt-2 flex items-center gap-1.5 text-xs font-semibold text-rose-600" role="alert">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" /> Allow pop-ups for this site to print your hall ticket.
            </p>
          )}
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="py-2">Subject</th><th className="py-2">Date</th><th className="py-2">Time</th><th className="py-2">Room</th>
                  {published && <th className="py-2 text-right">Marks</th>}
                </tr>
              </thead>
              <tbody>
                {papers.map((p) => {
                  const sub = result?.subjects.find((x) => x.subject === p.subject);
                  return (
                    <tr key={p.id} className="border-t border-slate-100">
                      <td className="py-2 font-medium text-ink-800">{p.subject}</td>
                      <td className="py-2 text-ink-700">{fmt(p.paper_date)}</td>
                      <td className="py-2 text-ink-700">{fmtTime(p.start_time)} – {fmtTime(p.end_time)}</td>
                      <td className="py-2 text-ink-700">{p.room ?? "—"}</td>
                      {published && (
                        <td className="py-2 text-right">
                          {!sub ? <span className="text-slate-300">—</span> : sub.is_absent ? (
                            <span className="font-semibold text-rose-600">Absent</span>
                          ) : (
                            <span className={sub.passed ? "text-ink-800" : "font-semibold text-amber-600"}>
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
          {published && result && (
            <div className="mt-3 flex flex-wrap items-center gap-4 rounded-xl bg-white p-3.5 text-sm">
              <span className="font-semibold text-ink-800">Total {result.total_marks}<span className="text-xs font-normal text-slate-400">/{result.total_max}</span></span>
              <span className="text-ink-700">{result.percentage === null ? "—" : `${result.percentage}%`}</span>
              {result.grade_letter && <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-700">{result.grade_letter}</span>}
              {result.rank !== null && <span className="text-slate-500">Rank {result.rank}</span>}
              <span className={`ml-auto rounded-full px-2.5 py-0.5 text-xs font-semibold ${result.passed ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{result.passed ? "Passed" : "Not passed"}</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** The four tiles double as the list's filter. Each names the exams it covers,
 *  so a tile's count and the rows it reveals come from the same predicate and
 *  cannot disagree. "Results out" cuts across the others — an exam can be both
 *  held and published — which is exactly why it is a filter, not a stage. */
type ExamFilter = "all" | "upcoming" | "held" | "published";
type ExamRow = { start_date: string | null; end_date: string | null; results_published: boolean };
const EXAM_MATCHES: Record<ExamFilter, (e: ExamRow) => boolean> = {
  all: () => true,
  upcoming: (e) => whenOf(e.start_date, e.end_date) === "upcoming",
  held: (e) => whenOf(e.start_date, e.end_date) === "done",
  published: (e) => e.results_published,
};
const EXAM_FILTER_LABEL: Record<ExamFilter, string> = {
  all: "All", upcoming: "Upcoming", held: "Held", published: "Results out",
};
const EXAM_EMPTY: Record<ExamFilter, { title: string; body: string }> = {
  all: { title: "No exams scheduled", body: "When your school schedules an exam for your class, the dates will appear here." },
  upcoming: { title: "No exams coming up", body: "Nothing is scheduled ahead of today — check back when your school adds the next one." },
  held: { title: "No exams held yet", body: "Exams that have already taken place will be listed here." },
  published: { title: "No results out yet", body: "Once your school publishes results, the exams they belong to show up here." },
};

export default function ExamSchedulePage() {
  const q = useQuery({ queryKey: ["my-formal-exams"], queryFn: () => api.myFormalExams() });
  const exams = q.data ?? [];
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<ExamFilter>("all");

  const kpis = useMemo(() => ({
    total: exams.length,
    upcoming: exams.filter(EXAM_MATCHES.upcoming).length,
    held: exams.filter(EXAM_MATCHES.held).length,
    published: exams.filter(EXAM_MATCHES.published).length,
  }), [exams]);

  const shown = useMemo(() => exams.filter(EXAM_MATCHES[filter]), [exams, filter]);

  /** Clicking the tile that is already on clears the filter. */
  const toggle = (f: ExamFilter) => setFilter((cur) => (cur === f && f !== "all" ? "all" : f));

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Date Sheet</h1>
        <p className="mt-1 text-sm text-slate-500">Exams your school has scheduled for your class.</p>
      </div>

      {q.isLoading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading your exam schedule…</p></Card>
      ) : (
        <>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <FilterTile value="all" active={filter} onPick={toggle} count={kpis.total} label="Total"
              tile="bg-brand-50 text-brand-600" ring="ring-brand-400" icon={<ClipboardList className="h-6 w-6" />} />
            <FilterTile value="upcoming" active={filter} onPick={toggle} count={kpis.upcoming} label="Upcoming"
              tile="bg-blue-50 text-blue-600" ring="ring-blue-400" icon={<CalendarClock className="h-6 w-6" />} />
            <FilterTile value="held" active={filter} onPick={toggle} count={kpis.held} label="Held"
              tile="bg-slate-100 text-ink-700" ring="ring-slate-400" icon={<CalendarCheck className="h-6 w-6" />} />
            <FilterTile value="published" active={filter} onPick={toggle} count={kpis.published} label="Results out"
              tile="bg-emerald-50 text-emerald-600" ring="ring-emerald-400" icon={<Trophy className="h-6 w-6" />} />
          </div>

          <Card className="mt-6 p-0">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-4">
              <h2 className="font-semibold text-ink-900">
                My Exams
                {filter !== "all" && <span className="ml-2 text-sm font-medium text-slate-500">· {EXAM_FILTER_LABEL[filter]}</span>}
              </h2>
              {filter !== "all" && (
                <button onClick={() => setFilter("all")} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 transition hover:text-brand-700">
                  <X className="h-3.5 w-3.5" /> Clear filter
                </button>
              )}
            </div>
            {shown.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-16 text-center">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><CalendarClock className="h-6 w-6" /></span>
                <p className="text-sm font-semibold text-slate-700">{EXAM_EMPTY[filter].title}</p>
                <p className="max-w-sm text-sm text-slate-500">{EXAM_EMPTY[filter].body}</p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-50">
                {shown.map((e) => {
                  const w = WHEN[whenOf(e.start_date, e.end_date)];
                  const open = openId === e.id;
                  return (
                    <li key={e.id}>
                    <button onClick={() => setOpenId(open ? null : e.id)} className="flex w-full flex-wrap items-center gap-3 px-4 py-3.5 text-left hover:bg-slate-50/60">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-50 text-slate-500"><CalendarClock className="h-5 w-5" /></span>
                      <div className="min-w-[180px] flex-1">
                        <p className="font-semibold text-ink-800">{e.name}</p>
                        <p className="text-xs capitalize text-slate-500">
                          {e.exam_type.replace(/_/g, " ")}
                          {e.subject_scope ? ` · ${e.subject_scope}` : ""}
                        </p>
                        {e.coordinator && (
                          <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-400"><UserRound className="h-3 w-3" /> {e.coordinator}</p>
                        )}
                      </div>
                      <div className="text-right text-sm text-slate-500">
                        <p className="flex items-center justify-end gap-1.5"><CalendarCheck className="h-3.5 w-3.5" /> {range(e.start_date, e.end_date)}</p>
                        {/* The one thing a student wants from this screen once the
                            exam is over: are my marks out? */}
                        {e.results_published ? (
                          <span className="mt-0.5 inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Results published
                          </span>
                        ) : (
                          <span className="mt-0.5 inline-flex items-center gap-1 text-xs text-slate-400">
                            <AlertCircle className="h-3.5 w-3.5" /> Results awaited
                          </span>
                        )}
                      </div>
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${w.badge}`}>{w.label}</span>
                      <ChevronDown className={`h-4 w-4 text-slate-400 transition-transform ${open ? "rotate-180" : ""}`} />
                    </button>
                    {open && <ExamDetail examId={e.id} published={e.results_published} />}
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
        </>
      )}
    </>
  );
}
