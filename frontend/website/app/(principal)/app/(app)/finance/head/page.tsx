"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Pencil, Trash2, X } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { FIN_HEAD_MODULE, type FinanceHeadData } from "@principal/lib/finance-heads";
import { PageTitle } from "@principal/components/shell/PageTitle";
import Link from "@principal/link";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const HEAD_TYPES = ["Income", "Expense"];

type HeadData = FinanceHeadData & { createDate: string };
function today(): string {
  const d = new Date();
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const dd = String(d.getDate()).padStart(2, "0");
  return `${dd} ${months[d.getMonth()] ?? ""}, ${d.getFullYear()}`;
}

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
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

export default function IncomeExpenseHeadPage() {
  const [toast, notify] = useToast();
  // Persisted per school — Submit used to push into local state only.
  const store = useModuleRecords<HeadData>(FIN_HEAD_MODULE);
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data })),
    [store.rows],
  );

  const [editId, setEditId] = useState<string | null>(null);
  const [delId, setDelId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState("");
  const [enabled, setEnabled] = useState(true);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.type, r.createDate].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  function reset() { setEditId(null); setName(""); setType(""); setEnabled(true); }

  async function submit() {
    if (!name.trim()) return notify("Head name is required");
    if (!type) return notify("Please select a head type");
    // Checked when the edit changes the name, as the API does.
    const was = editId ? rows.find((r) => r.id === editId) : undefined;
    if ((!was || was.name.trim() !== name.trim()) && name.trim().length > 80) return notify("Head name can be at most 80 characters");
    const clash = rows.find((r) => r.id !== editId && r.name.trim().toLowerCase() === name.trim().toLowerCase() && r.type === type);
    if (clash) return notify(`A ${type.toLowerCase()} head called "${clash.name}" already exists`);
    try {
      const data: HeadData = { name: name.trim(), type, createDate: editId ? (rows.find((r) => r.id === editId)?.createDate ?? today()) : today(), enabled };
      if (editId) { await store.update({ id: editId, data }); notify("Head updated ✓"); }
      else { await store.create(data); notify("Head saved ✓"); }
      reset();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  async function confirmDelete() {
    if (!delId) return;
    try { await store.remove(delId); notify("Head deleted ✓"); if (editId === delId) reset(); }
    catch (e) { notify(e instanceof Error ? e.message : "Couldn't delete"); }
    finally { setDelId(null); }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Income & Expense Heads"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
          {editId ? "Edit Income And Expense Head" : "Add Income And Expense Head"}
          {editId && <button onClick={reset} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-700"><X className="h-3.5 w-3.5" /> Cancel edit</button>}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Lbl req>Head Name</Lbl><input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} placeholder="Enter Name" className={inp} /></div>
          <div><Lbl req>Head Type(Expense/Income)</Lbl><Sel value={type} onChange={setType} options={HEAD_TYPES} placeholder="Select…" /></div>
        </div>
        {/* BUG-241, round 7: the tester read a head's account opening at 0 as the bug. 0 is right for a
            new head (0 or more, never negative), so the form says so where the head is made. */}
        <p data-testid="head-opening-note" className="mt-3 text-xs text-slate-500">
          A new head starts at an opening balance of 0, which is correct: it then adds up the income or expense recorded against it.
          Opening balances are 0 or more, never negative, and are set in{" "}
          <Link href="/finance/account" className="font-semibold text-brand-700 hover:underline">Bank & Cash Accounts</Link> and{" "}
          <Link href="/finance/chart-of-accounts" className="font-semibold text-brand-700 hover:underline">Chart of Accounts</Link>.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
          <Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} />
          <button onClick={submit} disabled={store.saving} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50">{editId ? "Update" : "Submit"}</button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Income And Expense Head List</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Head Name</th><th className="px-4 py-3">Head Type</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn\'t load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} data-head={r.name} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 text-ink-700">{r.type}</td>
                  <td className="px-4 py-3 text-ink-700">{r.createDate}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Yes" : "No"}</span></td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <button onClick={() => { setEditId(r.id); setName(r.name); setType(r.type); setEnabled(r.enabled !== false); window.scrollTo({ top: 0, behavior: "smooth" }); }} title="Edit" aria-label={`Edit ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50"><Pencil className="h-3.5 w-3.5" /></button>
                      <button onClick={() => setDelId(r.id)} title="Delete" aria-label={`Delete ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-rose-200 text-rose-600 transition hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </td>
                </tr>
              ))}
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

      {delId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setDelId(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-ink-900">Delete this head?</h3>
            <p className="mt-1.5 text-sm text-slate-500">It stops being offered on the income and expense voucher screens. Vouchers already booked against it keep their head name.</p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setDelId(null)} className="h-10 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button onClick={confirmDelete} className="h-10 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700">Delete</button>
            </div>
          </div>
        </div>
      )}

      <Toast message={toast} />
    </div>
  );
}
