"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bus, Plus, Trash2, MapPin, User, Phone, IndianRupee, X, UserPlus, Loader2,
} from "lucide-react";
import { api, fetchAllPages, type TransportRoute, type StudentRecord } from "@skolar/api";
import { Card, PageHeader, Spinner, EmptyState, ErrorState, StatCard, StatsBar } from "@principal/components/ui";
import { ConfirmModal } from "@principal/components/actions";
import { useModuleRecords } from "@principal/lib/records";
import { PhoneInput, isIndianPhone, sanitizePhone } from "@principal/components/forms";
import { SEATS_MAX, nameProblem, normVehicleNo, stopOption, tripLines, vehicleNoProblem } from "@principal/lib/transport-rules";

export default function TransportPage() {
  const qc = useQueryClient();
  const [showRoute, setShowRoute] = useState(false);
  const [assignTo, setAssignTo] = useState<TransportRoute | null>(null);

  const routesQ = useQuery({ queryKey: ["transport-routes"], queryFn: () => api.transportRoutes() });
  const assignQ = useQuery({ queryKey: ["transport-assign"], queryFn: () => api.transportAssignments() });
  const routes = routesQ.data ?? [];
  const assignments = assignQ.data ?? [];
  const countFor = (rid: string) => assignments.filter((a) => a.route_id === rid).length;

  // Deleting asks in the page first (BUG-254): confirm() is blocked in some browsers, and the route takes its riders with it.
  const [confirmDel, setConfirmDel] = useState<TransportRoute | null>(null);
  const delRoute = useMutation({
    mutationFn: (id: string) => api.deleteTransportRoute(id),
    onSuccess: () => { setConfirmDel(null); qc.invalidateQueries({ queryKey: ["transport-routes"] }); qc.invalidateQueries({ queryKey: ["transport-assign"] }); },
    onError: () => setConfirmDel(null),
  });

  if (routesQ.isLoading) return <Spinner />;
  if (routesQ.isError) return <ErrorState message="Could not load transport routes." />;

  return (
    <>
      <PageHeader title="Transport Overview" />

      <StatsBar
        actions={<button onClick={() => setShowRoute(true)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> New Route</button>}
      >
        <StatCard value={routes.length} label="Routes" />
        <StatCard value={assignments.length} label="Students assigned" />
        <StatCard value={routes.reduce((n, r) => n + (r.stops?.length ?? 0), 0)} label="Total stops" />
      </StatsBar>

      {routes.length === 0 ? (
        <Card className="mt-6"><EmptyState title="No routes yet" hint="Create your first bus route to start assigning students." /></Card>
      ) : (
        <div className="mt-6 grid gap-5 lg:grid-cols-2">
          {routes.map((r) => (
            <Card key={r.id} className="p-0">
              <div className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
                <div className="flex items-center gap-2.5">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-600"><Bus className="h-5 w-5" /></span>
                  <div>
                    <p className="font-bold text-ink-900">{r.name}</p>
                    <p className="text-xs text-slate-400">{r.vehicle_no ?? "No vehicle"} · {countFor(r.id)} student(s)</p>
                  </div>
                </div>
                <button onClick={() => setConfirmDel(r)} aria-label={`Delete ${r.name}`} className="rounded-lg p-1.5 text-slate-300 transition hover:bg-rose-50 hover:text-rose-500"><Trash2 className="h-4 w-4" /></button>
              </div>
              <div className="grid gap-2 px-5 py-4 text-sm sm:grid-cols-2">
                <span className="inline-flex items-center gap-2 text-ink-700"><User className="h-4 w-4 text-slate-400" /> {r.driver_name ?? "—"}</span>
                <span className="inline-flex items-center gap-2 text-ink-700"><Phone className="h-4 w-4 text-slate-400" /> {r.driver_phone ? (isIndianPhone(sanitizePhone(r.driver_phone)) ? `+91 ${sanitizePhone(r.driver_phone)}` : r.driver_phone) : "—"}</span>
                <span className="inline-flex items-center gap-2 text-ink-700"><MapPin className="h-4 w-4 text-slate-400" /> {r.stops?.length ?? 0} stops</span>
                <span className="inline-flex items-center gap-2 text-ink-700"><IndianRupee className="h-4 w-4 text-slate-400" /> {r.fare ? `₹${r.fare.toLocaleString("en-IN")}` : "—"}</span>
              </div>
              {(r.stops?.length ?? 0) > 0 && (
                <div className="flex flex-wrap gap-1.5 px-5 pb-3">
                  {r.stops.map((s, i) => <span key={i} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-ink-700">{s.name}{s.time ? ` · ${s.time}` : ""}{s.drop_time ? ` · drop ${s.drop_time}` : ""}</span>)}
                </div>
              )}
              <div className="border-t border-slate-100 px-5 py-3">
                <button onClick={() => setAssignTo(r)} className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600 hover:text-brand-700"><UserPlus className="h-4 w-4" /> Assign a student</button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {confirmDel && (
        <ConfirmModal
          title="Delete this route?"
          message={<>“{confirmDel.name}” will be deleted{countFor(confirmDel.id) ? <> and its {countFor(confirmDel.id)} student(s) unassigned</> : null}. Fee invoices already raised are not cancelled.</>}
          confirmLabel="Delete route"
          tone="danger"
          busy={delRoute.isPending}
          onClose={() => setConfirmDel(null)}
          onConfirm={() => delRoute.mutate(confirmDel.id)}
        />
      )}
      {delRoute.isError && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{delRoute.error instanceof Error ? delRoute.error.message : "Could not delete the route."}</p>}
      {showRoute && <RouteModal onClose={() => setShowRoute(false)} onDone={() => qc.invalidateQueries({ queryKey: ["transport-routes"] })} />}
      {assignTo && <AssignModal route={assignTo} onClose={() => setAssignTo(null)} onDone={() => qc.invalidateQueries({ queryKey: ["transport-assign"] })} />}
    </>
  );
}

type VehicleRec = { name: string; number: string; seats?: number | string; enabled?: boolean };
type DriverRec = { name: string; phone: string };
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const FARE_MAX = 100000;

/** Seats on a vehicle record, when they are a real count (1 to 100). */
const seatsOf = (v: VehicleRec) => {
  const n = Number(v.seats);
  return Number.isInteger(n) && n >= 1 && n <= SEATS_MAX ? n : null;
};

/**
 * What is wrong with the stop lines, as the API holds them
 * (app/transport_rules.py): each line is a name in words with an optional
 * HH:MM time, no stop twice, the times going forward, and at least two stops:
 * where the bus starts and where it ends (BUG-253).
 */
function parseStopLines(text: string): { stops: { name: string; time: string | null }[]; problem: string | null } {
  const stops: { name: string; time: string | null }[] = [];
  const seen = new Set<string>();
  const lines = text.split("\n").map((l) => l.trim());
  let last: { name: string; time: string } | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!line) continue;
    const at = line.lastIndexOf("@");
    const rawName = at >= 0 ? line.slice(0, at) : line;
    const rawTime = at >= 0 ? line.slice(at + 1).trim() : "";
    const name = rawName.trim().replace(/\s+/g, " ");
    const why = nameProblem(name, "Stop name");
    if (why) return { stops, problem: `Line ${i + 1}: ${why}` };
    if (at >= 0 && !TIME.test(rawTime)) return { stops, problem: `Line ${i + 1}: the time is HH:MM in 24 hours, like 07:30.` };
    if (seen.has(name.toLowerCase())) return { stops, problem: `${name} is on the route twice.` };
    if (rawTime && last && rawTime <= last.time) return { stops, problem: `Line ${i + 1}: ${name} at ${rawTime} is not after ${last.name} at ${last.time}. List the stops in the order the bus reaches them.` };
    if (rawTime) last = { name, time: rawTime };
    seen.add(name.toLowerCase());
    stops.push({ name, time: rawTime || null });
  }
  if (stops.length < 2) return { stops, problem: "A route needs at least two stops, one per line: where it starts and where it ends." };
  return { stops, problem: null };
}

/**
 * New Route. It took any text for the bus, the driver and the driver's phone,
 * so a route could name a bus the school does not have (Principal BUG-253,
 * BUG-255). The bus and driver are picked from Manage Vehicle / Manage Driver
 * (only buses with a real registration number and seat count), the driver's
 * phone is the same +91 box every other form uses, filled from the driver's
 * record and checked as a 10-digit mobile, and each stop line is a name with an
 * optional HH:MM time; the API holds the same rules (app/transport_rules.py).
 */
function RouteModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const vehicles = useModuleRecords<VehicleRec>("transport-vehicle");
  const drivers = useModuleRecords<DriverRec>("transport-driver");
  // A bus saved before the vehicle rules ("abc123", 66666666666666 seats) is not offered.
  const buses = vehicles.rows
    .filter((v) => v.data.enabled !== false && !vehicleNoProblem(String(v.data.number ?? "")))
    .map((v) => ({ number: String(v.data.number), seats: seatsOf(v.data), name: String(v.data.name ?? "") }));
  const driverNames = drivers.rows.map((d) => String(d.data.name ?? "")).filter((n) => n && !nameProblem(n, "Driver's name"));
  const phoneOf = (name: string) => sanitizePhone(String(drivers.rows.find((d) => d.data.name === name)?.data.phone ?? "").replace(/^N\/A$/, ""));
  const [f, setF] = useState({ name: "", vehicle_no: "", driver_name: "", driver_phone: "", fare: "", stopsText: "" });
  const [err, setErr] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: () => api.createTransportRoute({
      name: f.name.trim().replace(/\s+/g, " "), vehicle_no: f.vehicle_no || undefined, driver_name: f.driver_name || undefined,
      driver_phone: f.driver_phone || undefined, fare: Number(f.fare) || 0, stops: parseStopLines(f.stopsText).stops,
    }),
    onSuccess: () => { onDone(); onClose(); },
    onError: (e) => setErr(e instanceof Error ? e.message : "Could not create the route."),
  });
  const submit = () => {
    setErr(null);
    const why = nameProblem(f.name, "Route name", 128);
    if (why) return setErr(why);
    if (!f.vehicle_no) return setErr("Pick the bus that runs this route.");
    if (vehicleNoProblem(f.vehicle_no)) return setErr("Pick the bus from Manage Vehicle.");
    if (!f.driver_name) return setErr("Pick the driver.");
    if (!f.driver_phone) return setErr("Enter the driver's 10-digit mobile number.");
    if (!isIndianPhone(f.driver_phone)) return setErr("The driver's phone is a 10-digit Indian mobile number, starting 6 to 9.");
    if (f.fare === "") return setErr("Enter the monthly fare (0 if the route is free).");
    if (!/^\d+$/.test(f.fare) || Number(f.fare) > FARE_MAX) return setErr("The fare is a monthly amount from 0 to 1,00,000.");
    const { problem } = parseStopLines(f.stopsText);
    if (problem) return setErr(problem);
    save.mutate();
  };
  const bus = buses.find((b) => normVehicleNo(b.number) === normVehicleNo(f.vehicle_no));
  return (
    <Modal title="New Route" onClose={onClose} busy={save.isPending}>
      <Field label="Route name" req><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={128} placeholder="Route 5 — North" className={inputCls} /></Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Bus" req>
          <select value={f.vehicle_no} onChange={(e) => setF({ ...f, vehicle_no: e.target.value })} className={inputCls}>
            <option value="">{vehicles.isLoading ? "Loading…" : buses.length ? "Pick a bus" : "No buses: add one on Manage Vehicle"}</option>
            {buses.map((b) => <option key={b.number} value={b.number}>{b.number}{b.name ? ` · ${b.name}` : ""}{b.seats ? ` · ${b.seats} seats` : ""}</option>)}
          </select>
          {bus && <p className="mt-1 text-xs text-slate-500">{bus.seats ? `Seats ${bus.seats}: no more students than that can be assigned.` : "Seat capacity not set on Manage Vehicle."}</p>}
        </Field>
        <Field label="Monthly fare (₹)" req><input value={f.fare} onChange={(e) => setF({ ...f, fare: e.target.value.replace(/\D/g, "").slice(0, 6) })} type="text" inputMode="numeric" placeholder="1200" className={inputCls} /></Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Driver" req>
          <select value={f.driver_name} onChange={(e) => setF({ ...f, driver_name: e.target.value, driver_phone: phoneOf(e.target.value) || f.driver_phone })} className={inputCls}>
            <option value="">{drivers.isLoading ? "Loading…" : driverNames.length ? "Pick a driver" : "No drivers: add one on Manage Driver"}</option>
            {driverNames.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
        <Field label="Driver's phone" req>
          <PhoneInput value={f.driver_phone} onChange={(v) => setF({ ...f, driver_phone: v })} placeholder="10-digit mobile" />
        </Field>
      </div>
      <Field label="Stops, in order (one per line: Name @ HH:MM, time optional)" req>
        <textarea value={f.stopsText} onChange={(e) => setF({ ...f, stopsText: e.target.value })} rows={4} placeholder={"Green Park @ 07:30\nMG Road @ 07:45\nSchool @ 08:10"} className={inputCls} />
      </Field>
      {err && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">{err}</p>}
      <ModalActions onClose={onClose} onSubmit={submit} busy={save.isPending} label="Create Route" />
    </Modal>
  );
}

function AssignModal({ route, onClose, onDone }: { route: TransportRoute; onClose: () => void; onDone: () => void }) {
  // 500 exceeds the API's limit cap of 100 and comes back a 422, so this list
  // was always empty. Page through instead of truncating.
  const studentsQ = useQuery({ queryKey: ["transport-students"], queryFn: () => fetchAllPages((l, o) => api.studentsPage(l, o)) });
  const students: StudentRecord[] = useMemo(() => studentsQ.data?.items ?? [], [studentsQ.data]);
  const [studentId, setStudentId] = useState("");
  const [stop, setStop] = useState("");
  // The drop stop (way back); starts as the pickup stop (BUG-353). Both asked
  // for by those names (Principal BUG-036).
  const [dropStop, setDropStop] = useState("");
  const [dropTouched, setDropTouched] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const stops = route.stops ?? [];
  const save = useMutation({
    mutationFn: () => api.assignTransport({ student_id: studentId, route_id: route.id, stop_name: stop, drop_stop_name: dropStop && dropStop !== stop ? dropStop : undefined }),
    onSuccess: () => { onDone(); onClose(); },
    onError: (e) => setErr(e instanceof Error ? e.message : "Could not assign the student."),
  });
  return (
    <Modal compact title={`Assign to ${route.name}`} onClose={onClose} busy={save.isPending}>
      {stops.length === 0 && (
        <p role="status" className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">This route has no stops yet, so there is nowhere for a student to board. Add its stops first.</p>
      )}
      <Field label="Student" req>
        <select value={studentId} onChange={(e) => setStudentId(e.target.value)} className={inputCls}>
          <option value="">{studentsQ.isLoading ? "Loading…" : "Select a student"}</option>
          {students.map((s) => <option key={s.id} value={s.id}>{s.first_name} {s.last_name ?? ""} {s.admission_no ? `· ${s.admission_no}` : ""}</option>)}
        </select>
      </Field>
      <Field label="Pickup stop" req>
        <select value={stop} onChange={(e) => { setStop(e.target.value); if (!dropTouched) setDropStop(e.target.value); }} className={inputCls} disabled={stops.length === 0}>
          <option value="">Select a stop</option>
          {stops.map((s, i) => <option key={i} value={s.name}>{stopOption(s, "pickup")}</option>)}
        </select>
      </Field>
      <Field label="Drop stop" req>
        <select value={dropStop} onChange={(e) => { setDropStop(e.target.value); setDropTouched(true); }} className={inputCls} disabled={stops.length === 0}>
          <option value="">Select a stop</option>
          {stops.map((s, i) => <option key={`d-${i}`} value={s.name}>{stopOption(s, "drop")}</option>)}
        </select>
      </Field>
      {(() => {
        // "Pickup: <stop> at <time> / Drop: <stop> at <time>" (Principal BUG-353, TEST 2 BUG-036).
        const trip = stop ? tripLines(stops, stop, dropStop) : null;
        return trip && <p data-trip-summary className="rounded-lg bg-brand-50 px-3 py-2 text-xs font-medium text-brand-700">{trip.pickup} / {trip.drop}</p>;
      })()}
      {err && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">{err}</p>}
      <ModalActions onClose={onClose} onSubmit={() => {
        setErr(null);
        if (!studentId) return setErr("Pick a student.");
        // A student boards somewhere: the bus has to know where to stop (BUG-256).
        if (stops.length === 0) return setErr("This route has no stops yet. Add its stops first.");
        if (!stop) return setErr("Pick the pickup stop.");
        if (!dropStop) return setErr("Pick the drop stop.");
        save.mutate();
      }} busy={save.isPending} label="Assign" />
    </Modal>
  );
}

const inputCls = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100";
function Field({ label, children, req }: { label: string; children: React.ReactNode; req?: boolean }) {
  return <div><label className="mb-1.5 block text-xs font-medium text-slate-500">{label}{req && <span className="text-rose-500"> *</span>}</label>{children}</div>;
}
/** A prompt or a short form: a small centred box. Everything else fills the area beside the sidebar. */
function Modal({ title, onClose, busy, children, compact }: { title: string; onClose: () => void; busy?: boolean; children: React.ReactNode; compact?: boolean }) {
  return (
    <div className={compact ? "fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50"} onClick={busy ? undefined : onClose}>
      <div className={compact ? "w-full max-w-lg rounded-2xl bg-white shadow-xl" : "h-full w-full overflow-y-auto bg-white shadow-xl"} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">{title}</h3>
          <button onClick={onClose} disabled={busy} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 disabled:opacity-40"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-4 px-5 py-5">{children}</div>
      </div>
    </div>
  );
}
function ModalActions({ onClose, onSubmit, busy, label }: { onClose: () => void; onSubmit: () => void; busy?: boolean; label: string }) {
  return (
    <div className="flex justify-end gap-2 pt-1">
      <button onClick={onClose} disabled={busy} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">Cancel</button>
      <button onClick={onSubmit} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">{busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : label}</button>
    </div>
  );
}
