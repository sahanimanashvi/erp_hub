"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { ChevronDown, Pencil, Trash2, UserMinus, UserPlus } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, fetchAllPages, type StudentRecord } from "@skolar/api";
import { BulkActionBar, FilterBar, FilterSearch, FilterSelect, Pager, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import { ConfirmModal, ModalShell, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { distinctOptions, useClampedOffset } from "@principal/lib/ops-filters";
import { useModuleRecords } from "@principal/lib/records";
import { SEATS_MAX, normVehicleNo, stopOption, tripLines } from "@principal/lib/transport-rules";
import { isRealClassName, realSessionNames } from "@principal/lib/name-rules";
import { compareClasses } from "@principal/lib/class-order";

/**
 * Assign Student To Route.
 *
 * Ten invented mappings in `useState` before this; the Remove button filtered an
 * array. It is `/api/erp/transport/assignments` now — which also means the two
 * rules that live in the backend are visible here: a bus cannot take more
 * children than its vehicle has seats, and assigning a seat raises that route's
 * fare on the student's fee record.
 *
 * A student's two trips read "Pickup: <stop> at <time> / Drop: <stop> at <time>":
 * the pickup stop's morning time and the drop stop's drop-off time on the way
 * home, both set per stop on Transport Setup or Assign Stoppage To Route
 * (Principal BUG-353, TEST 2 BUG-036).
 */

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type VehicleData = { number: string; seats: number };
const PER = 25;
// What DELETE /transport/assignments/{student} does: the seat goes; any
// transport fee invoice already raised for the student stays as it is.
const UNASSIGN_CONSEQUENCE =
  "They lose their seat on the route and stop. Transport fee invoices already raised for them are not cancelled; cancel those in Billing if they should not pay.";

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}
function Sel({ value, onChange, children, label, placeholder }: { value: string; onChange: (v: string) => void; children: React.ReactNode; label: string; placeholder: string }) {
  return (
    <div className="relative">
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

export default function AssignStudentToRoutePage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  const routesQ = useQuery({ queryKey: ["transport-routes"], queryFn: () => api.transportRoutes() });
  const assignQ = useQuery({ queryKey: ["transport-assign"], queryFn: () => api.transportAssignments() });
  const studentsQ = useQuery({ queryKey: ["transport-students"], queryFn: () => fetchAllPages((l, o) => api.studentsPage(l, o)) });
  const vehicles = useModuleRecords<VehicleData>("transport-vehicle");

  const routes = useMemo(() => routesQ.data ?? [], [routesQ.data]);
  const assignments = useMemo(() => assignQ.data ?? [], [assignQ.data]);
  const students: StudentRecord[] = useMemo(() => studentsQ.data?.items ?? [], [studentsQ.data]);

  const [routeId, setRouteId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [stop, setStop] = useState("");
  // The pickup stop (morning) and the drop stop (way back): the form asks for
  // both by those names (Principal BUG-036, BUG-353). The drop starts as the
  // pickup and follows it until it is picked on its own.
  const [dropStop, setDropStop] = useState("");
  const [dropTouched, setDropTouched] = useState(false);
  const pickStop = (v: string) => { setStop(v); if (!dropTouched) setDropStop(v); setError(""); };
  const [error, setError] = useState("");
  // Changing where an assigned student boards and gets off (BUG-353).
  const [editStops, setEditStops] = useState<{ student_id: string; student_name: string; route_id: string; stop: string; drop: string } | null>(null);

  const route = routes.find((r) => r.id === routeId);

  // ---- List filters: Route -> Stop, Session -> Class -> Section (where the
  // student sits, by id), and a search. Separate from the form above.
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const [fq, setFq] = useState("");
  const [fRoute, setFRouteRaw] = useState("");
  const [fStop, setFStop] = useState("");
  const setFRoute = (v: string) => { setFRouteRaw(v); setFStop(""); };
  const [fYear, setFYearRaw] = useState("");
  const [fClass, setFClassRaw] = useState("");
  const [fSection, setFSection] = useState("");
  const setFYear = (v: string) => { setFYearRaw(v); setFClassRaw(""); setFSection(""); };
  const setFClass = (v: string) => { setFClassRaw(v); setFSection(""); };
  const placeOf = useMemo(() => {
    const sec = new Map((sectionsQ.data?.items ?? []).map((s) => [s.id, s] as const));
    const cls = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c] as const));
    const m = new Map<string, { sectionId: string; classId: string; yearId: string; label: string }>();
    for (const s of students) {
      const se = s.section_id ? sec.get(s.section_id) : undefined;
      const c = se ? cls.get(se.class_id) : undefined;
      m.set(s.id, { sectionId: se?.id ?? "", classId: c?.id ?? "", yearId: c?.academic_year_id ?? "", label: c ? `${c.name}${se ? ` ${se.name}` : ""}` : "" });
    }
    return m;
  }, [students, sectionsQ.data, classesQ.data]);
  const passes = (a: (typeof assignments)[number], skipStop = false) => {
    const t = fq.trim().toLowerCase();
    if (t && ![a.student_name, a.admission_no, a.stop_name].some((v) => (v ?? "").toLowerCase().includes(t))) return false;
    if (fRoute && a.route_id !== fRoute) return false;
    if (!skipStop && fStop && (a.stop_name ?? "") !== fStop) return false;
    if (fYear || fClass || fSection) {
      const p = placeOf.get(a.student_id);
      if (fYear && p?.yearId !== fYear) return false;
      if (fSection ? p?.sectionId !== fSection : fClass && p?.classId !== fClass) return false;
    }
    return true;
  };
  const rows = assignments.filter((a) => passes(a));
  // Stops: the picked route's own stops, in route order, with how many ride from each.
  const stopOptions = useMemo(() => {
    const r = routes.find((x) => x.id === fRoute);
    const counts = new Map<string, number>();
    for (const a of assignments) if (a.route_id === fRoute && a.stop_name) counts.set(a.stop_name, (counts.get(a.stop_name) ?? 0) + 1);
    const names = [...new Set([...(r?.stops ?? []).map((s) => s.name), ...counts.keys()])];
    return names.map((n) => ({ value: n, label: `${n} (${counts.get(n) ?? 0})` }));
  }, [routes, assignments, fRoute]);
  const routeNameOf = (id: string) => routes.find((r) => r.id === id)?.name ?? id;
  const routeOptions = distinctOptions(assignments, (a) => a.route_id, {
    keep: fRoute, label: routeNameOf,
    order: (a, b) => routeNameOf(a).localeCompare(routeNameOf(b), undefined, { numeric: true }),
  });
  // Only real session and class names are offered: "20335-5003" and junk class
  // names saved before the name rules stay in the database but are not choices
  // (Principal BUG-258, BUG-259). A value already picked stays on offer.
  const allYears = yearsQ.data?.items ?? [];
  const realYearNames = new Set(realSessionNames(allYears.map((y) => y.name)));
  const yearOptions = allYears
    .filter((y) => realYearNames.has(y.name) || y.id === fYear)
    .map((y) => ({ value: y.id, label: y.is_current ? `${y.name} (current)` : y.name }));
  const classOptions = (classesQ.data?.items ?? []).filter((c) => c.academic_year_id === fYear && (isRealClassName(c.name) || c.id === fClass)).sort(compareClasses).map((c) => ({ value: c.id, label: c.name }));
  const sectionOptions = (sectionsQ.data?.items ?? []).filter((s) => s.class_id === fClass).sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ value: s.id, label: s.name }));
  const activeFilters = [fq, fRoute, fStop, fYear, fClass, fSection].filter(Boolean).length;
  const clearFilters = () => { setFq(""); setFRoute(""); setFYear(""); };
  const filterKey = [fq, fRoute, fStop, fYear, fClass, fSection].join("|");
  const [offset, setOffset] = useClampedOffset(rows.length, PER, filterKey);
  const pageRows = rows.slice(offset, offset + PER);
  // Selected by student id: that is what the unassign route takes.
  const selection = useBulkSelection(pageRows.map((a) => a.student_id), filterKey);
  const targetIds = selection.allMatching ? rows.map((a) => a.student_id) : selection.ids;
  const [bulkOpen, setBulkOpen] = useState(false);
  const [oneOff, setOneOff] = useState<{ student_id: string; student_name: string } | null>(null);
  // Seats come from the vehicle, not the route — the same source the backend
  // checks against, so the number on screen is the number that will be enforced.
  const seats = useMemo(() => {
    const needle = (route?.vehicle_no ?? "").trim().toLowerCase();
    if (!needle) return null;
    const v = vehicles.rows.find((x) => normVehicleNo(String(x.data.number ?? "")) === normVehicleNo(needle));
    const n = Number(v?.data.seats ?? 0);
    // A capacity that is not a real count (66666666666666, BUG-257) is shown as unknown, as the API treats it.
    return Number.isInteger(n) && n >= 1 && n <= SEATS_MAX ? n : null;
  }, [route, vehicles.rows]);
  const taken = route ? assignments.filter((a) => a.route_id === route.id).length : 0;

  const refresh = () => qc.invalidateQueries({ queryKey: ["transport-assign"] });

  const assign = useMutation({
    mutationFn: () => api.assignTransport({ student_id: studentId, route_id: routeId, stop_name: stop || undefined, drop_stop_name: dropStop || undefined }),
    onSuccess: () => { refresh(); setStudentId(""); setStop(""); setDropStop(""); setDropTouched(false); setError(""); notify("Student assigned ✓"); },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't assign the student."),
  });
  const saveStops = useMutation({
    // The same assignment, re-sent with the new stops: the API replaces the
    // student's one assignment and does not bill the route a second time.
    mutationFn: (e: { student_id: string; route_id: string; stop: string; drop: string }) =>
      api.assignTransport({ student_id: e.student_id, route_id: e.route_id, stop_name: e.stop, drop_stop_name: e.drop && e.drop !== e.stop ? e.drop : undefined }),
    onSuccess: () => { refresh(); setEditStops(null); notify("Stops updated ✓"); },
  });
  const unassign = useMutation({
    mutationFn: (sid: string) => api.unassignTransport(sid),
    onSuccess: () => { refresh(); setOneOff(null); notify("Mapping removed ✓"); },
    onError: (e) => { setOneOff(null); setError(e instanceof Error ? e.message : "Couldn't remove the mapping."); },
  });
  const unassignMany = useMutation({
    mutationFn: () => deleteEach(targetIds, api.unassignTransport),
    onSuccess: (r) => {
      refresh(); setBulkOpen(false); selection.clear();
      notify(bulkMessage(r.done === 1 ? "student" : "students", r).replace(" deleted", " unassigned").replace("not deleted", "not unassigned"));
    },
    onError: (e) => { setBulkOpen(false); notify(e instanceof Error ? e.message : "Couldn't unassign the students."); },
  });

  function submit() {
    setError("");
    if (!routeId) return setError("Please select a route.");
    if (!studentId) return setError("Please select a student.");
    // A student boards somewhere: the bus has to know where to stop (BUG-256).
    // A route with no stops has nowhere to board, so nobody can be put on it yet.
    if ((route?.stops?.length ?? 0) === 0) return setError("This route has no stops yet. Add its stops on Transport Overview first.");
    if (!stop) return setError("Please select the pickup stop.");
    if (!dropStop) return setError("Please select the drop stop.");
    assign.mutate();
  }

  const routeName = (id: string) => routes.find((r) => r.id === id)?.name ?? "—";

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Assign Students"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Assign a Student</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <Lbl req>Route Name</Lbl>
            <Sel label="Route Name" value={routeId} onChange={(v) => { setRouteId(v); setStop(""); setDropStop(""); setDropTouched(false); setError(""); }} placeholder={routesQ.isLoading ? "Loading…" : routes.length ? "Select…" : "No routes yet"}>
              {routes.map((r) => <option key={r.id} value={r.id} className="text-ink-800">{r.name}</option>)}
            </Sel>
          </div>
          <div>
            <Lbl req>Student</Lbl>
            <Sel label="Student" value={studentId} onChange={(v) => { setStudentId(v); setError(""); }} placeholder={studentsQ.isLoading ? "Loading…" : "Select…"}>
              {students.map((s) => <option key={s.id} value={s.id} className="text-ink-800">{s.first_name} {s.last_name ?? ""}{s.admission_no ? ` · ${s.admission_no}` : ""}</option>)}
            </Sel>
          </div>
          <div>
            <Lbl req>Pickup Stop</Lbl>
            <Sel label="Pickup Stop" value={stop} onChange={pickStop} placeholder={!route ? "Pick a route first" : (route.stops?.length ?? 0) === 0 ? "This route has no stops" : "Select…"}>
              {(route?.stops ?? []).map((s, i) => <option key={`${s.name}-${i}`} value={s.name} className="text-ink-800">{stopOption(s, "pickup")}</option>)}
            </Sel>
          </div>
          <div>
            <Lbl req>Drop Stop</Lbl>
            <Sel label="Drop Stop" value={dropStop} onChange={(v) => { setDropStop(v); setDropTouched(true); setError(""); }} placeholder={!route ? "Pick a route first" : (route.stops?.length ?? 0) === 0 ? "This route has no stops" : "Select…"}>
              {(route?.stops ?? []).map((s, i) => <option key={`d-${s.name}-${i}`} value={s.name} className="text-ink-800">{stopOption(s, "drop")}</option>)}
            </Sel>
          </div>
        </div>
        {(() => {
          const trip = route && stop ? tripLines(route.stops, stop, dropStop) : null;
          return trip && (
            <p data-trip-summary className="mt-4 rounded-xl bg-brand-50 px-4 py-3 text-sm font-medium text-brand-700">
              {trip.pickup} / {trip.drop}
            </p>
          );
        })()}
        {route && (route.stops?.length ?? 0) === 0 && (
          <p role="status" className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {route.name} has no stops yet, so there is nowhere for a student to board. Add its stops on{" "}
            <Link href="/transport" className="font-semibold underline">Routes &amp; Assignments</Link> or{" "}
            <Link href="/transport/assign-stoppage" className="font-semibold underline">Route Stops</Link> first.
          </p>
        )}
        {route && (
          <p className="mt-4 text-sm text-slate-500" data-capacity={seats ?? "unknown"}>
            {route.name} runs {route.vehicle_no ?? "no vehicle"} ·{" "}
            {seats === null
              ? <>seat capacity not set — set it on <Link href="/transport/vehicle" className="font-semibold text-brand-600 underline">Vehicles</Link></>
              : <><strong className={taken >= seats ? "text-rose-600" : "text-ink-900"}>{taken} of {seats}</strong> seats taken</>}
            {route.fare > 0 && <> · ₹{route.fare.toLocaleString("en-IN")} is billed to each student assigned</>}
          </p>
        )}
        {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</p>}
        <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} disabled={assign.isPending || (!!route && (route.stops?.length ?? 0) === 0)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60"><UserPlus className="h-4 w-4" /> {assign.isPending ? "Assigning…" : "Assign"}</button>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
          Student Route Mapping List <span className="font-normal text-slate-400">· {rows.length} of {assignments.length}</span>
        </h2>
        <div className="mb-3 space-y-3">
          <FilterBar active={activeFilters} onClear={clearFilters}>
            <FilterSearch value={fq} onChange={setFq} placeholder="Student, admission no or stop" />
            <FilterSelect label="Route" value={fRoute} onChange={setFRoute} options={routeOptions} allLabel="All routes" loading={assignQ.isLoading} />
            <FilterSelect label="Stop" value={fStop} onChange={setFStop} options={stopOptions} allLabel="All stops" dependsOn={{ label: "Route", value: fRoute }} />
            <FilterSelect label="Session" value={fYear} onChange={setFYear} options={yearOptions} allLabel="All sessions" loading={yearsQ.isLoading} />
            <FilterSelect label="Class" value={fClass} onChange={setFClass} options={classOptions} allLabel="All classes" dependsOn={{ label: "Session", value: fYear }} />
            <FilterSelect label="Section" value={fSection} onChange={setFSection} options={sectionOptions} allLabel="All sections" dependsOn={{ label: "Class", value: fClass }} />
          </FilterBar>
          <BulkActionBar selection={selection} total={rows.length} noun="students">
            <button type="button" onClick={() => setBulkOpen(true)} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 text-sm font-semibold text-white transition hover:bg-rose-700">
              <UserMinus className="h-4 w-4" /> Unassign selected
            </button>
          </BulkActionBar>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="w-10 px-4 py-3"><SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every student on this page" /></th>
                <th className="px-4 py-3">Sl. No</th><th className="px-4 py-3">Student Name</th><th className="px-4 py-3">Admission No</th><th className="px-4 py-3">Class</th><th className="px-4 py-3">Route</th><th className="px-4 py-3">Pickup / Drop</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">{assignQ.isLoading ? "Loading…" : assignments.length ? "No students match your filters" : "No data available in table"}</td></tr>
              ) : pageRows.map((r, i) => (
                <tr key={r.id} data-assignment={r.student_name} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3"><SelectCheckbox checked={selection.isSelected(r.student_id)} onChange={() => selection.toggle(r.student_id)} label={`Select ${r.student_name}`} /></td>
                  <td className="px-4 py-3 text-slate-500">{offset + i + 1}</td>
                  <td className="px-4 py-3 font-medium text-ink-800">{r.student_name}</td>
                  <td className="px-4 py-3 text-ink-700">{r.admission_no ?? "—"}</td>
                  <td className="px-4 py-3 text-ink-700">{placeOf.get(r.student_id)?.label || "—"}</td>
                  <td className="px-4 py-3 text-ink-700">{routeName(r.route_id)}</td>
                  <td className="px-4 py-3 text-ink-700">
                    {(() => {
                      const trip = tripLines(routes.find((x) => x.id === r.route_id)?.stops, r.stop_name, r.drop_stop_name);
                      return trip ? <>{trip.pickup}<span className="block text-xs text-slate-500">{trip.drop}</span></> : <span className="text-amber-700">No pickup stop</span>;
                    })()}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <button onClick={() => { saveStops.reset(); setEditStops({ student_id: r.student_id, student_name: r.student_name, route_id: r.route_id, stop: r.stop_name ?? "", drop: r.drop_stop_name ?? r.stop_name ?? "" }); }} title={`Change ${r.student_name}'s stops`} aria-label={`Change ${r.student_name}'s stops`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-brand-50 hover:text-brand-700"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => setOneOff({ student_id: r.student_id, student_name: r.student_name })} title={`Remove ${r.student_name}`} aria-label={`Remove ${r.student_name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-rose-100 text-rose-500 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pager offset={offset} limit={PER} total={rows.length} onOffset={setOffset} />
        </div>
      </section>

      {editStops && (() => {
        const stops = routes.find((x) => x.id === editStops.route_id)?.stops ?? [];
        return (
          <ModalShell compact title={`${editStops.student_name}: stops`} subtitle={`On ${routeName(editStops.route_id)}. Pickup in the morning, drop on the way back.`} onClose={() => setEditStops(null)}>
            <div className="space-y-4 px-6 py-5">
              {stops.length === 0 ? (
                <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">This route has no stops yet. Add its stops on Routes &amp; Assignments first.</p>
              ) : (
                <>
                  <div>
                    <Lbl req>Pickup Stop</Lbl>
                    <Sel label="Pickup Stop (edit)" value={editStops.stop} onChange={(v) => setEditStops({ ...editStops, stop: v, drop: editStops.drop || v })} placeholder="Select…">
                      {stops.map((s, i) => <option key={`e-${s.name}-${i}`} value={s.name} className="text-ink-800">{stopOption(s, "pickup")}</option>)}
                    </Sel>
                  </div>
                  <div>
                    <Lbl req>Drop Stop</Lbl>
                    <Sel label="Drop Stop (edit)" value={editStops.drop} onChange={(v) => setEditStops({ ...editStops, drop: v })} placeholder="Select…">
                      {stops.map((s, i) => <option key={`ed-${s.name}-${i}`} value={s.name} className="text-ink-800">{stopOption(s, "drop")}</option>)}
                    </Sel>
                  </div>
                  {(() => {
                    const trip = tripLines(stops, editStops.stop, editStops.drop);
                    return trip && <p data-trip-summary className="rounded-xl bg-brand-50 px-4 py-3 text-sm font-medium text-brand-700">{trip.pickup} / {trip.drop}</p>;
                  })()}
                </>
              )}
              {saveStops.isError && <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{saveStops.error instanceof Error ? saveStops.error.message : "Couldn't save the stops."}</p>}
              <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
                <button type="button" onClick={() => setEditStops(null)} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
                <button type="button" disabled={saveStops.isPending || !editStops.stop || !editStops.drop || stops.length === 0} onClick={() => saveStops.mutate(editStops)} className="inline-flex h-10 items-center rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">{saveStops.isPending ? "Saving…" : "Save stops"}</button>
              </div>
            </div>
          </ModalShell>
        );
      })()}
      {oneOff && (
        <ConfirmModal
          title={`Unassign ${oneOff.student_name}?`}
          message={UNASSIGN_CONSEQUENCE}
          confirmLabel={unassign.isPending ? "Unassigning…" : "Unassign"}
          confirmIcon={<UserMinus className="h-4 w-4" />}
          tone="danger"
          busy={unassign.isPending}
          onClose={() => setOneOff(null)}
          onConfirm={() => unassign.mutate(oneOff.student_id)}
        />
      )}
      {bulkOpen && (
        <ConfirmModal
          title={`Unassign ${selection.count(rows.length)} student${selection.count(rows.length) === 1 ? "" : "s"}?`}
          message={`${selection.allMatching ? "Every student matching the current filters, on every page. " : ""}${UNASSIGN_CONSEQUENCE}`}
          confirmLabel={unassignMany.isPending ? "Unassigning…" : `Unassign ${selection.count(rows.length)}`}
          confirmIcon={<UserMinus className="h-4 w-4" />}
          tone="danger"
          busy={unassignMany.isPending}
          onClose={() => setBulkOpen(false)}
          onConfirm={() => unassignMany.mutate()}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}
