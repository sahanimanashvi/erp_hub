"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { ChevronDown, Pencil, Trash2, X } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type TransportRoute, type TransportStop } from "@skolar/api";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, Pager,
  SelectCheckbox, useBulkSelection,
} from "@skolar/ui";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { distinctOptions, useClampedOffset } from "@principal/lib/ops-filters";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { PhoneInput, isIndianPhone, sanitizePhone } from "@principal/components/forms";
import { nameProblem } from "@principal/lib/transport-rules";

const PER = 25;

/**
 * Manage Transport Route.
 *
 * This screen shipped with a `SEED` array in `useState`: Submit validated the
 * form and pushed a row into local state, and six invented routes sat in the
 * table for every school. It is the real `/api/erp/transport/routes` now, with
 * the vehicle and driver pickers fed by the Manage Vehicle / Manage Driver
 * screens — so a bus added there is immediately choosable here, and the backend's
 * refusal to run one bus on two routes at once surfaces as its own message.
 *
 * "Route From" and "Route To" are the first and last stop rather than two extra
 * columns: a route IS its stops, and Assign Stoppage To Route edits the same list.
 */

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type VehicleData = { name: string; number: string; seats: number; enabled?: boolean };
type DriverData = { name: string; license: string; phone: string };

const firstStop = (r: TransportRoute) => r.stops?.[0]?.name ?? "—";
const lastStop = (r: TransportRoute) => (r.stops?.length ? r.stops[r.stops.length - 1]!.name : "—");

