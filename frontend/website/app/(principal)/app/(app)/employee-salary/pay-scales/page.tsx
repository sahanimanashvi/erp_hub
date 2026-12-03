"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type PayScale } from "@skolar/api";
import { Plus, Trash2, X } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { btnGhost, btnPrimary, errText, Failed, Field, Heading, inp, Loading, money, Panel, Select } from "@principal/lib/ledger-ui";

/**
 * Pay Scales: the scales employees are paid on. Each has a starting basic, a yearly increment (an amount or a
 * percentage of basic), a maximum, and the month the increment falls due. Employees are placed on a scale from
 * Salary Revisions; the annual increment there proposes each one's next step.
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
type Draft = { id?: string; name: string; basic_min: string; basic_max: string; increment_type: "amount" | "percent"; increment_value: string; increment_month: number; notes: string; active: boolean };
const blank: Draft = { name: "", basic_min: "", basic_max: "", increment_type: "amount", increment_value: "", increment_month: 4, notes: "", active: true };

export default function PayScalesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useQuery({ queryKey: ["pay-scales"], queryFn: () => api.payScales() });
  const [d, setD] = useState<Draft | null>(null);
  // Delete, asked first (sheet round 9, BUG-86). The server keeps a scale anyone
  // is on, or a revision names, and says why.
  const [del, setDel] = useState<PayScale | null>(null);
  const remove = useMutation({
    mutationFn: (s: PayScale) => api.deletePayScale(s.id),
    onSuccess: (_r, s) => {
      qc.invalidateQueries({ queryKey: ["pay-scales"] });
      setDel(null);
      notify(`${s.name} deleted`);
    },
    onError: (e) => {
      setDel(null);
      notify(errText(e, "Could not delete"));
    },
  });
  const save = useMutation({
    mutationFn: (x: Draft) =>
      api.savePayScale(
        {
          name: x.name.trim(), basic_min: Number(x.basic_min) || 0, basic_max: x.basic_max === "" ? null : Number(x.basic_max),
          increment_type: x.increment_type, increment_value: Number(x.increment_value) || 0, increment_month: x.increment_month,
          notes: x.notes || null, active: x.active,
        },
        x.id,
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["pay-scales"] });
      setD(null);
      notify("Pay scale saved");
    },
    onError: (e) => notify(errText(e, "Could not save")),
  });
  const steps = (s: { basic_min: number; basic_max: number | null; increment_type: string; increment_value: number }) => {
    if (!s.increment_value || s.basic_max === null) return null;
    let b = s.basic_min;
    let n = 0;
    while (b < s.basic_max && n < 60) {
      b = Math.min(s.basic_max, Math.round(s.increment_type === "percent" ? b * (1 + s.increment_value / 100) : b + s.increment_value));
      n++;
    }
    return n;
  };

  return (
    <div className="w-full space-y-5">
      <Heading
        title="Pay Scales"
        action={
          <button type="button" onClick={() => setD({ ...blank })} className={btnPrimary}>
            <Plus className="h-4 w-4" /> New Pay Scale
          </button>
        }
      />
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : (
        <Panel>
          {q.data!.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">No pay scales yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                    <th className="rounded-l-xl px-3 py-3">Scale</th>
                    <th className="px-3 py-3 text-right">Starting basic</th>
                    <th className="px-3 py-3 text-right">Increment</th>
                    <th className="px-3 py-3 text-right">Maximum</th>
                    <th className="px-3 py-3">Due in</th>
                    <th className="px-3 py-3 text-right">Employees</th>
                    <th className="rounded-r-xl px-3 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {q.data!.map((s: PayScale) => (
                    <tr key={s.id} className={s.active ? "" : "opacity-50"}>
                      <td className="px-3 py-2.5">
                        <span className="font-semibold text-ink-900">{s.name}</span>
                        {steps(s) !== null && <span className="block text-xs text-slate-400">{steps(s)} yearly steps to the top</span>}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{money(s.basic_min)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{s.increment_type === "percent" ? `${s.increment_value}%` : money(s.increment_value)}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{s.basic_max === null ? "No maximum" : money(s.basic_max)}</td>
                      <td className="px-3 py-2.5">{MONTHS[s.increment_month - 1]}</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">{s.employees}</td>
                      <td className="px-3 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setD({ id: s.id, name: s.name, basic_min: String(s.basic_min), basic_max: s.basic_max === null ? "" : String(s.basic_max), increment_type: s.increment_type, increment_value: String(s.increment_value), increment_month: s.increment_month, notes: s.notes ?? "", active: s.active })}
                          className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => (s.employees
                            ? notify(`${s.employees} employee${s.employees === 1 ? " is" : "s are"} on ${s.name}: move them to another scale first, or untick In use`)
                            : setDel(s))}
                          title={s.employees ? `${s.employees} on this scale: move them first` : "Delete"}
                          aria-label={`Delete ${s.name}`}
                          className="ml-1 inline-grid h-7 w-7 place-items-center rounded-lg align-middle text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
      {d && (
        <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" role="dialog" aria-modal="true" aria-label={d.id ? "Edit pay scale" : "New pay scale"}>
          <form
            className="h-full w-full overflow-y-auto bg-white p-6 shadow-xl"
            onSubmit={(e) => {
              e.preventDefault();
              if (!d.name.trim() || d.basic_min === "") return notify("Name and starting basic are required");
              save.mutate(d);
            }}
          >
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-lg font-bold text-ink-900">{d.id ? "Edit pay scale" : "New pay scale"}</h2>
              <button type="button" onClick={() => setD(null)} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-4">
              <Field label="Name">
                <input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} maxLength={120} placeholder="e.g. PRT Level 1, TGT, Office Staff" className={inp} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Starting basic (₹)"><input type="number" min={0} value={d.basic_min} onChange={(e) => setD({ ...d, basic_min: e.target.value })} className={inp} /></Field>
                <Field label="Maximum basic (₹)" hint="Blank for no maximum"><input type="number" min={0} value={d.basic_max} onChange={(e) => setD({ ...d, basic_max: e.target.value })} className={inp} /></Field>
                <Field label="Yearly increment">
                  <div className="flex gap-2">
                    <input type="number" min={0} step="0.01" value={d.increment_value} onChange={(e) => setD({ ...d, increment_value: e.target.value })} className={inp} />
                    <Select value={d.increment_type} onChange={(v) => setD({ ...d, increment_type: v as Draft["increment_type"] })} className="w-36">
                      <option value="amount">₹</option>
                      <option value="percent">% of basic</option>
                    </Select>
                  </div>
                </Field>
                <Field label="Increment month">
                  <Select value={String(d.increment_month)} onChange={(v) => setD({ ...d, increment_month: Number(v) })}>
                    {MONTHS.map((m, i) => (
                      <option key={m} value={i + 1}>
                        {m}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field label="Notes"><textarea value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} rows={2} maxLength={1000} className={`${inp} h-auto py-2.5`} /></Field>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={d.active} onChange={(e) => setD({ ...d, active: e.target.checked })} /> In use
              </label>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setD(null)} className={btnGhost}>Cancel</button>
              <button type="submit" disabled={save.isPending} className={btnPrimary}>{save.isPending ? "Saving…" : "Save"}</button>
            </div>
          </form>
        </div>
      )}
      {del && (
        <ConfirmModal
          title="Delete pay scale"
          message={<>Delete <strong>{del.name}</strong>? This cannot be undone.</>}
          confirmLabel="Delete"
          tone="danger"
          busy={remove.isPending}
          onClose={() => setDel(null)}
          onConfirm={() => remove.mutate(del)}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
