"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, Loader2, Lock, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type Payslip } from "@skolar/api";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSelect, Pager, SelectCheckbox, useBulkSelection,
} from "@skolar/ui";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { useDeptEmployee } from "@principal/lib/people-filters";
import { toIsoMonth } from "@principal/lib/salary-month";
import { SalaryMonthPicker } from "@principal/components/SalaryMonthPicker";
import { PageTitle } from "@principal/components/shell/PageTitle";

const PER = 25;

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const inr = (n: number) => "₹" + Math.round(Number(n) || 0).toLocaleString("en-IN");
const isPaid = (s: string) => (s ?? "").toLowerCase() === "paid";

type Option = { value: string; label: string };

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: Option[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.value} value={o.value} className="text-ink-800">{o.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}

/**
 * Delete Pending Salary.
 *
 * The screen shipped as two dropdowns and nothing else — no list, no delete.
 * A salary already processed is protected server-side (409) and shown here as
 * locked, so the only rows with a bin next to them are the ones it is safe to
 * remove.
 */
export default function DeletePendingEmployeeSalaryPage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();
  const [month, setMonth] = useState("");
  const [statusF, setStatusF] = useState("");
  const [offset, setOffset] = useState(0);
  const [pendingDelete, setPendingDelete] = useState<{ slip: Payslip; name: string } | null>(null);

  const isoMonth = toIsoMonth(month);

  const { data } = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staffItems = useMemo(() => data?.items ?? [], [data]);
  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    staffItems.forEach((s) => m.set(s.id, `${s.first_name} ${s.last_name ?? ""}`.trim() || s.employee_no));
    return m;
  }, [staffItems]);

  const payslipsQ = useQuery({
    queryKey: ["payslips", isoMonth],
    queryFn: () => api.payslips(isoMonth),
    enabled: !!isoMonth,
  });

  // Department -> Employee and Status, on the month's payslips (the API takes
  // only the month). Options are the people and statuses the month has.
  const all = useMemo(() => payslipsQ.data ?? [], [payslipsQ.data]);
  const presentIds = useMemo(() => all.map((p) => p.staff_id), [all]);
  const people = useDeptEmployee(staffItems, presentIds);
  const statusOptions = useMemo(
    () => [...new Set(all.map((p) => (p.status ?? "").toLowerCase()).filter(Boolean))].sort()
      .map((v) => ({ value: v, label: v.charAt(0).toUpperCase() + v.slice(1) })),
    [all],
  );
  const rows: Payslip[] = all.filter((p) => people.passes(p.staff_id) && (!statusF || (p.status ?? "").toLowerCase() === statusF));
  const employee = people.staffId;
  const activeFilters = people.active + (statusF ? 1 : 0);
  const filterKey = [isoMonth, people.dept, people.staffId, statusF].join("|");
  useEffect(() => setOffset(0), [filterKey]);
  const start = offset < rows.length ? offset : Math.max(0, Math.ceil(rows.length / PER) - 1) * PER;
  const visible = rows.slice(start, start + PER);
  // Only a pending salary can be deleted: a processed one is never selectable.
  const deletable = rows.filter((p) => !isPaid(p.status));
  const selection = useBulkSelection(visible.filter((p) => !isPaid(p.status)).map((p) => p.id), filterKey);
  const selectedCount = selection.count(deletable.length);
  const [bulkOpen, setBulkOpen] = useState(false);
  // One at a time: each delete recounts the month's payroll totals, and two at
  // once would each count the other's row as still there.
  const bulkMut = useMutation({
    mutationFn: () => deleteEach(selection.allMatching ? deletable.map((p) => p.id) : selection.ids, (id) => api.deletePayslip(id), 1),
    onSuccess: async (r) => {
      setBulkOpen(false); selection.clear();
      await qc.invalidateQueries({ queryKey: ["payslips", isoMonth] });
      notify(bulkMessage("pending salary records", r));
    },
    onError: (e) => { setBulkOpen(false); notify(e instanceof ApiClientError ? e.error.message : "Couldn't delete — try again."); },
  });

  const delMut = useMutation({
    mutationFn: (id: string) => api.deletePayslip(id),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["payslips", isoMonth] });
      notify("Pending salary deleted ✓");
    },
    onError: (e) => notify(e instanceof ApiClientError ? e.error.message : "Couldn't delete — try again."),
  });

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Cancel Pending Payroll"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Delete Pending Employee Monthly Salary</h2>
        <div className="grid items-end gap-4 sm:grid-cols-2">
          <div><Lbl req>Salary Month</Lbl><SalaryMonthPicker value={month} onChange={setMonth} /></div>
        </div>
        <FilterBar active={activeFilters} onClear={() => { people.reset(); setStatusF(""); }} className="mt-4">
          <FilterSelect label="Department" value={people.dept} onChange={people.setDept} options={people.deptOptions} />
          <FilterSelect label="Employee" value={people.staffId} onChange={people.setStaffId} options={people.employeeOptions} />
          <FilterSelect label="Status" value={statusF} onChange={setStatusF} options={statusOptions} />
        </FilterBar>
      </section>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
          Salary records {month && <span className="text-sm font-medium text-slate-400">· {month}</span>}
        </h2>
        {!isoMonth ? (
          <p className="py-12 text-center text-sm text-slate-500">Pick a salary month to list its salary records.</p>
        ) : payslipsQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-12 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : rows.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">{all.length && activeFilters ? `No salary records for ${month} match these filters.` : `No salary generated for ${month}${employee ? ` · ${nameOf.get(employee)}` : ""}.`}</p>
        ) : (
          <>
          {selectedCount > 0 && (
            <div className="mb-4">
              <BulkActionBar selection={selection} total={deletable.length} noun="pending salary records">
                <BulkDeleteButton onClick={() => setBulkOpen(true)} />
              </BulkActionBar>
            </div>
          )}
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="w-10 px-4 py-3">{visible.some((p) => !isPaid(p.status)) && <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every pending salary on this page" />}</th>
                  <th className="px-4 py-3">Employee</th><th className="px-4 py-3 text-right">Net Pay</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((p) => {
                  const paid = isPaid(p.status);
                  const name = nameOf.get(p.staff_id) ?? p.staff_id;
                  const busy = delMut.isPending && delMut.variables === p.id;
                  return (
                    <tr key={p.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60" data-staff={p.staff_id}>
                      <td className="px-4 py-3">{!paid && <SelectCheckbox checked={selection.isSelected(p.id)} onChange={() => selection.toggle(p.id)} label={`Select the salary of ${name}`} />}</td>
                      <td className="px-4 py-3 font-medium text-ink-800">{name}</td>
                      <td className="px-4 py-3 text-right tabular-nums text-ink-800">{inr(p.net)}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${paid ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>{p.status}</span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {paid ? (
                          <span title="Processed salaries are protected" className="inline-flex items-center gap-1 text-xs font-medium text-slate-400">
                            <Lock className="h-3.5 w-3.5" /> Processed
                          </span>
                        ) : (
                          <button
                            onClick={() => setPendingDelete({ slip: p, name })}
                            disabled={delMut.isPending}
                            aria-label={`Delete pending salary for ${name}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-50"
                          >
                            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />} Delete
                          </button>
                        )}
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
      </section>

      {bulkOpen && (
        <BulkDeleteDialog
          count={selectedCount}
          noun={selectedCount === 1 ? "pending salary record" : "pending salary records"}
          consequence={`Each pending ${month} salary is removed and can be generated again from Run Payroll. Arrears and any loan instalment it carried are owed again, and the month's payroll totals are recounted. Processed (paid) salaries are never deleted and are not included.`}
          allMatching={selection.allMatching}
          busy={bulkMut.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => bulkMut.mutate()}
        />
      )}

      {pendingDelete && (
        <ConfirmModal
          title="Delete pending salary"
          message={<>Delete the {month} salary of <strong>{pendingDelete.name}</strong> ({inr(pendingDelete.slip.net)})? It can be generated again from Run Payroll.</>}
          confirmLabel="Delete"
          tone="danger"
          onClose={() => setPendingDelete(null)}
          onConfirm={() => {
            const id = pendingDelete.slip.id;
            setPendingDelete(null);
            delMut.mutate(id);
          }}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}
