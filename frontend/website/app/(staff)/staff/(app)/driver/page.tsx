"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type DriverRoute } from "@skolar/api";
import { BellRing, Bus, Loader2, MapPin, Navigation, Square } from "lucide-react";
import { Card, PageHeader } from "@staff/components/ui";

/**
 * My Bus Route, for a driver. Start the morning pickup or the afternoon drop and keep this page open: the phone's
 * position is the bus's position on the school's Live Tracking and the parents' Bus Tracker, and families are told
 * when the bus is near their stop. End the trip at the last stop.
 */

const SEND_EVERY_MS = 15_000;
const SEND_IF_MOVED_M = 50;

function metres(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const r = (x: number) => (x * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 6_371_000 * 2 * Math.asin(Math.sqrt(h));
}

export default function DriverPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["driver-routes"], queryFn: api.myDriverRoutes });
  const routes = q.data ?? [];
  return (
    <>
      <PageHeader title="My Bus Route" subtitle="Start a trip and keep this page open; the bus's position and the stop alerts come from this phone." />
      {q.isLoading ? (
        <p className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
      ) : routes.length === 0 ? (
        <Card><p className="py-8 text-center text-sm text-slate-500">You are not set as the driver of any route. The school office sets this in Transport, Drivers &amp; Alerts.</p></Card>
      ) : (
        <div className="space-y-6">
          {routes.map((r) => <RouteCard key={r.route_id} route={r} onChange={() => qc.invalidateQueries({ queryKey: ["driver-routes"] })} />)}
        </div>
      )}
    </>
  );
}

