"use client";

import { useMemo, useState } from "react";
import { Pencil, Trash2, X } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { SEATS_MAX, nameProblem, normVehicleNo, seatsProblem, vehicleNoProblem } from "@principal/lib/transport-rules";
import { PhoneInput, isIndianPhone } from "@principal/components/forms";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type VehicleData = {
  name: string;
  number: string;
  model: string;
  gpsId: string;
  seats: number;
  enabled: boolean;
  /** The conductor / attendant on board, shown to parents (Parent BUG-083). */
  attendantName?: string;
  attendantPhone?: string;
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

const EMPTY = { name: "", number: "", model: "", gpsId: "", seats: "", enabled: true, attendantName: "", attendantPhone: "" };

export default function VehiclePage() {
  const [toast, notify] = useToast();
  // Persisted per school — Submit used to push into local state only.
  const store = useModuleRecords<VehicleData>("transport-vehicle");
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data })),
    [store.rows],
  );

  const [f, setF] = useState(EMPTY);
  const [editId, setEditId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [confirmDel, setConfirmDel] = useState<{ id: string; number: string } | null>(null);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.number, r.model, r.gpsId, r.created].some((x) => String(x ?? "").toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  function reset() { setF(EMPTY); setEditId(null); setError(""); }

  async function submit() {
    setError("");
    if (!f.name.trim()) return setError("Name is required.");
    // The same shapes the API holds (lib/transport-rules): an RC registration
    // number and 1 to 100 seats (BUG-249, BUG-252). An edit is checked on what
    // it changes.
    const was = editId ? rows.find((r) => r.id === editId) : undefined;
    const numberMoved = !was || normVehicleNo(String(was.number ?? "")) !== normVehicleNo(f.number);
    const numberWhy = numberMoved ? vehicleNoProblem(f.number) : null;
    if (numberWhy) return setError(numberWhy);
    // A capacity is a count of seats, and it is what the route-capacity check
    // divides by.
    const seatsWhy = !was || String(was.seats ?? "") !== f.seats.trim() ? seatsProblem(f.seats) : null;
    if (seatsWhy) return setError(seatsWhy);
    // Registration numbers identify a bus everywhere else in the module (the
    // route points at one by number), so two vehicles cannot share one.
    const dup = numberMoved && rows.find((r) => normVehicleNo(String(r.number ?? "")) === normVehicleNo(f.number) && r.id !== editId);
    if (dup) return setError(`Vehicle number “${f.number.trim()}” already exists (${dup.name}).`);
    if (f.attendantName.trim() && (!was || String(was.attendantName ?? "") !== f.attendantName.trim())) {
      const why = nameProblem(f.attendantName, "Attendant's name");
      if (why) return setError(why);
    }
    if (f.attendantPhone.trim() && (!was || String(was.attendantPhone ?? "") !== f.attendantPhone.trim()) && !isIndianPhone(f.attendantPhone)) {
      return setError("Enter the attendant's phone as a 10-digit mobile number.");
    }

    const data: VehicleData = {
      name: f.name.trim(), number: numberMoved ? normVehicleNo(f.number) : String(was?.number ?? f.number.trim()),
      model: f.model.trim() || "N/A", gpsId: f.gpsId.trim() || "N/A",
      seats: Number(f.seats), enabled: f.enabled,
      attendantName: f.attendantName.trim() || "N/A", attendantPhone: f.attendantPhone.trim() || "N/A",
    };
    try {
      if (editId) { await store.update({ id: editId, data }); notify("Vehicle updated ✓"); }
      else { await store.create(data); notify("Vehicle saved ✓"); }
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the vehicle.");
    }
  }

  async function doDelete(id: string) {
    setConfirmDel(null);
    try { await store.remove(id); notify("Vehicle deleted ✓"); if (editId === id) reset(); }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't delete the vehicle."); }
  }

  function startEdit(r: (typeof rows)[number]) {
    setEditId(r.id);
    setF({ name: r.name ?? "", number: r.number ?? "", model: r.model === "N/A" ? "" : (r.model ?? ""), gpsId: r.gpsId === "N/A" ? "" : (r.gpsId ?? ""), seats: String(r.seats ?? ""), enabled: r.enabled !== false, attendantName: r.attendantName && r.attendantName !== "N/A" ? r.attendantName : "", attendantPhone: r.attendantPhone && r.attendantPhone !== "N/A" ? r.attendantPhone : "" });
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Vehicles"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">{editId ? `Edit Vehicle — ${f.number || "…"}` : "Add Vehicle Details"}</h2>
          {editId && <button onClick={reset} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-700"><X className="h-4 w-4" /> Cancel edit</button>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div><Lbl req>Name</Lbl><input value={f.name} onChange={(e) => { setF({ ...f, name: e.target.value }); setError(""); }} placeholder="Enter Name" className={inp} /></div>
          <div><Lbl req>Vehicle Number</Lbl><input value={f.number} onChange={(e) => { setF({ ...f, number: e.target.value.toUpperCase() }); setError(""); }} maxLength={13} placeholder="e.g. KA01AB1234" className={inp} /></div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-4">
          <div><Lbl>Vehicle Model</Lbl><input value={f.model} onChange={(e) => setF({ ...f, model: e.target.value })} placeholder="Enter Vehicle Model" className={inp} /></div>
          <div><Lbl>GPS Device Id</Lbl><input value={f.gpsId} onChange={(e) => setF({ ...f, gpsId: e.target.value })} placeholder="Enter GPS Device Id" className={inp} /></div>
          {/* Digits only as typed, 1 to SEATS_MAX (BUG-252). */}
          <div><Lbl req>Seat Capacity(Number)</Lbl><input value={f.seats} onChange={(e) => { setF({ ...f, seats: e.target.value.replace(/\D/g, "").slice(0, 3) }); setError(""); }} type="number" min={1} max={SEATS_MAX} step={1} inputMode="numeric" placeholder="e.g. 40" className={inp} /></div>
          <div className="flex items-end pb-1"><Check label="Enabled" checked={f.enabled} onChange={() => setF({ ...f, enabled: !f.enabled })} /></div>
        </div>
        {/* The conductor / attendant on board: parents see them with the driver (Parent BUG-083). */}
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <div><Lbl>Attendant / Conductor Name</Lbl><input value={f.attendantName} onChange={(e) => { setF({ ...f, attendantName: e.target.value }); setError(""); }} maxLength={80} placeholder="Optional" className={inp} /></div>
          <div><Lbl>Attendant Phone</Lbl><PhoneInput value={f.attendantPhone} onChange={(v) => { setF({ ...f, attendantPhone: v }); setError(""); }} placeholder="Optional" /></div>
        </div>
        {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</p>}
        <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} disabled={store.saving} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{editId ? "Save Changes" : "Submit"}</button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Vehicle List</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[980px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Name</th><th className="px-4 py-3">Vehicle Number</th><th className="px-4 py-3">Vehicle Model</th><th className="px-4 py-3">GPS Device Id</th><th className="px-4 py-3">Seat Capacity</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn't load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} data-vehicle={r.number} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 text-ink-700">{r.number}</td>
                  <td className="px-4 py-3 text-ink-700">{r.model}</td>
                  <td className="px-4 py-3 text-ink-700">{r.gpsId}</td>
                  <td className="px-4 py-3 text-ink-700">{r.seats}</td>
                  <td className="px-4 py-3 text-ink-700">{r.created}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Yes" : "No"}</span></td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={() => startEdit(r)} title={`Edit ${r.number}`} aria-label={`Edit ${r.number}`} className="grid h-8 w-8 place-items-center rounded-lg text-brand-500 transition hover:bg-brand-50"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => setConfirmDel({ id: r.id, number: r.number })} title={`Delete ${r.number}`} aria-label={`Delete ${r.number}`} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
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
          title="Delete this vehicle?"
          message={<>“{confirmDel.number}” will be removed from the fleet. Routes already pointing at it keep the number but lose its seat count.</>}
          confirmLabel="Delete" tone="danger"
          onClose={() => setConfirmDel(null)}
          onConfirm={() => doDelete(confirmDel.id)}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}
