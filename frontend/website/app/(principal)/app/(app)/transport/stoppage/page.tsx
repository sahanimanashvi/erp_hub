"use client";

import { useMemo, useState } from "react";
import { Pencil, Trash2, X } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type StoppageData = {
  name: string;
  lat: string;
  lng: string;
  enabled: boolean;
};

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

export default function StoppagePage() {
  const [toast, notify] = useToast();
  // Persisted per school — Submit used to push into local state only.
  const store = useModuleRecords<StoppageData>("transport-stoppage");
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data })),
    [store.rows],
  );

  const [name, setName] = useState("");
  // Optional coordinates: what a map or a stop alert needs. Typed (or pasted
  // from a maps app) rather than invented — the form used to save "N/A".
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [editId, setEditId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [confirmDel, setConfirmDel] = useState<{ id: string; name: string } | null>(null);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.lat, r.lng, r.created].some((x) => String(x ?? "").toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  function reset() { setName(""); setLat(""); setLng(""); setEnabled(true); setEditId(null); setError(""); }

  async function submit() {
    setError("");
    if (!name.trim()) return setError("Stop name is required.");
    // Routes attach a stop by its name, so two stops cannot share one.
    const dup = rows.find((r) => String(r.name ?? "").trim().toLowerCase() === name.trim().toLowerCase() && r.id !== editId);
    if (dup) return setError(`A stoppage called “${name.trim()}” already exists.`);
    const la = lat.trim(), ln = lng.trim();
    if ((la === "") !== (ln === "")) return setError("Give both latitude and longitude, or neither.");
    if (la && (!Number.isFinite(Number(la)) || Math.abs(Number(la)) > 90)) return setError("Latitude must be a number between -90 and 90.");
    if (ln && (!Number.isFinite(Number(ln)) || Math.abs(Number(ln)) > 180)) return setError("Longitude must be a number between -180 and 180.");
    try {
      const data = { name: name.trim(), lat: la, lng: ln, enabled };
      if (editId) { await store.update({ id: editId, data }); notify("Stoppage updated"); }
      else { await store.create(data); notify("Stoppage saved"); }
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the stoppage.");
    }
  }

  async function doDelete(id: string) {
    setConfirmDel(null);
    try { await store.remove(id); notify("Stoppage deleted ✓"); if (editId === id) reset(); }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't delete the stoppage."); }
  }

  function startEdit(r: (typeof rows)[number]) {
    setEditId(r.id); setName(r.name ?? ""); setEnabled(r.enabled !== false); setError("");
    const coord = (v: unknown) => (v == null || v === "N/A" ? "" : String(v));
    setLat(coord(r.lat)); setLng(coord(r.lng));
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Bus Stops"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">{editId ? `Edit Stoppage — ${name || "…"}` : "Add Vehicle Stoppage"}</h2>
          {editId && <button onClick={reset} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-700"><X className="h-4 w-4" /> Cancel edit</button>}
        </div>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-[260px] flex-1"><Lbl req>Stop Name</Lbl><input value={name} onChange={(e) => { setName(e.target.value); setError(""); }} placeholder="Enter Stop Name" className={inp} /></div>
          <div className="w-40"><Lbl>Latitude</Lbl><input value={lat} onChange={(e) => { setLat(e.target.value); setError(""); }} inputMode="decimal" placeholder="28.5355" className={inp} /></div>
          <div className="w-40"><Lbl>Longitude</Lbl><input value={lng} onChange={(e) => { setLng(e.target.value); setError(""); }} inputMode="decimal" placeholder="77.3910" className={inp} /></div>
          <div className="pb-1"><Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} /></div>
        </div>

        {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</p>}
        <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} disabled={store.saving} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{editId ? "Save Changes" : "Submit"}</button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Vehicle Stoppage</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[800px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Stop Name</th><th className="px-4 py-3">Latitude</th><th className="px-4 py-3">Longitude</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn\'t load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} data-stoppage={r.name} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 tabular-nums text-ink-700">{r.lat && r.lat !== "N/A" ? r.lat : "—"}</td>
                  <td className="px-4 py-3 tabular-nums text-ink-700">{r.lng && r.lng !== "N/A" ? r.lng : "—"}</td>
                  <td className="px-4 py-3 text-ink-700">{r.created}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Yes" : "No"}</span></td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={() => startEdit(r)} title={`Edit ${r.name}`} aria-label={`Edit ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-brand-500 transition hover:bg-brand-50"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => setConfirmDel({ id: r.id, name: r.name })} title={`Delete ${r.name}`} aria-label={`Delete ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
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

      {confirmDel && (
        <ConfirmModal
          title="Delete this stoppage?"
          message={<>“{confirmDel.name}” will be removed and can no longer be assigned to a route.</>}
          confirmLabel="Delete" tone="danger"
          onClose={() => setConfirmDel(null)}
          onConfirm={() => doDelete(confirmDel.id)}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}
