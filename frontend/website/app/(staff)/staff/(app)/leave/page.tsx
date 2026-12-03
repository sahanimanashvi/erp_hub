"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, DEFAULT_LEAVE_TYPES, LEAVE_TYPES_SETTING, firstDayProblem, firstLeaveDay, fmtClock, fmtDayRange, type LeaveTypeDef } from "@skolar/api";
import { CalendarOff, Check, Clock, Loader2, Plus, Stethoscope, Sun, X } from "lucide-react";
import { Card } from "@staff/components/ui";
import { Toast, useToast } from "@staff/components/actions";
import { useSchoolHours, useStaff } from "@staff/lib/hooks";

type StoredTypes = { types: LeaveTypeDef[] };
const badge: Record<string, string> = {
  pending: "bg-amber-50 text-amber-700",
  approved: "bg-emerald-50 text-emerald-700",
  rejected: "bg-rose-50 text-rose-700",
};
const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const ANNUAL = 24;

/** What each tile filters the request list to.
 *
 *  Only Pending's number is a count of the rows it reveals. The other three are
 *  deliberately a different unit and say so in their tooltip, because the honest
 *  number is the useful one:
 *
 *  - Casual/Sick left are a BALANCE in days (allowance minus what is used), so
 *    "0 Casual left" still reveals the casual requests that consumed it.
 *  - Days taken sums the DAYS of approved leave, while the rows beneath are
 *    requests — 6 days can be three requests.
 *
 *  Pretending otherwise would mean showing a teacher their remaining balance as
 *  a row count, which is not a thing anybody wants to know. */
type Tile = "all" | "casual" | "sick" | "pending" | "taken";
const TILE_MATCHES: Record<Tile, (r: { leave_type: string; status: string }) => boolean> = {
  all: () => true,
  casual: (r) => r.leave_type === "casual",
  sick: (r) => r.leave_type === "sick",
  pending: (r) => r.status === "pending",
  taken: (r) => r.status === "approved",
};
const TILE_LABEL: Record<Tile, string> = {
  all: "All", casual: "Casual leave", sick: "Sick leave", pending: "Pending", taken: "Approved",
};

