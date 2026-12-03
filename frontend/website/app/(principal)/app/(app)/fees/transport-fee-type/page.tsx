"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Plus, Pencil, Trash2, Save, Loader2 } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { useSessionNames, useSessionLabel } from "@principal/lib/academics";
import { useModuleRecords } from "@principal/lib/records";
import { FEE_TYPE_NAME_MAX, feeTypeNameProblem } from "@principal/lib/transport-rules";
import { TRANSPORT_FEE_TYPE_MODULE, apiErrorMessage } from "@principal/lib/fees";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const MODES = ["Bus", "Van", "AC Bus", "Non-AC Bus", "Shared Auto"];

type FeeTypeData = { name: string; mode: string; session: string; enabled: boolean };
type FeeType = { id: string } & FeeTypeData;

function Sel({ value, onChange, options, labelOf, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; labelOf?: (v: string) => string; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{labelOf ? labelOf(o) : o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}

export default function TransportFeeTypePage() {
  const SESSIONS = useSessionNames();
  const sessionLabelOf = useSessionLabel();
  const [toast, notify] = useToast();
  const [session, setSession] = useState("");

  // Persisted per school (module records) — this used to be a SEED array in state.
  const store = useModuleRecords<FeeTypeData>(TRANSPORT_FEE_TYPE_MODULE);
  const rows = useMemo<FeeType[]>(
    () => store.rows
      .map((r) => ({ id: r.id, name: r.data.name, mode: r.data.mode || "Bus", session: r.data.session || "", enabled: r.data.enabled !== false }))
      .filter((r) => !session || !r.session || r.session === session),
    [store.rows, session],
  );

  const [name, setName] = useState("");
  const [mode, setMode] = useState("Bus");
  const [enabled, setEnabled] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [del, setDel] = useState<FeeType | null>(null);
  const [error, setError] = useState("");

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.mode].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  function reset() { setName(""); setMode("Bus"); setEnabled(true); setEditingId(null); setError(""); }
  async function save() {
    const n = name.trim().replace(/\s+/g, " ");
    if (!n) { setError("Fee type name is required"); return; }
    // Words, 3 to 50 characters, no stray symbols or keyboard runs, as the API
    // holds (BUG-251); a name the edit leaves alone is not re-judged.
    const was = editingId ? rows.find((r) => r.id === editingId) : undefined;
    const why = !was || was.name.trim() !== n ? feeTypeNameProblem(n) : null;
    if (why) { setError(why); return; }
    if (!mode) { setError("Vehicle / mode is required"); return; }
    const dup = rows.find((r) => r.name.trim().replace(/\s+/g, " ").toLowerCase() === n.toLowerCase() && r.id !== editingId);
    if (dup) { setError(`"${dup.name}" already exists for this session`); return; }
    setError("");
    try {
      if (editingId != null) {
        await store.update({ id: editingId, data: { name: n, mode, session, enabled } });
        notify("Transport fee type updated ✓");
      } else {
        await store.create({ name: n, mode, session, enabled });
        notify("Transport fee type added ✓");
      }
      reset();
    } catch (e) {
      setError(apiErrorMessage(e, "Could not save the transport fee type."));
    }
  }
  function edit(r: FeeType) { setEditingId(r.id); setName(r.name); setMode(r.mode); setEnabled(r.enabled); setError(""); }
  async function confirmDelete() {
    if (!del) return;
    const target = del;
    setDel(null);
    try {
      await store.remove(target.id);
      notify("Transport fee type deleted ✓");
      if (editingId === target.id) reset();
    } catch (e) {
      notify(apiErrorMessage(e, "Could not delete the transport fee type."));
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Transport Fee Slabs"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Search Transport Fee Type</h2>
        <div className="max-w-md">
          <Lbl>Session :</Lbl>
          <Sel value={session} onChange={setSession} options={SESSIONS} labelOf={sessionLabelOf} placeholder="Select…" />
        </div>
      </section>

      {session && (
        <>
          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
            <h2 className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
              {editingId != null ? <><Pencil className="h-4 w-4 text-brand-600" /> Edit Transport Fee Type</> : <><Plus className="h-4 w-4 text-brand-600" /> Add Transport Fee Type</>}
            </h2>
            <div className="grid items-end gap-4 lg:grid-cols-[1fr_1fr_auto]">
              <div>
                <Lbl req>Fee Type Name</Lbl>
                <input value={name} onChange={(e) => { setName(e.target.value); setError(""); }} placeholder="e.g. Bus Fee - Zone A" maxLength={FEE_TYPE_NAME_MAX} className={inp} aria-invalid={!!error} />
                <p className="mt-1 flex justify-between text-xs text-slate-400"><span>3 to {FEE_TYPE_NAME_MAX} characters: letters, digits, spaces and . , - &amp; &apos; ( ) / + #</span><span>{name.trim().length}/{FEE_TYPE_NAME_MAX}</span></p>
              </div>
              <div><Lbl req>Vehicle / Mode</Lbl><Sel value={mode} onChange={setMode} options={MODES} placeholder="Select…" /></div>
              <label className="inline-flex h-11 cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> Enabled
              </label>
            </div>
            {error && <p role="alert" className="mt-2 text-sm font-medium text-rose-600">{error}</p>}
            <div className="mt-4 flex items-center gap-2">
              <button onClick={save} disabled={store.saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
                {store.saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {editingId != null ? "Update" : "Save"}
              </button>
              {editingId != null && <button onClick={reset} className="inline-flex h-11 items-center rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
            <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Transport Fee Type List <span className="font-normal text-slate-400">· {session}</span></h2>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-sm text-slate-500">Show
                <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-100">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-3">#</th><th className="px-4 py-3">Fee Type Name</th><th className="px-4 py-3">Vehicle / Mode</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn't load fee types." : "No data available in table"}</td></tr>
                  ) : pageRows.map((r, i) => (
                    <tr key={r.id} data-fee-type={r.name} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="px-4 py-3 text-slate-500">{start + i + 1}</td>
                      <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                      <td className="px-4 py-3 text-ink-700">{r.mode}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Enabled" : "Disabled"}</span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <button onClick={() => edit(r)} aria-label={`Edit ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-brand-50 hover:text-brand-700"><Pencil className="h-4 w-4" /></button>
                          <button onClick={() => setDel(r)} aria-label={`Delete ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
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
        </>
      )}

      {del != null && (
        <ConfirmModal title="Delete transport fee type" message={`Remove "${del.name}"?`} confirmLabel="Delete" tone="danger" onClose={() => setDel(null)} onConfirm={confirmDelete} />
      )}
      <Toast message={toast} />
    </div>
  );
}
