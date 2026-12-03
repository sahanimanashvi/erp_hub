"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type SettlementLine, type StaffExit, type StaffExitKind } from "@skolar/api";
import { CheckCircle2, Circle, Plus, Trash2, X } from "lucide-react";
import { FilterBar, FilterSelect } from "@skolar/ui";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { FilterDate, overlaps, staffDepartment } from "@principal/lib/people-filters";
import { btnGhost, btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel, Select } from "@principal/lib/ledger-ui";

/**
 * Staff Exits: an employee's way out. Record the resignation (or retirement, termination, end of contract) with
 * its notice and last working day; accept it or let it be withdrawn; work through the clearance checklist; settle
 * the full and final amount (suggested line by line, adjusted and saved by the office); and complete it, which
 * marks the employee inactive from their last day and suspends their login to the school.
 */

const KINDS: Array<[StaffExitKind, string]> = [
  ["resignation", "Resignation"], ["retirement", "Retirement"], ["termination", "Termination"],
  ["contract_end", "End of contract"], ["death", "Death in service"], ["other", "Other"],
];
const STATUS_STYLE: Record<string, string> = {
  submitted: "bg-amber-50 text-amber-700", accepted: "bg-brand-50 text-brand-700", withdrawn: "bg-slate-100 text-slate-500", completed: "bg-emerald-50 text-emerald-700",
};
const today = () => new Date().toISOString().slice(0, 10);

