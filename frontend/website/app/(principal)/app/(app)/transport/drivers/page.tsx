"use client";

import { useEffect, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { BellRing, MapPin } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { btnPrimary, errText, Failed, Field, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

/**
 * Drivers & Alerts: which staff login drives each route (they run trips from the Staff Portal's My Bus Route page,
 * and their phone becomes the bus's tracker), how close the bus must be before families at a stop are told it is
 * near, and the alerts sent. Stops need a place on the map (Bus & Student Tracking) to be alerted.
 */

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export default function DriversAlertsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useQuery({ queryKey: ["transport-drivers"], queryFn: api.transportDrivers });
  const log = useQuery({ queryKey: ["bus-alerts"], queryFn: () => api.busAlerts(7), refetchInterval: 60_000 });
  const [rule, setRule] = useState({ enabled: true, near_metres: "1000" });
  useEffect(() => {
    if (q.data) setRule({ enabled: q.data.alerts.enabled, near_metres: String(q.data.alerts.near_metres) });
  }, [q.data]);
  const assign = useMutation({
    mutationFn: ({ route, staff }: { route: string; staff: string | null }) => api.setRouteDriver(route, staff),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["transport-drivers"] });
      notify(r.driver_staff_id ? "Driver login set" : "Driver login removed");
    },
    onError: (e) => notify(errText(e, "Could not set the driver")),
  });
  const saveRule = useMutation({
    mutationFn: () => {
      const m = Number(rule.near_metres);
      if (!(m >= 100 && m <= 10000)) throw new Error("Give a distance between 100 and 10,000 metres");
      return api.putSetting("transport_alerts", { enabled: rule.enabled, near_metres: m });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["transport-drivers"] });
      notify("Alert settings saved");
    },
    onError: (e) => notify(e instanceof Error && !("error" in e) ? e.message : errText(e, "Could not save")),
  });

  return (
    <div className="w-full space-y-5">
      <Heading title="Driver Alerts" />
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : q.data && (
        <>
          <Panel title="Route drivers">
            {q.data.routes.length === 0 ? <p className="text-sm text-slate-500">No routes yet. Add them in Routes.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">Route</th>
                      <th className="px-3 py-3">Driver (as typed)</th>
                      <th className="px-3 py-3">Driver login</th>
                      <th className="px-3 py-3">Stops on the map</th>
                      <th className="rounded-r-xl px-3 py-3">Now</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {q.data.routes.map((r) => (
                      <tr key={r.route_id}>
                        <td className="px-3 py-2.5"><span className="font-medium text-ink-900">{r.name}</span><span className="block text-xs text-slate-400">{r.vehicle_no ?? ""}</span></td>
                        <td className="px-3 py-2.5 text-slate-600">{[r.driver_name, r.driver_phone].filter(Boolean).join(" · ") || "—"}</td>
                        <td className="px-3 py-2.5">
                          <select value={r.driver_staff_id ?? ""} disabled={assign.isPending} onChange={(e) => assign.mutate({ route: r.route_id, staff: e.target.value || null })} className={`${inp} h-10 w-60`} aria-label={`Driver login for ${r.name}`}>
                            <option value="">No login</option>
                            {q.data.staff.map((s) => <option key={s.staff_id} value={s.staff_id}>{s.name}{s.designation ? ` (${s.designation})` : ""}</option>)}
                          </select>
                        </td>
                        <td className="px-3 py-2.5">
                          <span className={r.stops && r.stops_located < r.stops ? "text-amber-700" : "text-slate-600"}>{r.stops_located} of {r.stops}</span>
                          {r.stops > r.stops_located && <Link href="/tracking" className="ml-2 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline"><MapPin className="h-3.5 w-3.5" /> Place them</Link>}
                        </td>
                        <td className="px-3 py-2.5">{r.trip_running ? <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Trip running</span> : <span className="text-xs text-slate-400">—</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs text-slate-500">Only staff with a login are listed. The driver signs in to the Staff Portal and opens My Bus Route to start a trip; their phone then shares the bus&apos;s position.</p>
          </Panel>
          <Panel title="Bus-near alerts">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="flex items-center gap-2 self-end pb-3 text-sm text-ink-800">
                <input type="checkbox" checked={rule.enabled} onChange={(e) => setRule({ ...rule, enabled: e.target.checked })} /> Tell families when the bus is near
              </label>
              <Field label="When the bus is within (metres)">
                <input type="number" min={100} max={10000} step={100} value={rule.near_metres} onChange={(e) => setRule({ ...rule, near_metres: e.target.value })} className={inp} />
              </Field>
              <div className="flex items-end"><button type="button" onClick={() => saveRule.mutate()} className={btnPrimary}>Save</button></div>
            </div>
            <p className="mt-2 text-xs text-slate-500">Each stop is told once per trip, through the app notification and (where set up) SMS or email.</p>
          </Panel>
        </>
      )}
      <Panel title="Alerts sent, last 7 days">
        {log.isLoading ? <Loading /> : (log.data ?? []).length === 0 ? <p className="text-sm text-slate-500">None yet.</p> : (
          <ul className="divide-y divide-slate-50 text-sm">
            {(log.data ?? []).map((a, i) => (
              <li key={i} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span className="flex items-center gap-2"><BellRing className="h-4 w-4 text-brand-600" /> <b className="text-ink-900">{a.stop}</b> <span className="text-slate-500">· {a.route} · {a.direction}</span></span>
                <span className="text-xs text-slate-500">{a.distance_m ?? "—"} m away · {a.recipients} famil{a.recipients === 1 ? "y" : "ies"} · {when(a.sent_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Toast message={toast} />
    </div>
  );
}
