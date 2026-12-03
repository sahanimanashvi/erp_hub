"use client";

/**
 * Leave Management.
 *
 * The website advertises this and erp-service has always served it
 * (/api/erp/hr/leave, with decideLeave already in the shared API client) — the
 * page was a stub pointing people at HR & Payroll instead.
 *
 * Approving and rejecting happen here because that is the whole job: a principal
 * opens this to clear pending requests, not merely to read a list.
 *
 * Assign Leave and Add Employee Leave open from buttons here; they were menu
 * pages of their own (sheet round 9, BUG-92 / BUG-97).
 */

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, fmtDayRange, type LeaveRequest, type StaffRecord } from "@skolar/api";
import { CalendarMinus, CalendarPlus, Check, ListChecks, Loader2, X } from "lucide-react";
import { FilterBar, FilterSearch, FilterSelect } from "@skolar/ui";
import { Card, EmptyState, ErrorState, Spinner, StatCard, statGrid } from "@principal/components/ui";
import { ModalShell, Toast, useToast } from "@principal/components/actions";
import { AddEmployeeLeaveForm } from "@principal/components/leave/AddEmployeeLeaveForm";
import { LeaveAssignForm } from "@principal/components/leave/LeaveAssignForm";
import { LeaveBalanceNote } from "@principal/components/leave/bits";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { FilterDate, overlaps, useDeptEmployee } from "@principal/lib/people-filters";

const STATUS_STYLE: Record<string, string> = {
  pending: "bg-amber-100 text-amber-700",
  approved: "bg-emerald-100 text-emerald-700",
  rejected: "bg-red-100 text-red-700",
};

