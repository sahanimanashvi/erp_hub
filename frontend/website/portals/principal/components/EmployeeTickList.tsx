"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Users } from "lucide-react";
import type { StaffRecord } from "@skolar/api";
import { staffDepartment, staffName } from "@principal/lib/people-filters";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

function Pick({ value, onChange, label, all, options }: { value: string; onChange: (v: string) => void; label: string; all: string; options: string[] }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={`${inp} appearance-none bg-white pr-9`}>
        <option value="">{all}</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

const distinct = (xs: string[]) => Array.from(new Set(xs.map((x) => x.trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));

/**
 * The employees a bulk salary form is for, ticked from one list: search,
 * designation and department, Select all (of those shown), "X of Y selected"
 * and Clear all. The same list as Assign Salary Structure's (Principal BUG-020),
 * so a salary for many reads as one, not as a form for one employee.
 */
export function EmployeeTickList({ staff, ids, onChange, label = "Employees", aside }: {
  staff: StaffRecord[];
  ids: string[];
  onChange: (ids: string[]) => void;
  label?: string;
  /** Shown on an employee's row, e.g. "Salary generated". */
  aside?: (s: StaffRecord) => React.ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [designation, setDesignation] = useState("");
  const [department, setDepartment] = useState("");
  const designations = useMemo(() => distinct(staff.map((s) => s.designation ?? "")), [staff]);
  const departments = useMemo(() => distinct(staff.map(staffDepartment)), [staff]);
  const shown = useMemo(() => {
    const t = query.trim().toLowerCase();
    return staff.filter((s) =>
      (!designation || (s.designation ?? "").trim() === designation)
      && (!department || staffDepartment(s) === department)
      && (!t || `${staffName(s)} ${s.employee_no ?? ""} ${s.designation ?? ""} ${staffDepartment(s)}`.toLowerCase().includes(t)));
  }, [staff, query, designation, department]);
  const picked = new Set(ids);
  const allShownPicked = shown.length > 0 && shown.every((s) => picked.has(s.id));
  const filtered = !!(query.trim() || designation || department);
  const toggle = (id: string, on: boolean) => onChange(on ? [...ids, id] : ids.filter((x) => x !== id));
  // Select all / clear work on the employees the search and filters show.
  function pickAllShown(on: boolean) {
    const shownIds = new Set(shown.map((s) => s.id));
    onChange(on ? [...ids, ...shown.map((s) => s.id).filter((id) => !picked.has(id))] : ids.filter((id) => !shownIds.has(id)));
  }

  return (
    <div className="rounded-xl border border-slate-100 bg-slate-50/60 p-4" data-testid="bulk-employee-picker">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="mb-1.5 block text-sm font-semibold text-slate-700">{label}<span className="text-rose-500">*</span></label>
        <div className="flex items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2.5 py-1 font-semibold text-brand-700" data-selected-count>
            <Users className="h-3.5 w-3.5" /> {ids.length} of {staff.length} selected
          </span>
          {ids.length > 0 && <button type="button" onClick={() => onChange([])} className="font-semibold text-brand-700 hover:underline">Clear all</button>}
        </div>
      </div>
      <div className="mt-1 grid gap-2 sm:grid-cols-[1fr_200px_200px]">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search employees by name, code or designation" aria-label="Search employees" className={`${inp} bg-white`} />
        <Pick value={designation} onChange={setDesignation} label="Filter by designation" all="All designations" options={designations} />
        <Pick value={department} onChange={setDepartment} label="Filter by department" all="All departments" options={departments} />
      </div>
      <div className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-slate-100 bg-white">
        {shown.length > 0 && (
          <label className="sticky top-0 z-10 flex cursor-pointer items-center gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2 text-sm font-semibold text-slate-700">
            <input type="checkbox" checked={allShownPicked} onChange={(e) => pickAllShown(e.target.checked)} aria-label="Select all employees shown" className="h-4 w-4 rounded border-slate-300 text-brand-600" />
            Select all {filtered ? `${shown.length} shown` : `${shown.length} employees`}
          </label>
        )}
        {shown.length === 0 ? (
          <p className="px-3 py-4 text-center text-sm text-slate-400">{staff.length === 0 ? "No active employees yet." : "No employee matches the search."}</p>
        ) : shown.map((s) => (
          <label key={s.id} className={`flex cursor-pointer items-center gap-2 border-b border-slate-50 px-3 py-2 text-sm last:border-0 hover:bg-slate-50 ${picked.has(s.id) ? "bg-brand-50/40" : ""}`}>
            <input type="checkbox" checked={picked.has(s.id)} onChange={(e) => toggle(s.id, e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
            <span className="text-ink-800">{staffName(s) || s.employee_no}</span>
            <span className="text-xs text-slate-400">{[s.employee_no, s.designation, staffDepartment(s)].filter(Boolean).join(" · ")}</span>
            {aside && <span className="ml-auto text-xs">{aside(s)}</span>}
          </label>
        ))}
      </div>
    </div>
  );
}
