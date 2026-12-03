"use client";

/**
 * Leave Assign: how many days of each leave type one employee gets.
 *
 * Was its own page and menu item; it now opens from a button on the Leave page
 * (sheet round 9, BUG-92). The old address still renders it.
 */

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api, DEFAULT_LEAVE_TYPES, LEAVE_TYPES_SETTING, type LeaveRequest, type LeaveTypeDef, type StaffRecord,
} from "@skolar/api";
import { SearchSelect } from "@principal/components/SearchSelect";
import { Lbl, leaveInp as inp } from "./bits";

// Per-employee leave allocation, persisted as one settings doc keyed by staff
// id → { leave type NAME: days }. The server reads the same doc when it decides
// whether a request fits the balance (erp-service hr.py::_check_leave), so the
// key here has to stay the type's display name.
type LeaveAllotments = { allotments: Record<string, Record<string, number>> };
type StoredTypes = { types: LeaveTypeDef[] };

export function LeaveAssignForm({ notify, onSaved }: { notify: (msg: string) => void; onSaved?: () => void }) {
  const { data } = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staff = useMemo(() => (data?.items ?? []) as StaffRecord[], [data]);
  const empOptions = useMemo(
    () => staff.map((s) => {
      const name = `${s.first_name} ${s.last_name ?? ""}`.trim();
      return { value: s.id, label: s.employee_no ? `${name} (${s.employee_no})` : name };
    }),
    [staff],
  );

  // The school's own leave types, not a hard-coded four: a type added on the
  // Leave Type screen has to be assignable here (TC-LVE-001).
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
  const leaveTypes = useMemo(
    () => (typesQ.data?.value?.types ?? DEFAULT_LEAVE_TYPES).filter((t) => t.enabled),
    [typesQ.data],
  );

  // Saved allocations for every employee. A failure here must stop Save, or
  // saving one employee writes every other employee's allotment away.
  const allotQ = useQuery({
    queryKey: ["setting", "leave_allotments"],
    queryFn: () => api.getSetting<LeaveAllotments>("leave_allotments"),
  });
  const leaveQ = useQuery({ queryKey: ["leave-all"], queryFn: () => api.leaveRequests() });

  const [empId, setEmpId] = useState("");
  const selected = staff.find((s) => s.id === empId) ?? null;

  return (
    <div className="space-y-5">
      <div className="max-w-md">
        <Lbl req>Select Employee</Lbl>
        <SearchSelect value={empId} onChange={setEmpId} options={empOptions} placeholder="Search employee by name or ID…" emptyText="No employee matches" />
      </div>
      {/* Keyed by employee: picking another one starts a fresh table from THEIR
          saved counts. Changing the employee used to leave the previous one's
          numbers on screen (sheet round 9, BUG-94). Waits for the saved counts and
          the school's types, so the defaults never flash in before them. */}
      {selected && (allotQ.isSuccess && !typesQ.isLoading ? (
        <AssignTable
          key={selected.id}
          staffId={selected.id}
          name={`${selected.first_name} ${selected.last_name ?? ""}`.trim()}
          leaveTypes={leaveTypes}
          saved={allotQ.data?.value?.allotments?.[selected.id]}
          requests={leaveQ.data ?? []}
          notify={notify}
          onSaved={onSaved}
        />
      ) : allotQ.isError ? (
        <p className="text-sm text-rose-600">The saved allotments couldn&apos;t load — reload before assigning.</p>
      ) : (
        <p className="text-sm text-slate-400">Loading…</p>
      ))}
    </div>
  );
}

