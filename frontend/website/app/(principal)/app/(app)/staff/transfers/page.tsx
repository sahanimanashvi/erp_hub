"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ArrowRight } from "lucide-react";
import { FilterBar, FilterSelect } from "@skolar/ui";
import { Toast, useToast } from "@principal/components/actions";
import { FilterDate, overlaps, staffDepartment } from "@principal/lib/people-filters";
import { useDepartmentNames, useDesignationNames } from "@principal/lib/staff-masters";
import { todayIso } from "@principal/lib/finance-ledger";
import { btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, Panel, Select } from "@principal/lib/ledger-ui";

/**
 * Staff Transfers: move an employee to another department, designation or campus from a date, under an order. The
 * employee's record changes; the transfer is kept with what each was before, so their history reads in order.
 */

// The local day (toISOString is UTC, which before 05:30 was yesterday).
const today = () => todayIso();

export default function StaffTransfersPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const listQ = useQuery({ queryKey: ["staff-transfers"], queryFn: () => api.staffTransfers() });
  const departments = useDepartmentNames();
  const designations = useDesignationNames();
  const people = useMemo(() => (staffQ.data?.items ?? []).filter((s) => s.status === "active"), [staffQ.data]);
  const [f, setF] = useState({ staff_id: "", effective_from: today(), to_department: "", to_designation: "", to_campus: "", order_no: "", reason: "" });
  const person = people.find((p) => p.id === f.staff_id);
  const cur = { department: String((person?.profile as Record<string, unknown> | undefined)?.department ?? ""), designation: person?.designation ?? "", campus: String((person?.profile as Record<string, unknown> | undefined)?.campus ?? "") };
  // Filters on the loaded transfers (the API takes only an employee): a
  // department matches a transfer into or out of it, or one of its people's;
  // the dates are the day each transfer took effect.
  const [deptF, setDeptF] = useState("");
  const [fromF, setFromF] = useState("");
  const [toF, setToF] = useState("");
  const transfers = useMemo(() => listQ.data ?? [], [listQ.data]);
  const staffById = useMemo(() => new Map((staffQ.data?.items ?? []).map((s) => [s.id, s] as const)), [staffQ.data]);
  const deptsOf = (t: (typeof transfers)[number]) => {
    const out = new Set<string>();
    t.changes.filter((c) => c.what === "Department").forEach((c) => { if (c.from) out.add(c.from); if (c.to) out.add(c.to); });
    const now = staffDepartment(staffById.get(t.staff_id));
    if (now) out.add(now);
    return out;
  };
  const deptOptions = [...new Set([...transfers.flatMap((t) => [...deptsOf(t)]), ...(deptF ? [deptF] : [])])].sort().map((d) => ({ value: d, label: d }));
  const shown = transfers.filter((t) => (!deptF || deptsOf(t).has(deptF)) && overlaps(t.effective_from, t.effective_from, fromF, toF));
  const activeFilters = [deptF, fromF, toF].filter(Boolean).length;

  const save = useMutation({
    mutationFn: () =>
      api.createStaffTransfer({
        staff_id: f.staff_id, effective_from: f.effective_from, to_department: f.to_department || undefined, to_designation: f.to_designation || undefined,
        to_campus: f.to_campus || undefined, order_no: f.order_no || undefined, reason: f.reason || undefined,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["staff-transfers"] });
      qc.invalidateQueries({ queryKey: ["staff"] });
      setF({ ...f, to_department: "", to_designation: "", to_campus: "", order_no: "", reason: "" });
      notify("Transfer recorded and applied");
    },
    onError: (e) => notify(errText(e, "Could not save the transfer")),
  });

  return (
    <div className="w-full space-y-5">
      <Heading title="Staff Transfers" />
      <Panel title="New transfer">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Field label="Employee">
            <Select value={f.staff_id} onChange={(v) => setF({ ...f, staff_id: v })}>
              <option value="">Choose…</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.first_name} {p.last_name ?? ""} · {p.employee_no}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="From">
            {/* The transfer is applied as it is saved, so it takes effect today or later (the API refuses an earlier day). */}
            <input type="date" value={f.effective_from} min={today()} onChange={(e) => setF({ ...f, effective_from: e.target.value })} className={inp} />
          </Field>
          <Field label="Order no.">
            <input value={f.order_no} onChange={(e) => setF({ ...f, order_no: e.target.value })} maxLength={60} className={inp} />
          </Field>
          <Field label={`Department${person ? ` (now ${cur.department || "none"})` : ""}`}>
            <Select value={f.to_department} onChange={(v) => setF({ ...f, to_department: v })}>
              <option value="">No change</option>
              {departments.filter((d) => d !== cur.department).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={`Designation${person ? ` (now ${cur.designation || "none"})` : ""}`}>
            <Select value={f.to_designation} onChange={(v) => setF({ ...f, to_designation: v })}>
              <option value="">No change</option>
              {designations.filter((d) => d !== cur.designation).map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={`Campus${person ? ` (now ${cur.campus || "not set"})` : ""}`}>
            <input value={f.to_campus} onChange={(e) => setF({ ...f, to_campus: e.target.value })} maxLength={120} placeholder="No change" className={inp} />
          </Field>
          <div className="sm:col-span-2 lg:col-span-3">
            <Field label="Reason">
              <input value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} maxLength={500} className={inp} />
            </Field>
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button type="button" disabled={save.isPending || !f.staff_id || !(f.to_department || f.to_designation || f.to_campus)} onClick={() => (f.effective_from < today() ? notify("A transfer cannot take effect in the past. Pick today or a later date.") : save.mutate())} className={btnPrimary}>
            {save.isPending ? "Saving…" : "Record transfer"}
          </button>
        </div>
      </Panel>
      <Panel title="Transfers">
        {transfers.length > 0 && (
          <FilterBar active={activeFilters} onClear={() => { setDeptF(""); setFromF(""); setToF(""); }} className="mb-4">
            <FilterSelect label="Department" value={deptF} onChange={setDeptF} options={deptOptions} />
            <FilterDate label="Effective from" value={fromF} onChange={setFromF} max={toF || undefined} />
            <FilterDate label="Effective to" value={toF} onChange={setToF} min={fromF || undefined} />
          </FilterBar>
        )}
        {listQ.isLoading ? <Loading /> : listQ.isError ? <Failed error={listQ.error} /> : transfers.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">No transfers yet.</p>
        ) : shown.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">No transfers match these filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">From</th>
                  <th className="px-3 py-3">Employee</th>
                  <th className="px-3 py-3">Change</th>
                  <th className="rounded-r-xl px-3 py-3">Order</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((t) => (
                  <tr key={t.id}>
                    <td className="whitespace-nowrap px-3 py-2.5">{fmtDay(t.effective_from)}</td>
                    <td className="px-3 py-2.5">
                      <span className="font-medium text-ink-900">{t.name}</span> <span className="text-xs text-slate-400">{t.employee_no}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      {t.changes.map((c) => (
                        <span key={c.what} className="flex items-center gap-1.5 text-ink-800">
                          <span className="text-xs text-slate-400">{c.what}</span> {c.from || "none"} <ArrowRight className="h-3 w-3 text-slate-400" /> <span className="font-semibold">{c.to}</span>
                        </span>
                      ))}
                      {t.reason && <span className="block text-xs text-slate-400">{t.reason}</span>}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{t.order_no ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <Toast message={toast} />
    </div>
  );
}
