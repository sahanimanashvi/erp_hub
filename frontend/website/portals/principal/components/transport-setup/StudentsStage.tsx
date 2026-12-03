"use client";

/**
 * Students: pick a route, then put children on it with the stop they board at.
 * The same assignment Assign Student To Route makes (one route per child; the
 * server checks the bus's seats and raises the route's fare as an invoice).
 * Each child reads "Pickup: <stop> at <time> / Drop: <stop> at <time>", from the
 * stop times set in the Routes step (Principal BUG-353, TEST 2 BUG-036).
 */

import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { api } from "@skolar/api";
import { SearchSelect } from "@principal/components/SearchSelect";
import { Block, Field, Notice, Select, errText } from "@principal/components/school-setup/kit";
import { StepFooter } from "./StepFooter";
import { useAllStudents, type TransportData } from "./data";
import { SEATS_MAX, normVehicleNo, stopOption, tripLines } from "@principal/lib/transport-rules";

export function StudentsStage({ data, goTo }: { data: TransportData; goTo: (key: string) => void }) {
  const qc = useQueryClient();
  const { routes, assignments, vehicles } = data;
  const { students, loading } = useAllStudents();

  const [routeId, setRouteId] = useState(routes[0]?.id ?? "");
  const [studentId, setStudentId] = useState("");
  const [stop, setStop] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const route = routes.find((r) => r.id === routeId);
  const onRoute = useMemo(() => assignments.filter((a) => a.route_id === routeId), [assignments, routeId]);
  const routeOf = useMemo(() => new Map(assignments.map((a) => [a.student_id, a.route_id])), [assignments]);
  // Only a real count of seats (1 to 100) is shown: 66666666666666 was (BUG-352).
  const seats = useMemo(() => {
    const v = vehicles.rows.find((x) => normVehicleNo(String(x.data.number ?? "")) === normVehicleNo(route?.vehicle_no ?? ""));
    const n = Number(v?.data.seats ?? 0);
    return Number.isInteger(n) && n >= 1 && n <= SEATS_MAX ? n : null;
  }, [route, vehicles.rows]);
  // The pickup stop (morning) and the drop stop (way back), asked for by those
  // names (Principal BUG-036, BUG-353). The drop starts as the pickup and
  // follows it until it is picked on its own.
  const [dropStop, setDropStop] = useState("");
  const [dropTouched, setDropTouched] = useState(false);
  const pickStop = (v: string) => { setStop(v); if (!dropTouched) setDropStop(v); };
  // A child already on the route: change where they board and get off.
  const [editing, setEditing] = useState<{ student_id: string; stop: string; drop: string } | null>(null);
  const saveStops = async () => {
    if (!editing) return;
    setError(null);
    if (!editing.stop) return setError("Choose the pickup stop.");
    if (!editing.drop) return setError("Choose the drop stop.");
    setBusy(true);
    try {
      await api.assignTransport({ student_id: editing.student_id, route_id: routeId, stop_name: editing.stop, drop_stop_name: editing.drop && editing.drop !== editing.stop ? editing.drop : undefined });
      setEditing(null);
      refresh();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const options = useMemo(
    () => students
      .filter((s) => routeOf.get(s.id) !== routeId)
      .map((s) => {
        const other = routeOf.get(s.id);
        const name = `${s.first_name} ${s.last_name ?? ""}`.trim();
        const otherName = other ? routes.find((r) => r.id === other)?.name : null;
        return { value: s.id, label: `${name}${s.admission_no ? ` · ${s.admission_no}` : ""}${otherName ? ` (on ${otherName})` : ""}` };
      }),
    [students, routeOf, routeId, routes],
  );

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["transport-assign"] });
    qc.invalidateQueries({ queryKey: ["fleet-tracking"] });
  };

  const add = async () => {
    setError(null);
    if (!routeId) return setError("Choose a route.");
    if (!studentId) return setError("Choose a child.");
    // A child boards somewhere: the bus has to know where to stop (BUG-256).
    // A route with no stops has nowhere to board, so nobody goes on it yet.
    const r = data.routes.find((x) => x.id === routeId);
    if ((r?.stops?.length ?? 0) === 0) return setError("This route has no stops yet. Add its stops in the Routes step first.");
    if (!stop) return setError("Choose the pickup stop.");
    if (!dropStop) return setError("Choose the drop stop.");
    setBusy(true);
    try {
      await api.assignTransport({ student_id: studentId, route_id: routeId, stop_name: stop, drop_stop_name: dropStop && dropStop !== stop ? dropStop : undefined });
      setStudentId(""); setStop(""); setDropStop(""); setDropTouched(false);
      refresh();
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (sid: string) => {
    try { await api.unassignTransport(sid); refresh(); } catch (e) { setError(errText(e)); }
  };

  if (routes.length === 0) {
    return (
      <div className="space-y-5">
        <Notice tone="error">
          There are no routes yet. <button type="button" onClick={() => goTo("routes")} className="font-semibold underline">Add a route</button> first.
        </Notice>
        <StepFooter />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <Notice>
        Choose a route, then add each child who rides it with their pickup and drop stops. A child rides one route; adding them here moves them off any other.
        {" "}Parents then see the bus on their Bus Tracker.
      </Notice>

      <Block title="Add a child to a route">
        <div className="grid items-end gap-3 sm:grid-cols-[1fr_1.4fr_1fr_1fr_auto]">
          <Field label="Route">
            <Select value={routeId} onChange={(v) => { setRouteId(v); setStop(""); setDropStop(""); setDropTouched(false); setEditing(null); }} options={routes.map((r) => ({ value: r.id, label: r.name }))} />
          </Field>
          <Field label="Child">
            <SearchSelect value={studentId} onChange={setStudentId} options={options} placeholder={loading ? "Loading students…" : "Search by name or admission no."} disabled={loading} />
          </Field>
          <Field label="Pickup stop">
            <Select value={stop} onChange={pickStop} options={(route?.stops ?? []).map((s) => ({ value: s.name, label: stopOption(s, "pickup") }))} placeholder={(route?.stops?.length ?? 0) ? "Choose…" : "Route has no stops"} />
          </Field>
          <Field label="Drop stop">
            <Select value={dropStop} onChange={(v) => { setDropStop(v); setDropTouched(true); }} options={(route?.stops ?? []).map((s) => ({ value: s.name, label: stopOption(s, "drop") }))} placeholder={(route?.stops?.length ?? 0) ? "Choose…" : "Route has no stops"} />
          </Field>
          <button type="button" onClick={() => void add()} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add
          </button>
        </div>
        {(() => {
          const trip = route && stop ? tripLines(route.stops, stop, dropStop) : null;
          return trip && <p data-trip-summary className="mt-3 text-sm font-medium text-brand-700">{trip.pickup} / {trip.drop}</p>;
        })()}
        {route && (route.stops?.length ?? 0) === 0 && (
          <div className="mt-3"><Notice tone="error">{route.name} has no stops yet, so there is nowhere for a child to board. <button type="button" onClick={() => goTo("routes")} className="font-semibold underline">Add its stops</button> first.</Notice></div>
        )}
        {error && <div className="mt-3"><Notice tone="error">{error}</Notice></div>}
      </Block>

      <Block title={`On ${route?.name ?? "this route"} (${onRoute.length}${seats ? ` of ${seats} seats` : ""})`}>
        {onRoute.length === 0 ? (
          <p className="text-sm text-slate-500">No child on this route yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100">
            {onRoute.map((a) => (
              <li key={a.student_id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-ink-900">{a.student_name ?? "—"}</p>
                  <p className="text-xs text-slate-500">{(() => { const trip = tripLines(route?.stops, a.stop_name, a.drop_stop_name); return trip ? `${trip.pickup} / ${trip.drop}` : "No stop set"; })()}{a.admission_no ? ` · ${a.admission_no}` : ""}</p>
                </div>
                {editing?.student_id === a.student_id ? (
                  <div className="flex flex-wrap items-end gap-2">
                    <Field label="Pickup stop" className="w-44">
                      <Select value={editing.stop} onChange={(v) => setEditing({ ...editing, stop: v, drop: editing.drop || v })} options={(route?.stops ?? []).map((s) => ({ value: s.name, label: stopOption(s, "pickup") }))} placeholder="Choose…" />
                    </Field>
                    <Field label="Drop stop" className="w-44">
                      <Select value={editing.drop} onChange={(v) => setEditing({ ...editing, drop: v })} options={(route?.stops ?? []).map((s) => ({ value: s.name, label: stopOption(s, "drop") }))} placeholder="Choose…" />
                    </Field>
                    <button type="button" onClick={() => void saveStops()} disabled={busy || !editing.stop || !editing.drop} className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-brand-600 px-3 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60">{busy && <Loader2 className="h-4 w-4 animate-spin" />} Save stops</button>
                    <button type="button" onClick={() => setEditing(null)} aria-label="Cancel" className="grid h-10 w-10 place-items-center rounded-lg text-slate-500 hover:bg-slate-100"><X className="h-4 w-4" /></button>
                  </div>
                ) : (
                  <div className="flex shrink-0 gap-1">
                    <button type="button" onClick={() => { setError(null); setEditing({ student_id: a.student_id, stop: a.stop_name ?? "", drop: a.drop_stop_name ?? a.stop_name ?? "" }); }} aria-label={`Change ${a.student_name}'s stops`} className="grid h-8 w-8 place-items-center rounded-lg text-brand-600 transition hover:bg-brand-50"><Pencil className="h-4 w-4" /></button>
                    <button type="button" onClick={() => void remove(a.student_id)} aria-label={`Take ${a.student_name} off the route`} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Block>

      <StepFooter />
    </div>
  );
}
