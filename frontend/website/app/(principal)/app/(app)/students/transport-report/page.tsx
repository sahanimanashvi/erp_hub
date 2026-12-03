"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, fetchAllPages, type StudentRecord } from "@skolar/api";
import { ChevronDown, Search as SearchIcon, FileSpreadsheet } from "lucide-react";
import { downloadCsv } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useClassNames } from "@principal/lib/academics";
import { useRouter } from "@principal/navigation";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const SEARCH_BY = ["Student Code", "Class Filter", "Route / Stoppage", "All"] as const;
type SearchBy = (typeof SEARCH_BY)[number];

type Row = {
  studentId: string; id: string; name: string; regNo: string; rollNo: string; session: string; className: string;
  birthDate: string; email: string; route: string; stop: string; bus: string; gender: string;
  fatherName: string; motherName: string; phone: string; aadhar: string;
};

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

function Radio({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-full border-2 transition ${checked ? "border-emerald-500" : "border-slate-300"}`}>
        {checked && <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />}
      </span>
      <input type="radio" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}
function Select({ value, onChange, options, placeholder, label }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string; label: string }) {
  return (
    <div>
      <label className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</label>
      <div className="relative">
        <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
          <option value="">{placeholder}</option>
          {options.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      </div>
    </div>
  );
}

const COLS = ["Id", "Name", "Reg No", "Roll No", "Session", "Class", "Birth Date", "Email", "Transport Route Name", "Stoppage", "Transport Bus No", "Gender", "Father Name", "Mother Name", "Phone", "Aadhar Number"];

export default function TransportStudentSearchPage() {
  const router = useRouter();
  const CLASSES = useClassNames();
  const [searchBy, setSearchBy] = useState<SearchBy>("Student Code");
  const [term, setTerm] = useState("");
  const [klass, setKlass] = useState("");
  const [routeF, setRouteF] = useState("");
  const [stopF, setStopF] = useState("");
  const [submitted, setSubmitted] = useState(false);

  // Result-table controls
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [tableQuery, setTableQuery] = useState("");

  // Every student, not the API's first 100: the school has 394 and a child on
  // a bus who happens to sort past the first page was missing from this report
  // and from its Excel export while the transport module, their own profile and
  // their parent's portal all agreed they ride one. The sibling report
  // (Transport → Student Transport Report) already pages through.
  const studentsQ = useQuery({ queryKey: ["students-all"], queryFn: () => fetchAllPages((l, o) => api.studentsPage(l, o)) });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  // Real transport module data: routes (with their stops) and student assignments.
  const routesQ = useQuery({ queryKey: ["transport-routes"], queryFn: () => api.transportRoutes() });
  const assignQ = useQuery({ queryKey: ["transport-assignments"], queryFn: () => api.transportAssignments() });

  const classById = useMemo(() => new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const)), [classesQ.data]);
  const sectionClass = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sectionsQ.data?.items ?? []) m.set(s.id, classById.get(s.class_id) ?? "");
    return m;
  }, [sectionsQ.data, classById]);
  const routeById = useMemo(() => new Map((routesQ.data ?? []).map((r) => [r.id, r] as const)), [routesQ.data]);
  const assignmentByStudent = useMemo(() => {
    const m = new Map<string, { route: string; stop: string; bus: string }>();
    for (const a of assignQ.data ?? []) {
      const r = routeById.get(a.route_id);
      m.set(a.student_id, { route: r?.name ?? "", stop: a.stop_name ?? "", bus: r?.vehicle_no ?? "" });
    }
    return m;
  }, [assignQ.data, routeById]);

  // Only students who use transport: a real route assignment, or transport
  // captured on admission (Transport Required = Yes / a route or bus on the profile).
  const allRows = useMemo<Row[]>(() => {
    const items = (studentsQ.data?.items ?? []) as StudentRecord[];
    return items.flatMap((s, i) => {
      const p = (s.profile ?? {}) as Record<string, unknown>;
      const a = assignmentByStudent.get(s.id);
      const profileRoute = str(p.route) || str(p.routeName) || str(p.transportRoute);
      const profileBus = str(p.busNo) || str(p.bus) || str(p.transportBus);
      const uses = !!a || str(p.transportRequired).toLowerCase() === "yes" || !!profileRoute || !!profileBus;
      if (!uses) return [];
      return [{
        studentId: s.id,
        id: s.admission_no || String(i + 1),
        name: `${s.first_name} ${s.last_name ?? ""}`.trim(),
        regNo: str(p.regNo) || str(p.registrationNo) || s.admission_no,
        rollNo: s.roll_no ?? "—",
        session: str(p.session) || "—",
        className: (s.section_id ? sectionClass.get(s.section_id) : "") || str(p.class) || "—",
        birthDate: s.date_of_birth ?? "—",
        email: str(p.email) || "—",
        route: a?.route || profileRoute || "—",
        stop: a?.stop || str(p.stoppage) || str(p.transportStop) || "—",
        bus: a?.bus || profileBus || "—",
        gender: s.gender ?? "—",
        fatherName: str(p.fatherName) || "—",
        motherName: str(p.motherName) || "—",
        phone: str(p.contact) || str(p.fatherContact) || str(p.motherContact) || "—",
        aadhar: str(p.aadhar) || str(p.aadhaar) || "—",
      }];
    });
  }, [studentsQ.data, sectionClass, assignmentByStudent]);

  // Route + stoppage options: real routes first, then any route only named on a profile.
  const routeOptions = useMemo(() => {
    const names = new Set<string>((routesQ.data ?? []).map((r) => r.name));
    for (const r of allRows) if (r.route !== "—") names.add(r.route);
    return [...names].sort();
  }, [routesQ.data, allRows]);
  const stopOptions = useMemo(() => {
    const route = (routesQ.data ?? []).find((r) => r.name === routeF);
    const names = new Set<string>((route?.stops ?? []).map((s) => str((s as { name?: string }).name)).filter(Boolean));
    for (const r of allRows) if ((!routeF || r.route === routeF) && r.stop !== "—") names.add(r.stop);
    return [...names];
  }, [routesQ.data, allRows, routeF]);

  // The Search button decides what populates the result table.
  const results = useMemo<Row[]>(() => {
    if (!submitted) return [];
    if (searchBy === "All") return allRows;
    if (searchBy === "Class Filter") return klass ? allRows.filter((r) => r.className === klass) : allRows;
    if (searchBy === "Route / Stoppage") return allRows.filter((r) => (!routeF || r.route === routeF) && (!stopF || r.stop === stopF));
    const q = term.trim().toLowerCase();
    if (!q) return [];
    return allRows.filter((r) => [r.regNo, r.id, r.name, r.phone, r.fatherName, r.route, r.stop, r.bus].some((x) => x.toLowerCase().includes(q)));
  }, [submitted, searchBy, klass, routeF, stopF, term, allRows]);

  // In-table search + pagination on top of the result set.
  const filtered = useMemo(() => {
    const q = tableQuery.trim().toLowerCase();
    if (!q) return results;
    return results.filter((r) => Object.values(r).some((v) => String(v).toLowerCase().includes(q)));
  }, [results, tableQuery]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  function runSearch() {
    setSubmitted(true);
    setPage(1);
    setTableQuery("");
  }
  function exportExcel() {
    downloadCsv(
      "transport-student-search",
      COLS,
      filtered.map((r) => [r.id, r.name, r.regNo, r.rollNo, r.session, r.className, r.birthDate, r.email, r.route, r.stop, r.bus, r.gender, r.fatherName, r.motherName, r.phone, r.aadhar]),
    );
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Transport Student Search"}</PageTitle>

      {/* Search Student Profile */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Search Student Profile</h2>

        <p className="mb-2 text-sm font-semibold text-slate-700">Student Search By</p>
        <div className="mb-5 flex flex-wrap items-center gap-6">
          {SEARCH_BY.map((o) => (
            <Radio key={o} label={o} checked={searchBy === o} onChange={() => { setSearchBy(o); setSubmitted(false); }} />
          ))}
        </div>

        {searchBy === "Class Filter" ? (
          <div className="max-w-md">
            <Select label="Select Class" value={klass} onChange={setKlass} options={CLASSES} placeholder="Select Class" />
          </div>
        ) : searchBy === "Route / Stoppage" ? (
          <div className="grid max-w-2xl gap-4 sm:grid-cols-2">
            <Select label="Route" value={routeF} onChange={(v) => { setRouteF(v); setStopF(""); }} options={routeOptions} placeholder="All routes" />
            <Select label="Stoppage" value={stopF} onChange={setStopF} options={stopOptions} placeholder="All stoppages" />
          </div>
        ) : searchBy === "Student Code" ? (
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Registration No / Student Code / Name / Phone / Father Name / Route</label>
            <input value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => e.key === "Enter" && runSearch()} placeholder="Enter Registration/Student Code / Name / Phone / Father Name / Route" className={inp} />
          </div>
        ) : (
          <p className="text-sm text-slate-500">Click <span className="font-semibold text-slate-700">Search</span> to list all transport students.</p>
        )}

        <div className="mt-5 flex justify-end">
          <button onClick={runSearch} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-6 text-sm font-semibold text-white transition hover:bg-emerald-700">
            <SearchIcon className="h-4 w-4" /> Search
          </button>
        </div>
      </section>

      {/* Search Result */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 flex flex-wrap items-baseline gap-2 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
          Search Result <span className="text-sm font-normal text-slate-400">Click row to view profile</span>
        </h2>

        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <label className="flex items-center gap-2 text-sm text-slate-500">Show
              <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}</select> rows
            </label>
            <button onClick={exportExcel} disabled={filtered.length === 0} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
              <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> Excel
            </button>
          </div>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:
            <input value={tableQuery} onChange={(e) => { setTableQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
          </label>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[1600px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                {COLS.map((c) => <th key={c} className="whitespace-nowrap px-3 py-3">{c}</th>)}
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={COLS.length} className="px-3 py-10 text-center text-slate-400">No data available in table</td></tr>
              ) : pageRows.map((r, i) => (
                <tr key={`${r.id}-${i}`} onClick={() => router.push(`/students/${r.studentId}`)} className="cursor-pointer border-b border-slate-50 last:border-0 hover:bg-slate-50/60" data-testid="transport-row">
                  <td className="px-3 py-3 text-ink-700">{r.id}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-3 py-3 text-ink-700">{r.regNo}</td>
                  <td className="px-3 py-3 text-ink-700">{r.rollNo}</td>
                  <td className="px-3 py-3 text-ink-700">{r.session}</td>
                  <td className="px-3 py-3 text-ink-700">{r.className}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink-700">{r.birthDate}</td>
                  <td className="px-3 py-3 text-ink-700">{r.email}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink-700">{r.route}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink-700">{r.stop}</td>
                  <td className="px-3 py-3 text-ink-700">{r.bus}</td>
                  <td className="px-3 py-3 text-ink-700">{r.gender}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink-700">{r.fatherName}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink-700">{r.motherName}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink-700">{r.phone}</td>
                  <td className="px-3 py-3 text-ink-700">{r.aadhar}</td>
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
    </div>
  );
}