export default function StaffExitsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [view, setView] = useState<"open" | "completed" | "withdrawn">("open");
  const listQ = useQuery({ queryKey: ["staff-exits", view], queryFn: () => api.staffExits(view) });
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const people = useMemo(() => (staffQ.data?.items ?? []).filter((s) => s.status === "active"), [staffQ.data]);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ staff_id: "", kind: "resignation" as StaffExitKind, submitted_on: today(), last_working_day: "", notice_days: "30", reason: "" });
  const [openId, setOpenId] = useState<string | null>(null);
  // Filters on the loaded exits (the API takes only the status, which the tabs
  // are): the employee's department, why they are leaving, and when their last
  // working day falls.
  const [deptF, setDeptF] = useState("");
  const [kindF, setKindF] = useState("");
  const [fromF, setFromF] = useState("");
  const [toF, setToF] = useState("");
  const exits = useMemo(() => listQ.data ?? [], [listQ.data]);
  const staffById = useMemo(() => new Map((staffQ.data?.items ?? []).map((s) => [s.id, s] as const)), [staffQ.data]);
  const deptOf = (x: StaffExit) => staffDepartment(staffById.get(x.staff_id));
  const deptOptions = [...new Set([...exits.map(deptOf).filter(Boolean), ...(deptF ? [deptF] : [])])].sort().map((d) => ({ value: d, label: d }));
  const kindOptions = KINDS.filter(([k]) => k === kindF || exits.some((x) => x.kind === k)).map(([value, label]) => ({ value, label }));
  const shown = exits.filter((x) => (!deptF || deptOf(x) === deptF) && (!kindF || x.kind === kindF) && overlaps(x.last_working_day, x.last_working_day, fromF, toF));
  const activeFilters = [deptF, kindF, fromF, toF].filter(Boolean).length;
  const create = useMutation({
    mutationFn: () => api.createStaffExit({ ...f, notice_days: Number(f.notice_days) || 0, reason: f.reason || undefined }),
    onSuccess: (e) => {
      qc.invalidateQueries({ queryKey: ["staff-exits"] });
      setAdding(false);
      setView("open");
      setOpenId(e.id);
    },
    onError: (e) => notify(errText(e, "Could not record it")),
  });

  return (
    <div className="w-full space-y-5">
      <Heading
        title="Staff Exits"
        action={
          <button type="button" onClick={() => setAdding(true)} className={btnPrimary}>
            <Plus className="h-4 w-4" /> Record a leaving
          </button>
        }
      />
      <div className="flex gap-2">
        {([["open", "In progress"], ["completed", "Completed"], ["withdrawn", "Withdrawn"]] as const).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={`h-10 rounded-xl border px-4 text-sm font-medium ${view === k ? "border-brand-500 bg-brand-50/50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}>
            {l}
          </button>
        ))}
      </div>
      <Panel>
        <FilterBar active={activeFilters} onClear={() => { setDeptF(""); setKindF(""); setFromF(""); setToF(""); }} className="mb-4">
          <FilterSelect label="Department" value={deptF} onChange={setDeptF} options={deptOptions} />
          <FilterSelect label="Leaving by" value={kindF} onChange={setKindF} options={kindOptions} />
          <FilterDate label="Last day from" value={fromF} onChange={setFromF} max={toF || undefined} />
          <FilterDate label="Last day to" value={toF} onChange={setToF} min={fromF || undefined} />
        </FilterBar>
        {listQ.isLoading ? <Loading /> : listQ.isError ? <Failed error={listQ.error} /> : exits.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">{view === "open" ? "No one is leaving." : "None."}</p>
        ) : shown.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">No exits match these filters.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Employee</th>
                  <th className="px-3 py-3">Leaving</th>
                  <th className="px-3 py-3">Last working day</th>
                  <th className="px-3 py-3">Clearance</th>
                  <th className="px-3 py-3 text-right">Settlement</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="rounded-r-xl px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shown.map((x) => (
                  <tr key={x.id}>
                    <td className="px-3 py-2.5">
                      <span className="font-semibold text-ink-900">{x.name}</span>
                      <span className="block text-xs text-slate-400">
                        {x.employee_no} · {x.designation}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      {x.kind_label}
                      <span className="block text-xs text-slate-400">submitted {fmtDay(x.submitted_on)}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5">{fmtDay(x.last_working_day)}</td>
                    <td className="px-3 py-2.5">
                      {x.cleared} of {x.clearance.length}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{x.settlement.net !== undefined ? money(x.settlement.net) : "—"}</td>
                    <td className="px-3 py-2.5">
                      <span className={`rounded-md px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[x.status]}`}>{x.status}</span>
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button type="button" onClick={() => setOpenId(x.id)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {adding && (
        <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" role="dialog" aria-modal="true" aria-label="Record a leaving">
          <div className="h-full w-full overflow-y-auto bg-white p-6 shadow-xl">
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-lg font-bold text-ink-900">Record a leaving</h2>
              <button type="button" onClick={() => setAdding(false)} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2">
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
              </div>
              <Field label="Why">
                <Select value={f.kind} onChange={(v) => setF({ ...f, kind: v as StaffExitKind })}>
                  {KINDS.map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Notice period (days)">
                <input type="number" min={0} value={f.notice_days} onChange={(e) => setF({ ...f, notice_days: e.target.value })} className={inp} />
              </Field>
              <Field label="Submitted on">
                <input type="date" value={f.submitted_on} onChange={(e) => setF({ ...f, submitted_on: e.target.value })} className={inp} />
              </Field>
              <Field label="Last working day">
                <input type="date" value={f.last_working_day} min={f.submitted_on} onChange={(e) => setF({ ...f, last_working_day: e.target.value })} className={inp} />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Reason">
                  <textarea value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} rows={2} maxLength={2000} className={`${inp} h-auto py-2.5`} />
                </Field>
              </div>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setAdding(false)} className={btnGhost}>Cancel</button>
              <button type="button" disabled={create.isPending || !f.staff_id || !f.last_working_day} onClick={() => create.mutate()} className={btnPrimary}>
                {create.isPending ? "Saving…" : "Record"}
              </button>
            </div>
          </div>
        </div>
      )}
      {openId && <ExitPanel id={openId} onClose={() => setOpenId(null)} notify={notify} />}
      <Toast message={toast} />
    </div>
  );
}

function Step({ n, title, done, children }: { n: number; title: string; done: boolean; children: React.ReactNode }) {
  return (
    <section className="border-t border-slate-100 pt-5">
      <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-ink-900">
        {done ? <CheckCircle2 className="h-5 w-5 text-emerald-600" /> : <span className="grid h-5 w-5 place-items-center rounded-full border-2 border-slate-300 text-[10px] text-slate-500">{n}</span>}
        {title}
      </h3>
      {children}
    </section>
  );
}

function ExitPanel({ id, onClose, notify }: { id: string; onClose: () => void; notify: (m: string) => void }) {
  const qc = useQueryClient();
  const all = useQuery({ queryKey: ["staff-exits", "all-for-panel"], queryFn: async () => [...(await api.staffExits("open")), ...(await api.staffExits("completed")), ...(await api.staffExits("withdrawn"))] });
  const x: StaffExit | undefined = all.data?.find((e) => e.id === id);
  const setQ = useQuery({ queryKey: ["exit-settlement", id], queryFn: () => api.exitSettlement(id), enabled: !!x });
  const [lines, setLines] = useState<SettlementLine[] | null>(null);
  const [confirm, setConfirm] = useState(false);
  useEffect(() => {
    if (lines === null && setQ.data) setLines(setQ.data.saved?.lines ?? setQ.data.suggested.lines);
  }, [setQ.data, lines]);
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["staff-exits"] });
    qc.invalidateQueries({ queryKey: ["exit-settlement", id] });
  };
  const mut = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: refresh,
    onError: (e) => notify(errText(e, "Could not save")),
  });
  if (!x) return null;
  const closed = x.status === "withdrawn" || x.status === "completed";
  const pay = (lines ?? []).filter((l) => l.kind === "payable").reduce((s, l) => s + (Number(l.amount) || 0), 0);
  const rec = (lines ?? []).filter((l) => l.kind === "recoverable").reduce((s, l) => s + (Number(l.amount) || 0), 0);
  const allClear = x.cleared === x.clearance.length;
  const settled = x.settlement.net !== undefined;

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" role="dialog" aria-modal="true" aria-label={`Leaving of ${x.name}`}>
      <div className="h-full w-full overflow-y-auto bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h2 className="text-lg font-bold text-ink-900">{x.name}</h2>
            <p className="text-sm text-slate-500">
              {x.kind_label} · last working day {fmtDay(x.last_working_day)} · notice {x.notice_served} of {x.notice_days} days served
            </p>
            {x.reason && <p className="mt-1 text-sm text-slate-600">{x.reason}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <Step n={1} title="Accept" done={x.status !== "submitted"}>
          {x.status === "submitted" ? (
            <div className="flex gap-2">
              <button type="button" onClick={() => mut.mutate(() => api.updateStaffExit(id, { status: "accepted" }))} className={btnPrimary}>Accept</button>
              <button type="button" onClick={() => mut.mutate(() => api.updateStaffExit(id, { status: "withdrawn" }))} className={btnGhost}>Withdrawn</button>
            </div>
          ) : (
            <p className="text-sm text-slate-600">
              {x.status === "withdrawn" ? "Withdrawn" : "Accepted"}
              {x.decided_on && ` on ${fmtDay(x.decided_on)}`}.
            </p>
          )}
        </Step>

        <Step n={2} title={`Clearance (${x.cleared} of ${x.clearance.length})`} done={allClear}>
          <ul className="space-y-1.5">
            {x.clearance.map((c) => (
              <li key={c.key}>
                <button
                  type="button"
                  disabled={closed}
                  onClick={() => mut.mutate(() => api.updateExitClearance(id, [{ key: c.key, done: !c.done }]))}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-slate-50 disabled:hover:bg-transparent"
                >
                  {c.done ? <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" /> : <Circle className="h-4 w-4 shrink-0 text-slate-300" />}
                  <span className={c.done ? "text-slate-500" : "text-ink-800"}>{c.label}</span>
                  {c.done_on && <span className="ml-auto text-xs text-slate-400">{fmtDay(c.done_on)}</span>}
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-500">
            Issue the letters from{" "}
            <Link href="/certificate/experience" className="font-semibold text-brand-700 underline">
              Experience Certificate
            </Link>
            .
          </p>
        </Step>

        <Step n={3} title="Full and final settlement" done={settled}>
          {setQ.isLoading || lines === null ? (
            <Loading />
          ) : (
            <>
              {setQ.data?.service.joined && (
                <p className="mb-2 text-xs text-slate-500">
                  Joined {fmtDay(setQ.data.service.joined)}: {setQ.data.service.years} years {setQ.data.service.months} months of service.
                </p>
              )}
              <table className="w-full text-sm">
                <tbody className="divide-y divide-slate-100">
                  {lines.map((l, i) => (
                    <tr key={`${l.key}-${i}`}>
                      <td className="py-2 pr-2">
                        <input value={l.label} disabled={closed} onChange={(e) => setLines(lines.map((x2, j) => (j === i ? { ...x2, label: e.target.value } : x2)))} className={`${inp} h-9`} />
                        {l.basis && <span className="mt-0.5 block text-xs text-slate-400">{l.basis}</span>}
                      </td>
                      <td className="w-36 py-2 pr-2 align-top">
                        <select value={l.kind} disabled={closed} onChange={(e) => setLines(lines.map((x2, j) => (j === i ? { ...x2, kind: e.target.value as SettlementLine["kind"] } : x2)))} className={`${inp} h-9`}>
                          <option value="payable">Payable</option>
                          <option value="recoverable">Recover</option>
                        </select>
                      </td>
                      <td className="w-32 py-2 pr-2 align-top">
                        <input type="number" min={0} value={l.amount} disabled={closed} onChange={(e) => setLines(lines.map((x2, j) => (j === i ? { ...x2, amount: Number(e.target.value) || 0 } : x2)))} className={`${inp} h-9 text-right`} />
                      </td>
                      <td className="w-8 py-2 align-top">
                        {!closed && (
                          <button type="button" aria-label="Remove line" onClick={() => setLines(lines.filter((_, j) => j !== i))} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100">
                            <Trash2 className="h-4 w-4" />
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!closed && (
                <button type="button" onClick={() => setLines([...lines, { key: `other-${Date.now()}`, label: "", kind: "payable", amount: 0 }])} className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
                  <Plus className="h-4 w-4" /> Add line
                </button>
              )}
              <div className="mt-3 rounded-xl bg-slate-50 px-4 py-3 text-sm">
                <p>Payable {money(pay)} · to recover {money(rec)}</p>
                <p className="mt-0.5 text-base font-bold text-ink-900">
                  {pay - rec >= 0 ? `Net payable to ${x.name}` : `Net recoverable from ${x.name}`}: {money(Math.abs(pay - rec))}
                </p>
              </div>
              {!closed && (
                <div className="mt-3 flex justify-end gap-2">
                  <button type="button" onClick={() => setLines(setQ.data!.suggested.lines)} className={btnGhost}>Use the suggestion</button>
                  <button
                    type="button"
                    disabled={mut.isPending || lines.some((l) => !l.label.trim())}
                    onClick={() => mut.mutate(() => api.saveExitSettlement(id, lines.map((l) => ({ ...l, label: l.label.trim() }))))}
                    className={btnPrimary}
                  >
                    Save settlement
                  </button>
                </div>
              )}
            </>
          )}
        </Step>

        <Step n={4} title="Complete" done={x.status === "completed"}>
          {x.status === "completed" ? (
            <p className="text-sm text-slate-600">Completed on {fmtDay(x.completed_on)}. {x.name} is inactive and their login to the school is suspended; their records stay.</p>
          ) : x.status === "withdrawn" ? (
            <p className="text-sm text-slate-500">Withdrawn.</p>
          ) : (
            <>
              <p className="mb-3 text-sm text-slate-600">
                Marks {x.name} inactive from {fmtDay(x.last_working_day)} and suspends their login to the school. Needs: accepted, clearance done, settlement saved.
              </p>
              <button type="button" disabled={x.status !== "accepted" || !allClear || !settled} onClick={() => setConfirm(true)} className={btnPrimary}>
                Complete the leaving
              </button>
            </>
          )}
        </Step>
      </div>
      {confirm && (
        <ConfirmModal
          title={`Complete ${x.name}'s leaving`}
          message={`${x.name} becomes inactive and can no longer sign in to the school. Their records, payslips and history stay.`}
          confirmLabel="Complete"
          tone="danger"
          onClose={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            mut.mutate(async () => {
              const r = await api.completeStaffExit(id);
              notify(`${x.name}'s leaving is complete${r.login_suspended ? "; login suspended" : ""}`);
            });
          }}
        />
      )}
    </div>
  );
}
