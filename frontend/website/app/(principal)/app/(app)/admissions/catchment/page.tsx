"use client";

import { useEffect, useRef, useState } from "react";
import Link from "@principal/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type CatchmentArea } from "@skolar/api";
import { CatchmentMap } from "@skolar/ui";
import { Info, Loader2, Pause, Play } from "lucide-react";
import { btnPrimary, Failed, Field, fyStart, Heading, inp, Loading, Panel, Select, today } from "@principal/lib/ledger-ui";
import { DownloadMenu } from "@principal/components/DownloadMenu";
import { SessionPeriod } from "@principal/components/SessionPeriod";

const RINGS = [2, 5, 10];

/** Straight-line distance in km between two points (haversine). */
function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** An area's name, said the same way for every row: the town, and its pincode when it is a pincode area (sheet round 9, BUG-67). */
function areaName(a: Pick<CatchmentArea, "kind" | "label" | "town" | "place">, group: "pincode" | "town" = "pincode"): { name: string; sub: string } {
  if ((a.kind ?? (/^\d{6}$/.test(a.label) ? "pincode" : "town")) === "pincode") {
    // The town typed on its records, else the geocoder's second part ("560001, Sampangirama Nagar").
    const fromMap = (a.place ?? "").split(", ").find((p) => p && p !== a.label) ?? "";
    return { name: a.town || fromMap || `Pincode ${a.label}`, sub: `Pincode ${a.label}` };
  }
  return { name: a.label, sub: group === "town" ? "Town" : "Town (no pincode given)" };
}

/**
 * Catchment: where the school's families come from. Active students (by the city and pincode on their profile) and
 * the period's enquiries (by the pincode or city on the enquiry), grouped by pincode, else town, on a map and in a
 * table with each area's conversion. Areas not yet on the map are looked up a few at a time while the page is open.
 */

