"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type GpsStatus, type RouteTracking, type TransportStop } from "@skolar/api";
import { BusMap, BusStatusPill, Coords, StopLine } from "@skolar/ui";
import { Bus, Loader2, MapPin, Radio, Satellite, Search, Users } from "lucide-react";
import { Card, ErrorState, PageHeader, StatCard, StatsBar } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const TABS = ["Fleet", "Students"] as const;
type Tab = (typeof TABS)[number];

/** Fleet counters, read off the same list the board shows. */
function summarise(routes: RouteTracking[]) {
  return {
    total: routes.length,
    moving: routes.filter((r) => r.status === "moving").length,
    idle: routes.filter((r) => r.status === "idle").length,
    quiet: routes.filter((r) => r.status === "offline" || r.status === "no_signal").length,
    riders: routes.reduce((n, r) => n + r.students, 0),
  };
}

export default function TrackingPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [tab, setTab] = useState<Tab>("Fleet");
  const [openRoute, setOpenRoute] = useState<string | null>(null);
  const [q, setQ] = useState("");

  // Positions move, so this refetches on its own — a tracking board that needs a
  // manual refresh is a screenshot.
  const fleetQ = useQuery({
    queryKey: ["fleet-tracking"],
    queryFn: () => api.fleetTracking(),
    refetchInterval: 30_000,
  });
  const routes = useMemo(() => fleetQ.data ?? [], [fleetQ.data]);
  const stats = useMemo(() => summarise(routes), [routes]);

  const assignmentsQ = useQuery({
    queryKey: ["transport-assignments"],
    queryFn: () => api.transportAssignments(),
    enabled: tab === "Students",
  });

  const byRoute = useMemo(
    () => new Map(routes.map((r) => [r.route_id, r] as const)),
    [routes],
  );

  const riders = useMemo(() => {
    const rows = (assignmentsQ.data ?? []) as Array<Record<string, unknown>>;
    const needle = q.trim().toLowerCase();
    return rows
      .map((a) => ({
        student_id: String(a.student_id ?? ""),
        name: String(a.student_name ?? "—"),
        adm: a.admission_no ? String(a.admission_no) : null,
        stop: a.stop_name ? String(a.stop_name) : null,
        route: byRoute.get(String(a.route_id ?? "")),
      }))
      .filter((r) =>
        !needle ||
        [r.name, r.adm ?? "", r.stop ?? "", r.route?.route_name ?? ""].some((x) =>
          x.toLowerCase().includes(needle),
        ),
      );
  }, [assignmentsQ.data, byRoute, q]);

  /** Office-side position entry, for a vehicle with no device of its own. */
  const pingMut = useMutation({
    mutationFn: ({ routeId, lat, lng, stop }: { routeId: string; lat: number; lng: number; stop?: string }) =>
      api.recordBusPing(routeId, { lat, lng, last_stop: stop }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["fleet-tracking"] });
      notify("Position recorded ✓");
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't record the position"),
  });

  // Which GPS provider is behind the tracker boxes, and whether it is live.
  const gpsQ = useQuery({ queryKey: ["gps-status"], queryFn: () => api.gpsStatus() });

  /** Link a route to its GPS tracker, or set where its stops are. */
  const routeMut = useMutation({
    mutationFn: ({ routeId, body }: { routeId: string; body: { gps_device_id?: string | null; stops?: TransportStop[] } }) =>
      api.updateTransportRoute(routeId, body),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["fleet-tracking"] });
      qc.invalidateQueries({ queryKey: ["transport-routes"] });
      notify("gps_device_id" in v.body ? "GPS tracker saved" : "Stop locations saved");
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't save the route"),
  });

  return (
    <div className="w-full space-y-6">
      <PageHeader title="Live Bus Tracking" />

      {/* On a phone the tiles take their own row, or the Live chip squeezes their labels away. */}
      <StatsBar
        className="max-sm:[&>div:first-child]:basis-full"
        actions={
          <span className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-xs font-semibold text-ink-700 ring-1 ring-slate-200">
            <Radio className="h-4 w-4 text-brand-600" /> Live · refreshes every 30s
          </span>
        }
      >
        {[
          { label: "Buses", value: stats.total },
          { label: "On the move", value: stats.moving },
          { label: "Stopped", value: stats.idle },
          { label: "Not reporting", value: stats.quiet },
        ].map((s) => <StatCard key={s.label} label={s.label} value={fleetQ.isLoading ? "—" : s.value} />)}
      </StatsBar>

      <div className="flex gap-2">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
              tab === t ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white shadow-sm" : "bg-white text-ink-700 ring-1 ring-slate-200 hover:bg-slate-50"
            }`}
          >
            {t === "Fleet" ? "Bus Tracker" : "Student Tracker"}
          </button>
        ))}
      </div>

      {fleetQ.isError ? (
        <Card><ErrorState message="Couldn't load tracking. If Transport was just deployed, the backend may still be running the previous build." /></Card>
      ) : fleetQ.isLoading ? (
        <Card><p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading the fleet…</p></Card>
      ) : routes.length === 0 ? (
        <Card>
          <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
            No bus routes exist yet. <Link href="/transport-setup" className="font-semibold underline">Set up transport</Link> step by step (buses, drivers, stops, routes, children, GPS) and they will appear here.
          </p>
        </Card>
      ) : tab === "Fleet" ? (
        <div className="space-y-4">
          <BusMap
            className="h-80"
            buses={routes.filter((r) => r.last).map((r) => ({
              id: r.route_id,
              label: `${r.route_name}${r.vehicle_no ? ` · ${r.vehicle_no}` : ""}`,
              lat: r.last!.lat, lng: r.last!.lng, status: r.status, heading: r.last!.heading_deg,
            }))}
          />
          {routes.map((r) => (
            <Card key={r.route_id} className="p-0">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
                <div className="min-w-0">
                  <h2 className="flex flex-wrap items-center gap-2 font-bold text-ink-900">
                    {r.route_name}
                    {r.vehicle_no && <span className="rounded-lg bg-slate-100 px-2 py-0.5 font-mono text-xs text-ink-700">{r.vehicle_no}</span>}
                    {r.gps_device_id && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">
                        <Satellite className="h-3.5 w-3.5" /> GPS
                      </span>
                    )}
                    <BusStatusPill status={r.status} minutes={r.minutes_since_ping} />
                  </h2>
                  <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1"><Users className="h-3.5 w-3.5" /> {r.students} {r.students === 1 ? "child" : "children"}</span>
                    {r.driver_name && <span>Driver: {r.driver_name}{r.driver_phone ? ` · ${r.driver_phone}` : ""}</span>}
                    {r.last && <Coords lat={r.last.lat} lng={r.last.lng} />}
                    {r.last?.speed_kmph != null && <span>{r.last.speed_kmph} km/h</span>}
                  </p>
                </div>
                <button
                  onClick={() => setOpenRoute(openRoute === r.route_id ? null : r.route_id)}
                  className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-50"
                >
                  {openRoute === r.route_id ? "Hide route" : "View route"}
                </button>
              </div>

              {openRoute === r.route_id && (
                <div className="grid gap-6 p-5 lg:grid-cols-[1fr_320px]">
                  <div className="space-y-5">
                    <StopPlacer
                      route={r}
                      busy={routeMut.isPending}
                      onSave={(stops) => routeMut.mutate({ routeId: r.route_id, body: { stops } })}
                    />
                    <StopLine stops={r.stops} currentStop={r.last?.last_stop} />
                  </div>
                  <div className="space-y-4">
                    <GpsBox
                      key={r.gps_device_id ?? ""}
                      status={gpsQ.data ?? null}
                      deviceId={r.gps_device_id ?? null}
                      busy={routeMut.isPending}
                      onSave={(id) => routeMut.mutate({ routeId: r.route_id, body: { gps_device_id: id } })}
                    />
                    <PingBox
                      stops={r.stops}
                      busy={pingMut.isPending}
                      onSubmit={(lat, lng, stop) => pingMut.mutate({ routeId: r.route_id, lat, lng, stop })}
                    />
                  </div>
                </div>
              )}
            </Card>
          ))}
        </div>
      ) : (
        <Card className="p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
            <h2 className="font-bold text-ink-900">Student Tracker <span className="ml-1 text-sm font-normal text-slate-400">{riders.length} riding</span></h2>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search child, stop or route…" className={`${inp} w-72 pl-9`} />
            </div>
          </div>
          {assignmentsQ.isLoading ? (
            <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading riders…</p>
          ) : riders.length === 0 ? (
            <p className="px-5 py-12 text-center text-sm text-slate-400">
              {q ? "No child matches that search." : "No child is assigned to a bus yet — assign them under Transport."}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="rounded-l-xl bg-slate-50/80 px-4 py-2.5">Child</th>
                    <th className="bg-slate-50/80 px-4 py-2.5">Adm No</th>
                    <th className="bg-slate-50/80 px-4 py-2.5">Route</th>
                    <th className="bg-slate-50/80 px-4 py-2.5">Stop</th>
                    <th className="rounded-r-xl bg-slate-50/80 px-4 py-2.5">Bus</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {riders.map((r) => (
                    <tr key={r.student_id} className="hover:bg-brand-50/40">
                      <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                      <td className="px-4 py-3 font-mono text-xs text-slate-500">{r.adm ?? "—"}</td>
                      <td className="px-4 py-3 text-ink-700">{r.route?.route_name ?? "—"}</td>
                      <td className="px-4 py-3 text-ink-700">{r.stop ?? "—"}</td>
                      <td className="px-4 py-3">
                        {r.route ? <BusStatusPill status={r.route.status} minutes={r.route.minutes_since_ping} /> : <span className="text-xs text-slate-400">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      <Toast message={toast} />
    </div>
  );
}

/**
 * Manual position entry. Most fleets will post from a device; until one is
 * fitted this is how the office keeps the board honest, and it exercises exactly
 * the same endpoint the device would use.
 */
function PingBox({
  stops,
  busy,
  onSubmit,
}: {
  stops: Array<{ name?: string; time?: string }>;
  busy: boolean;
  onSubmit: (lat: number, lng: number, stop?: string) => void;
}) {
  const [lat, setLat] = useState("");
  const [lng, setLng] = useState("");
  const [stop, setStop] = useState("");
  const valid = Number.isFinite(Number(lat)) && Number.isFinite(Number(lng)) && lat !== "" && lng !== "";

  return (
    <div className="rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-100">
      <h3 className="text-sm font-bold text-ink-800">Record a position</h3>
      <p className="mt-1 text-xs text-slate-500">
        For a bus with no tracker fitted. The same endpoint a device posts to.
      </p>
      <div className="mt-3 grid gap-2">
        <input value={lat} onChange={(e) => setLat(e.target.value)} placeholder="Latitude (e.g. 12.97160)" className={inp} inputMode="decimal" />
        <input value={lng} onChange={(e) => setLng(e.target.value)} placeholder="Longitude (e.g. 77.59460)" className={inp} inputMode="decimal" />
        <select value={stop} onChange={(e) => setStop(e.target.value)} className={inp}>
          <option value="">Last stop passed (optional)…</option>
          {stops.map((s, i) => s?.name && <option key={`${s.name}-${i}`} value={s.name}>{s.name}</option>)}
        </select>
        <button
          onClick={() => onSubmit(Number(lat), Number(lng), stop || undefined)}
          disabled={!valid || busy}
          className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />} Record
        </button>
      </div>
    </div>
  );
}

/**
 * The route's GPS tracker, in whichever provider the server uses (Traccar or
 * Fleettrack). Once linked, the bus's position comes from the tracker on its
 * own while the provider is connected.
 */
function GpsBox({
  status,
  deviceId,
  busy,
  onSave,
}: {
  status: GpsStatus | null;
  deviceId: string | null;
  busy: boolean;
  onSave: (id: string | null) => void;
}) {
  const [v, setV] = useState(deviceId ?? "");
  const changed = v.trim() !== (deviceId ?? "");

  return (
    <div className="rounded-2xl bg-slate-50 p-4 ring-1 ring-slate-100">
      <h3 className="flex items-center gap-1.5 text-sm font-bold text-ink-800">
        <Satellite className="h-4 w-4 text-brand-600" /> GPS tracker
      </h3>
      {status && <p className="mt-1 text-xs text-slate-500">{status.device_hint}</p>}
      {status && !status.connected && (
        <p className="mt-2 rounded-lg bg-amber-50 px-2.5 py-1.5 text-xs text-amber-800">
          {status.label} is not connected yet. {status.reason}
        </p>
      )}
      <div className="mt-3 grid gap-2">
        <input value={v} onChange={(e) => setV(e.target.value)} placeholder="e.g. 864893030123456" className={`${inp} font-mono`} />
        <div className="flex gap-2">
          <button
            onClick={() => onSave(v.trim() || null)}
            disabled={!changed || busy}
            className="inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Satellite className="h-4 w-4" />} {deviceId ? "Update" : "Link tracker"}
          </button>
          {deviceId && (
            <button
              onClick={() => onSave(null)}
              disabled={busy}
              className="h-10 rounded-xl bg-white px-4 text-sm font-semibold text-slate-600 ring-1 ring-slate-200 transition hover:bg-slate-100 disabled:opacity-50"
            >
              Unlink
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * The route on a map, and where its stops are. Pick a stop, click the map where
 * it is, save. With stop locations, a GPS position tells the board which stop
 * the bus has reached — and parents how many stops away it is.
 */
function StopPlacer({
  route,
  busy,
  onSave,
}: {
  route: RouteTracking;
  busy: boolean;
  onSave: (stops: TransportStop[]) => void;
}) {
  const [draft, setDraft] = useState<TransportStop[]>(() =>
    route.stops.filter((s) => s?.name).map((s) => ({ name: s.name!, time: s.time ?? null, lat: s.lat ?? null, lng: s.lng ?? null })),
  );
  const [sel, setSel] = useState(0);
  const changed = JSON.stringify(draft) !== JSON.stringify(
    route.stops.filter((s) => s?.name).map((s) => ({ name: s.name!, time: s.time ?? null, lat: s.lat ?? null, lng: s.lng ?? null })),
  );
  const place = (lat: number, lng: number) =>
    setDraft((d) => d.map((s, i) => (i === sel ? { ...s, lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) } : s)));

  const bus = route.last
    ? [{ id: route.route_id, label: route.vehicle_no ?? route.route_name, lat: route.last.lat, lng: route.last.lng, status: route.status, heading: route.last.heading_deg }]
    : [];

  return (
    <div className="space-y-3">
      <BusMap buses={bus} stops={draft} mineIndex={draft.length ? sel : null} onPick={draft.length ? place : undefined} />
      {draft.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <select value={sel} onChange={(e) => setSel(Number(e.target.value))} className={`${inp} w-auto min-w-[200px]`}>
            {draft.map((s, i) => (
              <option key={`${s.name}-${i}`} value={i}>
                {s.name}{s.lat != null ? " · placed" : ""}
              </option>
            ))}
          </select>
          <span className="text-xs text-slate-500">Click the map where this stop is.</span>
          {route.last && (
            <button
              onClick={() => place(route.last!.lat, route.last!.lng)}
              className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 transition hover:bg-slate-50"
            >
              Use the bus&apos;s position
            </button>
          )}
          <button
            onClick={() => onSave(draft)}
            disabled={!changed || busy}
            className="ml-auto inline-flex h-9 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <MapPin className="h-4 w-4" />} Save stop locations
          </button>
        </div>
      )}
    </div>
  );
}
