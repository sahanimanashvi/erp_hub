"use client";

import { useEffect, useId, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type PayrollRules } from "@skolar/api";
import { Info, Plus, Trash2 } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { btnPrimary, errText, Field, Heading, inp, Loading, Panel, Select } from "@principal/lib/ledger-ui";

/**
 * Payroll Rules: what the payroll run applies on top of each employee's salary structure. Loss of pay for unpaid
 * days, Provident Fund, ESI, professional tax and income tax (TDS), each switched on by the school. With all of them
 * off the run calculates exactly as it always has.
 */

type Rules = Required<PayrollRules>;
const DEFAULTS: Rules = {
  days_basis: "calendar",
  lop: { enabled: false },
  pf: { enabled: false, employee_rate: 12, employer_rate: 12, eps_rate: 8.33, ceiling: 15000, cap_at_ceiling: true },
  esi: { enabled: false, employee_rate: 0.75, employer_rate: 3.25, gross_limit: 21000 },
  // No state until the school picks one: its slabs are the state's, not a default.
  pt: { enabled: false, state: "", slabs: [], february_amount: null },
  tds: { enabled: false, default_regime: "new" },
};

/** Monthly professional tax slabs, as most states publish them. Check against the current state notification. */
const PT_PRESETS: Record<string, { slabs: Rules["pt"]["slabs"]; february_amount: number | null }> = {
  Karnataka: { slabs: [{ from: 25000, to: null, amount: 200 }], february_amount: null },
  Maharashtra: { slabs: [{ from: 7501, to: 10000, amount: 175 }, { from: 10001, to: null, amount: 200 }], february_amount: 300 },
  "Telangana / Andhra Pradesh": { slabs: [{ from: 15001, to: 20000, amount: 150 }, { from: 20001, to: null, amount: 200 }], february_amount: null },
  Gujarat: { slabs: [{ from: 12000, to: null, amount: 200 }], february_amount: null },
  "West Bengal": { slabs: [{ from: 10001, to: 15000, amount: 110 }, { from: 15001, to: 25000, amount: 130 }, { from: 25001, to: 40000, amount: 150 }, { from: 40001, to: null, amount: 200 }], february_amount: null },
  "Madhya Pradesh": { slabs: [{ from: 18751, to: 25000, amount: 125 }, { from: 25001, to: 33333, amount: 167 }, { from: 33334, to: null, amount: 208 }], february_amount: 212 },
  Custom: { slabs: [], february_amount: null },
};

// Only the switch turns a rule on or off: the tile was a <label>, so a click
// anywhere on it (reading the hint, selecting text) flipped the rule
// (sheet round 9, BUG-83).
function Toggle({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <span id={`${id}-l`} className="block text-base font-bold text-ink-900">{label}</span>
        <span id={`${id}-h`} className="block text-sm text-slate-500">{hint}</span>
      </div>
      <button type="button" role="switch" aria-checked={on} aria-labelledby={`${id}-l`} aria-describedby={`${id}-h`} onClick={() => onChange(!on)} className={`relative mt-1 h-6 w-11 shrink-0 cursor-pointer rounded-full transition ${on ? "bg-brand-600" : "bg-slate-200"}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition ${on ? "left-[22px]" : "left-0.5"}`} />
      </button>
    </div>
  );
}

const num = (v: string) => (v === "" ? 0 : Number(v));

