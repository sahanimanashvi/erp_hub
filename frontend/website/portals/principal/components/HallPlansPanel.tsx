"use client";

import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Toast, useToast } from "@principal/components/actions";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { Pencil, Trash2 } from "lucide-react";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type HallPlanData = { name: string; enabled: boolean };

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

/**
 * Exam hall plans (a named grouping of halls a sitting plan is generated
 * under), kept on Exam Sitting Plan below the planner. It was a page of its own
 * (Principal BUG-88); its address opens this panel.
 */
export function HallPlansPanel({ readOnly = false }: { readOnly?: boolean }) {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  // Arriving from the old Exam Hall Plan address (#hall-plans): show the panel.
  useEffect(() => {
    if (window.location.hash === "#hall-plans") document.getElementById("hall-plans")?.scrollIntoView({ behavior: "smooth" });
  }, []);
  // Persisted per school — Submit used to push into local state only.
  const store = useModuleRecords<HallPlanData>("exam-hall-plan");
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data })),
    [store.rows],
  );

  const [name, setName] = useState("");
  const [enabled, setEnabled] = useState(true);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.created].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  // The page says Add/Update, so a plan can be edited and deleted from its row
  // (Principal BUG-85); a plan a sitting plan uses is kept.
  const sittings = useModuleRecords<{ hall_plan_id: string | null }>("exam-sitting-plan");
  const usedBy = (id: string) => sittings.rows.filter((s) => s.data.hall_plan_id === id).length;
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const reset = () => { setEditingId(null); setName(""); setEnabled(true); };

  async function submit() {
    if (!name.trim()) return notify("Name is required");
    if (rows.some((r) => r.id !== editingId && r.name.trim().toLowerCase() === name.trim().toLowerCase())) return notify("There is already a hall plan with that name");
    try {
      if (editingId) await store.update({ id: editingId, data: { name: name.trim(), enabled } });
      else await store.create({ name: name.trim(), enabled });
      notify(editingId ? "Hall plan updated" : "Hall plan saved");
      qc.invalidateQueries({ queryKey: ["records", "exam-hall-plan"] });
      reset();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }
  async function remove(id: string) {
    setConfirmDel(null);
    const n = usedBy(id);
    if (n) return notify(`${n} sitting plan${n === 1 ? " uses" : "s use"} this hall plan. Mark it not enabled instead, or regenerate them under another plan.`);
    try { await store.remove(id); notify("Hall plan deleted"); qc.invalidateQueries({ queryKey: ["records", "exam-hall-plan"] }); if (editingId === id) reset(); }
    catch (e) { notify(e instanceof Error ? e.message : "Couldn't delete"); }
  }

  return (
    <div id="hall-plans" className="w-full scroll-mt-24 space-y-6">
      {/* Add */}
      {!readOnly && <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Add/Update Exam Hall Plan</h2>
        <div className="grid items-end gap-4 sm:grid-cols-[1fr_auto_auto]">
          <div><Lbl req>Name</Lbl><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter Name" className={inp} /></div>
          <div className="flex h-11 items-center"><Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} /></div>
          <div className="flex gap-2">
            {editingId && <button onClick={reset} className="inline-flex h-11 items-center rounded-xl border border-slate-200 px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel edit</button>}
            <button onClick={submit} disabled={store.saving} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{editingId ? "Save changes" : "Submit"}</button>
          </div>
        </div>
      </section>}

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Exam Hall Plans</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[600px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Name</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={4} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn\'t load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 text-ink-700">{r.created}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Yes" : "No"}</span></td>
                  <td className="px-4 py-3 text-right">
                    {readOnly ? null : confirmDel === r.id ? (
                      <span className="inline-flex items-center gap-2 text-xs">Delete?
                        <button onClick={() => remove(r.id)} className="font-semibold text-rose-600 hover:underline">Yes</button>
                        <button onClick={() => setConfirmDel(null)} className="font-semibold text-slate-500 hover:underline">No</button>
                      </span>
                    ) : (
                      <span className="inline-flex gap-1">
                        <button onClick={() => { setEditingId(r.id); setName(r.name); setEnabled(r.enabled !== false); }} title="Edit" aria-label={`Edit ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                        <button onClick={() => setConfirmDel(r.id)} title="Delete" aria-label={`Delete ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                      </span>
                    )}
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

      <Toast message={toast} />
    </div>
  );
}
