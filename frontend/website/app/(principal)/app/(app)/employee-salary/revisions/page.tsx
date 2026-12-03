"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type SalaryComponents, type SalaryRevision, type StaffRecord } from "@skolar/api";
import { AlertTriangle, CheckCircle2, Info, Undo2 } from "lucide-react";
import Link from "@principal/link";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { btnGhost, btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel, Select } from "@principal/lib/ledger-ui";

/**
 * Salary Revisions & Increments. Revise one employee's pay from a date (an increment, a promotion, a revision, or
 * placing them on a pay scale), with a preview of the arrears when the date reaches back into months already paid;
 * the next payroll run pays them. Or run the annual increment for everyone on a scale whose month it is. Every
 * change is kept, with the order it was made under.
 */

const KINDS: Array<[string, string]> = [["increment", "Increment"], ["promotion", "Promotion"], ["revision", "Revision"], ["scale", "Place on a pay scale"]];
// "structure": a pay change made on Assign Salary Structure, kept here too (Principal TEST 3 BUG-100).
const KIND_LABEL = { ...Object.fromEntries(KINDS), structure: "Salary structure" } as Record<string, string>;
const FIELDS: Array<[keyof SalaryComponents, string]> = [["basic", "Basic"], ["da", "DA"], ["hra", "HRA"], ["otherAllowances", "Other allowances"], ["deductions", "Other deductions"]];
const n = (v: unknown) => Number(v) || 0;
const gross = (c: Partial<SalaryComponents>) => n(c.basic) + n(c.da) + n(c.hra) + n(c.otherAllowances);
const today = () => new Date().toISOString().slice(0, 10);
const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-IN", { month: "short", year: "numeric" });

/** The employee has a salary structure (Assign Salary Structure wrote its heads). */
function hasComponents(s?: StaffRecord): boolean {
  const c = ((s?.profile ?? {}) as { payroll?: { components?: Record<string, unknown> } }).payroll?.components;
  return !!c && Object.keys(c).length > 0;
}

/** The last day of this month: a revision cannot start after it (see `futureMonth`). */
const monthEnd = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + 1, 0).toLocaleDateString("en-CA"); };

/**
 * Payslips still pending from the revision's date on carry the old pay. The
 * server regenerates them at the new pay as part of saving the revision, in the
 * same transaction (Principal TEST 3 BUG-100; this page used to do it after
 * saving, a call a month), and leaves them out of the arrears so their
 * difference is not paid twice (sheet round 9, BUG-100). Paid months get arrears.
 */
const monthsText = (months: string[] | undefined) => (months ?? []).map(monthName).join(", ");

/** Assign Salary Structure, opened on this employee. */
const assignHref = (staffId?: string) => `/employee-salary/assign-structure${staffId ? `?staff=${encodeURIComponent(staffId)}` : ""}`;

function currentOf(s?: StaffRecord): SalaryComponents {
  const p = ((s?.profile ?? {}) as { payroll?: { components?: Record<string, unknown>; basicSalary?: unknown } }).payroll ?? {};
  const c = p.components ?? {};
  return { basic: n(c.basic) || n(p.basicSalary), da: n(c.da), hra: n(c.hra), otherAllowances: n(c.otherAllowances), deductions: n(c.deductions) };
}

