"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, BookOpen, CalendarClock, CheckCircle2, ClipboardList, Clock, Download, FileText, Image as ImageIcon, Loader2, Search, UserX } from "lucide-react";
import { api } from "@skolar/api";
import { Card } from "@parent/components/ui";
import { useDates } from "@parent/lib/preferences";
import { useChildren } from "@parent/lib/children";

const STATUS: Record<string, { label: string; badge: string }> = {
  active: { label: "To do", badge: "bg-blue-50 text-blue-700" },
  overdue: { label: "Overdue", badge: "bg-rose-50 text-rose-700" },
  completed: { label: "Submitted", badge: "bg-emerald-50 text-emerald-700" },
  // The school closed it without a hand-in from this child: it can no longer be
  // submitted, so it is not something left "To do".
  closed: { label: "Closed", badge: "bg-slate-100 text-slate-600" },
};
// A hand-in after the due date says so on the badge too, not only underneath (BUG-020).
const LATE = { label: "Submitted late", badge: "bg-amber-50 text-amber-700" };
const FILTERS = [
  { key: "", label: "All" },
  { key: "active", label: "To do" },
  { key: "overdue", label: "Overdue" },
  { key: "completed", label: "Submitted" },
  { key: "closed", label: "Closed" },
] as const;

export default function AssignmentsPage() {
  const dates = useDates();
  // "Due 12 Nov", or "No due date" on its own: it read "Due No due date" (BUG-019).
  const due = (d: string | null) => (d ? `Due ${dates.day(d, { weekday: true, year: false }, d)}` : "No due date");
  const { activeChild, isLoading: childLoading } = useChildren();

  const q = useQuery({
    queryKey: ["child-homework", activeChild?.id],
    queryFn: () => api.childHomework(activeChild!.id),
    enabled: !!activeChild,
  });
  const all = q.data ?? [];
  // Search and filters (BUG-022).
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [subject, setSubject] = useState("");
  const subjects = useMemo(() => [...new Set(all.map((t) => t.subject).filter((s): s is string => !!s))].sort(), [all]);
  const tasks = useMemo(() => {
    const term = query.trim().toLowerCase();
    return all.filter((t) => (!status || t.status === status)
      && (!subject || t.subject === subject)
      && (!term || [t.title, t.subject, t.description].some((v) => (v ?? "").toLowerCase().includes(term))));
  }, [all, query, status, subject]);

  const kpis = useMemo(() => ({
    total: all.length,
    todo: all.filter((t) => t.status === "active").length,
    overdue: all.filter((t) => t.status === "overdue").length,
    done: all.filter((t) => t.status === "completed").length,
  }), [all]);

  const childName = activeChild ? `${activeChild.first_name} ${activeChild.last_name ?? ""}`.trim() : "";

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Assignments</h1>
        <p className="mt-1 text-sm text-slate-500">
          {activeChild ? `Homework and assignments for ${childName}.` : "Homework and assignments given to your child's class."}
        </p>
      </div>

      {childLoading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p></Card>
      ) : !activeChild ? (
        <Card>
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-slate-400"><UserX className="h-6 w-6" /></span>
            <p className="text-sm font-semibold text-slate-700">No child is linked to your account yet</p>
            <p className="max-w-sm text-sm text-slate-500">Once your school links a student to your account, their assignments will appear here.</p>
          </div>
        </Card>
      ) : q.isLoading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading assignments…</p></Card>
      ) : (
        <>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="flex items-center gap-4"><span className="grid h-12 w-12 place-items-center rounded-xl bg-brand-50 text-brand-600"><ClipboardList className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{kpis.total}</p><p className="text-sm text-slate-500">Total</p></div></Card>
            <Card className="flex items-center gap-4"><span className="grid h-12 w-12 place-items-center rounded-xl bg-blue-50 text-blue-600"><CalendarClock className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{kpis.todo}</p><p className="text-sm text-slate-500">To do</p></div></Card>
            <Card className="flex items-center gap-4"><span className="grid h-12 w-12 place-items-center rounded-xl bg-rose-50 text-rose-600"><AlertTriangle className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{kpis.overdue}</p><p className="text-sm text-slate-500">Overdue</p></div></Card>
            <Card className="flex items-center gap-4"><span className="grid h-12 w-12 place-items-center rounded-xl bg-emerald-50 text-emerald-600"><CheckCircle2 className="h-6 w-6" /></span><div><p className="text-2xl font-bold text-ink-900">{kpis.done}</p><p className="text-sm text-slate-500">Submitted</p></div></Card>
          </div>

          <Card className="mt-6 p-0">
            <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 p-4">
              <h2 className="mr-auto font-semibold text-ink-900">Assignments</h2>
              <label className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search title or subject" aria-label="Search assignments" className="h-9 w-56 rounded-xl border border-slate-200 pl-9 pr-3 text-sm outline-none focus:border-brand-500" />
              </label>
              {subjects.length > 1 && (
                <select value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Subject" className="h-9 rounded-xl border border-slate-200 px-3 text-sm text-ink-800 outline-none focus:border-brand-500">
                  <option value="">All subjects</option>
                  {subjects.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              )}
              <div className="flex flex-wrap gap-1">
                {FILTERS.map((f) => (
                  <button key={f.key} type="button" onClick={() => setStatus(f.key)} className={`rounded-full px-3 py-1 text-xs font-semibold transition ${status === f.key ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{f.label}</button>
                ))}
              </div>
            </div>
            {all.length > 0 && tasks.length === 0 ? (
              <p className="py-14 text-center text-sm text-slate-400">No assignment matches these filters.</p>
            ) : tasks.length === 0 ? (
              <div className="flex flex-col items-center gap-2 py-16 text-center">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><BookOpen className="h-6 w-6" /></span>
                <p className="text-sm font-semibold text-slate-700">Nothing assigned yet</p>
                <p className="max-w-sm text-sm text-slate-500">When {childName || "your child"}&apos;s teachers give homework or assignments, they&apos;ll show up here.</p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-50">
                {tasks.map((t) => {
                  const s = t.status === "completed" && t.is_late ? LATE : STATUS[t.status] ?? STATUS.active!;
                  return (
                    <li key={t.id} className="flex flex-wrap items-center gap-3 px-4 py-3.5 hover:bg-slate-50/60">
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-50 text-slate-500"><ClipboardList className="h-5 w-5" /></span>
                      <div className="min-w-[180px] flex-1">
                        <p className="font-semibold text-ink-800">{t.title}</p>
                        <p className="text-xs text-slate-500">{t.subject ?? (t.task_type === "assignment" ? "Assignment" : "Homework")}</p>
                        {t.description && <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm text-ink-700">{t.description}</p>}
                        {/* What the teacher set the class. A parent could not open
                            the file their child was given: the endpoint carried no
                            attachment field at all, while the teacher-side record
                            has always had one. */}
                        {(t.attachments ?? []).length > 0 && (
                          <div className="mt-1.5 flex flex-wrap gap-1.5">
                            {(t.attachments ?? []).map((a, i) => (
                              <a
                                key={i}
                                href={a.url}
                                download={a.name}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-xs font-medium text-ink-700 transition hover:border-brand-300 hover:text-brand-700"
                              >
                                {a.type.startsWith("image/") ? <ImageIcon className="h-3 w-3" /> : <FileText className="h-3 w-3" />} {a.name}
                              </a>
                            ))}
                          </div>
                        )}
                        {/* Whether this child handed it in — and what the teacher said. */}
                        {t.submitted_at ? (
                          <p className="mt-1 text-xs text-slate-500">
                            <span className="font-semibold text-emerald-700">Submitted</span>
                            {t.is_late && <span className="ml-1 font-semibold text-amber-600">(late)</span>}
                            {(t.submitted_attachments ?? []).length > 0 && (
                              <a
                                href={t.submitted_attachments![0]!.url}
                                download={t.submitted_attachments![0]!.name}
                                className="ml-2 inline-flex items-center gap-1 font-medium text-brand-700 hover:underline"
                              >
                                <Download className="h-3 w-3" />
                                {t.submitted_attachments!.length === 1
                                  ? t.submitted_attachments![0]!.name
                                  : `${t.submitted_attachments!.length} files`}
                              </a>
                            )}
                            {/* The mark used to be gated behind `reviewed`, so a
                                graded submission that the teacher had not also
                                flagged reviewed showed its feedback and hid its
                                grade. A parent never saw what their child scored. */}
                            {t.grade && (
                              <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">
                                {t.reviewed ? "Reviewed · " : "Marked · "}{t.grade}
                              </span>
                            )}
                            {!t.grade && t.reviewed && (
                              <span className="ml-2 rounded-full bg-emerald-50 px-2 py-0.5 font-semibold text-emerald-700">Reviewed</span>
                            )}
                            {t.feedback && <span className="ml-2 italic text-ink-700">&ldquo;{t.feedback}&rdquo;</span>}
                          </p>
                        ) : (
                          <p className="mt-1 text-xs font-medium text-slate-400">{t.status === "closed" ? "Not submitted · closed by the school" : "Not submitted yet"}</p>
                        )}
                      </div>
                      <div className="text-right text-sm text-slate-500">
                        <p className="flex items-center justify-end gap-1.5"><Clock className="h-3.5 w-3.5" /> {due(t.due_date)}</p>
                      </div>
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${s.badge}`}>{s.label}</span>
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