function Sel({ value, onChange, options, placeholder, label }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string; label: string }) {
  return (
    <div className="relative">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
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

const EMPTY = { name: "", from: "", to: "", vehicle: "", driver: "", phone: "", fare: "", enabled: true };

export default function ManageTransportRoutePage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  const routesQ = useQuery({ queryKey: ["transport-routes"], queryFn: () => api.transportRoutes() });
  const routes = useMemo(() => routesQ.data ?? [], [routesQ.data]);
  const vehicles = useModuleRecords<VehicleData>("transport-vehicle");
  const drivers = useModuleRecords<DriverData>("transport-driver");
  // A disabled vehicle is not offered for a route, unless it is the one this route already has.
  const enabledVehicleNumbers = useMemo(
    () => vehicles.rows.filter((v) => v.data.enabled !== false).map((v) => String(v.data.number ?? "")).filter(Boolean),
    [vehicles.rows],
  );
  const driverNames = useMemo(() => drivers.rows.map((d) => String(d.data.name ?? "")).filter(Boolean), [drivers.rows]);
  const driverPhone = (name: string) => sanitizePhone(String(drivers.rows.find((d) => d.data.name === name)?.data.phone ?? "").replace(/^N\/A$/, ""));

  const [f, setF] = useState(EMPTY);
  const [editId, setEditId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [confirmDel, setConfirmDel] = useState<TransportRoute | null>(null);

  const [query, setQuery] = useState("");
  const [fVehicle, setFVehicle] = useState("");
  const [fDriver, setFDriver] = useState("");
  const [fEnabled, setFEnabled] = useState("");
  const passes = (r: TransportRoute, skip?: "vehicle" | "driver") => {
    const q = query.trim().toLowerCase();
    if (q && ![r.name, firstStop(r), lastStop(r), r.vehicle_no ?? "", r.driver_name ?? ""].some((x) => x.toLowerCase().includes(q))) return false;
    if (skip !== "vehicle" && fVehicle && (r.vehicle_no ?? "") !== fVehicle) return false;
    if (skip !== "driver" && fDriver && (r.driver_name ?? "") !== fDriver) return false;
    if (fEnabled && String(r.is_active) !== fEnabled) return false;
    return true;
  };
  const filtered = routes.filter((r) => passes(r));
  // Each offers the vehicles / drivers on the routes the other filters keep.
  const vehicleOptions = distinctOptions(routes.filter((r) => passes(r, "vehicle")), (r) => r.vehicle_no, { keep: fVehicle });
  const driverOptions = distinctOptions(routes.filter((r) => passes(r, "driver")), (r) => r.driver_name, { keep: fDriver });
  const activeFilters = [query, fVehicle, fDriver, fEnabled].filter(Boolean).length;
  const clearFilters = () => { setQuery(""); setFVehicle(""); setFDriver(""); setFEnabled(""); };
  const filterKey = [query, fVehicle, fDriver, fEnabled].join("|");
  const [offset, setOffset] = useClampedOffset(filtered.length, PER, filterKey);
  const pageRows = filtered.slice(offset, offset + PER);
  const selection = useBulkSelection(pageRows.map((r) => r.id), filterKey);
  const [bulkOpen, setBulkOpen] = useState(false);
  // Who rides each route: deleting a route unassigns them, and the dialog says how many.
  const assignQ = useQuery({ queryKey: ["transport-assign", "all"], queryFn: () => api.transportAssignments() });
  const ridersOn = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of assignQ.data ?? []) m.set(a.route_id, (m.get(a.route_id) ?? 0) + 1);
    return m;
  }, [assignQ.data]);
  const targetIds = selection.allMatching ? filtered.map((r) => r.id) : selection.ids;
  const ridersHit = targetIds.reduce((n, id) => n + (ridersOn.get(id) ?? 0), 0);

  function reset() { setF(EMPTY); setEditId(null); setError(""); }
  const refresh = () => { qc.invalidateQueries({ queryKey: ["transport-routes"] }); qc.invalidateQueries({ queryKey: ["transport-assign"] }); };

  const save = useMutation({
    mutationFn: () => {
      const existing = editId ? routes.find((r) => r.id === editId) : undefined;
      const was = existing?.stops ?? [];
      // Editing keeps the intermediate stops the Assign Stoppage screen set up;
      // only the two ends this form owns are rewritten.
      const middle = was.slice(1, -1);
      // ...and an end stop is only *rewritten* when its name actually changed.
      // This form owns the two names, not the pickup times or the map pins those
      // stops carry - those are set on Assign Stoppage To Route and Tracking,
      // and neither is shown here. Rebuilding both ends unconditionally meant
      // saving a fare (or saving nothing at all) silently cleared the first and
      // last stop's time, leaving the middle one's intact (TRN-050).
      const end = (stop: TransportStop | undefined, name: string): TransportStop =>
        stop && stop.name === name ? stop : { name, time: null };
      const stops = [
        end(was[0], f.from.trim()),
        ...middle,
        end(was.length > 1 ? was[was.length - 1] : undefined, f.to.trim()),
      ];
      const body = {
        name: f.name.trim(),
        vehicle_no: f.vehicle || null,
        driver_name: f.driver || null,
        // The +91 box below, filled from the driver's record and editable (BUG-255).
        driver_phone: f.phone || null,
        stops,
        fare: Number(f.fare) || 0,
        is_active: f.enabled,
      };
      return editId ? api.updateTransportRoute(editId, body) : api.createTransportRoute(body);
    },
    onSuccess: () => { refresh(); notify(editId ? "Route updated ✓" : "Route saved ✓"); reset(); setOffset(0); },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't save the route."),
  });

  const removeMany = useMutation({
    mutationFn: () => deleteEach(targetIds, api.deleteTransportRoute),
    onSuccess: (r) => { setBulkOpen(false); selection.clear(); refresh(); notify(bulkMessage(r.done === 1 ? "route" : "routes", r)); },
    onError: (e) => { setBulkOpen(false); notify(e instanceof Error ? e.message : "Couldn't delete the routes."); },
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteTransportRoute(id),
    onSuccess: () => { setConfirmDel(null); refresh(); notify("Route deleted ✓"); },
    onError: (e) => { setConfirmDel(null); setError(e instanceof Error ? e.message : "Couldn't delete the route."); },
  });

  function submit() {
    setError("");
    if (!f.name.trim()) return setError("Route Name is required.");
    if (!f.from.trim()) return setError("Route From is required.");
    if (!f.to.trim()) return setError("Route To is required.");
    if (!f.vehicle) return setError("Please select a vehicle.");
    if (!f.driver) return setError("Please select a driver.");
    // Words, as the API holds them (BUG-253); a value the edit leaves alone is not re-judged.
    const was = editId ? routes.find((r) => r.id === editId) : undefined;
    const same = (a: string, b?: string | null) => a.trim().replace(/\s+/g, " ").toLowerCase() === (b ?? "").trim().replace(/\s+/g, " ").toLowerCase();
    const nameWhy = was && same(f.name, was.name) ? null : nameProblem(f.name, "Route Name", 128);
    if (nameWhy) return setError(nameWhy);
    const fromWhy = was && same(f.from, was.stops?.[0]?.name) ? null : nameProblem(f.from, "Route From");
    if (fromWhy) return setError(fromWhy);
    const toWhy = was && same(f.to, was.stops?.length ? was.stops[was.stops.length - 1]!.name : "") ? null : nameProblem(f.to, "Route To");
    if (toWhy) return setError(toWhy);
    if (same(f.from, f.to)) return setError("Route From and Route To are different stops.");
    // The driver's phone: the same +91 10-digit box as every other form (BUG-255).
    if (!f.phone) return setError("Enter the driver's 10-digit mobile number.");
    if (!isIndianPhone(f.phone) && !(was && sanitizePhone(was.driver_phone ?? "") === f.phone)) return setError("The driver's phone is a 10-digit Indian mobile number, starting 6 to 9.");
    if (f.fare && Number(f.fare) > 100000) return setError("The fare is a monthly amount from 0 to 1,00,000.");
    save.mutate();
  }

  function startEdit(r: TransportRoute) {
    setEditId(r.id);
    setF({
      name: r.name,
      from: r.stops?.[0]?.name ?? "",
      to: r.stops?.length ? r.stops[r.stops.length - 1]!.name : "",
      vehicle: r.vehicle_no ?? "",
      driver: r.driver_name ?? "",
      phone: sanitizePhone(r.driver_phone ?? "") || driverPhone(r.driver_name ?? ""),
      fare: String(r.fare ?? ""),
      enabled: r.is_active,
    });
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Routes"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">{editId ? `Edit Route — ${f.name || "…"}` : "Add Transport Route"}</h2>
          {editId && <button onClick={reset} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-700"><X className="h-4 w-4" /> Cancel edit</button>}
        </div>
        <div className="grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Route Name</Lbl><input maxLength={128} value={f.name} onChange={(e) => { setF({ ...f, name: e.target.value }); setError(""); }} placeholder="Enter Name" className={inp} /></div>
          <div><Lbl req>Route From</Lbl><input maxLength={80} value={f.from} onChange={(e) => { setF({ ...f, from: e.target.value }); setError(""); }} placeholder="Enter Route From" className={inp} /></div>
          <div><Lbl req>Route To</Lbl><input maxLength={80} value={f.to} onChange={(e) => { setF({ ...f, to: e.target.value }); setError(""); }} placeholder="Enter Route To" className={inp} /></div>
        </div>
        <div className="mt-4 grid items-end gap-4 lg:grid-cols-5">
          <div>
            <Lbl req>Select Vehicle</Lbl>
            <Sel label="Select Vehicle" value={f.vehicle} onChange={(v) => { setF({ ...f, vehicle: v }); setError(""); }} options={f.vehicle && !enabledVehicleNumbers.includes(f.vehicle) ? [f.vehicle, ...enabledVehicleNumbers] : enabledVehicleNumbers} placeholder={enabledVehicleNumbers.length ? "Select…" : "No vehicles yet"} />
          </div>
          <div>
            <Lbl req>Select Driver</Lbl>
            <Sel label="Select Driver" value={f.driver} onChange={(v) => { setF({ ...f, driver: v, phone: driverPhone(v) || f.phone }); setError(""); }} options={driverNames} placeholder={driverNames.length ? "Select…" : "No drivers yet"} />
          </div>
          <div><Lbl req>Driver Phone</Lbl><PhoneInput value={f.phone} onChange={(v) => { setF({ ...f, phone: v }); setError(""); }} /></div>
          <div><Lbl>Monthly Fare (₹)</Lbl><input value={f.fare} onChange={(e) => setF({ ...f, fare: e.target.value.replace(/[^0-9]/g, "").slice(0, 6) })} inputMode="numeric" placeholder="e.g. 1200" className={inp} /></div>
          <div className="pb-2.5"><Check label="Enabled" checked={f.enabled} onChange={() => setF({ ...f, enabled: !f.enabled })} /></div>
        </div>
        {(enabledVehicleNumbers.length === 0 || driverNames.length === 0) && (
          <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
            Add a bus on <Link href="/transport/vehicle" className="font-semibold underline">Vehicles</Link> and a driver on{" "}
            <Link href="/transport/driver" className="font-semibold underline">Drivers</Link> first — a route picks from those lists.
          </p>
        )}
        {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</p>}
        <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} disabled={save.isPending} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{save.isPending ? "Saving…" : editId ? "Save Changes" : "Submit"}</button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Transport Route List</h2>
        <div className="mb-3 space-y-3">
          <FilterBar active={activeFilters} onClear={clearFilters}>
            <FilterSearch value={query} onChange={setQuery} placeholder="Route, stop, vehicle or driver" />
            <FilterSelect label="Vehicle" value={fVehicle} onChange={setFVehicle} options={vehicleOptions} allLabel="All vehicles" />
            <FilterSelect label="Driver" value={fDriver} onChange={setFDriver} options={driverOptions} allLabel="All drivers" />
            <FilterSelect label="Status" value={fEnabled} onChange={setFEnabled} options={[{ value: "true", label: "Enabled" }, { value: "false", label: "Disabled" }]} allLabel="Any" />
          </FilterBar>
          <BulkActionBar selection={selection} total={filtered.length} noun="routes">
            <BulkDeleteButton onClick={() => setBulkOpen(true)} />
          </BulkActionBar>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[1000px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="w-10 px-4 py-3"><SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every route on this page" /></th>
                <th className="px-4 py-3">Name</th><th className="px-4 py-3">Route From</th><th className="px-4 py-3">Route To</th><th className="px-4 py-3">Vehicle Name</th><th className="px-4 py-3">Driver Name</th><th className="px-4 py-3">Fare</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-400">{routesQ.isLoading ? "Loading…" : routesQ.isError ? "Couldn't load routes." : routes.length ? "No routes match your filters" : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} data-route={r.name} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3"><SelectCheckbox checked={selection.isSelected(r.id)} onChange={() => selection.toggle(r.id)} label={`Select ${r.name}`} /></td>
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 text-ink-700">{firstStop(r)}</td>
                  <td className="px-4 py-3 text-ink-700">{lastStop(r)}</td>
                  <td className="px-4 py-3 text-ink-700">{r.vehicle_no ?? "N/A"}</td>
                  <td className="px-4 py-3 text-ink-700">{r.driver_name ?? "N/A"}</td>
                  <td className="px-4 py-3 tabular-nums text-ink-700">{r.fare ? `₹${r.fare.toLocaleString("en-IN")}` : "—"}</td>
                  <td className="px-4 py-3 text-ink-700">{fmtCreated(r.created_at ?? null)}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.is_active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.is_active ? "Yes" : "No"}</span></td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1">
                      <button onClick={() => startEdit(r)} title={`Edit ${r.name}`} aria-label={`Edit ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-brand-500 transition hover:bg-brand-50"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => setConfirmDel(r)} title={`Delete ${r.name}`} aria-label={`Delete ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 text-sm text-slate-500">{filtered.length} of {routes.length} routes</div>
        <Pager offset={offset} limit={PER} total={filtered.length} onOffset={setOffset} />
      </section>

      {confirmDel && (
        <ConfirmModal
          title="Delete this route?"
          message={<>“{confirmDel.name}” will be removed and every student assigned to it loses their seat{ridersOn.get(confirmDel.id) ? <> ({ridersOn.get(confirmDel.id)} now)</> : null}.</>}
          confirmLabel="Delete" tone="danger"
          onClose={() => setConfirmDel(null)}
          onConfirm={() => remove.mutate(confirmDel.id)}
        />
      )}

      {bulkOpen && (
        <BulkDeleteDialog
          count={selection.count(filtered.length)}
          noun={selection.count(filtered.length) === 1 ? "route" : "routes"}
          consequence={`Each route is removed permanently and every student assigned to it is unassigned and loses their seat${assignQ.isSuccess ? ` (${ridersHit} student${ridersHit === 1 ? "" : "s"} across these routes)` : ""}.`}
          allMatching={selection.allMatching}
          busy={removeMany.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => removeMany.mutate()}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
