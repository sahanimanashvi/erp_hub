"use client";

import { useMemo, useState } from "react";
import Link from "@parent/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Bus, Clock, IndianRupee, Loader2, MapPin, Phone, Radio, User } from "lucide-react";
import { api, type Invoice } from "@skolar/api";
import { BusMap, BusStatusPill, StopLine } from "@skolar/ui";
import { Card, PageHeader } from "@parent/components/ui";
import { useChildren } from "@parent/lib/children";

/** What the headline should say, given how far the bus is from this child's stop. */
function headline(stopsAway: number | null, status: string): { text: string; tone: string } {
  if (status === "no_signal") return { text: "This bus isn't reporting its position yet", tone: "text-slate-500" };
  if (status === "offline") return { text: "No recent signal from this bus", tone: "text-rose-600" };
  if (stopsAway == null) return { text: status === "moving" ? "On the move" : "Currently stopped", tone: "text-slate-700" };
  if (stopsAway < 0) return { text: "Already passed your stop", tone: "text-slate-500" };
  if (stopsAway === 0) return { text: "At your stop now", tone: "text-emerald-600" };
  if (stopsAway === 1) return { text: "One stop away", tone: "text-emerald-600" };
  return { text: `${stopsAway} stops away`, tone: "text-amber-600" };
}
function ago(mins: number | null): string {
  if (mins == null) return "";
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const h = Math.round(mins / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");
/** A transport bill, under either of the titles it has carried. */
const isTransportBill = (i: Invoice) => /^Transport( fee:|\s—)/.test(i.title ?? "");

/**
 * Transport and the bus tracker on one page (Parent BUG-079 to BUG-093). The two
 * pages repeated route, stops, vehicle, driver and stop, each with its own
 * gaps. One page now: where the bus is, the route with times and your stop,
 * the bus and driver (tap to call), and the plan: stops and the fare as billed
 * on Fees. /bus-tracker opens this page.
 */
export default function TransportPage() {
  const { activeChild, isLoading: childLoading } = useChildren();
  const cid = activeChild?.id ?? "";
  const planQ = useQuery({ queryKey: ["my-transport"], queryFn: () => api.myTransport() });
  const busQ = useQuery({ queryKey: ["child-bus", cid], queryFn: () => api.childBus(cid), enabled: !!cid, refetchInterval: 30_000 });
  const billsQ = useQuery({ queryKey: ["parent-invoices"], queryFn: () => api.myInvoices() });

  const plan = (planQ.data ?? []).find((k) => k.student_id === cid) ?? null;
  const route = plan?.route ?? null;
  const bus = busQ.data ?? null;
  const head = bus ? headline(bus.stops_away, bus.route.status) : null;
  // The fare as the school billed it, so this page and Fees agree (BUG-079).
  const bill = useMemo(() => {
    const mine = (billsQ.data?.items ?? []).filter((i) => i.student_id === cid && isTransportBill(i) && i.status !== "cancelled");
    return mine.sort((a, b) => (b.due_date ?? b.created_at ?? "").localeCompare(a.due_date ?? a.created_at ?? ""))[0] ?? null;
  }, [billsQ.data, cid]);
  const myStop = route?.stops.find((s) => s.name === plan?.stop_name) ?? null;
  // Where the child gets off on the way home, and when (Principal BUG-353): the
  // drop stop's drop-off time, set by the school per stop. No drop stop is the pickup.
  const myDrop = route?.stops.find((s) => s.name === (plan?.drop_stop_name ?? plan?.stop_name)) ?? null;
  const firstStop = route?.stops[0] ?? null;

  if (childLoading || planQ.isLoading) {
    return <Card><p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p></Card>;
  }
  if (!activeChild) {
    return (
      <>
        <PageHeader title="Transport" subtitle="Your child's school bus." />
        <Card><p className="py-10 text-center text-sm text-slate-500">No child is linked to your account yet.</p></Card>
      </>
    );
  }
  if (planQ.isError) {
    return (
      <>
        <PageHeader title="Transport" subtitle="Your child's school bus." />
        <Card><p className="py-10 text-center text-sm text-slate-500">Couldn&apos;t load transport details just now.</p></Card>
      </>
    );
  }
  if (!route) {
    return (
      <>
        <PageHeader title="Transport" subtitle="Your child's school bus." />
        <Card><p className="py-10 text-center text-sm text-slate-500">{activeChild.first_name} isn&apos;t on a school bus route. If they should be, ask the school office to add them.</p></Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title="Transport"
        subtitle={`Where ${activeChild.first_name}'s bus is, its route and stops, and the driver.`}
        action={
          <span className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2.5 text-xs font-semibold text-ink-700 ring-1 ring-slate-200">
            <Radio className="h-4 w-4 text-brand-600" /> Updates every 30s
          </span>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        {/* Live status (BUG-086 to BUG-089) */}
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="flex flex-wrap items-center gap-2 text-lg font-bold text-ink-900">
                <Bus className="h-5 w-5 text-brand-600" /> Route: {route.name}
                {route.vehicle_no && <span className="rounded-lg bg-slate-100 px-2 py-0.5 font-mono text-xs text-ink-700">{route.vehicle_no}</span>}
              </h2>
              {bus ? (
                <>
                  <p className={`mt-1.5 text-sm font-semibold ${head?.tone}`}>{head?.text}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {bus.route.minutes_since_ping != null
                      ? `Last seen ${ago(bus.route.minutes_since_ping)}${bus.route.last?.last_stop ? `, passing ${bus.route.last.last_stop}` : ""}`
                      : firstStop?.time ? `Not reporting yet. The trip starts at ${firstStop.time} from ${firstStop.name}.` : "Not reporting yet."}
                  </p>
                </>
              ) : busQ.isLoading ? (
                <p className="mt-1.5 flex items-center gap-1.5 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Locating the bus…</p>
              ) : null}
            </div>
            {bus && <BusStatusPill status={bus.route.status} minutes={bus.route.minutes_since_ping} />}
          </div>

          <BusMap
            className="mt-5"
            buses={bus?.route.last ? [{
              id: bus.route.route_id, label: bus.route.vehicle_no ?? bus.route.route_name,
              lat: bus.route.last.lat, lng: bus.route.last.lng, status: bus.route.status, heading: bus.route.last.heading_deg,
            }] : []}
            stops={route.stops}
            mineIndex={bus?.stop_index ?? route.stops.findIndex((s) => s.name === plan?.stop_name)}
          />

          <div className="mt-4 flex flex-wrap gap-3 text-xs">
            {myStop?.time && (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-brand-50 px-2.5 py-1.5 font-semibold text-brand-700"><Clock className="h-3.5 w-3.5" /> Due at {myStop.name}: {myStop.time}</span>
            )}
            {myDrop?.drop_time && (
              <span data-drop-time className="inline-flex items-center gap-1.5 rounded-lg bg-accent-50 px-2.5 py-1.5 font-semibold text-accent-700"><Clock className="h-3.5 w-3.5" /> Drop-off at {myDrop.name}: {myDrop.drop_time}</span>
            )}
            {bus?.alerts_on ? (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-50 px-2.5 py-1.5 font-semibold text-emerald-700"><BellRing className="h-3.5 w-3.5" /> You get a notification as the bus nears your stop</span>
            ) : bus ? (
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1.5 text-slate-600"><BellRing className="h-3.5 w-3.5" /> The school has not turned on bus-near-stop alerts</span>
            ) : null}
          </div>

          {/* The route, with times, your stop and the stops passed (BUG-081) */}
          <div className="mt-5 border-t border-slate-100 pt-5">
            <h3 className="mb-3 text-sm font-bold text-ink-800">Stops</h3>
            {route.stops.length === 0 ? (
              <p className="text-sm text-slate-400">No stops listed.</p>
            ) : bus ? (
              <StopLine stops={bus.route.stops} currentStop={bus.route.last?.last_stop} mineIndex={bus.stop_index} />
            ) : (
              <ol className="relative space-y-3 border-l-2 border-slate-100 pl-5">
                {route.stops.map((s, i) => {
                  const mine = s.name === plan?.stop_name;
                  return (
                    <li key={i} className="relative flex items-center justify-between">
                      <span className={`absolute -left-[27px] top-0.5 h-4 w-4 rounded-full ring-2 ring-white ${mine ? "bg-brand-600" : "bg-slate-300"}`} />
                      <span className={`text-sm ${mine ? "font-bold text-brand-700" : "text-slate-700"}`}>{s.name}{mine ? " · your stop" : ""}</span>
                      {(s.time || s.drop_time) && <span className="text-xs text-slate-400">{[s.time, s.drop_time && `drop-off ${s.drop_time}`].filter(Boolean).join(" · ")}</span>}
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </Card>

        <div className="space-y-4">
          {/* Bus & driver (BUG-080, BUG-083) */}
          <Card>
            <h3 className="text-sm font-bold text-ink-800">Bus and driver</h3>
            <dl className="mt-3 space-y-2.5 text-sm">
              <Row icon={<Bus className="h-4 w-4" />} k="Vehicle" v={route.vehicle_no ?? "Not set"} />
              <Row icon={<User className="h-4 w-4" />} k="Driver" v={route.driver_name ?? "Not set"} />
            </dl>
            {route.driver_phone ? (
              <a href={`tel:${route.driver_phone.replace(/[^\d+]/g, "")}`} className="mt-3 inline-flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-700 transition hover:bg-brand-100">
                <Phone className="h-4 w-4" /> Call {route.driver_phone}
              </a>
            ) : (
              <p className="mt-3 text-xs text-slate-400">No driver phone on file.</p>
            )}
            {/* The conductor / attendant on board (BUG-083) */}
            <dl className="mt-4 space-y-2.5 border-t border-slate-100 pt-4 text-sm">
              <Row icon={<User className="h-4 w-4" />} k="Attendant" v={plan?.attendant_name ?? "Not recorded"} />
            </dl>
            {plan?.attendant_phone && (
              <a href={`tel:${plan.attendant_phone.replace(/[^\d+]/g, "")}`} className="mt-3 inline-flex items-center gap-2 rounded-xl bg-brand-50 px-3 py-2 text-sm font-semibold text-brand-700 transition hover:bg-brand-100">
                <Phone className="h-4 w-4" /> Call {plan.attendant_phone}
              </a>
            )}
          </Card>

          {/* Plan & fare (BUG-079, BUG-085) */}
          <Card>
            <h3 className="text-sm font-bold text-ink-800">{activeChild.first_name}&apos;s plan</h3>
            <dl className="mt-3 space-y-2.5 text-sm">
              <Row icon={<MapPin className="h-4 w-4" />} k="Boards at" v={plan?.stop_name ? `${plan.stop_name}${myStop?.time ? ` at ${myStop.time}` : ""}` : "Not set"} />
              <Row icon={<MapPin className="h-4 w-4" />} k="Gets off at" v={myDrop ? `${myDrop.name}${myDrop.drop_time ? ` at ${myDrop.drop_time}` : ""}` : plan?.drop_stop_name ?? plan?.stop_name ?? "Not set"} />
              <Row
                icon={<IndianRupee className="h-4 w-4" />}
                k="Fare"
                v={bill ? `${inr(Number(bill.amount))} · ${bill.status === "paid" ? "paid" : `${inr(Number(bill.amount) - Number(bill.amount_paid))} due`}` : route.fare ? inr(route.fare) : "Not billed yet"}
              />
            </dl>
            {bill && <Link href={`/fees/invoice/${bill.id}`} className="mt-3 inline-block text-xs font-semibold text-brand-600 hover:text-brand-700">Open the transport bill</Link>}
          </Card>

          <RequestCard childId={cid} childName={activeChild.first_name} stops={route.stops.map((s) => s.name).filter((n) => n !== plan?.stop_name)} />
        </div>
      </div>
    </>
  );
}

function Row({ icon, k, v }: { icon: React.ReactNode; k: string; v: string }) {
  return (
    <div className="flex items-center gap-3">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500">{icon}</span>
      <div className="min-w-0">
        <dt className="text-xs text-slate-400">{k}</dt>
        <dd className="truncate font-semibold text-ink-800">{v}</dd>
      </div>
    </div>
  );
}

/** Ask the office to change the stop or to stop the bus, and see what it
 *  decided (BUG-084). The office approves or declines on Transport Requests. */
function RequestCard({ childId, childName, stops }: { childId: string; childName: string; stops: string[] }) {
  const qc = useQueryClient();
  const listQ = useQuery({ queryKey: ["my-transport-requests"], queryFn: () => api.myTransportRequests() });
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"change_stop" | "stop_service">("change_stop");
  const [stop, setStop] = useState("");
  const [from, setFrom] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: () => api.requestTransportChange({ student_id: childId, kind, new_stop: kind === "change_stop" ? stop : undefined, from_date: from, reason: reason.trim() }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["my-transport-requests"] }); setOpen(false); setStop(""); setFrom(""); setReason(""); },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't send the request."),
  });
  const mine = (listQ.data ?? []).filter((r) => r.student_id === childId);
  const submit = () => {
    setError(null);
    if (kind === "change_stop" && !stop) return setError("Choose the new stop.");
    if (!from) return setError("Choose the date it should start.");
    if (reason.trim().length < 3) return setError("Say briefly why.");
    send.mutate();
  };
  const inp = "w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-ink-800 outline-none focus:border-brand-500";
  const today = new Date();
  const minDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  return (
    <Card>
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-ink-800">Ask the office</h3>
        {!open && <button type="button" onClick={() => setOpen(true)} className="text-xs font-semibold text-brand-600 hover:text-brand-700">New request</button>}
      </div>
      {open && (
        <div className="mt-3 space-y-2.5">
          <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} aria-label="Request" className={inp}>
            <option value="change_stop">Change {childName}&apos;s stop</option>
            <option value="stop_service">Stop using school transport</option>
          </select>
          {kind === "change_stop" && (
            <select value={stop} onChange={(e) => setStop(e.target.value)} aria-label="New stop" className={inp}>
              <option value="">{stops.length ? "New stop…" : "No other stop on this route"}</option>
              {stops.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
          <label className="block text-xs font-semibold text-slate-500">From
            <input type="date" value={from} min={minDate} onChange={(e) => setFrom(e.target.value)} className={`${inp} mt-1`} />
          </label>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={2} placeholder="Why" className={`${inp} resize-none`} />
          {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">{error}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={submit} disabled={send.isPending} className="flex-1 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60">{send.isPending ? "Sending…" : "Send to the office"}</button>
            <button type="button" onClick={() => { setOpen(false); setError(null); }} className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-ink-700">Cancel</button>
          </div>
        </div>
      )}
      {mine.length > 0 && (
        <ul className="mt-3 space-y-2 border-t border-slate-100 pt-3 text-xs">
          {mine.slice(0, 4).map((r) => (
            <li key={r.id} className="flex items-start justify-between gap-2">
              <span className="min-w-0 text-slate-600">{r.kind_label}{r.new_stop ? ` to ${r.new_stop}` : ""}{r.decision_note ? ` · ${r.decision_note}` : ""}</span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 font-semibold ${r.status === "approved" ? "bg-emerald-50 text-emerald-700" : r.status === "declined" ? "bg-slate-100 text-slate-600" : "bg-amber-50 text-amber-700"}`}>{r.status === "pending" ? "Waiting" : r.status === "approved" ? "Approved" : "Declined"}</span>
            </li>
          ))}
        </ul>
      )}
      {!open && mine.length === 0 && <p className="mt-2 text-xs text-slate-400">Change the stop, or stop using the bus. The office decides and you are told.</p>}
    </Card>
  );
}
