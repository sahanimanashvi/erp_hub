"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type StudentRecord } from "@skolar/api";
import { ChevronDown, Search as SearchIcon, FileSpreadsheet } from "lucide-react";
import { downloadCsv } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useClassNames } from "@principal/lib/academics";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const SEARCH_BY = ["Student Code", "Class Filter", "All"] as const;
type SearchBy = (typeof SEARCH_BY)[number];

type Row = {
  id: string; name: string; regNo: string; rollNo: string; session: string; className: string;
  birthDate: string; email: string; hostel: string; room: string; gender: string;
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

export default function HostelStudentSearchPage() {
  const CLASSES = useClassNames();
  const [searchBy, setSearchBy] = useState<SearchBy>("Student Code");
  const [term, setTerm] = useState("");
  const [klass, setKlass] = useState("");
  const [submitted, setSubmitted] = useState(false);

  // Result-table controls
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [tableQuery, setTableQuery] = useState("");

  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const residentsQ = useQuery({ queryKey: ["hostel-residents"], queryFn: () => api.hostelResidents() });

  const classById = useMemo(() => new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const)), [classesQ.data]);
  const sectionClass = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sectionsQ.data?.items ?? []) m.set(s.id, classById.get(s.class_id) ?? "");
    return m;
  }, [sectionsQ.data, classById]);

  // Only students with a hostel allotment: a bed given under Hostel > Rooms & Beds,
  // or Start Admission → Hostel Information / a hostel or room on the profile. The
  // report read the profile alone, so a student with a bed was not in it. The bed
  // wins over the profile, which only says what was asked for at admission.
  // Day scholars never appear in this report.
  const allRows = useMemo<Row[]>(() => {
    const items = (studentsQ.data?.items ?? []) as StudentRecord[];
    const bedOf = new Map((residentsQ.data ?? []).map((r) => [r.student_id, r] as const));
    return items.filter((s) => {
      const p = (s.profile ?? {}) as Record<string, unknown>;
      return bedOf.has(s.id) || str(p.hostelRequired).toLowerCase() === "yes" || !!str(p.hostel) || !!str(p.hostelName);
    }).map((s, i) => {
      const p = (s.profile ?? {}) as Record<string, unknown>;
      const bed = bedOf.get(s.id);
      const hostel = bed?.block || str(p.hostel) || str(p.hostelName);
      return {
        id: s.admission_no || String(i + 1),
        name: `${s.first_name} ${s.last_name ?? ""}`.trim(),
        regNo: str(p.regNo) || str(p.registrationNo) || s.admission_no,
        rollNo: s.roll_no ?? "—",
        session: str(p.session) || "—",
        className: (s.section_id ? sectionClass.get(s.section_id) : "") || str(p.class) || "—",
        birthDate: s.date_of_birth ?? "—",
        email: str(p.email) || "—",
        hostel: hostel || "—",
        room: (bed ? `${bed.room_no}, Bed ${bed.bed_no}` : "") || str(p.hostelRoom) || str(p.roomNo) || str(p.room) || "—",
        gender: s.gender ?? "—",
        fatherName: str(p.fatherName) || "—",
        motherName: str(p.motherName) || "—",
        phone: str(p.contact) || str(p.fatherContact) || str(p.motherContact) || "—",
        aadhar: str(p.aadhar) || str(p.aadhaar) || "—",
      };
    });
  }, [studentsQ.data, residentsQ.data, sectionClass]);

  // The Search button decides what populates the result table.
  const results = useMemo<Row[]>(() => {
    if (!submitted) return [];
    if (searchBy === "All") return allRows;
    if (searchBy === "Class Filter") return klass ? allRows.filter((r) => r.className === klass) : allRows;
    const q = term.trim().toLowerCase();
    if (!q) return [];
    return allRows.filter((r) => [r.regNo, r.id, r.name, r.phone, r.fatherName, r.hostel, r.room].some((x) => x.toLowerCase().includes(q)));
  }, [submitted, searchBy, klass, term, allRows]);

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
      "hostel-student-search",
      ["Id", "Name", "Reg No", "Roll No", "Session", "Class", "Birth Date", "Email", "Hostel Name", "Hostel Room No", "Gender", "Father Name", "Mother Name", "Phone", "Aadhar Number"],
      filtered.map((r) => [r.id, r.name, r.regNo, r.rollNo, r.session, r.className, r.birthDate, r.email, r.hostel, r.room, r.gender, r.fatherName, r.motherName, r.phone, r.aadhar]),
    );
  }

  const COLS = ["Id", "Name", "Reg No", "Roll No", "Session", "Class", "Birth Date", "Email", "Hostel Name", "Hostel Room No", "Gender", "Father Name", "Mother Name", "Phone", "Aadhar Number"];

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Hostel Student Search"}</PageTitle>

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
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Select Class</label>
            <div className="relative">
              <select value={klass} onChange={(e) => setKlass(e.target.value)} className={`${inp} appearance-none pr-9 ${klass ? "" : "text-slate-400"}`}>
                <option value="">Select Class</option>
                {CLASSES.map((c) => <option key={c} value={c} className="text-ink-800">{c}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            </div>
          </div>
        ) : searchBy === "Student Code" ? (
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Registration No / Student Code / Name / Phone / Father Name / SmartCard</label>
            <input value={term} onChange={(e) => setTerm(e.target.value)} onKeyDown={(e) => e.key === "Enter" && runSearch()} placeholder="Enter Registration/Student Code / Name / Phone / Father Name / SmartCard" className={inp} />
          </div>
        ) : (
          <p className="text-sm text-slate-500">Click <span className="font-semibold text-slate-700">Search</span> to list all students.</p>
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
        {/* Says who can appear at all, so an empty result reads as "nobody
            matched" rather than "the report is broken" (HOS-076). */}
        {submitted && !studentsQ.isLoading && !residentsQ.isLoading && (
          <p className="mb-3 text-sm text-slate-500">
            Only students with a hostel allotment are listed ({allRows.length} hostel student{allRows.length === 1 ? "" : "s"}).
          </p>
        )}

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
          <table className="w-full min-w-[1500px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                {COLS.map((c) => <th key={c} className="whitespace-nowrap px-3 py-3">{c}</th>)}
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={COLS.length} className="px-3 py-10 text-center text-slate-400">No data available in table</td></tr>
              ) : pageRows.map((r, i) => (
                <tr key={`${r.id}-${i}`} className="cursor-pointer border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-3 py-3 text-ink-700">{r.id}</td>
                  <td className="whitespace-nowrap px-3 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-3 py-3 text-ink-700">{r.regNo}</td>
                  <td className="px-3 py-3 text-ink-700">{r.rollNo}</td>
                  <td className="px-3 py-3 text-ink-700">{r.session}</td>
                  <td className="px-3 py-3 text-ink-700">{r.className}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink-700">{r.birthDate}</td>
                  <td className="px-3 py-3 text-ink-700">{r.email}</td>
                  <td className="whitespace-nowrap px-3 py-3 text-ink-700">{r.hostel}</td>
                  <td className="px-3 py-3 text-ink-700">{r.room}</td>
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
