"use client";

/**
 * Routes: a route's name, bus, driver, fare and its stops in order, on one
 * form. The Transport screens split this over Manage Transport Route and
 * Assign Stoppage To Route; it saves to the same route through the same API.
 *
 * A stop's map location (placed in the GPS step) is kept when the route is
 * edited here: stops are matched by name and keep their lat/lng.
 *
 * Each stop has two times: the pickup on the morning run (home to school) and
 * the drop-off on the way home (school to home), Principal BUG-353 and TEST 2
 * BUG-036. Both are optional HH:MM; the API warns, and this form shows, when a
 * drop-off is not after the school day ends.
 */

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { api, type TransportRoute, type TransportStop } from "@skolar/api";
import { Block, Field, Notice, RemoveButton, Select, errText, inputCls } from "@principal/components/school-setup/kit";
import { StepFooter } from "./StepFooter";
import { blank, type TransportData } from "./data";
import { PhoneInput, isIndianPhone, sanitizePhone } from "@principal/components/forms";
import { nameProblem, vehicleNoProblem } from "@principal/lib/transport-rules";

const EMPTY = { name: "", vehicle: "", driver: "", phone: "", fare: "" };

export function RoutesStage({ data, goTo }: { data: TransportData; goTo: (key: string) => void }) {
  const qc = useQueryClient();
  const { routes, vehicles, drivers, stoppages } = data;
  const driverNames = useMemo(() => drivers.rows.map((d) => String(d.data.name)).filter(Boolean), [drivers.rows]);
  const phoneOf = (name: string) => sanitizePhone(blank(drivers.rows.find((d) => d.data.name === name)?.data.phone));
  const stopNames = useMemo(() => stoppages.rows.map((s) => String(s.data.name)).filter(Boolean), [stoppages.rows]);

  const [f, setF] = useState(EMPTY);
  const busOptions = useMemo(
    // A disabled bus is not offered, unless it is the one this route already has.
    () => vehicles.rows
      .filter((v) => v.data.enabled !== false || String(v.data.number) === f.vehicle)
      // A bus saved before the vehicle rules, without a real registration, is not offered (BUG-253).
      .filter((v) => !vehicleNoProblem(String(v.data.number ?? "")) || String(v.data.number) === f.vehicle)
      .map((v) => ({ value: String(v.data.number), label: `${v.data.name} · ${v.data.number}` })),
    [vehicles.rows, f.vehicle],
  );
  const [stops, setStops] = useState<TransportStop[]>([]);
  const [pick, setPick] = useState("");
  const [time, setTime] = useState("");
  const [dropTime, setDropTime] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // What the API said about the saved route's drop-off times (not after school ends).
  const [warnings, setWarnings] = useState<string[]>([]);

  const reset = () => { setF(EMPTY); setStops([]); setPick(""); setTime(""); setDropTime(""); setEditId(null); setError(null); };

  const edit = (r: TransportRoute) => {
    setEditId(r.id);
    setF({ name: r.name, vehicle: r.vehicle_no ?? "", driver: r.driver_name ?? "", phone: sanitizePhone(r.driver_phone ?? "") || phoneOf(r.driver_name ?? ""), fare: r.fare ? String(r.fare) : "" });
    setStops((r.stops ?? []).map((s) => ({ ...s })));
    setError(null);
    setWarnings([]);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const addStop = () => {
    setError(null);
    if (!pick) return setError("Pick a stop to add.");
    if (stops.some((s) => s.name === pick)) return setError(`“${pick}” is already on this route.`);
    setStops([...stops, { name: pick, time: time || null, drop_time: dropTime || null }]);
    setPick(""); setTime(""); setDropTime("");
  };
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= stops.length) return;
    const next = [...stops];
    [next[i], next[j]] = [next[j]!, next[i]!];
    setStops(next);
  };

  const save = async () => {
    setError(null);
    setWarnings([]);
    if (!f.name.trim()) return setError("Give the route a name.");
    // Words, as the API holds them (BUG-253); a name an edit leaves alone is not re-judged.
    const was = editId ? routes.find((r) => r.id === editId) : undefined;
    const nameWhy = was && was.name.trim() === f.name.trim() ? null : nameProblem(f.name, "Route name", 128);
    if (nameWhy) return setError(nameWhy);
    if (!f.vehicle) return setError("Choose the bus that runs this route.");
    if (!f.driver) return setError("Choose the driver.");
    if (stops.length < 2) return setError("A route needs at least two stops: where it starts and where it ends.");
    // The bus reaches its stops in order, so their times go forward (BUG-253).
    let last: TransportStop | null = null;
    for (const s of stops) {
      if (!s.time) continue;
      if (last?.time && s.time <= last.time) return setError(`${s.name} at ${s.time} is not after ${last.name} at ${last.time}. Put the stops in the order the bus reaches them.`);
      last = s;
    }
    // The driver's phone: the +91 10-digit box every other form uses (BUG-255).
    const phone = f.phone;
    if (!phone) return setError("Enter the driver's 10-digit mobile number.");
    if (!isIndianPhone(phone) && !(was && sanitizePhone(was.driver_phone ?? "") === phone)) return setError("The driver's phone is a 10-digit Indian mobile number, starting 6 to 9.");
    if (f.fare && Number(f.fare) > 100000) return setError("The fare is a monthly amount from 0 to 1,00,000.");
    const body = {
      name: f.name.trim(),
      vehicle_no: f.vehicle,
      driver_name: f.driver,
      driver_phone: phone || null,
      stops,
      fare: Number(f.fare) || 0,
      ...(editId ? {} : { is_active: true }),
    };
    setBusy(true);
    try {
      const saved = editId ? await api.updateTransportRoute(editId, body) : await api.createTransportRoute(body);
      setWarnings(saved?.warnings ?? []);
      qc.invalidateQueries({ queryKey: ["transport-routes"] });
      qc.invalidateQueries({ queryKey: ["fleet-tracking"] });
      reset();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (r: TransportRoute) => {
    if (!confirm(`Delete the route “${r.name}”? Its children are taken off the bus.`)) return;
    try {
      await api.deleteTransportRoute(r.id);
      qc.invalidateQueries({ queryKey: ["transport-routes"] });
      qc.invalidateQueries({ queryKey: ["transport-assign"] });
      if (editId === r.id) reset();
    } catch (e) {
      setError(errText(e));
    }
  };

  const missing = [
    !busOptions.length && { label: "buses", key: "buses" },
    !driverNames.length && { label: "drivers", key: "drivers" },
    !stopNames.length && { label: "stops", key: "stops" },
  ].filter(Boolean) as { label: string; key: string }[];

  return (
    <div className="space-y-5">
      <Notice>
        A route is one bus, its driver, and the stops it reaches in order, from the first pickup to the school.
      </Notice>

      {missing.length > 0 && (
        <Notice tone="error">
          Add {missing.map((m, i) => (
            <span key={m.key}>
              {i > 0 && (i === missing.length - 1 ? " and " : ", ")}
              <button type="button" onClick={() => goTo(m.key)} className="font-semibold underline">{m.label}</button>
            </span>
          ))} first: a route picks from those lists.
        </Notice>
      )}

      <Block title={editId ? "Edit route" : "Add a route"} action={editId ? (
        <button type="button" onClick={reset} className="inline-flex items-center gap-1 text-[13px] font-semibold text-slate-500 hover:text-ink-900"><X className="h-4 w-4" /> Cancel</button>
      ) : undefined}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Route name"><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Route 1 — North" className={inputCls} /></Field>
          <Field label="Bus"><Select value={f.vehicle} onChange={(v) => setF({ ...f, vehicle: v })} options={busOptions} placeholder={busOptions.length ? "Choose…" : "No buses yet"} /></Field>
          <Field label="Driver"><Select value={f.driver} onChange={(v) => setF({ ...f, driver: v, phone: phoneOf(v) || f.phone })} options={driverNames} placeholder={driverNames.length ? "Choose…" : "No drivers yet"} /></Field>
          <Field label="Driver's phone"><PhoneInput value={f.phone} onChange={(v) => setF({ ...f, phone: v })} /></Field>
          <Field label="Monthly fare (₹)" optional><input value={f.fare} onChange={(e) => setF({ ...f, fare: e.target.value.replace(/[^0-9]/g, "").slice(0, 6) })} inputMode="numeric" placeholder="1200" className={inputCls} /></Field>
        </div>

        <div className="mt-5">
          <p className="mb-2 text-[13px] font-medium text-ink-900">Stops, in the order the bus reaches them</p>
          {stops.length === 0 ? (
            <p className="mb-3 text-sm text-slate-500">No stops on this route yet.</p>
          ) : (
            <ol className="mb-3 space-y-2">
              {stops.map((s, i) => (
                <li key={`${s.name}-${i}`} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5">
                  <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">{i + 1}</span>
                  <span className="min-w-[8rem] flex-1 truncate text-sm font-medium text-ink-900">{s.name}</span>
                  {/* The width goes on the wrapper, not on the input: inputCls
                      already carries w-full, and a w-32 added after it does not
                      win — same specificity, and Tailwind emits w-full later. So
                      the time box stretched the whole row and squeezed the stop's
                      name, the one thing the row is for, to nothing (TRN-010). */}
                  <label className="flex w-40 shrink-0 items-center gap-1.5 text-[11px] font-medium text-slate-500">
                    Pickup
                    <input
                      type="time"
                      value={s.time ?? ""}
                      onChange={(e) => setStops(stops.map((x, j) => (j === i ? { ...x, time: e.target.value || null } : x)))}
                      aria-label={`Pickup time at ${s.name}`}
                      className={`${inputCls} h-9`}
                    />
                  </label>
                  {/* The way home: when the bus drops children here (BUG-353). */}
                  <label className="flex w-44 shrink-0 items-center gap-1.5 text-[11px] font-medium text-slate-500">
                    Drop-off
                    <input
                      type="time"
                      value={s.drop_time ?? ""}
                      onChange={(e) => setStops(stops.map((x, j) => (j === i ? { ...x, drop_time: e.target.value || null } : x)))}
                      aria-label={`Drop-off time at ${s.name}`}
                      className={`${inputCls} h-9`}
                    />
                  </label>
                  <button type="button" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up" className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
                  <button type="button" onClick={() => move(i, 1)} disabled={i === stops.length - 1} aria-label="Move down" className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 hover:bg-slate-100 disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
                  <RemoveButton onClick={() => setStops(stops.filter((_, j) => j !== i))} />
                </li>
              ))}
            </ol>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <Field label="Stop" className="w-56"><Select value={pick} onChange={setPick} options={stopNames.filter((n) => !stops.some((s) => s.name === n))} placeholder={stopNames.length ? "Choose a stop…" : "No stops yet"} /></Field>
            <Field label="Pickup time" optional className="w-36"><input type="time" aria-label="Pickup time" value={time} onChange={(e) => setTime(e.target.value)} className={inputCls} /></Field>
            <Field label="Drop-off time" optional className="w-36"><input type="time" aria-label="Drop-off time" value={dropTime} onChange={(e) => setDropTime(e.target.value)} className={inputCls} /></Field>
            <button type="button" onClick={addStop} className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-[13px] font-semibold text-ink-900 transition hover:bg-slate-50">
              <Plus className="h-4 w-4" /> Add stop
            </button>
          </div>
        </div>

        {error && <div className="mt-4"><Notice tone="error">{error}</Notice></div>}
        {warnings.length > 0 && (
          <div className="mt-4" data-drop-warnings>
            <Notice>Route saved. {warnings.join(" ")}</Notice>
          </div>
        )}
        <div className="mt-5 flex justify-end border-t border-slate-100 pt-4">
          <button type="button" onClick={() => void save()} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-5 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />} {editId ? "Save route" : "Add route"}
          </button>
        </div>
      </Block>

      <Block title={`Your routes (${routes.length})`}>
        {routes.length === 0 ? (
          <p className="text-sm text-slate-500">None yet. Add your first route above.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {routes.map((r) => (
              <li key={r.id} className="flex items-start justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink-900">
                    {r.name}
                    {!r.is_active && <span className="ml-2 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-500">Off</span>}
                  </p>
                  <p className="text-xs text-slate-500">{[r.vehicle_no, r.driver_name].filter(Boolean).join(" · ") || "No bus or driver"}</p>
                  <p className="mt-1 text-xs text-slate-600">{(r.stops ?? []).map((s) => s.name).join(" → ") || "No stops"}</p>
                  {(r.stops ?? []).some((s) => s.time || s.drop_time) && (
                    <p className="mt-0.5 text-xs text-slate-500">
                      {(r.stops ?? []).map((s) => `${s.name}: ${s.time ? `pickup ${s.time}` : "no pickup time"}, ${s.drop_time ? `drop-off ${s.drop_time}` : "no drop-off time"}`).join(" · ")}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 gap-1">
                  <button type="button" onClick={() => edit(r)} aria-label={`Edit ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-brand-600 transition hover:bg-brand-50"><Pencil className="h-4 w-4" /></button>
                  <button type="button" onClick={() => void remove(r)} aria-label={`Delete ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Block>

      <StepFooter />
    </div>
  );
}
