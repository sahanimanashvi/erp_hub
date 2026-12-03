"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type BudgetReport } from "@skolar/api";
import { ChevronDown, ChevronRight, FileSpreadsheet, Lock, Plus, Trash2, Unlock, X } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { btnGhost, btnPrimary, downloadCsv, errText, Failed, Field, fyStart, Heading, inp, Loading, money, Panel, Select } from "@principal/lib/ledger-ui";

/**
 * Budget: the year's plan for each income and expense head, month by month, beside what the ledger shows was
 * actually received and spent. The accountant drafts it (or starts from last year), the principal approves it, and it
 * then stays fixed until reopened with a reason.
 */

const fyLabel = (iso: string) => `${iso.slice(0, 4)}-${String(Number(iso.slice(0, 4)) + 1).slice(2)}`;
const shift = (iso: string, years: number) => `${Number(iso.slice(0, 4)) + years}-04-01`;
const tone = (v: number) => (v > 0 ? "text-emerald-700" : v < 0 ? "text-rose-600" : "text-slate-500");
const whole = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;
const signed = (v: number) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${money(Math.abs(v))}`;

export default function BudgetPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [fy, setFy] = useState(fyStart());
  const [tab, setTab] = useState<"report" | "plan">("report");
  const q = useQuery({ queryKey: ["budget", fy], queryFn: () => api.budgetReport(fy) });
  const d = q.data;
  const years = [shift(fyStart(), -2), shift(fyStart(), -1), fyStart(), shift(fyStart(), 1)];
  const refresh = (m: string) => { qc.invalidateQueries({ queryKey: ["budget"] }); notify(m); };

  return (
    <div className="w-full space-y-5">
      <Heading
        title="Budget"
        action={
          <div className="flex items-center gap-2">
            <Select value={fy} onChange={setFy} className="w-36">
              {years.map((y) => <option key={y} value={y}>{fyLabel(y)}</option>)}
            </Select>
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        {([["report", "Budget vs actual"], ["plan", "Plan"]] as const).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)} className={`h-10 rounded-xl border px-4 text-sm font-medium ${tab === k ? "border-brand-500 bg-brand-50/50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}>{l}</button>
        ))}
        {d?.budget && (
          <span className={`ml-2 inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold ${d.budget.status === "approved" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
            {d.budget.status === "approved" ? <Lock className="h-3.5 w-3.5" /> : null}
            {d.budget.status === "approved" ? `Approved ${d.budget.approved_at ? new Date(d.budget.approved_at).toLocaleDateString("en-IN") : ""}` : "Draft"}
          </span>
        )}
      </div>
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (tab === "report" ? <Report d={d} onPlan={() => setTab("plan")} /> : <Plan d={d} onSaved={refresh} notify={notify} />)}
      <Toast message={toast} />
    </div>
  );
}

function Report({ d, onPlan }: { d: BudgetReport; onPlan: () => void }) {
  const [open, setOpen] = useState<string | null>(null);
  if (!d.budget) {
    return (
      <Panel>
        <p className="py-6 text-center text-sm text-slate-500">
          No budget for {d.fy_label} yet. <button type="button" onClick={onPlan} className="font-semibold text-brand-700 hover:underline">Draw it up</button>, from scratch or from last year.
        </p>
        {d.unbudgeted.length > 0 && <Unbudgeted d={d} />}
      </Panel>
    );
  }
  const ytd = d.elapsed > 0 && d.elapsed < 12;
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[
          ["Income", d.income, true],
          ["Expenditure", d.expense, false],
        ].map(([k, t, isInc]) => {
          const x = t as BudgetReport["income"];
          const v = isInc ? x.ytd_actual - x.ytd_budget : x.ytd_budget - x.ytd_actual;
          return (
            <div key={k as string} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">{k as string} {ytd ? "to date" : "for the year"}</p>
              <p className="mt-1 text-xl font-bold text-ink-900">{money(ytd ? x.ytd_actual : x.actual)}</p>
              <p className="text-xs text-slate-500">of {money(ytd ? x.ytd_budget : x.budget)} planned · <span className={tone(ytd ? v : (isInc ? x.actual - x.budget : x.budget - x.actual))}>{signed(ytd ? v : (isInc ? x.actual - x.budget : x.budget - x.actual))}</span></p>
            </div>
          );
        })}
        <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
          <p className="text-xs font-medium text-slate-500">Surplus {ytd ? "to date" : "for the year"}</p>
          <p className={`mt-1 text-xl font-bold ${(ytd ? d.surplus.ytd_actual : d.surplus.actual) < 0 ? "text-rose-600" : "text-ink-900"}`}>{money(ytd ? d.surplus.ytd_actual : d.surplus.actual)}</p>
          <p className="text-xs text-slate-500">planned {money(ytd ? d.surplus.ytd_budget : d.surplus.budget)} · year {money(d.surplus.budget)}</p>
        </div>
        <Link href="/finance/capex" className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm hover:border-brand-300">
          <p className="text-xs font-medium text-slate-500">Capital expenditure</p>
          <p className="mt-1 text-xl font-bold text-ink-900">{money(d.capex.approved)}</p>
          <p className="text-xs text-slate-500">approved · {money(d.capex.spent)} spent · {money(d.capex.proposed)} awaiting</p>
        </Link>
      </div>
      <Panel
        title={`${d.fy_label}${ytd ? `, year to date through ${d.months[d.elapsed - 1]}` : ""}`}
        action={
          <button type="button" className={btnGhost} onClick={() => downloadCsv(`budget-${d.fy_label}`, ["Code", "Head", "Type", "Budget", "Actual", "Used %", "YTD budget", "YTD actual", "Variance", ...d.months.flatMap((m) => [`${m} budget`, `${m} actual`])],
            d.lines.map((l) => [l.code, l.name, l.acc_type, l.annual, l.actual, l.used_pct, l.ytd_budget, l.ytd_actual, l.variance, ...l.months.flatMap((m, i) => [m, l.actual_months[i]])]))}>
            <FileSpreadsheet className="h-4 w-4" /> Excel
          </button>
        }
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                <th className="rounded-l-xl px-3 py-3">Head</th>
                <th className="px-3 py-3 text-right">Budget</th>
                <th className="px-3 py-3 text-right">Actual</th>
                <th className="w-40 px-3 py-3">Used</th>
                <th className="px-3 py-3 text-right">To date: plan</th>
                <th className="px-3 py-3 text-right">To date: actual</th>
                <th className="rounded-r-xl px-3 py-3 text-right">Variance to date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {(["income", "expense"] as const).map((kind) => (
                <Fragment key={kind}>
                  <tr><td colSpan={7} className="px-3 pb-1 pt-4 text-xs font-bold uppercase tracking-wide text-slate-400">{kind === "income" ? "Income" : "Expenditure"}</td></tr>
                  {d.lines.filter((l) => l.acc_type === kind).map((l) => {
                    const over = kind === "expense" && (l.used_pct ?? 0) > 100;
                    return (
                      <Fragment key={l.account_id}>
                        <tr>
                          <td className="px-3 py-2.5">
                            <button type="button" onClick={() => setOpen(open === l.account_id ? null : l.account_id)} className="flex items-center gap-1.5 text-left font-medium text-ink-900">
                              {open === l.account_id ? <ChevronDown className="h-4 w-4 text-slate-400" /> : <ChevronRight className="h-4 w-4 text-slate-400" />}
                              {l.name}
                            </button>
                            <span className="ml-6 text-xs text-slate-400">{l.code}{l.note ? ` · ${l.note}` : ""}</span>
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{money(l.annual)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{money(l.actual)}</td>
                          <td className="px-3 py-2.5">
                            <div className="h-2 rounded-full bg-slate-100"><div className={`h-2 rounded-full ${over ? "bg-rose-500" : kind === "income" ? "bg-emerald-500" : "bg-brand-500"}`} style={{ width: `${Math.min(100, l.used_pct ?? 0)}%` }} /></div>
                            <span className={`text-[11px] ${over ? "font-semibold text-rose-600" : "text-slate-400"}`}>{l.used_pct ?? 0}%</span>
                          </td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{money(l.ytd_budget)}</td>
                          <td className="px-3 py-2.5 text-right tabular-nums">{money(l.ytd_actual)}</td>
                          <td className={`px-3 py-2.5 text-right font-semibold tabular-nums ${tone(l.ytd_variance)}`}>{signed(l.ytd_variance)}</td>
                        </tr>
                        {open === l.account_id && (
                          <tr className="bg-slate-50/60">
                            <td colSpan={7} className="px-3 py-3">
                              <div className="grid grid-cols-6 gap-2 text-xs sm:grid-cols-12">
                                {d.months.map((m, i) => (
                                  <div key={m} className={`rounded-lg bg-white p-2 ${i >= d.elapsed ? "opacity-60" : ""}`}>
                                    <p className="font-semibold text-slate-500">{m.slice(0, 3)}</p>
                                    <p className="tabular-nums text-ink-900">{whole(l.actual_months[i] ?? 0)}</p>
                                    <p className="tabular-nums text-slate-400">of {whole(l.months[i] ?? 0)}</p>
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-500">Variance is positive when income is ahead of plan or spending is below it. Actual figures come from the ledger, including fees, salaries and the Finance screens.</p>
      </Panel>
      {d.unbudgeted.length > 0 && <Panel><Unbudgeted d={d} /></Panel>}
    </>
  );
}

function Unbudgeted({ d }: { d: BudgetReport }) {
  return (
    <div>
      <h3 className="mb-2 text-sm font-bold text-ink-900">Not in the budget</h3>
      <ul className="divide-y divide-slate-50 text-sm">
        {d.unbudgeted.map((u) => (
          <li key={u.account_id} className="flex justify-between gap-3 py-2">
            <span>{u.name} <span className="text-xs text-slate-400">{u.code} · {u.acc_type}</span></span>
            <span className="font-semibold tabular-nums">{money(u.actual)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Row = { account_id: string; months: string[]; note: string };

function Plan({ d, onSaved, notify }: { d: BudgetReport; onSaved: (m: string) => void; notify: (m: string) => void }) {
  const locked = d.budget?.status === "approved";
  const [rows, setRows] = useState<Row[]>([]);
  const [notes, setNotes] = useState("");
  const [adding, setAdding] = useState("");
  const [basis, setBasis] = useState<"actuals" | "budget">("actuals");
  const [uplift, setUplift] = useState("10");
  const [reopening, setReopening] = useState(false);
  const [reason, setReason] = useState("");
  useEffect(() => {
    setRows(d.lines.map((l) => ({ account_id: l.account_id, months: l.months.map((m) => (m ? String(m) : "")), note: l.note ?? "" })));
    setNotes(d.budget?.notes ?? "");
  }, [d]);
  const byId = useMemo(() => new Map(d.accounts.map((a) => [a.account_id, a] as const)), [d.accounts]);
  const free = d.accounts.filter((a) => !rows.some((r) => r.account_id === a.account_id));
  const sum = (r: Row) => r.months.reduce((t, m) => t + (Number(m) || 0), 0);
  const setMonth = (i: number, j: number, v: string) => setRows(rows.map((r, k) => (k === i ? { ...r, months: r.months.map((m, x) => (x === j ? v : m)) } : r)));
  const spread = (i: number, annual: string) => {
    const a = Math.max(0, Math.round(Number(annual) || 0));
    const each = Math.floor(a / 12);
    setRows(rows.map((r, k) => (k === i ? { ...r, months: Array.from({ length: 12 }, (_, x) => String(x === 11 ? a - each * 11 : each)) } : r)));
  };
  const totals = (kind: "income" | "expense") => rows.filter((r) => byId.get(r.account_id)?.acc_type === kind).reduce((t, r) => t + sum(r), 0);

  const suggest = useMutation({
    mutationFn: () => api.suggestBudget(d.fy_start, basis, Number(uplift) || 0),
    onSuccess: (s) => {
      if (!s.length) return notify(`Nothing to start from in ${fyLabel(shift(d.fy_start, -1))}`);
      setRows(s.filter((x) => byId.has(x.account_id)).map((x) => ({ account_id: x.account_id, months: x.months.map((m) => (m ? String(m) : "")), note: "" })));
      notify(`${s.length} heads filled in from last year; check them and save`);
    },
    onError: (e) => notify(errText(e, "Could not start from last year")),
  });
  const save = useMutation({
    mutationFn: () => api.saveBudget({ fy_start: d.fy_start, notes: notes.trim() || null, lines: rows.map((r) => ({ account_id: r.account_id, months: r.months.map((m) => Number(m) || 0), note: r.note.trim() || null })) }),
    onSuccess: (r) => onSaved(`Budget saved as a draft (${r.lines} heads)`),
    onError: (e) => notify(errText(e, "Could not save the budget")),
  });
  const approve = useMutation({ mutationFn: () => api.approveBudget(d.budget!.id), onSuccess: () => onSaved("Budget approved"), onError: (e) => notify(errText(e, "Could not approve")) });
  const reopen = useMutation({ mutationFn: () => api.reopenBudget(d.budget!.id, reason.trim()), onSuccess: () => { setReopening(false); onSaved("Budget reopened as a draft"); }, onError: (e) => notify(errText(e, "Could not reopen")) });
  const dirty = JSON.stringify(rows.map((r) => [r.account_id, r.months.map((m) => Number(m) || 0), r.note])) !== JSON.stringify(d.lines.map((l) => [l.account_id, l.months, l.note ?? ""])) || notes !== (d.budget?.notes ?? "");

  return (
    <>
      {!locked && (
        <Panel title="Start from last year">
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Using">
              <select value={basis} onChange={(e) => setBasis(e.target.value as "actuals" | "budget")} className={`${inp} w-60`}>
                <option value="actuals">{fyLabel(shift(d.fy_start, -1))} actual figures</option>
                <option value="budget">{fyLabel(shift(d.fy_start, -1))} budget</option>
              </select>
            </Field>
            <Field label="Increase (%)"><input type="number" min={-50} max={100} value={uplift} onChange={(e) => setUplift(e.target.value)} className={`${inp} w-28`} /></Field>
            <button type="button" disabled={suggest.isPending} onClick={() => suggest.mutate()} className={btnGhost}>Fill in</button>
            <p className="pb-3 text-xs text-slate-500">Replaces the lines below; nothing is saved until you save.</p>
          </div>
        </Panel>
      )}
      <Panel
        title={`${d.fy_label} plan · income ${money(totals("income"))} · expenditure ${money(totals("expense"))} · surplus ${money(totals("income") - totals("expense"))}`}
        action={
          locked ? (
            <button type="button" onClick={() => setReopening(true)} className={btnGhost}><Unlock className="h-4 w-4" /> Reopen</button>
          ) : (
            <div className="flex gap-2">
              <button type="button" disabled={save.isPending || !dirty} onClick={() => save.mutate()} className={btnGhost}>Save draft</button>
              <button type="button" disabled={approve.isPending || dirty || !d.budget || !d.lines.length} title={dirty ? "Save first" : undefined} onClick={() => approve.mutate()} className={btnPrimary}><Lock className="h-4 w-4" /> Approve</button>
            </div>
          )
        }
      >
        {locked && <p className="mb-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">Approved, so it can't be changed. The principal can reopen it with a reason.</p>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1400px] text-sm">
            <thead>
              <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                <th className="sticky left-0 rounded-l-xl bg-slate-50 px-3 py-3">Head</th>
                <th className="px-2 py-3 text-right">Year</th>
                {d.months.map((m) => <th key={m} className="px-1 py-3 text-right">{m.slice(0, 3)}</th>)}
                <th className="rounded-r-xl px-2 py-3" />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r, i) => {
                const a = byId.get(r.account_id);
                return (
                  <tr key={r.account_id}>
                    <td className="sticky left-0 bg-white px-3 py-2">
                      <span className="font-medium text-ink-900">{a?.name ?? "—"}</span>
                      <span className="block text-xs text-slate-400">{a?.code} · {a?.acc_type === "income" ? "income" : "expense"}</span>
                    </td>
                    <td className="px-2 py-2">
                      <input type="number" min={0} disabled={locked} value={sum(r) || ""} onChange={(e) => spread(i, e.target.value)} aria-label={`${a?.name} for the year`} title="Typing a yearly amount spreads it evenly over the months" className="h-9 w-28 rounded-lg border border-slate-200 px-2 text-right font-semibold tabular-nums disabled:bg-slate-50" />
                    </td>
                    {r.months.map((m, j) => (
                      <td key={j} className="px-1 py-2">
                        <input type="number" min={0} disabled={locked} value={m} onChange={(e) => setMonth(i, j, e.target.value)} aria-label={`${a?.name} ${d.months[j]}`} className="h-9 w-20 rounded-lg border border-slate-200 px-1.5 text-right tabular-nums disabled:bg-slate-50" />
                      </td>
                    ))}
                    <td className="px-2 py-2">
                      {!locked && <button type="button" onClick={() => setRows(rows.filter((_, k) => k !== i))} aria-label={`Remove ${a?.name}`} className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!locked && (
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <select value={adding} onChange={(e) => setAdding(e.target.value)} className={`${inp} w-72`} aria-label="Head to add">
              <option value="">Add a head…</option>
              {free.map((a) => <option key={a.account_id} value={a.account_id}>{a.code} {a.name} ({a.acc_type})</option>)}
            </select>
            <button type="button" disabled={!adding} onClick={() => { setRows([...rows, { account_id: adding, months: Array(12).fill(""), note: "" }]); setAdding(""); }} className={btnGhost}><Plus className="h-4 w-4" /> Add</button>
          </div>
        )}
        <div className="mt-4">
          <Field label="Notes">
            <textarea value={notes} disabled={locked} onChange={(e) => setNotes(e.target.value)} rows={2} maxLength={2000} className={inp} placeholder="Assumptions, e.g. 8% fee rise, two new teachers from June" />
          </Field>
        </div>
      </Panel>
      {reopening && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label="Reopen budget">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-start justify-between">
              <h2 className="text-lg font-bold text-ink-900">Reopen the {d.fy_label} budget</h2>
              <button type="button" onClick={() => setReopening(false)} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
            </div>
            <div className="mt-4"><Field label="Why"><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Fee revision approved in September" className={inp} /></Field></div>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setReopening(false)} className={btnGhost}>Cancel</button>
              <button type="button" disabled={reason.trim().length < 3 || reopen.isPending} onClick={() => reopen.mutate()} className={btnPrimary}>Reopen</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
