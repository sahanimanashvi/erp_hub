"use client";

/**
 * GPS: for each route, the bus's tracker (in the server's GPS provider,
 * Traccar or Fleettrack) and where its stops are.
 *
 * The tracker id is the route's gps_device_id (what the live tracking reads).
 * When a route has none but its bus's record on Manage Vehicle Detail carries
 * a GPS Device Id, that id is offered, so it is not typed twice.
 *
 * Stops are placed by clicking the map. With them, the tracking works out
 * which stop the bus has passed, and parents see how many stops away it is.
 */

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, MapPin, Satellite } from "lucide-react";
import { api, type TransportRoute, type TransportStop } from "@skolar/api";
import { BusMap } from "@skolar/ui";
import { Block, Notice, Select, errText, inputCls } from "@principal/components/school-setup/kit";
import { StepFooter } from "./StepFooter";
import { blank, type TransportData } from "./data";

export function GpsStage({ data, goTo }: { data: TransportData; goTo: (key: string) => void }) {
  const { data: gps } = useQuery({ queryKey: ["gps-status"], queryFn: () => api.gpsStatus() });
  // A route with nothing placed yet opens where the school's other stops are.
  const first = data.routes.flatMap((r) => r.stops ?? []).find((s) => s.lat != null && s.lng != null);
  const center: [number, number] | null = first ? [first.lat!, first.lng!] : null;
  if (data.routes.length === 0) {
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
        Optional, and what makes the tracking live. For each bus: enter its tracker, then click the map where each stop is.
        A bus without a tracker can still be tracked by hand from the Tracking page.
      </Notice>
      {gps && (
        <Notice tone={gps.connected ? "success" : "info"}>
          {gps.connected
            ? `GPS provider: ${gps.label}, connected. A linked bus's position arrives on its own.`
            : `GPS provider: ${gps.label}, not connected yet. ${gps.reason ?? ""} You can link trackers and place stops now; positions start once it is connected.`}
        </Notice>
      )}
      {data.routes.map((r) => (
        <RouteGps key={r.id} route={r} center={center} hint={gps?.device_hint ?? null} vehicleGps={blank(data.vehicles.rows.find((v) => String(v.data.number) === r.vehicle_no)?.data.gpsId)} />
      ))}
      <StepFooter />
    </div>
  );
}

const same = (a: TransportStop[], b: TransportStop[]) => JSON.stringify(a) === JSON.stringify(b);
const clean = (stops: TransportStop[]) => stops.map((s) => ({ name: s.name, time: s.time ?? null, lat: s.lat ?? null, lng: s.lng ?? null }));

function RouteGps({ route, vehicleGps, center, hint }: { route: TransportRoute; vehicleGps: string; center: [number, number] | null; hint: string | null }) {
  const qc = useQueryClient();
  const [device, setDevice] = useState(route.gps_device_id ?? vehicleGps);
  const [stops, setStops] = useState<TransportStop[]>(() => clean(route.stops ?? []));
  const [sel, setSel] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const placed = stops.filter((s) => s.lat != null).length;
  const dirty = device.trim() !== (route.gps_device_id ?? "") || !same(stops, clean(route.stops ?? []));

  const save = async () => {
    setError(null); setSaved(false); setBusy(true);
    try {
      await api.updateTransportRoute(route.id, { gps_device_id: device.trim() || null, stops });
      qc.invalidateQueries({ queryKey: ["transport-routes"] });
      qc.invalidateQueries({ queryKey: ["fleet-tracking"] });
      setSaved(true);
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Block
      title={route.name}
      action={
        <span className="inline-flex items-center gap-2 text-xs font-semibold text-slate-500">
          {route.gps_device_id && <span className="inline-flex items-center gap-1 rounded-md bg-brand-50 px-2 py-0.5 text-brand-700"><Satellite className="h-3.5 w-3.5" /> Tracker linked</span>}
          <span>{placed} of {stops.length} stops placed</span>
        </span>
      }
    >
      <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
        <div className="space-y-3">
          <BusMap className="h-[min(60vh,520px)]" buses={[]} stops={stops} center={center} mineIndex={stops.length ? sel : null} onPick={stops.length ? (lat, lng) => {
            setSaved(false);
            setStops(stops.map((s, i) => (i === sel ? { ...s, lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) } : s)));
            if (sel < stops.length - 1) setSel(sel + 1);
          } : undefined} />
          {stops.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={String(sel)}
                onChange={(v) => setSel(Number(v))}
                options={stops.map((s, i) => ({ value: String(i), label: `${i + 1}. ${s.name}${s.lat != null ? " · placed" : ""}` }))}
                className="w-auto min-w-[220px]"
              />
              <span className="text-xs text-slate-500">Click the map where this stop is; the next stop is chosen for you.</span>
            </div>
          ) : (
            <p className="text-sm text-slate-500">This route has no stops yet.</p>
          )}
        </div>

        <div className="space-y-3">
          <label className="block">
            <span className="mb-1.5 flex items-center gap-1.5 text-[13px] font-medium text-ink-900"><Satellite className="h-4 w-4 text-brand-600" /> GPS tracker</span>
            <input value={device} onChange={(e) => { setDevice(e.target.value); setSaved(false); }} placeholder="Tracker ID" className={`${inputCls} font-mono`} />
          </label>
          {hint && <p className="text-xs text-slate-500">{hint}</p>}
          {!route.gps_device_id && vehicleGps && device === vehicleGps && (
            <p className="text-xs text-slate-500">Taken from this bus&apos;s record on Vehicles.</p>
          )}
          <button type="button" onClick={() => void save()} disabled={!dirty || busy} className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : saved ? <Check className="h-4 w-4" /> : <MapPin className="h-4 w-4" />}
            {saved && !dirty ? "Saved" : "Save this route"}
          </button>
          {error && <Notice tone="error">{error}</Notice>}
        </div>
      </div>
    </Block>
  );
}
