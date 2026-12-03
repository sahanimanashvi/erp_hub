"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, firstDayProblem, firstLeaveDay, fmtClock } from "@skolar/api";
import { AlertTriangle, CalendarOff, CheckCircle2, Clock, Loader2, Send, XCircle } from "lucide-react";
import { Card, LoadFailed, PageHeader } from "@parent/components/ui";
import { useDates } from "@parent/lib/preferences";
import { useChildren } from "@parent/lib/children";
import { useAuth } from "@parent/lib/auth";
import { calendarEntryKind, holidayDays } from "@parent/lib/calendar";
import { useSchoolHours } from "@parent/lib/hooks";

/** The same limit the API holds (student_leave.LEAVE_MAX_DAYS). */
const LEAVE_MAX_DAYS = 30;
/** Days from the first to the last, both counted, on the calendar (no clock or DST). */
const leaveSpan = (from: string, to: string) => {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return Math.round((Date.UTC(ty!, tm! - 1, td!) - Date.UTC(fy!, fm! - 1, fd!)) / 86_400_000) + 1;
};
const addDaysIso = (iso: string, n: number) => {
  const [y, m, d] = iso.split("-").map(Number);
  const x = new Date(y!, m! - 1, d! + n);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};
function Req({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-xs font-semibold text-slate-500">{children} <span className="text-rose-500">*</span></label>;
}

/**
 * Telling the school a child will be away.
 *
 * The page shipped with invented requests — a pending one, an approved one, a
 * rejected one — and a form that saved nowhere, so a parent who filled it in
 * told nobody. It now files a real request the office sees and decides.
 *
 * Filing does not mark the register: attendance stays the teacher's act, and a
 * request nobody has read should not quietly change an attendance record.
 */
const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const TYPES = [
  { key: "sick", label: "Sick leave" },
  { key: "family", label: "Family reason" },
  { key: "casual", label: "Casual leave" },
  { key: "other", label: "Other" },
];

const STATUS = {
  pending: { label: "Pending", cls: "bg-amber-50 text-amber-700", icon: <Clock className="h-3.5 w-3.5" /> },
  approved: { label: "Approved", cls: "bg-emerald-50 text-emerald-700", icon: <CheckCircle2 className="h-3.5 w-3.5" /> },
  rejected: { label: "Not approved", cls: "bg-rose-50 text-rose-700", icon: <XCircle className="h-3.5 w-3.5" /> },
} as const;


export default function LeaveRequestsPage() {
  const dates = useDates();
  const fmt = (d: string) => dates.day(d);
  const qc = useQueryClient();
  const { children, isError: childrenError } = useChildren();
  const { user } = useAuth();

  const [studentId, setStudentId] = useState("");
  const [type, setType] = useState("sick");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const listQ = useQuery({ queryKey: ["my-student-leave"], queryFn: () => api.myStudentLeave() });
  const childId = studentId || children[0]?.id || "";
  const calQ = useQuery({ queryKey: ["academic-calendar"], queryFn: () => api.academicCalendar() });
  const examsQ = useQuery({ queryKey: ["child-exams", childId], queryFn: () => api.childExams(childId), enabled: !!childId });
  /*  Leave starts today or later (Parent TEST 2 BUG-04; it used to reach 7 days
   *  back), and today only while the school day runs (BUG-05), on the school's
   *  clock. The server holds the same rule (student_leave.leave_dates_problem).  */
  const hours = useSchoolHours();
  const earliest = firstLeaveDay(hours);

  /** What is wrong with the chosen dates, as soon as both are there: before a
   *  day already gone, the last before the first, or longer than one request
   *  may cover. Said under the dates and the Send button stays off until they
   *  are fixed: a year-long range left the button live (Parent BUG-075), and a
   *  typed date gets past the picker's own max. */
  const dateProblem = useMemo((): string | null => {
    if (!from || !to) return null;
    const tooEarly = firstDayProblem(from, hours);
    if (tooEarly) return tooEarly;
    if (to < from) return "The last day cannot be before the first.";
    if (leaveSpan(from, to) > LEAVE_MAX_DAYS) return `One request can cover at most ${LEAVE_MAX_DAYS} days. For a longer absence, please speak to the school office.`;
    return null;
  }, [from, to, hours]);

  /** What the chosen dates run into: Sundays and holidays (no school anyway,
   *  BUG-076) and exam papers (BUG-077). Warnings, not refusals. */
  const clash = useMemo(() => {
    if (!from || !to || dateProblem) return null;
    const closed = new Map<string, string>();
    for (const h of calQ.data ?? []) {
      const hd = h as { date?: string; end_date?: string | null; title?: string; name?: string; source?: string };
      if (calendarEntryKind(hd) !== "holiday") continue;
      for (const d of holidayDays(hd.date, hd.end_date)) closed.set(d, hd.title ?? hd.name ?? "Holiday");
    }
    const off: string[] = [];
    let school = 0;
    for (let d = from, i = 0; d <= to && i < 400; d = addDaysIso(d, 1), i++) {
      const [y, m, dd] = d.split("-").map(Number);
      const sunday = new Date(y!, m! - 1, dd!).getDay() === 0;
      if (sunday || closed.has(d)) off.push(`${fmt(d)} (${sunday ? "Sunday" : closed.get(d)})`);
      else school += 1;
    }
    const papers: string[] = [];
    for (const e of examsQ.data ?? []) {
      for (const p of e.papers) {
        const d = p.paper_date?.slice(0, 10);
        if (d && d >= from && d <= to) papers.push(`${fmt(d)}: ${p.subject} (${e.name})`);
      }
    }
    return { off, school, papers };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [from, to, dateProblem, calQ.data, examsQ.data]);

  /** What is wrong with the form, said in words (BUG-074, 075, 078). */
  const formProblem = (): string | null => {
    if (!childId) return "Choose your child.";
    if (!from) return "Choose the first day of leave.";
    if (!to) return "Choose the last day of leave.";
    if (dateProblem) return dateProblem;
    if (clash && clash.school === 0) return "Every day you chose is a Sunday or a holiday: the school is closed then anyway.";
    return null;
  };
  const rows = listQ.data ?? [];

  const counts = useMemo(() => ({
    pending: rows.filter((r) => r.status === "pending").length,
    approved: rows.filter((r) => r.status === "approved").length,
    total: rows.length,
  }), [rows]);

  const apply = useMutation({
    mutationFn: () =>
      api.applyStudentLeave({
        student_id: childId,
        leave_type: type,
        from_date: from,
        to_date: to,
        reason: reason.trim() || undefined,
        requested_by_name: user?.full_name ?? undefined,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-student-leave"] });
      setFrom(""); setTo(""); setReason(""); setError(null);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't file that request."),
  });

  const send = () => {
    const why = formProblem();
    if (why) return setError(why);
    setError(null);
    apply.mutate();
  };

  // "We couldn't ask" and "you have no children" are different answers; the
  // page used to give the second one for both.
  if (childrenError || listQ.isError) {
    return (
      <>
        <PageHeader title="Leave Requests" subtitle="Tell the school when your child will be away." />
        <LoadFailed what="leave requests" onRetry={() => window.location.reload()} />
      </>
    );
  }

  if (children.length === 0) {
    return (
      <>
        <PageHeader title="Leave Requests" subtitle="Tell the school when your child will be away." />
        <Card><p className="py-10 text-center text-sm text-slate-500">No child is linked to your account yet.</p></Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Leave Requests" subtitle="Tell the school when your child will be away, and see what the office decided." />

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: "Requests filed", value: counts.total, icon: <CalendarOff className="h-5 w-5" />, tile: "bg-brand-50 text-brand-600" },
          { label: "Awaiting a decision", value: counts.pending, icon: <Clock className="h-5 w-5" />, tile: "bg-amber-50 text-amber-600" },
          { label: "Approved", value: counts.approved, icon: <CheckCircle2 className="h-5 w-5" />, tile: "bg-emerald-50 text-emerald-600" },
        ].map((k) => (
          <Card key={k.label} className="flex items-center gap-3">
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${k.tile}`}>{k.icon}</span>
            <div>
              <p className="text-2xl font-bold text-ink-900">{listQ.isLoading ? "—" : k.value}</p>
              <p className="text-sm text-slate-500">{k.label}</p>
            </div>
          </Card>
        ))}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[380px_1fr]">
        <Card>
          <h2 className="mb-4 text-base font-bold text-ink-900">Request leave</h2>
          <div className="space-y-3">
            {children.length > 1 && (
              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-500">Child</label>
                <select value={studentId} onChange={(e) => setStudentId(e.target.value)} className={inp}>
                  {children.map((c) => (
                    <option key={c.id} value={c.id}>{`${c.first_name} ${c.last_name ?? ""}`.trim()}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <Req>Reason for leave</Req>
              <select value={type} onChange={(e) => setType(e.target.value)} className={inp}>
                {TYPES.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <Req>From</Req>
                <input type="date" value={from} min={earliest} onChange={(e) => setFrom(e.target.value)} className={`${inp} ${error && !from ? "border-rose-300" : ""}`} />
              </div>
              <div>
                <Req>To</Req>
                <input type="date" value={to} onChange={(e) => setTo(e.target.value)} min={from && from > earliest ? from : earliest} max={from ? addDaysIso(from, LEAVE_MAX_DAYS - 1) : undefined} className={`${inp} ${error && !to ? "border-rose-300" : ""}`} />
              </div>
            </div>
            {dateProblem && <p role="alert" data-testid="leave-date-problem" className="-mt-1 rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-700">{dateProblem}</p>}
            {hours && <p className="-mt-1 text-[11px] text-slate-400">Leave for today can be asked for until the school day ends at {fmtClock(hours.end)}. For a day already missed, please tell the class teacher.</p>}
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-slate-500">Note for the school (optional)</label>
              <textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="Anything the class teacher should know" className={inp} />
            </div>
            {clash && (clash.off.length > 0 || clash.papers.length > 0) && (
              <div className="space-y-1 rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="h-3.5 w-3.5" /> {clash.school} school day{clash.school === 1 ? "" : "s"} of leave</p>
                {clash.off.length > 0 && <p>No school on: {clash.off.join(", ")}.</p>}
                {clash.papers.length > 0 && <p className="font-semibold text-rose-700">Exam papers in these dates: {clash.papers.join("; ")}. Speak to the class teacher about missing them.</p>}
              </div>
            )}
            {error && error !== dateProblem && <p role="alert" className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{error}</p>}
            <button
              onClick={send}
              disabled={apply.isPending || !!dateProblem}
              title={dateProblem ?? undefined}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
            >
              {apply.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send to school
            </button>
            <p className="text-xs text-slate-400">
              This tells the office. It does not mark the register — the class teacher still records attendance.
            </p>
          </div>
        </Card>

        <Card className="p-0">
          <h2 className="border-b border-slate-100 px-5 py-3.5 text-base font-bold text-ink-900">Your requests</h2>
          {listQ.isLoading ? (
            <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
          ) : rows.length === 0 ? (
            <p className="px-5 py-12 text-center text-sm text-slate-500">You haven&apos;t filed any leave requests yet.</p>
          ) : (
            <div className="divide-y divide-slate-50">
              {rows.map((r) => {
                const st = STATUS[r.status] ?? STATUS.pending;
                return (
                  <div key={r.id} className="flex flex-wrap items-start gap-3 px-5 py-3.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-ink-900">
                        {r.student_name ?? "Child"} · {fmt(r.from_date)}
                        {r.to_date !== r.from_date && ` – ${fmt(r.to_date)}`}
                      </p>
                      <p className="truncate text-xs text-slate-500">
                        {TYPES.find((t) => t.key === r.leave_type)?.label ?? r.leave_type} · {r.days} {r.days === 1 ? "day" : "days"}
                      </p>
                      {r.reason && <p className="mt-1 text-sm text-slate-600">{r.reason}</p>}
                    </div>
                    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ${st.cls}`}>
                      {st.icon} {st.label}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
