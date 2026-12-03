"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { api, type StaffRecord, type StudentRecord } from "@skolar/api";
import { useSectionPicker } from "@principal/lib/communication";

/**
 * Who a message from the communication screens goes to — exactly the people
 * picked, resolved on the server.
 *
 * Each screen used to offer more choices than it sent: "Batch Wise", "Course
 * Wise", "Session Wise", "Transport Route Wise", "Designation Wise" and
 * "Particular" all went to every student or every employee. These pickers only
 * offer what the send endpoint can address: the whole school's students, one
 * class section (its students and their parents), or the students / employees
 * ticked here (POST /api/comm/outbound with `students` / `staff` and their ids).
 */

export type SendAudience = {
  audience_type: "role" | "section" | "students" | "staff";
  audience_value?: string | null;
  ids?: string[];
  audience_label: string;
};

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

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

function Select({ label, value, onChange, children, disabled }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode; disabled?: boolean }) {
  return (
    <div>
      <label className="mb-1.5 block text-sm font-semibold text-slate-700">{label} <span className="text-rose-500">*</span></label>
      <div className="relative">
        <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={`${inp} appearance-none pr-9 disabled:bg-slate-50 ${value ? "" : "text-slate-400"}`}>
          {children}
        </select>
        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
      </div>
    </div>
  );
}

function Checklist<T extends { id: string }>({ items, picked, setPicked, label, empty }: {
  items: T[]; picked: Set<string>; setPicked: (s: Set<string>) => void; label: (x: T) => string; empty: string;
}) {
  if (!items.length) return <p className="text-sm text-slate-500">{empty}</p>;
  const all = items.every((x) => picked.has(x.id));
  return (
    <div className="rounded-xl border border-slate-100">
      <label className="flex items-center gap-2 border-b border-slate-100 px-3 py-2 text-xs font-semibold text-slate-600">
        <input type="checkbox" checked={all} onChange={(e) => setPicked(new Set(e.target.checked ? items.map((x) => x.id) : []))} />
        Select all ({picked.size} of {items.length} picked)
      </label>
      <div className="grid max-h-64 gap-1 overflow-y-auto p-2 sm:grid-cols-2">
        {items.map((x) => (
          <label key={x.id} className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm text-ink-800 hover:bg-slate-50">
            <input
              type="checkbox"
              checked={picked.has(x.id)}
              onChange={(e) => { const n = new Set(picked); if (e.target.checked) n.add(x.id); else n.delete(x.id); setPicked(n); }}
            />
            {label(x)}
          </label>
        ))}
      </div>
    </div>
  );
}

const STUDENT_MODES = ["All students", "Class section", "Particular students"] as const;
type StudentMode = (typeof STUDENT_MODES)[number];

/** Students: everyone, one class section (with parents), or students ticked in a section (with their parents). */
export function useStudentAudience({ allLabel = "All students" }: { allLabel?: string } = {}) {
  const [mode, setMode] = useState<StudentMode>("All students");
  const { classes, sectionsOf } = useSectionPicker();
  const [klass, setKlass] = useState("");
  const [section, setSection] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const sections = useMemo(() => sectionsOf.get(klass) ?? [], [sectionsOf, klass]);
  const rosterQ = useQuery({
    queryKey: ["students", section],
    queryFn: () => api.students(section),
    enabled: mode === "Particular students" && !!section,
  });
  const roster = useMemo(
    () => [...((rosterQ.data?.items ?? []) as StudentRecord[])]
      .filter((s) => s.status === "active")
      // By roll number; anyone without one after, by name.
      .sort((a, b) => Number(!a.roll_no) - Number(!b.roll_no)
        || (a.roll_no ?? "").localeCompare(b.roll_no ?? "", undefined, { numeric: true })
        || a.first_name.localeCompare(b.first_name)),
    [rosterQ.data],
  );
  const where = `${classes.find((c) => c.id === klass)?.name ?? "Class"} — Section ${sections.find((x) => x.id === section)?.name ?? ""}`;

  let audience: SendAudience | null = null;
  let error: string | null = null;
  if (mode === "All students") audience = { audience_type: "role", audience_value: "student", audience_label: allLabel };
  else if (!section) error = "Please pick the class and section";
  else if (mode === "Class section") audience = { audience_type: "section", audience_value: section, audience_label: where };
  else if (!picked.size) error = "Please tick the students to message";
  else audience = { audience_type: "students", ids: [...picked], audience_label: `${picked.size} student${picked.size === 1 ? "" : "s"} of ${where}` };

  const ui = (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-6">
        {STUDENT_MODES.map((m) => <Radio key={m} label={m} checked={mode === m} onChange={() => setMode(m)} />)}
      </div>
      {mode !== "All students" && (
        <div className="grid gap-4 border-t border-slate-100 pt-5 sm:grid-cols-2 lg:max-w-2xl">
          <Select label="Class" value={klass} onChange={(v) => { setKlass(v); setSection(""); setPicked(new Set()); }}>
            <option value="">Select…</option>
            {classes.map((c) => <option key={c.id} value={c.id} className="text-ink-800">{c.name}</option>)}
          </Select>
          <Select label="Section" value={section} onChange={(v) => { setSection(v); setPicked(new Set()); }} disabled={!klass}>
            <option value="">{klass ? "Select…" : "Pick a class first"}</option>
            {sections.map((x) => <option key={x.id} value={x.id} className="text-ink-800">Section {x.name}</option>)}
          </Select>
        </div>
      )}
      {mode === "Particular students" && section && (
        rosterQ.isLoading ? <p className="text-sm text-slate-400">Loading the section…</p> : (
          <Checklist items={roster} picked={picked} setPicked={setPicked} empty="No students in this section."
            label={(s) => `${s.roll_no ? `${s.roll_no}. ` : ""}${s.first_name} ${s.last_name ?? ""}`.trim()} />
        )
      )}
      <p className="text-xs text-slate-500">
        {/* E-mail and SMS go to the addresses on the records, not only to logins (sheet round 9, BUG-42). */}
        {mode === "All students" ? "Every current student (e-mail and SMS: their parents too)." : "The students and their parents."} E-mail and SMS go to the e-mail and mobile on their records; the bell and app reach those who can sign in.
      </p>
    </div>
  );
  return { ui, audience, error };
}