export default function SalaryRevisionsPage() {
  const [tab, setTab] = useState<"revise" | "increment" | "history">("revise");
  return (
    <div className="w-full space-y-5">
      <Heading title="Salary Revisions & Increments" />
      <div className="flex gap-2">
        {([["revise", "Revise a salary"], ["increment", "Annual increment"], ["history", "History"]] as const).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className={`h-10 rounded-xl border px-4 text-sm font-medium ${tab === k ? "border-brand-500 bg-brand-50/50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}>
            {l}
          </button>
        ))}
      </div>
      {tab === "revise" ? <Revise /> : tab === "increment" ? <Increment /> : <History />}
    </div>
  );
}

function Revise() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const scalesQ = useQuery({ queryKey: ["pay-scales"], queryFn: () => api.payScales() });
  const people = useMemo(() => (staffQ.data?.items ?? []).filter((s) => s.status === "active"), [staffQ.data]);
  const [sid, setSid] = useState("");
  const person = people.find((p) => p.id === sid);
  const cur = currentOf(person);
  const [kind, setKind] = useState("increment");
  const [from, setFrom] = useState(today());
  const [scale, setScale] = useState("");
  const [comp, setComp] = useState<Partial<Record<keyof SalaryComponents, string>>>({});
  const [reason, setReason] = useState("");
  const [order, setOrder] = useState("");
  const val = (k: keyof SalaryComponents) => comp[k] ?? String(cur[k] ?? 0);
  const next: SalaryComponents = { basic: n(val("basic")), da: n(val("da")), hra: n(val("hra")), otherAllowances: n(val("otherAllowances")), deductions: n(val("deductions")) };
  const body = { staff_id: sid, kind, effective_from: from, components: next, pay_scale_id: scale || null, reason: reason || undefined, order_no: order || undefined };
  // What blocks saving, said before the click (sheet round 9, BUG-100).
  const noStructure = !!person && !hasComponents(person);
  const futureDate = !!from && from > monthEnd();
  const blocked = noStructure || futureDate;
  const preview = useMutation({ mutationFn: () => api.previewRevision(body) });
  const apply = useMutation({
    mutationFn: () => api.createRevision(body),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["staff"] });
      qc.invalidateQueries({ queryKey: ["salary-revisions"] });
      qc.invalidateQueries({ queryKey: ["pay-scales"] });
      qc.invalidateQueries({ queryKey: ["payslips"] });
      const parts = [!r.arrears_total ? "Saved. It applies from the next salary run."
        : r.arrears_paid_in ? `Saved. ${money(r.arrears_total)} arrears added to the ${monthName(r.arrears_paid_in)} payslip.`
          : `Saved. ${money(r.arrears_total)} arrears will be paid in the next salary run.`];
      const regen = r.regenerated ?? [];
      if (regen.length) parts.push(`Pending payslip${regen.length === 1 ? "" : "s"} for ${monthsText(regen)} updated to the new pay.`);
      notify(parts.join(" "));
      setComp({});
      preview.reset();
      setReason("");
      setOrder("");
    },
    onError: (e) => notify(errText(e, "Could not save")),
  });
  const chosenScale = (scalesQ.data ?? []).find((s) => s.id === scale);

  return (
    <>
      <Panel title="Revise a salary">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Employee">
            <Select value={sid} onChange={(v) => { setSid(v); setComp({}); preview.reset(); }}>
              <option value="">Choose…</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.first_name} {p.last_name ?? ""} · {p.employee_no}{hasComponents(p) ? "" : " · no salary structure"}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="What it is">
            <Select value={kind} onChange={setKind}>
              {KINDS.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Effective from">
            <input type="date" value={from} max={monthEnd()} onChange={(e) => { setFrom(e.target.value); preview.reset(); }} className={inp} />
          </Field>
          <Field label="Pay scale">
            <Select value={scale} onChange={setScale}>
              <option value="">{kind === "scale" ? "Choose a scale…" : "No change"}</option>
              {(scalesQ.data ?? []).filter((s) => s.active).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({money(s.basic_min)}{s.basic_max !== null ? ` to ${money(s.basic_max)}` : "+"})
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {person && (
          <>
            <div className="mt-5 overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="text-left text-xs font-semibold text-slate-500">
                    <th className="py-2" />
                    {FIELDS.map(([k, l]) => (
                      <th key={k} className="py-2 pr-2 text-right">
                        {l}
                      </th>
                    ))}
                    <th className="py-2 text-right">Gross</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="text-slate-500">
                    <td className="py-2 pr-3 text-xs font-semibold">Now</td>
                    {FIELDS.map(([k]) => (
                      <td key={k} className="py-2 pr-2 text-right tabular-nums">
                        {money(n(cur[k]))}
                      </td>
                    ))}
                    <td className="py-2 text-right font-semibold tabular-nums">{money(gross(cur))}</td>
                  </tr>
                  <tr>
                    <td className="py-2 pr-3 text-xs font-semibold text-ink-900">New</td>
                    {FIELDS.map(([k, l]) => (
                      <td key={k} className="py-1 pr-2">
                        <input type="number" min={0} aria-label={`New ${l}`} value={val(k)} onChange={(e) => { setComp({ ...comp, [k]: e.target.value }); preview.reset(); }} className={`${inp} h-9 text-right`} />
                      </td>
                    ))}
                    <td className="py-2 text-right font-bold tabular-nums text-ink-900">{money(gross(next))}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            {noStructure && (
              <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="alert">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  {person?.first_name} has no salary structure, so payroll pays them a basic with flat allowances and deductions, not the heads above.
                  {" "}Assign a structure first, then revise it here.{" "}
                  <Link href={assignHref(person?.id)} className="font-semibold underline" data-assign-structure-link>Assign Salary Structure for {person?.first_name}</Link>
                </span>
              </p>
            )}
            {futureDate && (
              <p className="mt-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800" role="alert">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>A revision changes the pay for every salary generated once it is saved, so it cannot start in a later month yet. Save it in the month it starts.</span>
              </p>
            )}
            {chosenScale && (n(val("basic")) < chosenScale.basic_min || (chosenScale.basic_max !== null && n(val("basic")) > chosenScale.basic_max)) && (
              <p className="mt-2 text-sm text-amber-700">Basic is outside {chosenScale.name}.</p>
            )}
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Field label="Order no."><input value={order} onChange={(e) => setOrder(e.target.value)} maxLength={60} placeholder="e.g. HR/2026/41" className={inp} /></Field>
              <Field label="Reason"><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} className={inp} /></Field>
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" disabled={preview.isPending || blocked} onClick={() => preview.mutate()} className={btnGhost}>
                {preview.isPending ? "Working out…" : "Preview arrears"}
              </button>
              <button type="button" disabled={apply.isPending || blocked || (kind === "scale" && !scale)} onClick={() => apply.mutate()} className={btnPrimary}>
                {apply.isPending ? "Saving…" : "Save revision"}
              </button>
            </div>
            {preview.isError && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{errText(preview.error, "Could not work it out")}</p>}
            {preview.data && (
              <div className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-700">
                <p className="font-semibold text-ink-900">
                  Gross {money(preview.data.old_gross)} to {money(preview.data.new_gross)} a month from {fmtDay(from)}.
                </p>
                {preview.data.arrears.length ? (
                  <>
                    <p className="mt-1">Arrears for months already on a payslip, paid in the next salary run:</p>
                    <ul className="mt-1 space-y-0.5">
                      {preview.data.arrears.map((a) => (
                        <li key={a.month}>
                          {monthName(a.month)}: {money(a.amount)}
                          {a.share < 1 && <span className="text-slate-400"> (for {Math.round(a.share * 100)}% of the month)</span>}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1 font-semibold">Total arrears {money(preview.data.arrears_total)}</p>
                  </>
                ) : (
                  <p className="mt-1">No months already paid from that date, so there are no arrears.</p>
                )}
                {(preview.data.pending_months ?? []).length > 0 && (
                  <p className="mt-1 text-slate-600">
                    Not paid yet, so updated to the new pay when you save: {(preview.data.pending_months ?? []).map(monthName).join(", ")}.
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </Panel>
      <Toast message={toast} />
    </>
  );
}

function Increment() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const q = useQuery({ queryKey: ["increments-due", month], queryFn: () => api.incrementsDue(month) });
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [scaleAllowances, setScaleAllowances] = useState(true);
  const [order, setOrder] = useState("");
  const eligible = (q.data ?? []).filter((x) => !x.done && !x.at_max);
  const sel = picked ?? new Set(eligible.map((x) => x.staff_id));
  const scalesQ = useQuery({ queryKey: ["pay-scales"], queryFn: () => api.payScales() });
  const apply = useMutation({
    mutationFn: () => api.applyIncrements({ month, staff_ids: [...sel], scale_allowances: scaleAllowances, order_no: order || undefined }),
    onSuccess: (r) => {
      // Pending payslips were regenerated by the server with each increment.
      const updated = r.applied.reduce((t, a) => t + (a.regenerated ?? []).length, 0);
      const noStructure = r.skipped.filter((x) => x.why === "no salary structure").length;
      qc.invalidateQueries({ queryKey: ["increments-due"] });
      qc.invalidateQueries({ queryKey: ["staff"] });
      qc.invalidateQueries({ queryKey: ["salary-revisions"] });
      qc.invalidateQueries({ queryKey: ["payslips"] });
      setPicked(null);
      notify(`${r.applied.length} increment${r.applied.length === 1 ? "" : "s"} given${r.arrears_total ? `; ${money(r.arrears_total)} arrears in the next run` : ""}`
        + (updated ? `; ${updated} pending payslip${updated === 1 ? "" : "s"} updated` : "")
        + (noStructure ? `; ${noStructure} skipped with no salary structure (Assign Salary Structure first)` : ""));
    },
    onError: (e) => notify(errText(e, "Could not apply")),
  });
  return (
    <>
      <Panel title="Annual increment">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Month">
            <input type="month" value={month} onChange={(e) => { setMonth(e.target.value); setPicked(null); }} className={inp} />
          </Field>
          <Field label="Order no.">
            <input value={order} onChange={(e) => setOrder(e.target.value)} maxLength={60} className={inp} />
          </Field>
          <label className="flex items-center gap-2 pb-3 text-sm text-slate-700">
            <input type="checkbox" checked={scaleAllowances} onChange={(e) => setScaleAllowances(e.target.checked)} /> Raise DA and HRA in step with basic
          </label>
        </div>
        {q.isLoading ? (
          <Loading />
        ) : q.isError ? (
          <Failed error={q.error} />
        ) : (q.data ?? []).length === 0 ? (
          <NoIncrements month={month} scales={scalesQ.data} />
        ) : (
          <>
            <table className="mt-5 w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="w-10 rounded-l-xl px-3 py-3" />
                  <th className="px-3 py-3">Employee</th>
                  <th className="px-3 py-3">Scale</th>
                  <th className="px-3 py-3 text-right">Basic now</th>
                  <th className="rounded-r-xl px-3 py-3 text-right">After increment</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {q.data!.map((x) => {
                  const ok = !x.done && !x.at_max;
                  return (
                    <tr key={x.staff_id} className={ok ? "" : "text-slate-400"}>
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          disabled={!ok}
                          aria-label={`Give ${x.name} the increment`}
                          checked={ok && sel.has(x.staff_id)}
                          onChange={(e) => {
                            const s = new Set(sel);
                            if (e.target.checked) s.add(x.staff_id);
                            else s.delete(x.staff_id);
                            setPicked(s);
                          }}
                        />
                      </td>
                      <td className="px-3 py-2">
                        {x.name} <span className="text-xs text-slate-400">{x.employee_no}</span>
                      </td>
                      <td className="px-3 py-2">{x.scale}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{money(x.basic)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {x.done ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600"><CheckCircle2 className="h-3.5 w-3.5" /> Given</span>
                        ) : x.at_max ? (
                          "At the top of the scale"
                        ) : (
                          <span className="font-semibold text-ink-900">{money(x.new_basic)}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="mt-4 flex justify-end">
              {month > monthEnd().slice(0, 7) && <p className="mr-3 self-center text-sm text-amber-700">Give it in {monthName(month)}: an increment changes every salary generated once it is saved.</p>}
              <button type="button" disabled={apply.isPending || sel.size === 0 || month > monthEnd().slice(0, 7)} onClick={() => apply.mutate()} className={btnPrimary}>
                {apply.isPending ? "Applying…" : `Give ${sel.size} increment${sel.size === 1 ? "" : "s"}`}
              </button>
            </div>
          </>
        )}
      </Panel>
      <Toast message={toast} />
    </>
  );
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/**
 * Why the Annual increment list is empty, and where to go next, instead of a
 * dead end (Principal TEST 3 BUG-100): it lists only employees on a pay scale
 * whose increment month this is, and placing someone on a scale needs a salary
 * structure first.
 */
function NoIncrements({ month, scales }: { month: string; scales?: Array<{ name: string; active: boolean; increment_month: number; employees: number }> }) {
  const live = (scales ?? []).filter((s) => s.active);
  const m = Number(month.slice(5, 7));
  const thisMonth = live.filter((s) => s.increment_month === m);
  const why = live.length === 0
    ? <>There are no pay scales yet. Create one on <Link href="/employee-salary/pay-scales" className="font-semibold underline">Pay Scales</Link>, with its increment and the month it falls due.</>
    : thisMonth.length === 0
      ? <>No pay scale has its increment in {MONTHS[m - 1] ?? "this month"}: {live.map((s) => `${s.name} (${MONTHS[s.increment_month - 1]})`).join(", ")}. Pick that month above, or change it on <Link href="/employee-salary/pay-scales" className="font-semibold underline">Pay Scales</Link>.</>
      : <>No employee is on {thisMonth.map((s) => s.name).join(", ")} yet. Place them on it from &quot;Revise a salary&quot; (What it is: Place on a pay scale).</>;
  return (
    <div className="mt-5 space-y-2 rounded-xl border border-slate-100 bg-slate-50 px-4 py-3 text-sm text-slate-600" data-no-increments>
      <p className="flex gap-2"><Info className="mt-0.5 h-4 w-4 shrink-0" /><span>The annual increment lists employees on a pay scale whose increment falls in this month. {why}</span></p>
      <p className="pl-6">An employee needs a salary structure before they can be revised or placed on a scale: <Link href={assignHref()} className="font-semibold underline">Assign Salary Structure</Link>.</p>
    </div>
  );
}

function History() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useQuery({ queryKey: ["salary-revisions"], queryFn: () => api.salaryRevisions() });
  // Undo the employee's latest revision while nothing at its pay is paid
  // (Principal TEST 3 BUG-100); the server says which row can be.
  const [undoing, setUndoing] = useState<SalaryRevision | null>(null);
  const undo = useMutation({
    mutationFn: (id: string) => api.undoRevision(id),
    onSuccess: (r) => {
      setUndoing(null);
      qc.invalidateQueries({ queryKey: ["salary-revisions"] });
      qc.invalidateQueries({ queryKey: ["staff"] });
      qc.invalidateQueries({ queryKey: ["increments-due"] });
      qc.invalidateQueries({ queryKey: ["payslips"] });
      notify(`Undone: back to ${money(r.gross)} a month.${r.regenerated.length ? ` Pending payslip${r.regenerated.length === 1 ? "" : "s"} for ${monthsText(r.regenerated)} updated.` : ""}`);
    },
    onError: (e) => { setUndoing(null); notify(errText(e, "Could not undo")); },
  });
  return (
    <Panel title="Every change to pay">
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : (q.data ?? []).length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">No revisions yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                <th className="rounded-l-xl px-3 py-3">From</th>
                <th className="px-3 py-3">Employee</th>
                <th className="px-3 py-3">What</th>
                <th className="px-3 py-3 text-right">Gross</th>
                <th className="px-3 py-3 text-right">Arrears</th>
                <th className="px-3 py-3">Order</th>
                <th className="rounded-r-xl px-3 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {q.data!.map((r) => (
                <tr key={r.id} className={r.undone_at ? "text-slate-400" : ""} data-undone={r.undone_at ? "" : undefined}>
                  <td className="whitespace-nowrap px-3 py-2.5">{fmtDay(r.effective_from)}</td>
                  <td className="px-3 py-2.5">
                    <span className="font-medium text-ink-900">{r.name}</span> <span className="text-xs text-slate-400">{r.employee_no}</span>
                  </td>
                  <td className="px-3 py-2.5">
                    {KIND_LABEL[r.kind] ?? r.kind}
                    {r.scale && <span className="block text-xs text-slate-400">{r.scale}</span>}
                    {r.reason && <span className="block text-xs text-slate-400">{r.reason}</span>}
                    {r.undone_at && <span className="mt-0.5 inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-500">Undone {fmtDay(r.undone_at)}</span>}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">
                    {money(r.old_gross)} → <span className="font-semibold">{money(r.new_gross)}</span>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {r.arrears_total ? (
                      <>
                        {money(r.arrears_total)}
                        <span className="block text-xs text-slate-400">{r.undone_at ? "not owed (undone)" : r.arrears_paid_in ? `paid in ${monthName(r.arrears_paid_in)}` : "owed"}</span>
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-slate-600">{r.order_no ?? "—"}</td>
                  <td className="px-3 py-2.5 text-right">
                    {r.can_undo && (
                      <button type="button" onClick={() => setUndoing(r)} className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline" data-undo-revision>
                        <Undo2 className="h-3.5 w-3.5" /> Undo
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {undoing && (
        <ConfirmModal
          title="Undo this revision?"
          message={<>{undoing.name} goes back to {money(undoing.old_gross)} a month from {money(undoing.new_gross)}{undoing.arrears_total ? `, the ${money(undoing.arrears_total)} arrears are no longer owed` : ""}, and their pending payslips from {fmtDay(undoing.effective_from)} on are made again at that pay. The revision stays in this list, marked undone.</>}
          confirmLabel={undo.isPending ? "Undoing…" : "Undo revision"}
          busy={undo.isPending}
          onClose={() => setUndoing(null)}
          onConfirm={() => undo.mutate(undoing.id)}
        />
      )}
      <Toast message={toast} />
    </Panel>
  );
}