function AssignTable({ staffId, name, leaveTypes, saved, requests, notify, onSaved }: {
  staffId: string; name: string; leaveTypes: LeaveTypeDef[]; saved: Record<string, number> | undefined;
  requests: LeaveRequest[]; notify: (msg: string) => void; onSaved?: () => void;
}) {
  const qc = useQueryClient();
  // Each type's saved count, else its school-wide default.
  const [counts, setCounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(leaveTypes.map((t) => [t.name, String(saved?.[t.name] ?? t.default_days ?? 0)])));

  // Days already booked this calendar year, per type code (rejected excluded —
  // exactly the sum the server counts against the allocation).
  const usedByCode = useMemo(() => {
    const year = new Date().getFullYear();
    const used: Record<string, number> = {};
    for (const l of requests) {
      if (l.staff_id !== staffId || l.status === "rejected") continue;
      if (Number(l.from_date.slice(0, 4)) !== year) continue;
      used[l.leave_type] = (used[l.leave_type] ?? 0) + (l.days ?? 0);
    }
    return used;
  }, [requests, staffId]);

  const saveMut = useMutation({
    // Merged into what is stored NOW, not what this page loaded: another office
    // may have assigned someone else's leave since.
    mutationFn: async (mine: Record<string, number>) => {
      const latest = await api.getSetting<LeaveAllotments>("leave_allotments");
      const all = latest?.value?.allotments ?? {};
      return api.putSetting<LeaveAllotments>("leave_allotments", { allotments: { ...all, [staffId]: mine } });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["setting", "leave_allotments"] });
      qc.invalidateQueries({ queryKey: ["leave-balances"] });
      notify(`Leave assigned to ${name}`);
      onSaved?.();
    },
    onError: () => notify("Couldn't save — please try again."),
  });

  function save() {
    const bad = leaveTypes.find((t) => {
      const raw = counts[t.name] ?? "";
      const n = Number(raw);
      return raw.trim() === "" || !Number.isFinite(n) || n < 0;
    });
    if (bad) return notify(`${bad.name}: assigned count must be 0 or more`);
    saveMut.mutate(Object.fromEntries(leaveTypes.map((t) => [t.name, Number(counts[t.name] ?? 0) || 0])));
  }

  if (leaveTypes.length === 0) {
    return <p className="py-8 text-center text-sm text-slate-500">No leave types are enabled — add one on Employee Leave → Leave Type first.</p>;
  }
  return (
    <div>
      <h3 className="mb-3 text-sm font-bold text-ink-900">Assign Leave <span className="font-medium text-slate-400">· {name}</span></h3>
      <div className="overflow-x-auto rounded-xl border border-slate-100">
        <table className="w-full min-w-[720px] text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="px-4 py-3">#</th><th className="px-4 py-3">Leave Name</th><th className="px-4 py-3">Validity</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Assigned Count</th><th className="px-4 py-3">Used</th><th className="px-4 py-3">Balance</th>
            </tr>
          </thead>
          <tbody>
            {leaveTypes.map((t, i) => {
              // An empty box while typing is not a nil allowance: show no
              // balance rather than one that looks saved.
              const raw = counts[t.name] ?? "";
              const blank = raw.trim() === "";
              const used = usedByCode[t.code] ?? 0;
              const balance = (Number(raw) || 0) - used;
              return (
                <tr key={t.code} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 text-ink-700">{i + 1}</td>
                  <td className="px-4 py-3 font-medium text-ink-800">{t.name}</td>
                  <td className="px-4 py-3 text-ink-700">{t.validity}</td>
                  <td className="px-4 py-3 text-ink-700">{t.paid ? "Paid" : "Unpaid"}</td>
                  <td className="px-4 py-3">
                    <input
                      value={raw}
                      onChange={(e) => setCounts((p) => ({ ...p, [t.name]: e.target.value }))}
                      type="number"
                      min={0}
                      aria-label={`${t.name} assigned count`}
                      className={`${inp} w-32`}
                    />
                  </td>
                  <td className="px-4 py-3 tabular-nums text-ink-700">{used}</td>
                  {/* Unpaid types have a balance too: 20 assigned showed "—"
                      (sheet round 9, BUG-93). */}
                  <td className={`px-4 py-3 tabular-nums font-semibold ${!blank && balance < 0 ? "text-rose-600" : "text-emerald-700"}`} data-balance={t.code}>
                    {blank ? "—" : balance}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-slate-500">
        Balance = assigned − leave already applied for this year. The server refuses a request
        that would take a paid type below zero; unpaid leave past its count is still accepted.
      </p>
      <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
        <button onClick={save} disabled={saveMut.isPending} className="inline-flex h-11 items-center rounded-xl bg-brand-600 px-8 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60">{saveMut.isPending ? "Saving…" : "Save Assignment"}</button>
      </div>
    </div>
  );
}
