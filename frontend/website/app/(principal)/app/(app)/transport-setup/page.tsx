"use client";

/**
 * Transport setup — the bus and student tracking set up in order, step by
 * step along a chevron path, the way School Setup does the school, but inside
 * the portal (sidebar and top bar stay) rather than full screen:
 *
 *   Buses → Drivers → Stops → Routes → Students → GPS → Go live
 *
 * Each step writes to the same stores as the Transport screens (which stay as
 * they are), so this is a guided way through them rather than a second copy of
 * the data. A step's state is read from that data, never stored.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "@principal/link";
import { Loader2, Radar } from "lucide-react";
import { PageHeader } from "@principal/components/ui";
import { StageNav } from "@principal/components/school-setup/kit";
import { PathBar, type PathState } from "@principal/components/transport-setup/PathBar";
import { useTransportData } from "@principal/components/transport-setup/data";
import { BUSES, DRIVERS, MasterStage, STOPS } from "@principal/components/transport-setup/MasterStage";
import { RoutesStage } from "@principal/components/transport-setup/RoutesStage";
import { StudentsStage } from "@principal/components/transport-setup/StudentsStage";
import { GpsStage } from "@principal/components/transport-setup/GpsStage";
import { GoLiveStage, type StepStatus } from "@principal/components/transport-setup/GoLiveStage";

const KEYS = ["buses", "drivers", "stops", "routes", "students", "gps", "golive"] as const;
type Key = (typeof KEYS)[number];

const n = (k: number, one: string, many = `${one}s`) => `${k} ${k === 1 ? one : many}`;

export default function TransportSetupPage() {
  const data = useTransportData();
  const { vehicles, drivers, stoppages, routes, assignments } = data;

  const steps: StepStatus[] = useMemo(() => {
    const live = routes.filter((r) => r.is_active);
    const complete = live.filter((r) => r.vehicle_no && r.driver_name && (r.stops?.length ?? 0) >= 2);
    const tracked = live.filter((r) => r.gps_device_id);
    const allStops = live.flatMap((r) => r.stops ?? []);
    const placed = allStops.filter((s) => s.lat != null && s.lng != null).length;
    return [
      { key: "buses", label: "Buses", done: vehicles.rows.length > 0, detail: n(vehicles.rows.length, "bus", "buses") },
      { key: "drivers", label: "Drivers", done: drivers.rows.length > 0, detail: n(drivers.rows.length, "driver") },
      { key: "stops", label: "Stops", done: stoppages.rows.length > 0, detail: n(stoppages.rows.length, "stop") },
      {
        key: "routes", label: "Routes", done: live.length > 0 && complete.length === live.length,
        detail: live.length === 0 ? "No routes yet" : complete.length === live.length ? n(live.length, "route") : `${live.length - complete.length} of ${live.length} routes need a bus, a driver or two stops`,
      },
      { key: "students", label: "Students", done: assignments.length > 0, detail: `${n(assignments.length, "child", "children")} on a bus` },
      {
        key: "gps", label: "GPS", optional: true, done: live.length > 0 && tracked.length === live.length && placed === allStops.length,
        detail: live.length === 0 ? "Add routes first" : `${tracked.length} of ${live.length} buses have a tracker · ${placed} of ${allStops.length} stops on the map`,
      },
      { key: "golive", label: "Go live", done: false, detail: "" },
    ];
  }, [vehicles.rows, drivers.rows, stoppages.rows, routes, assignments]);

  const ready = steps.filter((s) => !s.optional && s.key !== "golive").every((s) => s.done);

  // Open on the first required step not yet done, until the user picks one.
  const [picked, setPicked] = useState<number | null>(null);
  const firstOpen = useMemo(() => {
    const i = steps.findIndex((s) => !s.optional && s.key !== "golive" && !s.done);
    return i === -1 ? KEYS.length - 1 : i;
  }, [steps]);
  const current = picked ?? firstOpen;
  const key = KEYS[current]!;
  const go = (i: number) => setPicked(Math.max(0, Math.min(KEYS.length - 1, i)));
  const goKey = (k: string) => go(KEYS.indexOf(k as Key));

  // The step is chosen once, when the data has loaded: adding the first bus
  // made Buses "done" and the page jumped to Drivers mid-task (Principal
  // BUG-247). After that the step changes only on Next, Back or the path bar.
  const pinned = useRef(false);
  useEffect(() => {
    if (!pinned.current && !data.loading && !data.error) {
      pinned.current = true;
      setPicked((p) => p ?? firstOpen);
    }
  }, [data.loading, data.error, firstOpen]);
  const scrolled = useRef<number | null>(null);
  useEffect(() => {
    if (picked !== null && scrolled.current !== null && scrolled.current !== picked) window.scrollTo({ top: 0, behavior: "smooth" });
    scrolled.current = picked;
  }, [picked]);

  const stateOf = (i: number): PathState => (i === current ? "current" : steps[i]!.done || (KEYS[i] === "golive" && ready) ? "done" : "upcoming");
  const captionOf = (i: number) => {
    const s = steps[i]!;
    if (s.key === "golive") return ready ? "Ready" : "Review";
    if (s.done) return "Done";
    if (i === current) return "In progress";
    return s.optional ? "Optional" : "To do";
  };

  const nav = {
    back: current > 0 ? { label: steps[current - 1]!.label, go: () => go(current - 1) } : undefined,
    next: current < KEYS.length - 1 ? { label: steps[current + 1]!.label, go: () => go(current + 1) } : undefined,
  };

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Transport Setup"
        subtitle="Buses, drivers, stops, routes, children and GPS, one step at a time."
        action={
          <Link href="/tracking" className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-ink-900 transition hover:bg-slate-50">
            <Radar className="h-4 w-4" /> Open tracking
          </Link>
        }
      />
      <nav aria-label="Transport setup steps" className="-mt-2 overflow-x-auto">
        <PathBar
          steps={steps.map((s, i) => ({ key: s.key, label: s.label, caption: data.loading ? "" : captionOf(i), state: stateOf(i) }))}
          onPick={go}
        />
      </nav>

      <div>
        {data.loading && <div className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Checking what is set up…</div>}
        {data.error && <p className="text-sm text-red-600">Could not read the transport set-up. Reload the page to try again.</p>}

        {!data.loading && !data.error && (
          <StageNav.Provider value={nav}>
            <div key={key}>
              {key === "buses" && <MasterStage kind={BUSES} store={vehicles} intro="Every bus the school runs. The vehicle number is how a route names its bus; seats cap how many children it takes." />}
              {key === "drivers" && <MasterStage kind={DRIVERS} store={drivers} intro="Every driver. Parents see the driver's name and phone on their Bus Tracker." />}
              {key === "stops" && <MasterStage kind={STOPS} store={stoppages} intro="Every pickup and drop point, by name. You put them in order on each route next, and on the map in the GPS step." />}
              {key === "routes" && <RoutesStage data={data} goTo={goKey} />}
              {key === "students" && <StudentsStage data={data} goTo={goKey} />}
              {key === "gps" && <GpsStage data={data} goTo={goKey} />}
              {key === "golive" && <GoLiveStage steps={steps.filter((s) => s.key !== "golive")} onGo={goKey} />}
            </div>
          </StageNav.Provider>
        )}
      </div>
    </div>
  );
}