export default function LeavePage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const staffQ = useStaff();

  // The school's own leave types (Employee Leave -> Leave Type in the principal
  // portal). Falls back to the built-ins when the school has never set any, so
  // this screen works on a fresh install.
  const typesQ = useQuery({
    queryKey: ["setting", LEAVE_TYPES_SETTING],
    queryFn: async () => {
      try {
        return await api.getSetting<StoredTypes>(LEAVE_TYPES_SETTING);
      } catch {
        return null;
      }
    },
  });
  const TYPES = useMemo(
    () => (typesQ.data?.value?.types ?? DEFAULT_LEAVE_TYPES).filter((t) => t.enabled),
    [typesQ.data],
  );
  // Requests already filed against a type that was later renamed or removed
  // still need a readable label, so fall back to the stored code.
  const typeLabel = (v: string) =>
    (typesQ.data?.value?.types ?? DEFAULT_LEAVE_TYPES).find((t) => t.code === v)?.name ?? v;
  const leaveQ = useQuery({ queryKey: ["my-leave"], queryFn: () => api.myLeave() });
  const rows = leaveQ.data ?? [];
  // This teacher's own balance from Leave Assign, as the server counts it. The
  // tiles used the school-wide default, so a casual count the principal set
  // for this teacher never showed here (sheet round 9, BUG-95).
  const balQ = useQuery({ queryKey: ["my-leave-balance"], queryFn: () => api.myLeaveBalance() });

  const stats = useMemo(() => {
    const approvedDays = rows.filter((r) => r.status === "approved").reduce((n, r) => n + r.days, 0);
    const mine = (code: string) => balQ.data?.find((b) => b.code === code);
    // This year's, as the server counts it, once the balance has loaded.
    const usedNotRejected = (type: string) => mine(type)?.used
      ?? rows.filter((r) => r.leave_type === type && r.status !== "rejected").reduce((n, r) => n + r.days, 0);
    // Allowances come from the school's configured types, not fixed numbers,
    // so the tiles agree with what the principal set on the Leave Type screen.
    //
    // `leave_allotments` is HR-only, so this teacher's own Leave Assign count
    // comes from GET /leave/mine/balance, which answers for the caller alone
    // (sheet round 9, BUG-95). The type's default stands in only while that
    // has not loaded.
    const allowance = (code: string) => mine(code)?.assigned ?? TYPES.find((t) => t.code === code)?.default_days ?? 0;
    /*  NOT clamped at zero.
     *
     *  These were Math.max(0, …), so a teacher who had committed 8 days against
     *  a 6-day casual allowance saw "Casual left 0" rather than -2. Having the
     *  principal approve it made the clamp plain: "Days taken" rose correctly
     *  from 2 to 7 while "Casual left" stayed pinned at 0. The overdraft was
     *  invisible on the very screen a teacher checks before applying, which is
     *  the one situation a balance exists to reveal.  */
    return {
      casual: allowance("casual") - usedNotRejected("casual"),
      sick: allowance("sick") - usedNotRejected("sick"),
      pending: rows.filter((r) => r.status === "pending").length,
      taken: approvedDays,
      allowanceOf: allowance,
      usedOf: usedNotRejected,
    };
  }, [rows, TYPES, balQ.data]);

  const [tile, setTile] = useState<Tile>("all");
  /** Clicking the tile already on clears it — there is no "All" tile, so a
   *  second click is the way back to the whole list. */
  const pickTile = (t: Tile) => setTile((cur) => (cur === t ? "all" : t));
  const visible = useMemo(() => rows.filter(TILE_MATCHES[tile]), [rows, tile]);

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ leave_type: "casual", from_date: "", to_date: "", reason: "" });
  /*  Leave starts today or later, and today only while the school day runs
   *  (Teacher TEST 2 BUG-016), on the school's clock. The server holds the same
   *  rule (hr.apply_my_leave); this only says so before the request is sent.  */
  const hours = useSchoolHours();
  const earliest = firstLeaveDay(hours);

  const applyMut = useMutation({
    mutationFn: () => api.applyLeave(form),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["my-leave"] }); qc.invalidateQueries({ queryKey: ["my-leave-balance"] }); setOpen(false); setForm({ leave_type: "casual", from_date: "", to_date: "", reason: "" }); notify("Leave request submitted ✓"); },
    /*  The server says WHY — "Casual Leave balance is 2 day(s), 3 requested",
     *  "those dates overlap a request you already have". This swallowed all of
     *  it and said the one thing that was almost never true, so a teacher over
     *  their balance was sent to the office to ask about their account. The
     *  real reason is shown when there is one; the account line is kept for the
     *  case it was written for, a request that fails with nothing to say.  */
    onError: (e) => notify(e instanceof Error && e.message ? e.message : "Couldn't submit — is your login linked to a staff record?"),
  });
  /** Days this request would consume, inclusive of both ends. */
  const requestedDays = useMemo(() => {
    if (!form.from_date || !form.to_date || form.to_date < form.from_date) return 0;
    return Math.round((Date.parse(form.to_date) - Date.parse(form.from_date)) / 864e5) + 1;
  }, [form.from_date, form.to_date]);

  /** What is left of this type's allowance once this request is counted. */
  const afterThis = useMemo(() => {
    const allowance = stats.allowanceOf(form.leave_type);
    if (!allowance) return null;
    return allowance - stats.usedOf(form.leave_type) - requestedDays;
  }, [stats, form.leave_type, requestedDays]);

  /*  The one thing stopping this form, named. It fired no request, left Submit
   *  enabled and showed nothing at all — the seventh create form in the portal
   *  to behave that way.  */
  const problem = !form.from_date || !form.to_date
    ? "Pick both dates."
    : form.to_date < form.from_date
      ? "End date can't be before start date."
      : firstDayProblem(form.from_date, hours)
        ? firstDayProblem(form.from_date, hours)
      : !form.reason.trim()
        ? "Say briefly why you need the leave."
        : null;

  function submit() {
    if (problem) return notify(problem);
    applyMut.mutate();
  }

  const notLinked = !staffQ.isLoading && !staffQ.data;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">My Leave</h1>
          <p className="mt-1 text-sm text-slate-500">Apply for leave — the principal reviews and approves it.</p>
        </div>
        <button onClick={() => setOpen(true)} disabled={notLinked} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"><Plus className="h-4 w-4" /> Apply for Leave</button>
      </div>

      {notLinked ? (
        <Card><p className="py-10 text-center text-sm text-slate-500">Your login isn&apos;t linked to a staff record yet, so leave can&apos;t be filed. Please ask the school office.</p></Card>
      ) : (
        <>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {([
              { key: "casual" as const, value: stats.casual, label: "Casual left", hint: "Days you have left. Shows your casual leave requests.",
                icon: <Sun className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600", ring: "ring-brand-400" },
              { key: "sick" as const, value: stats.sick, label: "Sick left", hint: "Days you have left. Shows your sick leave requests.",
                icon: <Stethoscope className="h-6 w-6" />, tile: "bg-rose-50 text-rose-600", ring: "ring-rose-400" },
              { key: "pending" as const, value: stats.pending, label: "Pending", hint: "Requests waiting on the principal.",
                icon: <Clock className="h-6 w-6" />, tile: "bg-amber-50 text-amber-600", ring: "ring-amber-400" },
              { key: "taken" as const, value: stats.taken, label: "Days taken", hint: "Days of approved leave. Shows the approved requests.",
                icon: <Check className="h-6 w-6" />, tile: "bg-emerald-50 text-emerald-600", ring: "ring-emerald-400" },
            ]).map((k) => (
              <button key={k.key} type="button" onClick={() => pickTile(k.key)} aria-pressed={tile === k.key} title={k.hint} className="text-left">
                <Card className={`flex items-center gap-4 transition hover:shadow-md ${tile === k.key ? `ring-2 ${k.ring}` : ""}`}>
                  <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${k.tile}`}>{k.icon}</span>
                  <div className="min-w-0">
                    {/* A negative balance is shown as one, in amber. Clamping it
                        at 0 hid exactly the case worth seeing: 8 days committed
                        against a 6-day allowance read "0 left". */}
                    <p className={`text-2xl font-bold ${k.value < 0 ? "text-amber-600" : "text-ink-900"}`}>{k.value}</p>
                    <p className="truncate text-sm text-slate-500">
                      {k.label}
                      {k.value < 0 && <span className="ml-1 font-medium text-amber-600">· over allowance</span>}
                    </p>
                  </div>
                </Card>
              </button>
            ))}
          </div>

          <Card className="mt-6 p-0">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
              <h2 className="font-semibold text-ink-900">My Leave Requests</h2>
              {tile !== "all" && (
                <button
                  onClick={() => setTile("all")}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand-50 px-3 text-xs font-semibold text-brand-700 transition hover:bg-brand-100"
                >
                  {TILE_LABEL[tile]} <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            {leaveQ.isLoading ? (
              <p className="flex items-center justify-center gap-2 py-14 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
            ) : rows.length === 0 ? (
              <p className="flex flex-col items-center gap-2 py-14 text-center text-sm text-slate-400"><CalendarOff className="h-8 w-8 text-slate-300" /> No leave requests yet.</p>
            ) : visible.length === 0 ? (
              <p className="flex flex-col items-center gap-2 py-14 text-center text-sm text-slate-400">
                <CalendarOff className="h-8 w-8 text-slate-300" />
                No {TILE_LABEL[tile].toLowerCase()} requests. Click the tile again to see them all.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead><tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-3 font-medium">Type</th><th className="px-4 py-3 font-medium">Dates</th><th className="px-4 py-3 font-medium">Days</th><th className="px-4 py-3 font-medium">Reason</th><th className="px-4 py-3 font-medium">Status</th>
                  </tr></thead>
                  <tbody>
                    {visible.map((r) => (
                      <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                        <td className="px-4 py-3 font-medium text-ink-800">{typeLabel(r.leave_type)}</td>
                        <td className="px-4 py-3 text-ink-700">{fmtDayRange(r.from_date, r.to_date)}</td>
                        <td className="px-4 py-3 tabular-nums text-ink-700">{r.days}</td>
                        <td className="px-4 py-3 text-ink-700">{r.reason || "—"}</td>
                        <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${badge[r.status] ?? "bg-slate-100 text-ink-700"}`}>{r.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}

      {open && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => setOpen(false)}>
          <div className="w-full max-w-md rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 className="font-bold text-ink-900">Apply for Leave</h3>
              <button onClick={() => setOpen(false)} className="text-slate-400 hover:text-slate-700"><X className="h-5 w-5" /></button>
            </div>
            <div className="space-y-4 p-5">
              <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">Leave Type</label>
                <select value={form.leave_type} onChange={(e) => setForm({ ...form, leave_type: e.target.value })} className={inp}>{TYPES.map((t) => <option key={t.code} value={t.code}>{t.name}</option>)}</select></div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">From</label><input type="date" value={form.from_date} min={earliest} onChange={(e) => setForm({ ...form, from_date: e.target.value })} className={inp} /></div>
                <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">To</label><input type="date" value={form.to_date} min={form.from_date && form.from_date > earliest ? form.from_date : earliest} onChange={(e) => setForm({ ...form, to_date: e.target.value })} className={inp} /></div>
              </div>
              {hours && <p className="-mt-2 text-[11px] text-slate-400">Leave for today can be applied for until the school day ends at {fmtClock(hours.end)}.</p>}
              <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">Reason</label><textarea value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} rows={3} placeholder="Reason for leave" className={inp} /></div>

              {/* What this request does to the balance, before it is sent.
                  Applying for 5 days against 1 remaining was accepted with no
                  warning, no loss-of-pay flag and no mention of the balance —
                  and the tile then read 0 rather than -4, so the overdraft was
                  invisible on both screens. The request is still allowed: a
                  school may well approve it, and that call is the principal's. */}
              {requestedDays > 0 && afterThis !== null && (
                <div className={`rounded-xl border px-3.5 py-3 text-xs ${afterThis < 0 ? "border-amber-200 bg-amber-50 text-amber-800" : "border-slate-200 bg-slate-50 text-slate-600"}`}>
                  {requestedDays} day{requestedDays === 1 ? "" : "s"} requested.
                  {afterThis < 0 ? (
                    <>
                      {" "}That is <span className="font-semibold">{Math.abs(afterThis)} day{Math.abs(afterThis) === 1 ? "" : "s"} beyond your {typeLabel(form.leave_type).toLowerCase()} allowance.</span>{" "}
                      You can still apply — the principal decides, and the excess may be unpaid.
                    </>
                  ) : (
                    <> You would have {afterThis} day{afterThis === 1 ? "" : "s"} of {typeLabel(form.leave_type).toLowerCase()} left.</>
                  )}
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 px-5 py-4">
              {problem && <p className="mr-auto text-xs font-medium text-rose-600">{problem}</p>}
              <button onClick={() => setOpen(false)} className="h-11 rounded-xl border border-slate-200 px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button onClick={submit} disabled={applyMut.isPending || !!problem} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-60">{applyMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Submit Request</button>
            </div>
          </div>
        </div>
      )}
      <Toast message={toast} />
    </>
  );
}
