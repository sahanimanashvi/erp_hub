"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Download } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api, fetchAllPages, type StudentRecord } from "@skolar/api";
import { Toast, downloadCsv, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";

/**
 * Student Transport Report.
 *
 * The five rows this page used to show were a literal in the source — the same
 * five children for every route and every school. It reports the real
 * assignments now, joined to the route for its vehicle and driver and to the
 * student's section for their class, and the CSV is written from exactly the
 * rows on screen (the filtered set, not the page) so the export and the table
 * can never disagree.
 */

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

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
function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}

type ReportRow = { student: string; klass: string; route: string; stoppage: string; vehicle: string; driver: string };

export default function StudentTransportReportPage() {
  const [toast, notify] = useToast();

  const routesQ = useQuery({ queryKey: ["transport-routes"], queryFn: () => api.transportRoutes() });
  const assignQ = useQuery({ queryKey: ["transport-assign"], queryFn: () => api.transportAssignments() });
  const studentsQ = useQuery({ queryKey: ["transport-students"], queryFn: () => fetchAllPages((l, o) => api.studentsPage(l, o)) });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });

  const routes = useMemo(() => routesQ.data ?? [], [routesQ.data]);
  const [routeId, setRouteId] = useState("");
  const [stoppage, setStoppage] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  // section -> "Class 6 A", so a row can name the child's class without a
  // per-student request.
  const classOf = useMemo(() => {
    const classes = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name]));
    const m = new Map<string, string>();
    (sectionsQ.data?.items ?? []).forEach((s) => m.set(s.id, `${classes.get(s.class_id) ?? "—"} ${s.name}`.trim()));
    return m;
  }, [classesQ.data, sectionsQ.data]);

  const byId = useMemo(
    () => new Map((studentsQ.data?.items ?? []).map((s: StudentRecord) => [s.id, s])),
    [studentsQ.data],
  );

  const allRows = useMemo<ReportRow[]>(() => {
    const routeById = new Map(routes.map((r) => [r.id, r]));
    return (assignQ.data ?? []).map((a) => {
      const r = routeById.get(a.route_id);
      const s = byId.get(a.student_id);
      return {
        student: `${a.student_name}${a.admission_no ? ` [${a.admission_no}]` : ""}`,
        klass: (s?.section_id && classOf.get(s.section_id)) || "—",
        route: r?.name ?? "—",
        stoppage: a.stop_name ?? "N/A",
        vehicle: r?.vehicle_no ?? "N/A",
        driver: r?.driver_name ?? "N/A",
      };
    });
  }, [assignQ.data, routes, byId, classOf]);

  const selectedRoute = routes.find((r) => r.id === routeId);
  const stopOptions = selectedRoute ? (selectedRoute.stops ?? []).map((s) => s.name) : [];

  const results = useMemo(() => {
    if (!submitted) return null;
    return allRows.filter((r) =>
      (!routeId || r.route === (selectedRoute?.name ?? "")) &&
      (!stoppage || r.stoppage === stoppage));
  }, [submitted, allRows, routeId, selectedRoute, stoppage]);

  const rows = results ?? [];
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.student, r.klass, r.route, r.stoppage, r.vehicle, r.driver].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  const loading = assignQ.isLoading || routesQ.isLoading || studentsQ.isLoading;

  function submit() {
    setSubmitted(true);
    setPage(1);
    setQuery("");
    notify("Report loaded ✓");
  }

  function exportCsv() {
    downloadCsv(
      "transport-students",
      ["Sl No", "Student Name", "Class", "Route", "Stoppage", "Vehicle", "Driver"],
      filtered.map((r, i) => [i + 1, r.student, r.klass, r.route, r.stoppage, r.vehicle, r.driver]),
    );
    notify("Report exported ✓");
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Student Transport Report"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Search Student Transport</h2>
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <Lbl>Route Name</Lbl>
            <Sel label="Route Name" value={routeId} onChange={(v) => { setRouteId(v); setStoppage(""); }} placeholder={routesQ.isLoading ? "Loading…" : "All routes"}>
              {routes.map((r) => <option key={r.id} value={r.id} className="text-ink-800">{r.name}</option>)}
            </Sel>
          </div>
          <div>
            <Lbl>Stoppage</Lbl>
            <Sel label="Stoppage" value={stoppage} onChange={setStoppage} placeholder={routeId ? "All stoppages" : "Pick a route first"}>
              {stopOptions.map((s, i) => <option key={`${s}-${i}`} value={s} className="text-ink-800">{s}</option>)}
            </Sel>
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button onClick={submit} disabled={loading} className="inline-flex h-11 items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-8 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">{loading ? "Loading…" : "Submit"}</button>
        </div>
      </section>

      {results !== null && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-ink-900">
              Transport Students <span className="font-normal text-slate-400">· {selectedRoute?.name ?? "All routes"}{stoppage ? ` · ${stoppage}` : ""}</span>
            </h2>
            <button onClick={exportCsv} className="inline-flex h-9 items-center gap-2 rounded-lg border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><Download className="h-4 w-4" /> Export CSV</button>
          </div>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-sm text-slate-500">Show
              <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3">Sl No</th><th className="px-4 py-3">Student Name</th><th className="px-4 py-3">Class</th><th className="px-4 py-3">Route</th><th className="px-4 py-3">Stoppage</th><th className="px-4 py-3">Vehicle</th><th className="px-4 py-3">Driver</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">No data available in table</td></tr>
                ) : pageRows.map((r, i) => (
                  <tr key={`${r.student}-${start + i}`} data-report-student={r.student} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                    <td className="px-4 py-3 text-slate-500">{start + i + 1}</td>
                    <td className="px-4 py-3 font-medium text-ink-800">{r.student}</td>
                    <td className="px-4 py-3 text-ink-700">{r.klass}</td>
                    <td className="px-4 py-3 text-ink-700">{r.route}</td>
                    <td className="px-4 py-3 text-ink-700">{r.stoppage}</td>
                    <td className="px-4 py-3 text-ink-700">{r.vehicle}</td>
                    <td className="px-4 py-3 text-ink-700">{r.driver}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
            <span>Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries</span>
            <div className="flex items-center gap-1">
              <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage === 1} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Previous</button>
              {Array.from({ length: pageCount }, (_, i) => i + 1).slice(Math.max(0, safePage - 3), safePage + 2).map((n) => (
                <button key={n} onClick={() => setPage(n)} className={n === safePage ? "rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white" : "rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50"}>{n}</button>
              ))}
              <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage === pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Next</button>
            </div>
          </div>
        </section>
      )}

      <Toast message={toast} />
    </div>
  );
}
