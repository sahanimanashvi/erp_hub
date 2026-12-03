"use client";

import Link from "@principal/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type PayrollRules } from "@skolar/api";
import { ChevronDown, Pencil, Trash2 } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { activeStatutory, computeStructure, coveredBy, inr, isDeduction, STATUTORY_LABELS, type HeadAmount, type StructureData } from "@principal/lib/salary-structure";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type HeadData = { name: string; type: string; code: string; date: string; enabled: boolean };

function todayLabel() {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, "0")} ${d.toLocaleString("en-US", { month: "short" })}, ${d.getFullYear()}`;
}

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}
function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-md border transition ${checked ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300 bg-white"}`}>
        {checked && <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor"><path d="M8 13.5l-3.5-3.5 1.4-1.4L8 10.7l6.1-6.1 1.4 1.4z" /></svg>}
      </span>
      <input type="checkbox" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

export default function SalaryStructurePage() {
  const [toast, notify] = useToast();
  // Persisted per school — Submit used to push into local state only.
  const store = useModuleRecords<StructureData>("hr-salary-structure");
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data })),
    [store.rows],
  );

  // The heads this school actually created, not a frozen sample list: a head
  // added on Manage Salary Head has to be combinable here.
  const headStore = useModuleRecords<HeadData>("hr-salary-head");
  const headOptions = useMemo(() => {
    const own = headStore.rows
      .map((r) => r.data)
      .filter((h) => h?.name && h.enabled !== false)
      .map((h) => `${h.name} [${h.code}] (${h.type})`);
    return own;
  }, [headStore.rows]);

  // Payroll Rules: a statutory head they calculate is not offered (sheet round 9, BUG-84).
  const rulesQ = useQuery({ queryKey: ["setting", "payroll_rules"], queryFn: () => api.getSetting("payroll_rules").catch(() => null) });
  const active = useMemo(() => activeStatutory((rulesQ.data?.value ?? null) as PayrollRules | null), [rulesQ.data]);

  // The template being edited, or null when adding (sheet round 9, BUG-81).
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [heads, setHeads] = useState<string[]>([]);
  const [amounts, setAmounts] = useState<Record<string, HeadAmount>>({});
  const [enabled, setEnabled] = useState(true);
  const [headsOpen, setHeadsOpen] = useState(false);
  // The heads list closes once a head is picked, and on a click elsewhere
  // (sheet round 9, BUG-80); reopen it to pick the next.
  const headsRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!headsOpen) return;
    const onDown = (e: MouseEvent) => { if (headsRef.current && !headsRef.current.contains(e.target as Node)) setHeadsOpen(false); };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setHeadsOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [headsOpen]);
  // A head on the template being edited stays listed (to untick) even if it was since disabled.
  const listedHeads = useMemo(() => [...headOptions, ...heads.filter((h) => !headOptions.includes(h))], [headOptions, heads]);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const toggleHead = (h: string) => {
    setHeads((p) => (p.includes(h) ? p.filter((x) => x !== h) : [...p, h]));
    setHeadsOpen(false);
  };
  function resetForm() {
    setEditId(null); setName(""); setHeads([]); setAmounts({}); setEnabled(true); setHeadsOpen(false);
  }
  function startEdit(r: (typeof rows)[number]) {
    setEditId(r.id); setName(r.name); setHeads([...r.heads]); setAmounts({ ...(r.amounts ?? {}) }); setEnabled(r.enabled !== false); setHeadsOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  const setAmount = (h: string, patch: Partial<HeadAmount>) =>
    setAmounts((p) => ({ ...p, [h]: { mode: p[h]?.mode ?? "amount", value: p[h]?.value ?? 0, ...patch } }));

  const totals = useMemo(() => computeStructure(heads, amounts), [heads, amounts]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.date, r.heads.join(",")].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  async function submit() {
    if (!name.trim()) return notify("Structure template name is required");
    if (heads.length === 0) return notify("Select at least one salary head");
    if (rows.some((r) => r.id !== editId && r.name.trim().toLowerCase() === name.trim().toLowerCase())) {
      return notify(`A template called “${name.trim()}” already exists`);
    }
    const blank = heads.find((h) => !(Number(amounts[h]?.value) > 0));
    if (blank) return notify(`Enter an amount or percentage for ${blank}`);
    if (totals.net <= 0) return notify("Net pay works out to zero or less — check the deductions");
    const dup = heads.map((h) => coveredBy(h, active)).find(Boolean);
    if (dup) return notify(`${STATUTORY_LABELS[dup]} is calculated by Payroll Rules: remove its head from this template`);
    const data: Omit<StructureData, "date"> = {
      name: name.trim(),
      heads,
      amounts: Object.fromEntries(
        heads.map((h): [string, HeadAmount] => [h, amounts[h] ?? { mode: "amount", value: 0 }]),
      ),
      enabled,
    };
    try {
      if (editId) {
        // Keeps its create date; employees already assigned keep the figures copied onto them.
        const was = rows.find((r) => r.id === editId);
        await store.update({ id: editId, data: { ...data, date: was?.date ?? todayLabel() } });
        notify(`Salary structure updated — gross ${inr(totals.gross)}, net ${inr(totals.net)} ✓`);
      } else {
        await store.create({ ...data, date: todayLabel() });
        notify(`Salary structure saved — gross ${inr(totals.gross)}, net ${inr(totals.net)} ✓`);
      }
      resetForm();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const gone = pendingDelete;
    setPendingDelete(null);
    try {
      await store.remove(gone.id);
      if (gone.id === editId) resetForm();
      notify(`${gone.name} deleted ✓`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't delete");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Salary Structure Template"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">{editId ? "Edit Salary Structure Template" : "Add Salary Structure Template"}</h2>
        {editId && <p className="-mt-2 mb-4 text-sm text-slate-500">Employees already given this template keep their figures until it is assigned to them again.</p>}
        <div className="grid gap-4">
          <div><Lbl req>Structure Template Name</Lbl><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter Template Name" className={inp} /></div>
          <div>
            <Lbl req>Head Type(Earning/Deduction)</Lbl>
            <div className="relative" ref={headsRef}>
              <button type="button" onClick={() => setHeadsOpen((v) => !v)} className={`${inp} flex items-center justify-between text-left ${heads.length ? "" : "text-slate-400"}`}>
                <span className="truncate">{heads.length ? heads.join(", ") : "Select…"}</span>
                <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
              </button>
              {headsOpen && (
                <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-slate-200 bg-white p-2 shadow-lg">
                  {listedHeads.length === 0 && (
                    <p className="px-2 py-1.5 text-sm text-slate-500">
                      {headStore.isLoading ? "Loading…" : headStore.isError ? "Couldn't load the salary heads." : "No salary heads yet."}{" "}
                      {!headStore.isLoading && <Link href="/employee-salary/salary-head" className="font-semibold text-brand-700 hover:underline">Add them</Link>}
                    </p>
                  )}
                  {listedHeads.map((h) => {
                    const rule = coveredBy(h, active);
                    const off = !!rule && !heads.includes(h); // a ticked one can still be unticked
                    return (
                      <label key={h} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${off ? "cursor-not-allowed text-slate-400" : "cursor-pointer text-slate-700 hover:bg-slate-50"}`} title={rule ? `${STATUTORY_LABELS[rule]} is calculated by Payroll Rules` : undefined}>
                        <input type="checkbox" checked={heads.includes(h)} disabled={off} onChange={() => toggleHead(h)} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> {h}
                        {rule && <span className="ml-auto shrink-0 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">By Payroll Rules</span>}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Per-head amounts, and the arithmetic they produce. */}
        {heads.length > 0 && (
          <div className="mt-5">
            <h3 className="mb-2 text-sm font-bold text-ink-900">Head amounts</h3>
            <div className="overflow-x-auto rounded-xl border border-slate-100">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-3">Salary Head</th><th className="px-4 py-3">Earning / Deduction</th><th className="px-4 py-3">Basis</th><th className="px-4 py-3">Value</th><th className="px-4 py-3 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {heads.map((h) => {
                    const a = amounts[h] ?? { mode: "amount" as const, value: 0 };
                    return (
                      <tr key={h} className="border-b border-slate-50 last:border-0">
                        <td className="px-4 py-3 font-medium text-ink-800">{h}</td>
                        <td className="px-4 py-3 text-ink-700">{isDeduction(h) ? "Deduction" : "Earning"}</td>
                        <td className="px-4 py-3">
                          <select
                            value={a.mode}
                            aria-label={`${h} basis`}
                            onChange={(e) => setAmount(h, { mode: e.target.value as HeadAmount["mode"] })}
                            className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
                          >
                            <option value="amount">Fixed amount</option>
                            <option value="percent">% of basic</option>
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="number"
                            min={0}
                            aria-label={`${h} value`}
                            value={amounts[h]?.value ?? ""}
                            onChange={(e) => setAmount(h, { value: Number(e.target.value) })}
                            className={`${inp} w-32`}
                          />
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums font-semibold text-ink-800">
                          {isDeduction(h) ? "−" : ""}{inr(totals.valueOf(h))}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot className="bg-slate-50/60 text-sm">
                  <tr><td className="px-4 py-2 font-semibold text-slate-600" colSpan={4}>Basic (fixed-amount earnings)</td><td className="px-4 py-2 text-right tabular-nums" data-total="basic">{inr(totals.basic)}</td></tr>
                  <tr><td className="px-4 py-2 font-semibold text-slate-600" colSpan={4}>Gross earnings</td><td className="px-4 py-2 text-right tabular-nums" data-total="gross">{inr(totals.gross)}</td></tr>
                  <tr><td className="px-4 py-2 font-semibold text-slate-600" colSpan={4}>Total deductions</td><td className="px-4 py-2 text-right tabular-nums text-rose-600" data-total="deductions">−{inr(totals.deductions)}</td></tr>
                  <tr className="border-t border-slate-200"><td className="px-4 py-3 font-bold text-ink-900" colSpan={4}>Net pay</td><td className="px-4 py-3 text-right text-base font-bold tabular-nums text-brand-700" data-total="net">{inr(totals.net)}</td></tr>
                </tfoot>
              </table>
            </div>
            <p className="mt-2 text-xs text-slate-500">A percentage is taken on basic — the total of the earning heads entered as a fixed amount.</p>
          </div>
        )}

        {active.size > 0 && (
          <p className="mt-3 text-xs text-slate-500">
            Payroll Rules calculate {Array.from(active).map((c) => STATUTORY_LABELS[c]).join(", ")} on each salary run, so those heads are not added here.
          </p>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
          <Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} />
          <div className="flex items-center gap-3">
            {editId && <button type="button" onClick={resetForm} disabled={store.saving} className="inline-flex h-11 items-center rounded-xl border border-slate-200 bg-white px-6 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60">Cancel</button>}
            <button onClick={submit} disabled={store.saving} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{editId ? "Update" : "Submit"}</button>
          </div>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Salary Structure List</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[900px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Structure Template Name</th><th className="px-4 py-3">Fixed Salary Head</th><th className="px-4 py-3 text-right">Gross</th><th className="px-4 py-3 text-right">Deductions</th><th className="px-4 py-3 text-right">Net</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn\'t load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => {
                const t = computeStructure(r.heads, r.amounts ?? {});
                return (
                  <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60" data-structure={r.name}>
                    <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                    <td className="px-4 py-3 text-ink-700">{r.heads.map((h) => <div key={h}>{h}</div>)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-ink-700" data-col="gross">{inr(t.gross)}</td>
                    <td className="px-4 py-3 text-right tabular-nums text-rose-600" data-col="deductions">−{inr(t.deductions)}</td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums text-ink-900" data-col="net">{inr(t.net)}</td>
                    <td className="px-4 py-3 text-ink-700">{r.date}</td>
                    <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Yes" : "No"}</span></td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1.5">
                        <button onClick={() => startEdit(r)} title="Edit" aria-label={`Edit ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700"><Pencil className="h-4 w-4" /></button>
                        <button onClick={() => setPendingDelete({ id: r.id, name: r.name })} title="Delete" aria-label={`Delete ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <span>Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage === 1} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Previous</button>
            {Array.from({ length: pageCount }, (_, i) => i + 1).slice(Math.max(0, safePage - 3), safePage + 2).map((n) => (
              <button key={n} onClick={() => setPage(n)} className={n === safePage ? "rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white" : "rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50"}>{n}</button>
            ))}
            <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage === pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Next</button>
          </div>
        </div>
      </section>

      {pendingDelete && (
        <ConfirmModal
          title="Delete structure template"
          message={<>Delete <strong>{pendingDelete.name}</strong>? Employees already assigned this template keep the salary figures copied onto their record.</>}
          confirmLabel="Delete"
          tone="danger"
          onClose={() => setPendingDelete(null)}
          onConfirm={confirmDelete}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}