export default function PayrollRulesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useQuery({ queryKey: ["setting", "payroll_rules"], queryFn: () => api.getSetting("payroll_rules").catch(() => null) });
  const [r, setR] = useState<Rules>(DEFAULTS);
  // The school's own state (General Settings), offered first when PT is switched on.
  const generalQ = useQuery({ queryKey: ["setting", "general"], queryFn: () => api.getSetting<{ state?: string }>("general").catch(() => null) });
  const schoolState = (generalQ.data?.value?.state ?? "").trim();
  useEffect(() => {
    const v = (q.data?.value ?? {}) as PayrollRules;
    setR({
      days_basis: v.days_basis ?? DEFAULTS.days_basis,
      lop: { ...DEFAULTS.lop, ...v.lop }, pf: { ...DEFAULTS.pf, ...v.pf }, esi: { ...DEFAULTS.esi, ...v.esi },
      pt: { ...DEFAULTS.pt, ...v.pt }, tds: { ...DEFAULTS.tds, ...v.tds },
    });
  }, [q.data]);
  const save = useMutation({
    mutationFn: () => api.putSetting("payroll_rules", r),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["setting", "payroll_rules"] });
      notify("Payroll rules saved; they apply to salaries generated from now on");
    },
    onError: (e) => notify(errText(e, "Could not save")),
  });
  const set = <K extends keyof Rules>(k: K, v: Partial<Rules[K]>) => setR({ ...r, [k]: { ...(r[k] as object), ...v } } as Rules);
  // Loss of pay is no longer one of the rules offered (sheet round 9, BUG-82).
  // The payroll run still honours a school's saved "on", so while it is saved on
  // it stays here, to be seen and switched off, rather than applying unseen.
  const lopSavedOn = !!((q.data?.value ?? {}) as PayrollRules).lop?.enabled;

  if (q.isLoading) return <Loading />;
  return (
    <div className="w-full space-y-5">
      <Heading
        title="Payroll Rules"
        action={
          <button type="button" disabled={save.isPending} onClick={() => save.mutate()} className={btnPrimary}>
            {save.isPending ? "Saving…" : "Save rules"}
          </button>
        }
      />
      <p className="text-sm text-slate-500">What each month&apos;s salary run applies on top of the salary structure.</p>
      <p className="flex gap-2 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
        With everything off, salaries are calculated as before. Each employee&apos;s UAN, ESIC number, PAN, tax regime and bank account go in HR &gt; Employee Payroll
        Details, where any of these can also be switched off for one person.
      </p>

      {lopSavedOn && (
      <Panel>
        <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Loss of pay is no longer offered as a payroll rule. It is still on for your school from before: switch it off and save to stop it.</p>
        <Toggle on={r.lop.enabled} onChange={(v) => set("lop", { enabled: v })} label="Loss of pay" hint="Pay each earning for the days worked: absences not covered by approved paid leave, and approved unpaid leave, are not paid. From Employee Attendance and the biometric devices that feed it." />
        <div className="mt-4 max-w-xs">
          <Field label="A month's days are">
            <Select value={r.days_basis} onChange={(v) => setR({ ...r, days_basis: v as Rules["days_basis"] })}>
              <option value="calendar">The calendar days in the month</option>
              <option value="fixed30">Always 30</option>
            </Select>
          </Field>
        </div>
      </Panel>
      )}

      <Panel>
        <Toggle on={r.pf.enabled} onChange={(v) => set("pf", { enabled: v })} label="Provident Fund (EPF)" hint="On PF wages (basic + DA). The employer's share is split into pension (EPS) and EPF, as the ECR return needs." />
        {r.pf.enabled && (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label="Employee %"><input type="number" step="0.01" value={r.pf.employee_rate} onChange={(e) => set("pf", { employee_rate: num(e.target.value) })} className={inp} /></Field>
            <Field label="Employer %"><input type="number" step="0.01" value={r.pf.employer_rate} onChange={(e) => set("pf", { employer_rate: num(e.target.value) })} className={inp} /></Field>
            <Field label="Of which pension (EPS) %"><input type="number" step="0.01" value={r.pf.eps_rate} onChange={(e) => set("pf", { eps_rate: num(e.target.value) })} className={inp} /></Field>
            <Field label="Wage ceiling (₹)"><input type="number" value={r.pf.ceiling} onChange={(e) => set("pf", { ceiling: num(e.target.value) })} className={inp} /></Field>
            <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2">
              <input type="checkbox" checked={r.pf.cap_at_ceiling} onChange={(e) => set("pf", { cap_at_ceiling: e.target.checked })} /> Contribute on wages up to the ceiling only
            </label>
          </div>
        )}
      </Panel>

      <Panel>
        <Toggle on={r.esi.enabled} onChange={(v) => set("esi", { enabled: v })} label="ESI" hint="For employees whose monthly gross is within the limit; each share rounded up to the next rupee." />
        {r.esi.enabled && (
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <Field label="Employee %"><input type="number" step="0.01" value={r.esi.employee_rate} onChange={(e) => set("esi", { employee_rate: num(e.target.value) })} className={inp} /></Field>
            <Field label="Employer %"><input type="number" step="0.01" value={r.esi.employer_rate} onChange={(e) => set("esi", { employer_rate: num(e.target.value) })} className={inp} /></Field>
            <Field label="Gross limit (₹ a month)"><input type="number" value={r.esi.gross_limit} onChange={(e) => set("esi", { gross_limit: num(e.target.value) })} className={inp} /></Field>
          </div>
        )}
      </Panel>

      <Panel>
        <Toggle
          on={r.pt.enabled}
          onChange={(v) => {
            const preset = v && !r.pt.state && schoolState in PT_PRESETS && schoolState !== "Custom" ? schoolState : null;
            setR({ ...r, pt: { ...r.pt, enabled: v, ...(preset ? { state: preset, ...PT_PRESETS[preset] } : {}) } });
          }}
          label="Professional tax"
          hint="The state's monthly slab on gross salary."
        />
        {r.pt.enabled && (
          <div className="mt-4 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="State" hint="Fills in the published slabs; check them against your state's current notification.">
                <Select
                  value={!r.pt.state ? "" : r.pt.state in PT_PRESETS ? r.pt.state : "Custom"}
                  onChange={(v) => setR({ ...r, pt: { ...r.pt, state: v, ...(v && v !== "Custom" ? PT_PRESETS[v] : {}) } })}
                >
                  <option value="" disabled>Select the state…</option>
                  {Object.keys(PT_PRESETS).map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="February amount (₹)" hint="Where the state charges more in February; blank otherwise.">
                <input type="number" value={r.pt.february_amount ?? ""} onChange={(e) => set("pt", { february_amount: e.target.value === "" ? null : Number(e.target.value) })} className={inp} />
              </Field>
            </div>
            <table className="w-full max-w-xl text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold text-slate-500">
                  <th className="py-1.5">Gross from (₹)</th>
                  <th className="py-1.5">To (₹, blank for no limit)</th>
                  <th className="py-1.5">Tax a month (₹)</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {r.pt.slabs.map((sl, i) => (
                  <tr key={i}>
                    {(["from", "to", "amount"] as const).map((k) => (
                      <td key={k} className="py-1 pr-2">
                        <input
                          type="number"
                          value={sl[k] ?? ""}
                          onChange={(e) => set("pt", { state: "Custom", slabs: r.pt.slabs.map((x, j) => (j === i ? { ...x, [k]: k === "to" && e.target.value === "" ? null : num(e.target.value) } : x)) })}
                          className={`${inp} h-9`}
                        />
                      </td>
                    ))}
                    <td>
                      <button type="button" aria-label="Remove slab" onClick={() => set("pt", { state: "Custom", slabs: r.pt.slabs.filter((_, j) => j !== i) })} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button type="button" onClick={() => set("pt", { state: "Custom", slabs: [...r.pt.slabs, { from: 0, to: null, amount: 0 }] })} className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700">
              <Plus className="h-4 w-4" /> Add slab
            </button>
          </div>
        )}
      </Panel>

      <Panel>
        <Toggle
          on={r.tds.enabled}
          onChange={(v) => set("tds", { enabled: v })}
          label="Income tax (TDS)"
          hint="Each month: the year's tax projected from that month's full salary, divided by twelve. New regime: ₹75,000 standard deduction, nothing up to ₹12 lakh taxable. Old regime: ₹50,000 standard deduction and the employee's declared 80C (with PF) and other deductions."
        />
        {r.tds.enabled && (
          <div className="mt-4 max-w-xs">
            <Field label="Regime unless the employee chose">
              <Select value={r.tds.default_regime} onChange={(v) => set("tds", { default_regime: v as "new" | "old" })}>
                <option value="new">New regime</option>
                <option value="old">Old regime</option>
              </Select>
            </Field>
          </div>
        )}
      </Panel>
      <Toast message={toast} />
    </div>
  );
}