function RouteCard({ route, onChange }: { route: DriverRoute; onChange: () => void }) {
  const [state, setState] = useState<{ sharing: boolean; error: string; sentAt: string | null; lastStop: string | null; accuracy: number | null; alerts: string[] }>(
    { sharing: false, error: "", sentAt: null, lastStop: route.last?.last_stop ?? null, accuracy: null, alerts: [] },
  );
  const watch = useRef<number | null>(null);
  const last = useRef<{ lat: number; lng: number; t: number } | null>(null);
  const lock = useRef<{ release: () => Promise<void> } | null>(null);
  const starting = useRef(false);
  const trip = route.trip;

  function stop() {
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    watch.current = null;
    lock.current?.release().catch(() => undefined);
    lock.current = null;
    setState((s) => ({ ...s, sharing: false }));
  }

  async function share(tripId: string) {
    if (!("geolocation" in navigator)) {
      setState((s) => ({ ...s, error: "This phone's browser cannot share its location." }));
      return;
    }
    // Starting the trip and the refetch after it both ask; one watch is enough.
    if (watch.current !== null || starting.current) return;
    starting.current = true;
    try {
      // Keep the screen on, so the phone does not stop sending when it would dim.
      const wl = (navigator as Navigator & { wakeLock?: { request: (t: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock;
      lock.current = wl ? await wl.request("screen") : null;
    } catch {
      lock.current = null;
    }
    setState((s) => ({ ...s, sharing: true, error: "" }));
    watch.current = navigator.geolocation.watchPosition(
      async (pos) => {
        const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        const prev = last.current;
        if (prev && Date.now() - prev.t < SEND_EVERY_MS && metres(prev, here) < SEND_IF_MOVED_M) return;
        last.current = { ...here, t: Date.now() };
        try {
          const r = await api.driverPing({
            trip_id: tripId, ...here, accuracy_m: pos.coords.accuracy,
            speed_kmph: pos.coords.speed !== null ? Math.round(pos.coords.speed * 3.6) : null,
            heading_deg: pos.coords.heading !== null && !Number.isNaN(pos.coords.heading) ? Math.round(pos.coords.heading) : null,
          });
          setState((s) => ({
            ...s, error: "", sentAt: r.recorded_at, lastStop: r.last_stop ?? s.lastStop, accuracy: Math.round(pos.coords.accuracy),
            alerts: [...r.alerts.map((a) => `${a.stop}: ${a.families} famil${a.families === 1 ? "y" : "ies"} told`), ...s.alerts],
          }));
        } catch (e) {
          const msg = (e as { error?: { message?: string } })?.error?.message ?? "Could not send the position; retrying";
          setState((s) => ({ ...s, error: msg }));
          if (/ended|no trip/i.test(msg)) stop();
        }
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          // Blocked: this watch will never produce a position. The box used to
          // stay green and read "sharing this phone's location" with the red
          // "Location is blocked" line under it, so a driver who missed the red
          // line drove the route believing parents could see the bus — and
          // there was no way back either, because Share location only renders
          // when `sharing` is false. Drop the watch, say plainly that nothing
          // is being shared, and let the button pick it up again once they have
          // allowed the site. Reloading the page used to be the only cure, and
          // nothing on screen said so (TRN-097).
          if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
          watch.current = null;
          lock.current?.release().catch(() => undefined);
          lock.current = null;
          setState((s) => ({ ...s, sharing: false, error: "Location is blocked. Allow location for this site in the browser settings." }));
          return;
        }
        setState((s) => ({ ...s, error: "Waiting for a GPS fix…" }));
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 30_000 },
    );
    starting.current = false;
  }

  // A trip already running (the page was reloaded): pick the sharing back up.
  useEffect(() => {
    if (trip) void share(trip.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip?.id]);
  // Stop watching only when the page is left, not when the route is refetched.
  useEffect(() => () => {
    if (watch.current !== null) navigator.geolocation.clearWatch(watch.current);
    lock.current?.release().catch(() => undefined);
  }, []);

  const start = useMutation({
    mutationFn: (direction: "pickup" | "drop") => api.startTrip(route.route_id, direction),
    onSuccess: (t) => { onChange(); void share(t.id); },
    onError: (e) => setState((s) => ({ ...s, error: (e as { error?: { message?: string } })?.error?.message ?? "Could not start the trip" })),
  });
  const end = useMutation({
    mutationFn: () => api.endTrip(trip!.id),
    onSuccess: () => { stop(); last.current = null; setState((s) => ({ ...s, alerts: [], sentAt: null })); onChange(); },
  });

  const stops = trip?.direction === "drop" ? [...route.stops].reverse() : route.stops;
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-ink-900"><Bus className="h-5 w-5 text-brand-600" /> {route.name}</h2>
          <p className="text-sm text-slate-500">{[route.vehicle_no, `${route.riders} student${route.riders === 1 ? "" : "s"}`, `${route.stops.length} stop${route.stops.length === 1 ? "" : "s"}`].filter(Boolean).join(" · ")}</p>
        </div>
        {trip ? (
          <button type="button" disabled={end.isPending} onClick={() => end.mutate()} className="inline-flex h-11 items-center gap-2 rounded-xl bg-rose-600 px-5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60">
            <Square className="h-4 w-4" /> End trip
          </button>
        ) : (
          <div className="flex gap-2">
            <button type="button" disabled={start.isPending} onClick={() => start.mutate("pickup")} className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
              <Navigation className="h-4 w-4" /> Start pickup
            </button>
            <button type="button" disabled={start.isPending} onClick={() => start.mutate("drop")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 px-5 text-sm font-semibold text-ink-800 hover:border-brand-300 disabled:opacity-60">
              <Navigation className="h-4 w-4" /> Start drop
            </button>
          </div>
        )}
      </div>
      {trip && (
        <div className={`mt-4 rounded-xl px-4 py-3 text-sm ${state.sharing ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`} role="status">
          <p className="font-semibold">
            {trip.direction === "pickup" ? "Pickup" : "Drop"} trip running · {state.sharing ? "sharing this phone's location" : "location not being shared"}
          </p>
          <p className="text-xs">
            {state.sentAt ? `Last sent ${new Date(state.sentAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}` : "Waiting for the first position…"}
            {state.accuracy !== null && ` · accurate to ${state.accuracy} m`}
            {state.lastStop && ` · passed ${state.lastStop}`}
          </p>
          {!state.sharing && <button type="button" onClick={() => share(trip.id)} className="mt-2 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">Share location</button>}
        </div>
      )}
      {state.error && <p className="mt-3 text-sm text-rose-600">{state.error}</p>}
      {state.alerts.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-slate-600">
          {state.alerts.slice(0, 6).map((a, i) => <li key={i} className="flex items-center gap-1.5"><BellRing className="h-3.5 w-3.5 text-brand-600" /> {a}</li>)}
        </ul>
      )}
      <ol className="mt-5 space-y-3">
        {stops.map((s, i) => (
          <li key={s.name} className="flex gap-3">
            <span className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-bold ${s.name === state.lastStop ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600"}`}>{i + 1}</span>
            <div className="min-w-0">
              <p className="font-semibold text-ink-900">
                {s.name} {s.time && <span className="text-xs font-normal text-slate-500">{s.time}</span>}
                {!s.located && <span className="ml-2 inline-flex items-center gap-1 text-xs font-normal text-amber-700"><MapPin className="h-3 w-3" /> not on the map, no alert</span>}
              </p>
              <p className="text-xs text-slate-500">{s.students.length ? s.students.map((x) => `${x.name}${x.class ? ` (${x.class})` : ""}`).join(", ") : "No students"}</p>
            </div>
          </li>
        ))}
      </ol>
      {route.unassigned_stop.length > 0 && <p className="mt-4 text-xs text-slate-500">On this bus with no stop set: {route.unassigned_stop.map((x) => x.name).join(", ")}</p>}
    </Card>
  );
}
