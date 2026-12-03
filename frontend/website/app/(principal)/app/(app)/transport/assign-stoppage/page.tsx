"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "@principal/link";
import { ArrowDown, ArrowUp, ChevronDown, Plus, Trash2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type TransportStop } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useModuleRecords } from "@principal/lib/records";

/**
 * Assign Stoppage To Route.
 *
 * The screen used to offer six invented routes, eight invented stoppages and a
 * Save button that only raised a toast. It edits the real route now: the routes
 * come from `/api/erp/transport/routes`, the stoppages from the Manage Stoppage
 * screen, and Save writes the list back as `stops` — in order, because the order
 * IS the route. A bus visits stops in sequence, so the list is ordered and
 * reorderable rather than a set of checkboxes.
 *
 * A stop has a pickup time (the morning run) and a drop-off time (the way home,
 * Principal BUG-353 / TEST 2 BUG-036); both are optional and kept on save.
 */

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type StoppageData = { name: string; enabled?: boolean };

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}

export default function AssignStoppageToRoutePage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  const routesQ = useQuery({ queryKey: ["transport-routes"], queryFn: () => api.transportRoutes() });
  const routes = useMemo(() => routesQ.data ?? [], [routesQ.data]);
  const stoppages = useModuleRecords<StoppageData>("transport-stoppage");
  const stopNames = useMemo(
    () => stoppages.rows.map((r) => String(r.data.name ?? "")).filter(Boolean),
    [stoppages.rows],
  );

  const [routeId, setRouteId] = useState("");
  const [stops, setStops] = useState<TransportStop[]>([]);
  const [pick, setPick] = useState("");
  const [time, setTime] = useState("");
  const [dropTime, setDropTime] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [error, setError] = useState("");

  const route = routes.find((r) => r.id === routeId);

  // Load the route's own stops whenever the selection changes — the editor
  // starts from what the route actually has, not an empty list. Including the
  // map position: this screen does not show it, but it reads the stops and
  // writes them back, so dropping it here wiped every pin on the route the
  // moment anyone pressed Save (TRN-058).
  useEffect(() => {
    setStops(route
      ? (route.stops ?? []).map((s) => ({ name: s.name, time: s.time ?? null, drop_time: s.drop_time ?? null, lat: s.lat ?? null, lng: s.lng ?? null }))
      : []);
    setError("");
    setWarnings([]);
  }, [route]);

  const save = useMutation({
    mutationFn: () => api.updateTransportRoute(routeId, { stops }),
    onSuccess: (saved) => {
      // Drop-off times not after school ends are saved, and said (BUG-353).
      setWarnings(saved?.warnings ?? []);
      qc.invalidateQueries({ queryKey: ["transport-routes"] });
      notify(`Stoppages saved to ${route?.name ?? "the route"} ✓`);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't save the stoppages."),
  });

  function add() {
    setError("");
    if (!routeId) return setError("Please select a route.");
    if (!pick) return setError("Pick a stoppage to add.");
    if (stops.some((s) => s.name === pick)) return setError(`“${pick}” is already on this route.`);
    setStops((p) => [...p, { name: pick, time: time || null, drop_time: dropTime || null }]);
    setPick(""); setTime(""); setDropTime("");
  }
  function move(i: number, by: number) {
    setStops((p) => {
      const next = [...p];
      const j = i + by;
      if (j < 0 || j >= next.length) return p;
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  }
  const removeAt = (i: number) => setStops((p) => p.filter((_, k) => k !== i));

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Route Stops"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Choose a Route</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <Lbl req>Route Name</Lbl>
            <div className="relative">
              <select aria-label="Route Name" value={routeId} onChange={(e) => setRouteId(e.target.value)} className={`${inp} appearance-none pr-9 ${routeId ? "" : "text-slate-400"}`}>
                <option value="">{routesQ.isLoading ? "Loading…" : routes.length ? "Select…" : "No routes yet"}</option>
                {routes.map((r) => <option key={r.id} value={r.id} className="text-ink-800">{r.name}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            </div>
          </div>
        </div>
        {stopNames.length === 0 && (
          <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
            No stoppages on file — add them on <Link href="/transport/stoppage" className="font-semibold underline">Bus Stops</Link> first.
          </p>
        )}
      </section>

      {route && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
            Stoppage Sequence <span className="font-normal text-slate-400">· {route.name}</span>
          </h2>

          <div className="grid items-end gap-4 sm:grid-cols-[minmax(0,1fr)_160px_160px_auto]">
            <div>
              <Lbl>Add Stoppage</Lbl>
              <div className="relative">
                <select aria-label="Add Stoppage" value={pick} onChange={(e) => { setPick(e.target.value); setError(""); }} className={`${inp} appearance-none pr-9 ${pick ? "" : "text-slate-400"}`}>
                  <option value="">Select…</option>
                  {stopNames.map((s) => <option key={s} value={s} className="text-ink-800">{s}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              </div>
            </div>
            <div><Lbl>Pickup Time</Lbl><input type="time" aria-label="Pickup Time" value={time} onChange={(e) => setTime(e.target.value)} className={inp} /></div>
            <div><Lbl>Drop-off Time</Lbl><input type="time" aria-label="Drop-off Time" value={dropTime} onChange={(e) => setDropTime(e.target.value)} className={inp} /></div>
            <button onClick={add} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-5 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><Plus className="h-4 w-4" /> Add</button>
          </div>

          <ol className="mt-5 space-y-2">
            {stops.length === 0 ? (
              <li className="rounded-xl border border-dashed border-slate-200 px-4 py-8 text-center text-sm text-slate-400">No stoppages on this route yet.</li>
            ) : stops.map((s, i) => (
              <li key={`${s.name}-${i}`} data-stop={s.name} className="flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/50 px-4 py-3">
                <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-brand-50 text-xs font-bold text-brand-700">{i + 1}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink-800">{s.name}</span>
                {s.time && <span className="shrink-0 text-xs text-slate-500">Pickup {s.time}</span>}
                {s.drop_time && <span className="shrink-0 text-xs text-slate-500">Drop-off {s.drop_time}</span>}
                <button onClick={() => move(i, -1)} disabled={i === 0} title={`Move ${s.name} up`} aria-label={`Move ${s.name} up`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
                <button onClick={() => move(i, 1)} disabled={i === stops.length - 1} title={`Move ${s.name} down`} aria-label={`Move ${s.name} down`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 bg-white text-slate-500 transition hover:bg-slate-50 disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
                <button onClick={() => removeAt(i)} title={`Remove ${s.name}`} aria-label={`Remove ${s.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-rose-100 bg-white text-rose-500 transition hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
              </li>
            ))}
          </ol>

          {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</p>}
          {warnings.length > 0 && <p role="status" data-drop-warnings className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">Saved. {warnings.join(" ")}</p>}
          <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
            <button onClick={() => { if (stops.length < 2) return setError("A route needs at least two stops: where it starts and where it ends."); setError(""); save.mutate(); }} disabled={save.isPending} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{save.isPending ? "Saving…" : "Save Stoppage"}</button>
          </div>
        </section>
      )}

      <Toast message={toast} />
    </div>
  );
}
