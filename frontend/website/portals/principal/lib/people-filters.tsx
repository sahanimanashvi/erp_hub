"use client";

import { useId, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type StaffRecord } from "@skolar/api";
import type { FilterOption } from "@skolar/ui";

/**
 * Filters for the HR lists (leave, payslips, exits, transfers, attendance):
 * Department -> Employee and a date range. These lists come back whole from
 * APIs that take no such filters, so they are applied to the loaded rows.
 */

const control =
  "h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** The department an employee is filed under (the Add Employee form's field). */
export function staffDepartment(s: StaffRecord | undefined): string {
  const d = (s?.profile as Record<string, unknown> | undefined)?.department;
  return typeof d === "string" ? d.trim() : "";
}

export const staffName = (s: StaffRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

/** A date input matching FilterSelect, for "from" / "to". */
export function FilterDate({ label, value, onChange, min, max }: {
  label: string; value: string; onChange: (v: string) => void; min?: string; max?: string;
}) {
  const id = useId();
  return (
    <div className="w-full min-w-[140px] sm:w-40">
      <label htmlFor={id} className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</label>
      <input id={id} type="date" value={value} min={min} max={max} onChange={(e) => onChange(e.target.value)} className={control} />
    </div>
  );
}

/** Whether the span [start, end] (ISO dates) touches the picked range; an open end matches anything. */
export function overlaps(start: string | null | undefined, end: string | null | undefined, from: string, to: string): boolean {
  if (!from && !to) return true;
  const a = (start ?? "").slice(0, 10);
  const b = (end ?? start ?? "").slice(0, 10);
  if (!a) return false;
  if (from && b < from) return false;
  if (to && a > to) return false;
  return true;
}

/** An employee's designation as the staff facets count it (the role on the
 * profile, else the designation column). */
export function staffDesignation(s: StaffRecord | undefined): string {
  const r = (s?.profile as Record<string, unknown> | undefined)?.role;
  return (typeof r === "string" && r.trim()) || s?.designation || "";
}

/**
 * Department -> Designation, with the choices the server says the school's
 * staff have (`/staff/facets`): Designation lists the picked department's, or
 * every designation when no department is picked; changing the department
 * clears it. `passes` checks one employee against both.
 */
export function useDeptDesignation() {
  const facetsQ = useQuery({ queryKey: ["staff", "facets"], queryFn: () => api.staffFacets() });
  const [dept, setDeptRaw] = useState("");
  const [desig, setDesig] = useState("");
  const withPicked = (list: string[], picked: string): FilterOption[] =>
    (picked && !list.includes(picked) ? [picked, ...list] : list).map((v) => ({ value: v, label: v }));
  const deptOptions = withPicked((facetsQ.data?.departments ?? []).map((d) => d.name), dept);
  const desigOptions = withPicked(
    dept ? facetsQ.data?.departments.find((d) => d.name === dept)?.designations ?? [] : facetsQ.data?.designations ?? [],
    desig,
  );
  return {
    dept,
    desig,
    setDept: (v: string) => { setDeptRaw(v); setDesig(""); },
    setDesig,
    reset: () => { setDeptRaw(""); setDesig(""); },
    active: (dept ? 1 : 0) + (desig ? 1 : 0),
    deptOptions,
    desigOptions,
    loading: facetsQ.isLoading,
    passes: (s: StaffRecord | undefined) => {
      if (dept && staffDepartment(s) !== dept) return false;
      // The server's designation filter matches either field; so does this.
      if (desig && staffDesignation(s) !== desig && s?.designation !== desig) return false;
      return true;
    },
  };
}

/**
 * Department -> Employee. Options are the employees who appear in the list
 * (`presentIds`), so neither select offers a choice that would show nothing;
 * Employee lists that department's people, or everyone when none is picked,
 * and changing the department clears the employee.
 */
export function useDeptEmployee(staff: StaffRecord[], presentIds?: Iterable<string>) {
  const [dept, setDeptRaw] = useState("");
  const [staffId, setStaffId] = useState("");
  const byId = useMemo(() => new Map(staff.map((s) => [s.id, s] as const)), [staff]);
  const present = useMemo(() => {
    if (!presentIds) return staff;
    const ids = new Set(presentIds);
    return staff.filter((s) => ids.has(s.id));
  }, [staff, presentIds]);

  const deptOptions: FilterOption[] = useMemo(() => {
    const names = new Set(present.map(staffDepartment).filter(Boolean));
    if (dept) names.add(dept);
    return [...names].sort().map((d) => ({ value: d, label: d }));
  }, [present, dept]);
  const employeeOptions: FilterOption[] = useMemo(() => {
    const list = present.filter((s) => !dept || staffDepartment(s) === dept);
    if (staffId && !list.some((s) => s.id === staffId) && byId.has(staffId)) list.push(byId.get(staffId)!);
    return list
      .sort((a, b) => staffName(a).localeCompare(staffName(b)))
      .map((s) => ({ value: s.id, label: s.employee_no ? `${staffName(s)} (${s.employee_no})` : staffName(s) }));
  }, [present, dept, staffId, byId]);

  return {
    dept,
    staffId,
    setDept: (v: string) => { setDeptRaw(v); setStaffId(""); },
    setStaffId,
    reset: () => { setDeptRaw(""); setStaffId(""); },
    active: (dept ? 1 : 0) + (staffId ? 1 : 0),
    deptOptions,
    employeeOptions,
    /** Whether a row belonging to this employee passes Department and Employee. */
    passes: (id: string | null | undefined) => {
      if (staffId && id !== staffId) return false;
      if (dept && staffDepartment(id ? byId.get(id) : undefined) !== dept) return false;
      return true;
    },
  };
}