export default function LeavePage() {
  const qc = useQueryClient();
  const [toast, showToast] = useToast();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [type, setType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [form, setForm] = useState<"" | "assign" | "add">("");

  const leaves = useQuery({ queryKey: ["leave"], queryFn: () => api.leaveRequests() });
  // Requests carry only staff_id, so pair them with the roster for names.
  const staff = useQuery({ queryKey: ["staff-for-leave"], queryFn: () => api.staff() });
  // Taken / left per employee and type, beside each request (sheet round 9, BUG-91).
  const balances = useQuery({ queryKey: ["leave-balances"], queryFn: () => api.leaveBalances() });

  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of (staff.data?.items ?? []) as StaffRecord[]) {
      m.set(s.id, [s.first_name, s.last_name].filter(Boolean).join(" "));
    }
    return m;
  }, [staff.data]);

  // Filters on the loaded requests (the API filters by status only): Department
  // narrows Employee, and the date range keeps any request whose days touch it.
  const all = useMemo(() => leaves.data ?? [], [leaves.data]);
  const presentIds = useMemo(() => all.map((l) => l.staff_id), [all]);
  const people = useDeptEmployee((staff.data?.items ?? []) as StaffRecord[], presentIds);
  const typeOptions = useMemo(
    () => [...new Set(all.map((l) => l.leave_type))].sort().map((t) => ({ value: t, label: t.charAt(0).toUpperCase() + t.slice(1) })),
    [all],
  );
  const needle = q.trim().toLowerCase();
  const rows: LeaveRequest[] = all.filter((l) => {
    if (status && l.status !== status) return false;
    if (type && l.leave_type !== type) return false;
    if (!people.passes(l.staff_id)) return false;
    if (!overlaps(l.from_date, l.to_date, from, to)) return false;
    if (!needle) return true;
    return (nameOf.get(l.staff_id) ?? "").toLowerCase().includes(needle)
      || l.leave_type.toLowerCase().includes(needle);
  });
  const activeFilters = people.active + [q, status, type, from, to].filter(Boolean).length;
  const clearFilters = () => { setQ(""); setStatus(""); setType(""); setFrom(""); setTo(""); people.reset(); };

  const decide = useMutation({
    mutationFn: ({ id, next }: { id: string; next: "approved" | "rejected" }) =>
      api.decideLeave(id, next),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ["leave"] });
      qc.invalidateQueries({ queryKey: ["leave-all"] });
      qc.invalidateQueries({ queryKey: ["leave-balances"] });
      showToast(v.next === "approved" ? "Leave approved" : "Leave rejected");
    },
    onError: (e: unknown) => showToast(e instanceof Error ? e.message : "Could not update"),
  });

  const counts = useMemo(() => {
    const all = leaves.data ?? [];
    return {
      pending: all.filter((l) => l.status === "pending").length,
      approved: all.filter((l) => l.status === "approved").length,
      rejected: all.filter((l) => l.status === "rejected").length,
    };
  }, [leaves.data]);

  return (
    <div className="space-y-6">
      <PageTitle>{"Leave Management"}</PageTitle>

      <div className="flex flex-wrap justify-end gap-2">
        <button onClick={() => setForm("assign")} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-ink-700 transition hover:bg-slate-50">
          <ListChecks className="h-4 w-4" /> Assign Leave
        </button>
        <button onClick={() => setForm("add")} className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700">
          <CalendarPlus className="h-4 w-4" /> Add Employee Leave
        </button>
      </div>

      <div className={statGrid}>
        {[
          { label: "Pending", value: counts.pending },
          { label: "Approved", value: counts.approved },
          { label: "Rejected", value: counts.rejected },
        ].map((k) => (
          <StatCard key={k.label} label={k.label} value={k.value} />
        ))}
      </div>

      <Card className="p-4 sm:p-5">
        <FilterBar active={activeFilters} onClear={clearFilters} className="mb-4">
          <FilterSearch value={q} onChange={setQ} placeholder="Staff name or leave type" />
          <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: "pending", label: "Pending" }, { value: "approved", label: "Approved" }, { value: "rejected", label: "Rejected" }]} />
          <FilterSelect label="Leave type" value={type} onChange={setType} options={typeOptions} />
          <FilterSelect label="Department" value={people.dept} onChange={people.setDept} options={people.deptOptions} loading={staff.isLoading} />
          <FilterSelect label="Employee" value={people.staffId} onChange={people.setStaffId} options={people.employeeOptions} loading={staff.isLoading} />
          <FilterDate label="From" value={from} onChange={setFrom} max={to || undefined} />
          <FilterDate label="To" value={to} onChange={setTo} min={from || undefined} />
        </FilterBar>

        {leaves.isLoading ? (
          <Spinner />
        ) : leaves.isError ? (
          <ErrorState message={leaves.error instanceof Error ? leaves.error.message : "Could not load leave requests"} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={(leaves.data ?? []).length === 0 ? "No leave requests" : "Nothing matches that filter"}
            hint={(leaves.data ?? []).length === 0 ? "Requests appear here when staff apply for leave." : "Try clearing a filter."}
          />
        ) : (
          <div className="space-y-3">
            {rows.map((l) => {
              const busy = decide.isPending && decide.variables?.id === l.id;
              return (
                <div key={l.id} className="flex flex-col gap-3 rounded-xl border border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-grid h-8 w-8 place-items-center rounded-lg bg-brand-50 text-brand-600">
                        <CalendarMinus className="h-4 w-4" />
                      </span>
                      <span className="font-medium text-ink-900">{nameOf.get(l.staff_id) ?? "Staff member"}</span>
                      <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${STATUS_STYLE[l.status] ?? "bg-slate-100 text-ink-700"}`}>
                        {l.status}
                      </span>
                    </div>
                    <div className="mt-1 text-sm text-ink-700">
                      <span className="capitalize">{l.leave_type}</span> · {fmtDayRange(l.from_date, l.to_date)} · {l.days} day{l.days === 1 ? "" : "s"}
                    </div>
                    <LeaveBalanceNote balances={balances.data} staffId={l.staff_id} code={l.leave_type} />
                    {l.reason && <p className="mt-1 text-sm text-slate-500">{l.reason}</p>}
                  </div>

                  {l.status === "pending" && (
                    <div className="flex shrink-0 gap-2">
                      <button
                        disabled={busy}
                        onClick={() => decide.mutate({ id: l.id, next: "approved" })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                      >
                        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Approve
                      </button>
                      <button
                        disabled={busy}
                        onClick={() => decide.mutate({ id: l.id, next: "rejected" })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-ink-700 hover:border-red-200 hover:text-red-600 disabled:opacity-50"
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {form === "assign" && (
        <ModalShell title="Assign Leave" subtitle="Days of each leave type an employee gets this year" onClose={() => setForm("")}>
          <div className="p-6"><LeaveAssignForm notify={showToast} /></div>
        </ModalShell>
      )}
      {form === "add" && (
        <ModalShell title="Add Employee Leave" subtitle="Leave filed by the office for an employee" onClose={() => setForm("")}>
          <div className="max-w-3xl p-6"><AddEmployeeLeaveForm notify={showToast} onDone={() => setForm("")} /></div>
        </ModalShell>
      )}

      <Toast message={toast} />
    </div>
  );
}
