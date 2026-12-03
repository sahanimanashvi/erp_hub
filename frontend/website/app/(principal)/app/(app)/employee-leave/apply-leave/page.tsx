"use client";

/**
 * Apply Leave — the principal filing leave for THEMSELVES.
 *
 * Posts to /leave/mine, so the request lands in the same queue the Leave screen
 * approves from. Everything below the form is the logged-in user's own history,
 * not a school-wide list: /leave/mine resolves the staff record from the token.
 */

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ApiClientError, api, DEFAULT_LEAVE_TYPES, LEAVE_TYPES_SETTING, firstDayProblem, firstLeaveDay, fmtClock, fmtDay, fmtDayTime,
  type LeaveRequest, type LeaveTypeDef,
} from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type StoredTypes = { types: LeaveTypeDef[] };

const STATUS_LABEL: Record<string, string> = { pending: "To Approve", approved: "Approved", rejected: "Rejected" };

function statusPill(status: string) {
  const cls =
    status === "approved"
      ? "bg-emerald-50 text-emerald-700"
      : status === "rejected"
      ? "bg-rose-50 text-rose-700"
      : "bg-amber-50 text-amber-700";
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${cls}`}>{STATUS_LABEL[status] ?? status}</span>;
}

// One date format on every portal (sheet round 9, BUG-90).
const fmtDate = (d: string) => fmtDay(d);
const fmtDateTime = (d: string | null | undefined) => fmtDayTime(d, "N/A");

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value} className="text-ink-800">{o.label}</option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}

export default function ApplyLeavePage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();

  // Filing leave needs a staff record behind the login — a principal account
  // that was never linked to one can't apply, so say so rather than fail on submit.
  const staffQ = useQuery({
    queryKey: ["staff-me"],
    queryFn: async () => {
      try {
        return await api.myStaffRecord();
      } catch (err) {
        if (err instanceof ApiClientError && err.status === 404) return null;
        throw err;
      }
    },
    retry: false,
  });
  const notLinked = !staffQ.isLoading && !staffQ.data;

  // The school's configured types — same list the Leave Type screen manages.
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
  const allTypes = useMemo(() => typesQ.data?.value?.types ?? DEFAULT_LEAVE_TYPES, [typesQ.data]);
  const enabledTypes = useMemo(() => allTypes.filter((t) => t.enabled), [allTypes]);
  // Requests filed against a type later renamed or removed still need a label.
  const typeLabel = (code: string) => allTypes.find((t) => t.code === code)?.name ?? code;

  // This year's balance per type, the server's own sum: Leave Assign's count
  // (else the type's default) less pending and approved leave (sheet round 9,
  // BUG-95). It summed every year's requests before.
  const balQ = useQuery({ queryKey: ["my-leave-balance"], queryFn: () => api.myLeaveBalance(), enabled: !notLinked });

  const leaveQ = useQuery({ queryKey: ["my-leave"], queryFn: () => api.myLeave(), enabled: !notLinked });
  const rows: LeaveRequest[] = useMemo(() => leaveQ.data ?? [], [leaveQ.data]);

  const [leaveType, setLeaveType] = useState("");
  const [reason, setReason] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  // No past dates (sheet round 9, BUG-96), and today only while the school day
  // runs, on the school's clock; the server refuses the same (hr.apply_my_leave).
  const hoursQ = useQuery({ queryKey: ["school-hours"], queryFn: () => api.schoolHours(), staleTime: 10 * 60_000, retry: false });
  const hours = hoursQ.data ?? null;
  const earliest = firstLeaveDay(hours);

  const applyMut = useMutation({
    mutationFn: () => api.applyLeave({ leave_type: leaveType, from_date: fromDate, to_date: toDate, reason: reason.trim() || undefined }),
    onSuccess: () => {
      // Refresh both this page's history and the approval queue the request lands in.
      qc.invalidateQueries({ queryKey: ["my-leave"] });
      qc.invalidateQueries({ queryKey: ["leave-all"] });
      qc.invalidateQueries({ queryKey: ["my-leave-balance"] });
      qc.invalidateQueries({ queryKey: ["leave-balances"] });
      notify("Leave applied — pending approval");
      setLeaveType(""); setFromDate(""); setToDate(""); setReason("");
    },
    // The server refuses an over-balance or overlapping request by name
    // ("Casual Leave balance is 2 day(s) — 5 requested"). Showing our own
    // wording instead would hide the one thing the applicant needs to know.
    onError: (err) =>
      notify(err instanceof ApiClientError
        ? (err.status === 403
            ? "Your login isn't linked to a staff record, so leave can't be filed."
            : err.error.message)
        : "Couldn't apply for leave — try again."),
  });

  function submit() {
    if (!leaveType) return notify("Please select a leave type");
    if (!fromDate) return notify("From date is required");
    if (!toDate) return notify("To date is required");
    const tooEarly = firstDayProblem(fromDate, hours);
    if (tooEarly) return notify(tooEarly);
    if (toDate < fromDate) return notify("To date can't be before from date");
    if (applyMut.isPending) return;
    applyMut.mutate();
  }

  // Applied excludes rejected — those days are back.
  const assigned = useMemo(
    () => (balQ.data ?? []).map((b) => ({
      code: b.code,
      name: b.name,
      validity: enabledTypes.find((t) => t.code === b.code)?.validity ?? "Yearly",
      type: b.paid ? "Paid" : "Unpaid",
      assigned: b.assigned,
      applied: b.used,
    })),
    [balQ.data, enabledTypes],
  );

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) =>
      [typeLabel(r.leave_type), fmtDate(r.from_date), fmtDate(r.to_date), STATUS_LABEL[r.status] ?? r.status]
        .some((x) => x.toLowerCase().includes(q)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, query, allTypes]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Apply Leave"}</PageTitle>

      {notLinked && (
        <div className="rounded-2xl border border-amber-100 bg-amber-50 px-5 py-4 text-sm text-amber-800">
          Your login isn&apos;t linked to a staff record, so leave can&apos;t be filed from here. Please ask the school office to link it.
        </div>
      )}

      {/* Apply Leave */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Apply Leave</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Leave Type </Lbl><Sel value={leaveType} onChange={setLeaveType} options={enabledTypes.map((t) => ({ value: t.code, label: t.name }))} placeholder="Select…" /></div>
          <div><Lbl req>From Date</Lbl><input type="date" value={fromDate} min={earliest} onChange={(e) => setFromDate(e.target.value)} className={inp} /></div>
          <div><Lbl req>To Date</Lbl><input type="date" value={toDate} min={fromDate && fromDate > earliest ? fromDate : earliest} onChange={(e) => setToDate(e.target.value)} className={inp} /></div>
          {hours && <p className="-mt-2 text-[11px] text-slate-400 lg:col-span-3">Leave for today can be applied for until the school day ends at {fmtClock(hours.end)}.</p>}
          <div className="lg:col-span-3"><Lbl>Reason</Lbl><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Optional — what the leave is for" className={inp} /></div>
        </div>
        <div className="mt-5 flex items-center justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} disabled={applyMut.isPending || notLinked} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60">{applyMut.isPending ? "Submitting…" : "Submit"}</button>
        </div>
      </section>

      {/* Leave Assigned Details */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Leave Assigned Details</h2>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Leave Name</th><th className="px-4 py-3">Leave Validity</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Assigned Leave</th><th className="px-4 py-3">Total Applied</th><th className="px-4 py-3">Balance</th>
              </tr>
            </thead>
            <tbody>
              {assigned.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">{balQ.isLoading ? "Loading\u2026" : balQ.isError ? "Couldn't load your leave balance." : "No leave types configured"}</td></tr>
              ) : assigned.map((r) => (
                <tr key={r.code} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 text-ink-700">{r.validity}</td>
                  <td className="px-4 py-3 text-ink-700">{r.type}</td>
                  <td className="px-4 py-3 text-ink-700">{r.assigned}</td>
                  <td className="px-4 py-3 text-ink-700">{r.applied}</td>
                  <td className={`px-4 py-3 font-semibold ${r.assigned - r.applied < 0 ? "text-rose-600" : "text-slate-700"}`}>{r.assigned - r.applied}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Leave Transactions */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Leave Transactions</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Leave Name</th><th className="px-4 py-3">From Date</th><th className="px-4 py-3">To Date</th><th className="px-4 py-3">Total Days</th><th className="px-4 py-3">Reason</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Action Date</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">{leaveQ.isLoading ? "Loading\u2026" : leaveQ.isError ? "Couldn't load your leave history." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{typeLabel(r.leave_type)}</td>
                  <td className="px-4 py-3 text-ink-700">{fmtDate(r.from_date)}</td>
                  <td className="px-4 py-3 text-ink-700">{fmtDate(r.to_date)}</td>
                  <td className="px-4 py-3 text-ink-700">{r.days}</td>
                  <td className="px-4 py-3 text-ink-700">{r.reason || "—"}</td>
                  <td className="px-4 py-3">{statusPill(r.status)}</td>
                  <td className="px-4 py-3 text-ink-700">{fmtDateTime(r.decided_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <span>Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage === 1} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Previous</button>
            {Array.from({ length: pageCount }, (_, i) => i + 1).slice(Math.max(0, safePage - 3), safePage + 2).map((n) => (
              <button key={n} onClick={() => setPage(n)} className={n === safePage ? "rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white" : "rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50"}>{n}</button>
            ))}
            <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage === pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Next</button>
          </div>
        </div>
      </section>

      <Toast message={toast} />
    </div>
  );
}
