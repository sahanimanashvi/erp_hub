"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, fmtDay, fmtDayRange } from "@skolar/api";
import { Check, CheckCircle2, Clock, Loader2, Trash2, X, XCircle } from "lucide-react";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSelect, Pager, SelectCheckbox, useBulkSelection,
} from "@skolar/ui";
import { Avatar } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { FilterDate, overlaps, useDeptEmployee } from "@principal/lib/people-filters";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { LeaveBalanceNote } from "@principal/components/leave/bits";

const TABS = [
  { key: "pending", label: "To Approve" },
  { key: "approved", label: "Approved" },
  { key: "rejected", label: "Rejected" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const PER = 25;
const typeLabel: Record<string, string> = { casual: "Casual Leave", sick: "Sick Leave", earned: "Earned Leave", unpaid: "Unpaid Leave" };
const pill: Record<string, string> = { pending: "bg-amber-50 text-amber-700", approved: "bg-emerald-50 text-emerald-700", rejected: "bg-rose-50 text-rose-700" };

export default function ApproveLeavePage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [tab, setTab] = useState<TabKey>("pending");

  const leaveQ = useQuery({ queryKey: ["leave-all"], queryFn: () => api.leaveRequests() });
  const staffQ = useQuery({ queryKey: ["staff", "all"], queryFn: () => api.staff() });
  // Taken / left per employee and type, under each request (sheet round 9, BUG-91).
  const balQ = useQuery({ queryKey: ["leave-balances"], queryFn: () => api.leaveBalances() });
  const staff = useMemo(() => staffQ.data?.items ?? [], [staffQ.data]);

  const staffName = useMemo(() => {
    const m: Record<string, { name: string; desig: string; emp: string }> = {};
    staff.forEach((s) => { m[s.id] = { name: `${s.first_name} ${s.last_name ?? ""}`.trim(), desig: s.designation || "", emp: s.employee_no || "" }; });
    return m;
  }, [staff]);

  // Filters on the loaded requests (the leave API filters by status only, and the
  // tabs already are that). Department narrows Employee; the date range keeps
  // any request whose days touch it.
  const all = useMemo(() => leaveQ.data ?? [], [leaveQ.data]);
  const presentIds = useMemo(() => all.map((r) => r.staff_id), [all]);
  const people = useDeptEmployee(staff, presentIds);
  const [type, setType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [offset, setOffset] = useState(0);
  const typeOptions = useMemo(
    () => [...new Set(all.map((r) => r.leave_type))].sort().map((t) => ({ value: t, label: typeLabel[t] ?? t })),
    [all],
  );
  const matching = all.filter((r) => (!type || r.leave_type === type) && people.passes(r.staff_id) && overlaps(r.from_date, r.to_date, from, to));
  const rows = matching.filter((r) => r.status === tab);
  // Tab counts follow the other filters, so each says what that tab will show.
  const counts: Record<string, number> = { pending: 0, approved: 0, rejected: 0 };
  matching.forEach((r) => { counts[r.status] = (counts[r.status] ?? 0) + 1; });
  const activeFilters = people.active + (type ? 1 : 0) + (from ? 1 : 0) + (to ? 1 : 0);
  const clearFilters = () => { people.reset(); setType(""); setFrom(""); setTo(""); };
  const filterKey = [tab, type, from, to, people.dept, people.staffId].join("|");
  useEffect(() => setOffset(0), [filterKey]);
  const start = offset < rows.length ? offset : Math.max(0, Math.ceil(rows.length / PER) - 1) * PER;
  const visible = rows.slice(start, start + PER);
  const selection = useBulkSelection(visible.map((r) => r.id), filterKey);
  const selectedCount = selection.count(rows.length);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["leave-all"] });
    qc.invalidateQueries({ queryKey: ["leave"] });
    qc.invalidateQueries({ queryKey: ["leave-balances"] });
  };
  const decideMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "approved" | "rejected" }) => api.decideLeave(id, status),
    onSuccess: (_d, v) => { invalidate(); notify(v.status === "approved" ? "Leave approved ✓" : "Leave rejected"); },
    onError: () => notify("Couldn't update — try again."),
  });
  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteLeave(id),
    onSuccess: () => { invalidate(); notify("Leave request deleted ✓"); },
    onError: () => notify("Couldn't delete — try again."),
  });
  // Bulk delete runs the single delete per request: the ticked ones, or every
  // request matching the filters on this tab (all pages).
  const [bulkOpen, setBulkOpen] = useState(false);
  const bulkMut = useMutation({
    mutationFn: () => deleteEach(selection.allMatching ? rows.map((r) => r.id) : selection.ids, (id) => api.deleteLeave(id)),
    onSuccess: (r) => { invalidate(); setBulkOpen(false); selection.clear(); notify(bulkMessage("leave requests", r)); },
    onError: () => { setBulkOpen(false); notify("Couldn't delete — try again."); },
  });

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Leave Approvals"}</PageTitle>

      {/* Tabs (the status filter) */}
      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button key={t.key} onClick={() => setTab(t.key)} className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${tab === t.key ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white" : "border border-slate-200 bg-white text-ink-700 hover:bg-slate-50"}`}>
            {t.label}<span className={`rounded-full px-1.5 text-xs ${tab === t.key ? "bg-white/20" : "bg-slate-100 text-slate-500"}`}>{counts[t.key] ?? 0}</span>
          </button>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
        <FilterBar active={activeFilters} onClear={clearFilters}>
          <FilterSelect label="Department" value={people.dept} onChange={people.setDept} options={people.deptOptions} loading={staffQ.isLoading} />
          <FilterSelect label="Employee" value={people.staffId} onChange={people.setStaffId} options={people.employeeOptions} loading={staffQ.isLoading} />
          <FilterSelect label="Leave type" value={type} onChange={setType} options={typeOptions} />
          <FilterDate label="From" value={from} onChange={setFrom} max={to || undefined} />
          <FilterDate label="To" value={to} onChange={setTo} min={from || undefined} />
        </FilterBar>
      </div>

      {selectedCount > 0 && (
        <BulkActionBar selection={selection} total={rows.length} noun="leave requests">
          <BulkDeleteButton onClick={() => setBulkOpen(true)} />
        </BulkActionBar>
      )}

      <div className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm">
        {leaveQ.isLoading || staffQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : rows.length === 0 ? (
          <div className="flex flex-col items-center gap-2 py-16 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600">{tab === "pending" ? <Clock className="h-6 w-6" /> : tab === "approved" ? <CheckCircle2 className="h-6 w-6" /> : <XCircle className="h-6 w-6" />}</span>
            <p className="text-sm font-semibold text-slate-700">{activeFilters ? "Nothing matches these filters" : `Nothing ${tab === "pending" ? "to approve" : tab}`}</p>
            <p className="text-sm text-slate-500">{activeFilters ? "Clear a filter to see more requests." : "Leave applications from staff appear here."}</p>
          </div>
        ) : (
          <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead><tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                <th className="w-10 px-4 py-3"><SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every request on this page" /></th>
                <th className="px-4 py-3 font-medium">Employee</th><th className="px-4 py-3 font-medium">Type</th><th className="px-4 py-3 font-medium">Dates</th><th className="px-4 py-3 font-medium">Days</th><th className="px-4 py-3 font-medium">Reason</th><th className="px-4 py-3 font-medium">Status</th><th className="px-4 py-3 text-right font-medium">Action</th>
              </tr></thead>
              <tbody>
                {visible.map((r) => {
                  const s = staffName[r.staff_id];
                  return (
                    <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="px-4 py-3"><SelectCheckbox checked={selection.isSelected(r.id)} onChange={() => selection.toggle(r.id)} label={`Select ${s?.name || "request"}`} /></td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-3">
                          <Avatar name={s?.name || "Staff"} className="h-9 w-9" />
                          <div><p className="font-medium text-ink-800">{s?.name || "Staff member"}</p><p className="text-xs text-slate-500">{s?.desig || s?.emp || ""}</p></div>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        {typeLabel[r.leave_type] ?? r.leave_type}
                        <LeaveBalanceNote balances={balQ.data} staffId={r.staff_id} code={r.leave_type} />
                      </td>
                      <td className="px-4 py-3 text-ink-700">{fmtDayRange(r.from_date, r.to_date)}</td>
                      <td className="px-4 py-3 tabular-nums text-ink-700">{r.days}</td>
                      <td className="px-4 py-3 text-ink-700">{r.reason || "—"}</td>
                      <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${pill[r.status]}`}>{r.status}</span></td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {r.status === "pending" ? (
                            <>
                              <button onClick={() => decideMut.mutate({ id: r.id, status: "approved" })} disabled={decideMut.isPending} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"><Check className="h-3.5 w-3.5" /> Approve</button>
                              <button onClick={() => decideMut.mutate({ id: r.id, status: "rejected" })} disabled={decideMut.isPending} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"><X className="h-3.5 w-3.5" /> Reject</button>
                            </>
                          ) : <span className="text-xs text-slate-400">{fmtDay(r.decided_at)}</span>}
                          <button onClick={() => { if (window.confirm("Delete this leave request? This can't be undone.")) delMut.mutate(r.id); }} disabled={delMut.isPending} title="Delete request" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pager offset={start} limit={PER} total={rows.length} onOffset={setOffset} />
          </>
        )}
      </div>

      {bulkOpen && (
        <BulkDeleteDialog
          count={selectedCount}
          noun={selectedCount === 1 ? "leave request" : "leave requests"}
          consequence="Each request is removed for good. An approved one stops counting as leave taken: the employee's leave balance goes back up, and it no longer covers those days in payroll generated after this. Payslips already made are not changed."
          allMatching={selection.allMatching}
          busy={bulkMut.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => bulkMut.mutate()}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