const STAFF_MODES = ["All employees", "Department", "Designation", "Particular employees"] as const;
type StaffMode = (typeof STAFF_MODES)[number];

const deptOf = (s: StaffRecord) => String((s.profile as { department?: unknown } | undefined)?.department ?? "").trim();

/** Employees: everyone, by department, by designation, or ticked by name. */
export function useStaffAudience() {
  const [mode, setMode] = useState<StaffMode>("All employees");
  const [group, setGroup] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staff = useMemo(
    () => (staffQ.data?.items ?? []).filter((s) => s.status === "active").sort((a, b) => a.first_name.localeCompare(b.first_name)),
    [staffQ.data],
  );
  const departments = useMemo(() => [...new Set(staff.map(deptOf).filter(Boolean))].sort(), [staff]);
  const designations = useMemo(() => [...new Set(staff.map((s) => s.designation.trim()).filter(Boolean))].sort(), [staff]);
  const inGroup = mode === "Department" ? staff.filter((s) => deptOf(s) === group) : mode === "Designation" ? staff.filter((s) => s.designation.trim() === group) : [];

  let audience: SendAudience | null = null;
  let error: string | null = null;
  if (mode === "All employees") audience = { audience_type: "role", audience_value: "staff", audience_label: "All employees" };
  else if (mode === "Particular employees") {
    if (!picked.size) error = "Please tick the employees to message";
    else audience = { audience_type: "staff", ids: [...picked], audience_label: `${picked.size} employee${picked.size === 1 ? "" : "s"}` };
  } else if (!group) error = `Please pick a ${mode.toLowerCase()}`;
  else if (!inGroup.length) error = `Nobody is in ${group}`;
  else audience = { audience_type: "staff", ids: inGroup.map((s) => s.id), audience_label: `${mode}: ${group}` };

  const ui = (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-6">
        {STAFF_MODES.map((m) => <Radio key={m} label={m} checked={mode === m} onChange={() => { setMode(m); setGroup(""); }} />)}
      </div>
      {(mode === "Department" || mode === "Designation") && (
        <div className="border-t border-slate-100 pt-5 sm:max-w-sm">
          <Select label={mode} value={group} onChange={setGroup}>
            <option value="">{staffQ.isLoading ? "Loading…" : "Select…"}</option>
            {(mode === "Department" ? departments : designations).map((d) => <option key={d} value={d} className="text-ink-800">{d}</option>)}
          </Select>
          {group && <p className="mt-2 text-xs text-slate-500">{inGroup.length} employee{inGroup.length === 1 ? "" : "s"}</p>}
        </div>
      )}
      {mode === "Particular employees" && (
        staffQ.isLoading ? <p className="text-sm text-slate-400">Loading employees…</p> : (
          <Checklist items={staff} picked={picked} setPicked={setPicked} empty="No active employees."
            label={(s) => `${s.first_name} ${s.last_name ?? ""}`.trim() + (s.designation ? ` · ${s.designation}` : "")} />
        )
      )}
      {/* E-mail and SMS go to the employee record's address, not only to logins (sheet round 9, BUG-51). */}
      <p className="text-xs text-slate-500">E-mail and SMS go to the e-mail and mobile on each employee&apos;s record.</p>
    </div>
  );
  return { ui, audience, error };
}