export default function CatchmentPage() {
  const qc = useQueryClient();
  const [f, setF] = useState({ from: fyStart(), to: today() });
  const [shown, setShown] = useState(f);
  const [err, setErr] = useState("");
  const max = today();
  const [measure, setMeasure] = useState<"both" | "students" | "enquiries">("both");
  // One kind of area at a time: pincodes (a town only where no pincode was given), or towns (sheet round 9, BUG-67).
  const [group, setGroup] = useState<"pincode" | "town">("pincode");
  const [showRings, setShowRings] = useState(true);
  const q = useQuery({ queryKey: ["catchment", shown, group], queryFn: () => api.catchment(shown.from, shown.to, group) });
  const d = q.data;
  const [placing, setPlacing] = useState<{ done: number; total: number } | null>(null);
  const busy = useRef(false);

  // Put the areas not yet on the map there, a few per request (the geocoder allows one place a second).
  useEffect(() => {
    const pending = d?.pending ?? [];
    if (!pending.length || busy.current) return;
    busy.current = true;
    // Runs to the end even if the effect is re-run (React runs effects twice in development): the lookups are
    // kept on the server either way, and the refresh at the end is what shows them.
    (async () => {
      let left = [...pending];
      const total = left.length;
      setPlacing({ done: 0, total });
      while (left.length) {
        try {
          const r = await api.geocodeCatchment(left.slice(0, 8));
          left = left.slice(8);
          setPlacing({ done: total - left.length, total });
          if (r.failed && !r.looked_up) break; // the geocoder is unreachable; try on the next visit
        } catch {
          break;
        }
      }
      busy.current = false;
      setPlacing(null);
      qc.invalidateQueries({ queryKey: ["catchment"] });
    })();
  }, [d?.pending, qc]);

  // Time-machine replay: the map as it stood at a chosen month (everything up to it, or that month alone).
  const [view, setView] = useState<"circles" | "heat">("circles");
  const [at, setAt] = useState<number | null>(null);
  const [only, setOnly] = useState(false);
  const [playing, setPlaying] = useState(false);
  const months = d?.months ?? [];
  useEffect(() => { setAt(null); setPlaying(false); }, [shown]);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => setAt((i) => {
      const n = i === null ? 0 : i + 1;
      if (n >= months.length) { setPlaying(false); return null; }
      return n;
    }), 900);
    return () => clearInterval(id);
  }, [playing, months.length]);
  const sel = at === null ? null : months[at] ?? null;
  const asOf = (a: NonNullable<typeof d>["areas"][number]) => {
    if (!sel || !a.by_month) return a;
    const pick = (m: string) => (only ? m === sel : m === "before" || m <= sel);
    let students = 0, enquiries = 0, enrolled = 0;
    for (const [m, v] of Object.entries(a.by_month)) if (pick(m)) { students += v.students; enquiries += v.enquiries; enrolled += v.enrolled; }
    return { ...a, students, enquiries, enrolled, conversion_rate: enquiries ? Math.round((enrolled / enquiries) * 1000) / 10 : null };
  };
  const monthName = (m: string) => new Date(`${m}-01T00:00:00`).toLocaleDateString("en-IN", { month: "long", year: "numeric" });

  const placed = (d?.areas ?? []).filter((a) => a.lat != null && a.lng != null).map((a) => ({ ...asOf(a), lat: a.lat!, lng: a.lng!, label: areaName(a, group).name }));
  // Distance from the school, where both are on the map (sheet round 9, BUG-68).
  const schoolAt = d?.school.lat != null && d?.school.lng != null ? { lat: d.school.lat, lng: d.school.lng } : null;
  const kmOf = (a: CatchmentArea) => (schoolAt && a.lat != null && a.lng != null ? kmBetween(schoolAt, { lat: a.lat, lng: a.lng }) : null);
  const kmText = (a: CatchmentArea) => {
    const km = kmOf(a);
    return km === null ? "" : km < 1 ? "under 1 km" : `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
  };
  // Exact from the map location saved in School Profile; else approximate, from the centre of a pincode or of the
  // city, with a link to set the location (sheet round 10, BUG-68).
  const exactSchool = !!schoolAt && d?.school.placed_by === "location";
  const schoolNote = !d ? "" : schoolAt
    ? d.school.placed_by === "location"
      ? "Distances are straight-line, from the school's exact map location in School Profile."
      : d.school.placed_by === "pincode" && d.school.pincode_from === "profile"
        ? `Distances are straight-line and approximate: the school is placed at the centre of pincode ${d.school.pincode ?? ""}.`
        : d.school.placed_by === "pincode"
          ? `Distances are straight-line, from the school's pincode ${d.school.pincode ?? ""} (its centre, not the gate).`
          : `Distances are straight-line and approximate: the school is placed at the centre of ${d.school.city ?? "its city"}. Add the school's pincode to its address in School Profile for a closer point.`
    : d.school.city
      ? "The school is not on the map yet, so distances cannot be measured."
      : "The school has no city in School Profile, so it is not on the map and distances cannot be measured.";
  const notFound = (d?.areas ?? []).filter((a) => a.looked_up && !a.found);

  return (
    <div className="w-full space-y-5">
      <Heading title="Area-wise Admissions" />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!f.from || !f.to) return setErr("Choose both dates.");
            if (f.from > max || f.to > max) return setErr("A date cannot be after today.");
            if (f.to < f.from) return setErr("The end date is before the start date.");
            setErr("");
            setShown(f);
          }}
        >
          {/* A whole session at once, to see how the map stood in each (sheet round 9, BUG-69). */}
          <Field label="Session">
            <SessionPeriod from={f.from} to={f.to} onPick={(r) => { setErr(""); setF({ from: r.from, to: r.to }); setShown({ from: r.from, to: r.to }); }} />
          </Field>
          <Field label="Enquiries from">
            <input type="date" value={f.from} max={f.to && f.to < max ? f.to : max} onChange={(e) => setF({ ...f, from: e.target.value })} className={inp} />
          </Field>
          <Field label="To">
            <input type="date" value={f.to} min={f.from || undefined} max={max} onChange={(e) => setF({ ...f, to: e.target.value })} className={inp} />
          </Field>
          <button type="submit" className={btnPrimary}>
            Show
          </button>
          <Field label="Areas by">
            <Select value={group} onChange={(v) => setGroup(v as typeof group)} className="w-40">
              <option value="pincode">Pincode</option>
              <option value="town">Town</option>
            </Select>
          </Field>
          <Field label="Circle size by">
            <Select value={measure} onChange={(v) => setMeasure(v as typeof measure)} className="w-48">
              <option value="both">Students and enquiries</option>
              <option value="students">Students</option>
              <option value="enquiries">Enquiries</option>
            </Select>
          </Field>
        </form>
        {err && <p className="mt-2 text-sm font-semibold text-rose-600" role="alert">{err}</p>}
      </Panel>

      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          {placing && (
            <p className="flex items-center gap-2 rounded-xl bg-sky-50 px-4 py-2.5 text-sm text-sky-800">
              <Loader2 className="h-4 w-4 animate-spin" /> Placing areas on the map: {placing.done} of {placing.total}…
            </p>
          )}
          {(d.unplaced.students > 0 || d.unplaced.enquiries > 0) && (
            <p className="flex gap-2 rounded-xl bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
              <Info className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {d.unplaced.students > 0 && `${d.unplaced.students} student${d.unplaced.students === 1 ? "" : "s"}`}
                {d.unplaced.students > 0 && d.unplaced.enquiries > 0 && " and "}
                {d.unplaced.enquiries > 0 && `${d.unplaced.enquiries} enquir${d.unplaced.enquiries === 1 ? "y" : "ies"}`} have no pincode or city, so they are not on the map. Add it on the
                student&apos;s profile, or on the enquiry (New Enquiry asks for it).
              </span>
            </p>
          )}
          <Panel title={`${d.areas.length} area${d.areas.length === 1 ? "" : "s"}`}>
            {placed.length > 0 ? (
              <>
                <div className="mb-3 flex flex-wrap items-center gap-3">
                  <div className="inline-flex rounded-xl border border-slate-200 p-0.5" role="group" aria-label="Map view">
                    {(["circles", "heat"] as const).map((v) => (
                      <button key={v} type="button" aria-pressed={view === v} onClick={() => setView(v)}
                        className={`rounded-lg px-3 py-1.5 text-sm font-semibold ${view === v ? "bg-brand-600 text-white" : "text-slate-600"}`}>{v === "circles" ? "Areas" : "Heatmap"}</button>
                    ))}
                  </div>
                  {months.length > 1 && (
                    <div className="flex min-w-[280px] flex-1 items-center gap-3">
                      <button type="button" onClick={() => { if (!playing && (at === null || at >= months.length - 1)) setAt(0); setPlaying(!playing); }}
                        aria-label={playing ? "Pause the replay" : "Replay month by month"} className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-600 text-white hover:bg-brand-700">
                        {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4" />}
                      </button>
                      <input type="range" min={0} max={months.length} value={at === null ? months.length : at} aria-label="Month"
                        onChange={(e) => { setPlaying(false); const v = Number(e.target.value); setAt(v >= months.length ? null : v); }} className="flex-1 accent-brand-600" />
                      <span className="w-36 shrink-0 text-sm font-semibold text-ink-900">{sel ? monthName(sel) : "Whole period"}</span>
                      <label className="flex shrink-0 items-center gap-1.5 text-xs text-slate-600"><input type="checkbox" checked={only} onChange={(e) => setOnly(e.target.checked)} /> That month only</label>
                    </div>
                  )}
                </div>
                <CatchmentMap areas={placed} school={d.school} measure={measure} heat={view === "heat"} rings={showRings && schoolAt ? RINGS : []} />
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                  {schoolAt && (
                    <label className="flex items-center gap-1.5 font-medium text-slate-600">
                      <input type="checkbox" checked={showRings} onChange={(e) => setShowRings(e.target.checked)} /> 2, 5 and 10 km rings round the school
                    </label>
                  )}
                  <span>
                    {schoolNote}
                    {!exactSchool && (
                      <>
                        {" "}
                        <Link href="/setup/general" className="font-semibold text-brand-700 underline">
                          Set the school&apos;s map location in School Profile
                        </Link>{" "}
                        for exact distances.
                      </>
                    )}
                  </span>
                </div>
                {view === "heat" ? (
                  <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">Fewer <span className="h-2.5 w-40 rounded-full" style={{ background: "linear-gradient(90deg, rgb(253,224,71), rgb(242,101,34), rgb(220,38,38))" }} /> More {measure === "students" ? "students" : measure === "enquiries" ? "enquiries" : "students and enquiries"}</div>
                ) : <div className="mt-3 flex flex-wrap gap-4 text-xs text-slate-500">
                  <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-[#059669]" /> 25% or more of enquiries admitted</span>
                  <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-[#F26522]" /> some admitted</span>
                  <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-[#94A3B8]" /> none admitted yet</span>
                  <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded-full bg-[#0A55EB]" /> students only</span>
                </div>}
              </>
            ) : (
              <p className="py-6 text-center text-sm text-slate-500">{d.areas.length ? "Placing areas on the map…" : "No students or enquiries with an address yet."}</p>
            )}
            {notFound.length > 0 && (
              <p className="mt-3 text-xs text-slate-500">Not found on the map: {notFound.map((a) => a.label).join(", ")}. Check the spelling of the town or the pincode.</p>
            )}
          </Panel>
          {d.areas.length > 0 && (
            <Panel
              title="By area"
              action={
                // PDF and Excel as well as CSV (sheet round 9, BUG-69).
                <DownloadMenu
                  label="Export"
                  title="Catchment"
                  subtitle={`Enquiries from ${d.from} to ${d.to}, areas by ${group}`}
                  formats={["pdf", "xlsx", "csv"]}
                  sections={() => [{
                    header: ["Area", group === "pincode" ? "Pincode" : "Kind", "Distance from school", "Students", "Enquiries", "Admitted", "Conversion %"],
                    rows: d.areas.map((a) => {
                      const n = areaName(a, group);
                      return [n.name, a.kind === "pincode" ? a.label : "Town", kmText(a), a.students, a.enquiries, a.enrolled, a.conversion_rate ?? ""];
                    }),
                  }]}
                />
              }
            >
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">Area</th>
                      <th className="px-3 py-3 text-right" title={schoolNote}>Distance from school</th>
                      <th className="px-3 py-3 text-right">Students</th>
                      <th className="px-3 py-3 text-right">Enquiries</th>
                      <th className="px-3 py-3 text-right">Admitted</th>
                      <th className="rounded-r-xl px-3 py-3 text-right">Conversion</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.areas.map((a) => (
                      <tr key={a.key}>
                        <td className="px-3 py-2.5">
                          <span className="font-semibold text-ink-900">{areaName(a, group).name}</span>
                          <span className="block text-xs text-slate-400">{areaName(a, group).sub}</span>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-ink-700">{kmText(a) || "—"}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{a.students}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{a.enquiries}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">{a.enrolled}</td>
                        <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{a.conversion_rate === null ? "—" : `${a.conversion_rate}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-3 text-xs text-slate-500">
                Places are found with OpenStreetMap from the pincode or town alone; nothing else about a family leaves the school. Use{" "}
                <Link href="/admissions/analytics" className="font-semibold text-brand-700 underline">
                  Admission Reports
                </Link>{" "}
                for conversion by source and campaign.
              </p>
            </Panel>
          )}
        </>
      )}
    </div>
  );
}
