"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ChevronDown, Plus, Pencil, Trash2, Save, Loader2 } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { useSessionNames, useSessionLabel } from "@principal/lib/academics";
import { useModuleRecords } from "@principal/lib/records";
import { TRANSPORT_FEE_MODULE, TRANSPORT_FEE_TYPE_MODULE, apiErrorMessage, inr, parseAmount } from "@principal/lib/fees";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const DEFAULT_TYPES = ["Bus Fee", "Van Fee"];

/**
 * The price list for transport: a fee per route + stoppage, kept in module
 * records (route/stoppage/distance/amount/enabled).
 *
 * Billing happens in one place: assigning a student a seat (Transport > Assign
 * Student) raises one invoice, priced from the fee set here for that student's
 * stop, else the route's fare. This page used to have an "Apply" that billed
 * every student on the route whatever their stop — a second, overlapping path
 * that charged students twice. Rows applied that way keep their "Applied" tag
 * and fee item, so their dues stay as they were.
 */
type TransportFeeData = { session: string; feeType: string; route: string; routeId: string; stoppage: string; distance: number; amount: number; enabled: boolean; feeItemId?: string };
type TransportFee = { id: string } & TransportFeeData;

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

export default function TransportFeeManagePage() {
  const SESSIONS = useSessionNames();
  const sessionLabelOf = useSessionLabel();
  const [toast, notify] = useToast();
  const [session, setSession] = useState("");

  const store = useModuleRecords<TransportFeeData>(TRANSPORT_FEE_MODULE);
  const typesStore = useModuleRecords<{ name: string; enabled: boolean }>(TRANSPORT_FEE_TYPE_MODULE);
  const routesQ = useQuery({ queryKey: ["transport-routes"], queryFn: () => api.transportRoutes() });
  const routes = useMemo(() => routesQ.data ?? [], [routesQ.data]);
  const FEE_TYPES = useMemo(() => Array.from(new Set([...typesStore.rows.filter((r) => r.data.enabled !== false).map((r) => r.data.name), ...DEFAULT_TYPES])), [typesStore.rows]);

  const rows = useMemo<TransportFee[]>(
    () => store.rows
      .map((r) => ({ id: r.id, ...r.data, distance: Number(r.data.distance) || 0, amount: Number(r.data.amount) || 0, enabled: r.data.enabled !== false }))
      .filter((r) => !session || !r.session || r.session === session),
    [store.rows, session],
  );

  const [feeType, setFeeType] = useState("");
  const [route, setRoute] = useState("");
  const [stoppage, setStoppage] = useState("");
  const [distance, setDistance] = useState("");
  const [amount, setAmount] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [del, setDel] = useState<TransportFee | null>(null);
  const [error, setError] = useState("");

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const stops = useMemo(() => routes.find((r) => r.name === route)?.stops.map((s) => s.name) ?? [], [routes, route]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.route, r.stoppage, r.feeType].some((x) => (x ?? "").toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  function reset() { setFeeType(""); setRoute(""); setStoppage(""); setDistance(""); setAmount(""); setEnabled(true); setEditingId(null); setError(""); }
  async function save() {
    if (!feeType) { setError("Fee type is required"); return; }
    if (!route) { setError("Route is required"); return; }
    if (!stoppage.trim()) { setError("Stoppage / area is required"); return; }
    const dist = Number(distance);
    if (distance.trim() && (Number.isNaN(dist) || dist < 0)) { setError("Distance must be a positive number"); return; }
    const parsed = parseAmount(amount, { label: "Amount" });
    if (!parsed.ok) { setError(parsed.error); return; }
    setError("");
    const routeId = routes.find((r) => r.name === route)?.id ?? "";
    const editing = rows.find((r) => r.id === editingId);
    const data: TransportFeeData = { session, feeType, route, routeId, stoppage: stoppage.trim(), distance: dist || 0, amount: parsed.value, enabled, feeItemId: editing?.feeItemId };
    try {
      if (editingId != null) {
        // Keep the applied fee item in step so assigned students' dues re-price.
        if (editing?.feeItemId) {
          await api.updateFeeItem(editing.feeItemId, { name: `${feeType} — ${route} / ${stoppage.trim()}`, amount: parsed.value, is_active: enabled });
        }
        await store.update({ id: editingId, data });
        notify("Transport fee updated");
      } else {
        await store.create(data);
        notify("Transport fee added");
      }
      reset();
    } catch (e) {
      setError(apiErrorMessage(e, "Could not save the transport fee."));
    }
  }
  function edit(r: TransportFee) { setEditingId(r.id); setFeeType(r.feeType); setRoute(r.route); setStoppage(r.stoppage); setDistance(String(r.distance)); setAmount(String(r.amount)); setEnabled(r.enabled); setError(""); }

  async function confirmDelete() {
    if (!del) return;
    const t = del;
    setDel(null);
    try {
      if (t.feeItemId) await api.deleteFeeItem(t.feeItemId);
      await store.remove(t.id);
      if (editingId === t.id) reset();
      notify("Transport fee deleted");
    } catch (e) {
      notify(apiErrorMessage(e, "Could not delete the transport fee."));
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Transport Fees"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Search Transport Fee</h2>
        <div className="max-w-md">
          <Lbl>Session :</Lbl>
          <Sel value={session} onChange={(v) => { setSession(v); reset(); }} options={SESSIONS} labelOf={sessionLabelOf} placeholder="Select…" />
        </div>
      </section>

      {session && (
        <>
          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
            <h2 className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
              {editingId != null ? <><Pencil className="h-4 w-4 text-brand-600" /> Edit Transport Fee</> : <><Plus className="h-4 w-4 text-brand-600" /> Add Transport Fee</>}
            </h2>
            <div className="grid items-end gap-4 lg:grid-cols-3">
              <div><Lbl req>Fee Type</Lbl><Sel value={feeType} onChange={(v) => { setFeeType(v); setError(""); }} options={FEE_TYPES} placeholder="Select…" /></div>
              <div><Lbl req>Route</Lbl><Sel value={route} onChange={(v) => { setRoute(v); setStoppage(""); setError(""); }} options={routes.map((r) => r.name)} placeholder={routesQ.isLoading ? "Loading routes…" : routes.length ? "Select…" : "No routes — add one in Transport"} /></div>
              <div>
                <Lbl req>Stoppage / Area</Lbl>
                {stops.length > 0 ? (
                  <Sel value={stoppage} onChange={(v) => { setStoppage(v); setError(""); }} options={stops} placeholder="Select…" />
                ) : (
                  <input value={stoppage} onChange={(e) => { setStoppage(e.target.value); setError(""); }} placeholder="e.g. Civil Lines" className={inp} />
                )}
              </div>
              <div><Lbl>Distance (km)</Lbl><input type="text" inputMode="decimal" value={distance} onChange={(e) => { setDistance(e.target.value); setError(""); }} placeholder="e.g. 4" className={inp} /></div>
              <div><Lbl req>Amount (₹)</Lbl><input type="text" inputMode="decimal" name="amount" value={amount} onChange={(e) => { setAmount(e.target.value); setError(""); }} placeholder="e.g. 900" className={inp} aria-invalid={!!error} /></div>
              <label className="inline-flex h-11 cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" /> Enabled
              </label>
            </div>
            {error && <p role="alert" className="mt-2 text-sm font-medium text-rose-600">{error}</p>}
            <p className="mt-3 text-xs text-slate-500">
              Billed once, when a student is given a seat at this stop in Transport &gt; Assign Student. A stop with no fee here is billed the route&apos;s fare.
            </p>
            <div className="mt-4 flex items-center gap-2">
              <button onClick={save} disabled={store.saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
                {store.saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {editingId != null ? "Update" : "Save"}
              </button>
              {editingId != null && <button onClick={reset} className="inline-flex h-11 items-center rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>}
            </div>
          </section>

          <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
            <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Transport Fee List <span className="font-normal text-slate-400">· {session}</span></h2>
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
                    <th className="px-4 py-3">#</th><th className="px-4 py-3">Fee Type</th><th className="px-4 py-3">Route</th><th className="px-4 py-3">Stoppage</th><th className="px-4 py-3">Distance</th><th className="px-4 py-3">Amount</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.length === 0 ? (
                    <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn't load transport fees." : "No data available in table"}</td></tr>
                  ) : pageRows.map((r, i) => (
                    <tr key={r.id} data-transport-fee={r.stoppage} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="px-4 py-3 text-slate-500">{start + i + 1}</td>
                      <td className="px-4 py-3 font-medium text-ink-800">{r.feeType}</td>
                      <td className="px-4 py-3 text-ink-700">{r.route}</td>
                      <td className="px-4 py-3 text-ink-700">{r.stoppage}</td>
                      <td className="px-4 py-3 text-ink-700">{r.distance ? `${r.distance} km` : "—"}</td>
                      <td className="px-4 py-3 text-ink-700 tabular-nums" data-amount={r.amount}>{inr(r.amount)}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Enabled" : "Disabled"}</span>
                        {r.feeItemId && <span className="ml-1 inline-flex rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">Applied</span>}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <button onClick={() => edit(r)} aria-label={`Edit ${r.stoppage}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-brand-50 hover:text-brand-700"><Pencil className="h-4 w-4" /></button>
                          <button onClick={() => setDel(r)} aria-label={`Delete ${r.stoppage}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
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
        <ConfirmModal title="Delete transport fee" message={<span>Remove <strong>{del.feeType}</strong> for {del.route} / {del.stoppage}?{del.feeItemId ? " Unpaid dues raised from it are withdrawn; the delete is refused if a student has already paid against it." : ""}</span>} confirmLabel="Delete" tone="danger" onClose={() => setDel(null)} onConfirm={confirmDelete} />
      )}
      <Toast message={toast} />
    </div>
  );
}
