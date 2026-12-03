"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type StaffRecord } from "@skolar/api";
import {
  CustomFieldInputs,
  CustomFieldReadout,
  customFieldErrors,
  hasCustomFieldValues,
  initialCustomValues,
  type CustomFieldDef,
  type CustomFieldValues,
} from "@skolar/ui";

import { PhotoPicker } from "@principal/components/PhotoPicker";
import { useClassNames, useSectionNames, useSubjectNames } from "@principal/lib/academics";
import { PhoneInput, isIndianPhone } from "@principal/components/forms";
import { DEFAULT_DEPARTMENTS, DEFAULT_DESIGNATIONS, useDepartmentNames, useDesignationNames } from "@principal/lib/staff-masters";
import {
  User, Shield, GraduationCap, FileText, IndianRupee, X, Loader2, Save, UserPlus, Pencil, Printer,
  Upload, Info, ChevronDown, Check, ListChecks,
  ArrowLeft, Briefcase, CakeSlice, Mail, MapPin, Phone, IdCard, BookOpen, Landmark,
  BadgeCheck, Clock, Wallet, CalendarCheck, CalendarDays, UserCheck,
} from "lucide-react";
import Link from "@principal/link";
import { Chip, IconRow, KeyValue, Panel, PanelHead, ProfileTabs, ProfileTile, StatTile, StatusPill, type ProfileTab } from "@principal/components/ProfileBlocks";
import { StaffTimetablePanel, useStaffTeaching } from "./StaffTeaching";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

export const GENDERS = ["Male", "Female", "Other"];
// The built-in stand-ins, kept under their old names for the pages that import
// them. The pickers below read the school's own masters (lib/staff-masters).
export const DEPARTMENTS = DEFAULT_DEPARTMENTS;
export const DESIGNATIONS = DEFAULT_DESIGNATIONS;
const EMPLOYMENT = ["Full-time", "Part-time", "Contract", "Visiting", "Probation"];
const SHIFTS = ["Morning", "General", "Afternoon"];
const CATEGORIES = ["Teaching", "Non-Teaching", "Administration", "Support"];
export const ROLES = ["Teacher", "Admin", "Librarian", "Accountant", "HR", "Support Staff"];
const STATUSES = ["Active", "On Leave", "Inactive"];
const PERMISSION_PROFILES = ["Teacher Default", "Senior Teacher", "HOD", "Custom"];
const SALARY_TYPES = ["Fixed", "Hourly", "Consolidated"];
const PAY_FREQ = ["Monthly", "Bi-weekly", "Weekly"];
const PERMISSIONS = [
  "Mark Attendance", "Message Parents", "Create Homework", "Schedule Online Class",
  "Upload Study Material", "Use AI Tutor Tools", "Enter Marks / Grades", "Generate Reports",
  "View Student Profiles", "View Timetable",
];

/** The tick that lets a joining date be in the past (the API's profile.joinedEarlier). */
export const JOINED_EARLIER_LABEL = "Already working here (joined before today)";

const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** Today on this device's calendar, as YYYY-MM-DD. */
export const todayIsoLocal = () => isoDay(new Date());

/**
 * The joining date's bounds (Principal BUG-31), as the API checks them.
 *
 * A new joiner joins today or later (up to 90 days ahead): the picker offers no
 * day gone. Only an employee ticked "Already working here" may have joined
 * earlier, from 1 Jan 1950 (or their 18th birthday) up to today. Round 1 kept
 * every past day since 1950 open, which is the back-dating the tester found.
 */
export function joiningBounds(dob?: string, joinedEarlier = false): { min: string; max: string } {
  const now = new Date();
  const today = isoDay(now);
  const ahead = isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 90));
  if (!joinedEarlier) return { min: today, max: ahead };
  let min = "1950-01-01";
  if (dob && /^\d{4}-\d{2}-\d{2}/.test(dob)) {
    const adult = `${Number(dob.slice(0, 4)) + 18}${dob.slice(4, 10)}`;
    if (adult > min) min = adult;
  }
  return { min, max: today };
}

/** Why a joining date cannot be saved, or "" when it can. Typed dates included: `min` on a date box stops only the picker. */
export function joiningDateProblem(joining: string, dob?: string, joinedEarlier = false): string {
  if (!joining) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(joining)) return "Enter the joining date as a date.";
  const today = todayIsoLocal();
  const { min } = joiningBounds(dob, true);
  const ahead = joiningBounds(dob, false).max;
  if (joining < "1950-01-01") return "The joining date cannot be before 1 Jan 1950.";
  if (joining > ahead) return "The joining date cannot be more than 90 days from today.";
  if (joining < min) return "The joining date must be on or after the employee's 18th birthday (from their date of birth).";
  if (joining < today && !joinedEarlier) return `A new employee's joining date cannot be in the past. If they already work here, tick "${JOINED_EARLIER_LABEL}" and enter the date they joined.`;
  if (joining > today && joinedEarlier) return `An employee who already works here joined on or before today. Untick "${JOINED_EARLIER_LABEL}" for someone joining later.`;
  return "";
}

/**
 * The joining date box with its "Already working here" tick and, under it, why
 * the date cannot be saved, as soon as it is picked or typed (BUG-31). Add
 * Employee and Add / Edit Teacher share it. `check` false (an edit that leaves
 * the date and the date of birth alone) says nothing about a stored date.
 */
export function JoiningDateInput({ value, dob, joinedEarlier, onChange, onJoinedEarlier, className, check = true }: {
  value: string; dob?: string; joinedEarlier: boolean; className: string; check?: boolean;
  onChange: (v: string) => void; onJoinedEarlier: (v: boolean) => void;
}) {
  const { min, max } = joiningBounds(dob, joinedEarlier);
  const why = check ? joiningDateProblem(value, dob, joinedEarlier) : "";
  return (
    <>
      <input type="date" value={value} min={min} max={max} onChange={(e) => onChange(e.target.value)} aria-invalid={!!why}
        data-testid="joining-date" className={`${className} ${why ? "border-rose-400 ring-2 ring-rose-100" : ""}`} />
      <label className="mt-1.5 flex items-center gap-2 text-xs text-slate-600">
        <input type="checkbox" data-testid="joined-earlier" checked={joinedEarlier} onChange={(e) => onJoinedEarlier(e.target.checked)} className="h-3.5 w-3.5 rounded border-slate-300 text-brand-600" />
        {JOINED_EARLIER_LABEL}
      </label>
      {why
        ? <p role="alert" data-testid="joining-date-error" className="mt-1 text-xs font-semibold text-rose-600">{why}</p>
        : <p className="mt-1 text-xs text-slate-400">{joinedEarlier ? "The day they joined, up to today." : "Today or a later day, up to 90 days ahead."}</p>}
    </>
  );
}

export type TeacherFormValue = {
  fullName: string; email: string; contact: string; gender: string; dob: string; address: string;
  photoUrl: string;
  emergencyName: string; emergencyContact: string; emergencyRelation: string;
  employeeId: string; department: string; designation: string; joiningDate: string; employmentType: string;
  /** "Already working here": the joining date may then be in the past (profile.joinedEarlier). */
  joinedEarlier: boolean;
  shift: string; staffCategory: string; reportingTo: string; isHOD: boolean;
  subjects: string[]; classes: string[]; sections: string[]; classTeacherOf: string; timetableLoad: string;
  role: string; status: string; enableLogin: boolean; sendInvite: boolean; permissionProfile: string; permissions: string[];
  payrollEnabled: boolean; salaryType: string; basicSalary: string; payFrequency: string;
  // Extended "employee" fields (stored in profile JSON — no backend change).
  city: string; permanentAddress: string; fatherName: string; husbandName: string;
  bloodGroup: string; rfid: string; qualification: string;
  workExperience: { employer: string; role: string; years: string }[];
  documents: { name: string; type: string; url: string }[];
  // The school's own staff fields (Setup → Custom Fields), keyed by field_key.
  // Sent as profile.custom, which is where the API validates and stores them.
  custom: CustomFieldValues;
};

/**
 * The school's active staff field definitions (Setup → Custom Fields).
 *
 * The API validates these on every staff create and edit, so a form that saves
 * a staff record has to collect them — otherwise a required one makes the save
 * fail over a field the person filling the form cannot see.
 */
export function useStaffCustomFields() {
  return useQuery({
    queryKey: ["custom-fields", "staff"],
    queryFn: () => api.customFields("staff"),
  });
}

/**
 * Seed a form's custom values from the definitions once they load: stored
 * answers on an edit, the school's defaults on a new record. Runs once, so it
 * never overwrites what somebody has already typed.
 */
export function useSeedStaffCustom(
  defs: CustomFieldDef[] | undefined,
  current: CustomFieldValues,
  apply: (next: CustomFieldValues) => void,
) {
  const seeded = useRef(false);
  useEffect(() => {
    if (seeded.current || !defs) return;
    seeded.current = true;
    apply(initialCustomValues(defs, current));
    // `current` is the value at load time by design; later edits must not re-seed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defs]);
}

/**
 * The access a designation implies, for a form that has no Role picker (Add Employee).
 *
 * That page starts from EMPTY, whose role, category and permission profile are a
 * teacher's, so every employee it added — an accountant included — became a Teacher
 * login and counted as teaching (SET-007). A designation that plainly names a
 * non-teaching post now decides them. Anything else keeps the teacher defaults: a
 * school's own titles ("PGT Mathematics", "Coordinator") must not lose a teacher's
 * access by not containing the word. Designations are the school's own list, so a
 * teaching post is checked first and words are matched whole: "PGT Accountancy" is
 * a commerce teacher, not an accountant, and a "Physical Education Officer" is not
 * the office.
 */
export function accessForDesignation(designation: string): Pick<TeacherFormValue, "role" | "staffCategory" | "permissionProfile" | "permissions"> | null {
  const d = designation.trim().toLowerCase();
  if (/\b(teacher|pgt|tgt|prt|lecturer|faculty|professor|tutor|principal|hod)\b|head of department/.test(d)) return null;
  const role =
    /\baccount(ant|s)?\b/.test(d) ? "Accountant"
    : /\blibrar(y|ian)\b/.test(d) ? "Librarian"
    : /\bhr\b|human resource/.test(d) ? "HR"
    : /\b(admin|administrator|administration|clerk|office|receptionist|reception)\b/.test(d) ? "Admin"
    : null;
  if (!role) return null;
  return { role, staffCategory: role === "Admin" ? "Administration" : "Non-Teaching", permissionProfile: "Custom", permissions: [] };
}

/** The login a Role signs in with (tenancy's staff roles: teacher, accountant,
 *  hr, staff). Every Role this form offers maps to one of them. */
export function loginRoleFor(role: string): "teacher" | "accountant" | "hr" | "staff" {
  const s = (role || "").toLowerCase();
  if (s.includes("account")) return "accountant";
  if (s.includes("hr") || s.includes("human")) return "hr";
  if (s.includes("teacher") || s.includes("faculty")) return "teacher";
  return "staff";
}

/** What signing in as each login role means, for the hint under a Role picker. */
export const LOGIN_ROLE_HINT: Record<ReturnType<typeof loginRoleFor>, string> = {
  teacher: "Signs in to the Staff portal as a teacher: their own classes and sections.",
  accountant: "Signs in as the accounts office: fees, invoices and payments.",
  hr: "Signs in as the HR office: staff records, leave and payroll.",
  staff: "Signs in as office staff: the modules their designation is given.",
};

/**
 * The access a picked Role gives (Add Employee's Role picker, sheet round 11,
 * BUG-06). Teacher keeps the teacher defaults; any other role is non-teaching,
 * with the office's category and no teaching permissions, as a designation that
 * names that post gives (accessForDesignation).
 */
export function accessForRole(role: string): Pick<TeacherFormValue, "role" | "staffCategory" | "permissionProfile" | "permissions"> {
  if (loginRoleFor(role) === "teacher") {
    return { role, staffCategory: "Teaching", permissionProfile: "Teacher Default", permissions: [...PERMISSIONS] };
  }
  return { role, staffCategory: role === "Admin" ? "Administration" : "Non-Teaching", permissionProfile: "Custom", permissions: [] };
}

export const EMPTY: TeacherFormValue = {
  fullName: "", email: "", contact: "", gender: "", dob: "", photoUrl: "", address: "", emergencyName: "", emergencyContact: "", emergencyRelation: "",
  employeeId: "", department: "", designation: "", joiningDate: "", joinedEarlier: false, employmentType: "", shift: "", staffCategory: "Teaching",
  reportingTo: "", isHOD: false, subjects: [], classes: [], sections: [], classTeacherOf: "", timetableLoad: "",
  role: "Teacher", status: "Active", enableLogin: true, sendInvite: true, permissionProfile: "Teacher Default",
  permissions: [...PERMISSIONS], payrollEnabled: false, salaryType: "", basicSalary: "", payFrequency: "Monthly",
  city: "", permanentAddress: "", fatherName: "", husbandName: "", bloodGroup: "", rfid: "", qualification: "",
  workExperience: [], documents: [], custom: {},
};

/**
 * A stored number as the form's 10-digit national number.
 *
 * Records written before the form kept bare numbers hold "+91 98765 43210", and
 * the form refused its own stored value ("Enter a valid 10-digit Indian mobile
 * number.") before any edit could be saved (XP-076). Anything that is not a
 * country code or trunk zero around ten digits is left as it was, for the
 * check to report.
 */
export function nationalPhone(v: string | null | undefined): string {
  const raw = (v ?? "").trim();
  const digits = raw.replace(/[\s\-()]/g, "");
  const m = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(digits);
  return m ? m[1]! : raw;
}

// Reverse of toCreatePayload: fill the form from an existing staff record (edit mode).
export function staffToForm(s: StaffRecord): TeacherFormValue {
  const p = (s.profile ?? {}) as Record<string, unknown>;
  const arr = (v: unknown) => (Array.isArray(v) ? (v as string[]) : []);
  const payroll = (p.payroll ?? {}) as Record<string, unknown>;
  return {
    ...EMPTY,
    fullName: `${s.first_name} ${s.last_name ?? ""}`.trim(),
    email: s.email ?? "", contact: nationalPhone(s.phone),
    gender: (p.gender as string) ?? "", dob: (p.dob as string) ?? "", address: (p.address as string) ?? "",
    photoUrl: (p.photoUrl as string) ?? "",
    emergencyName: (p.emergencyName as string) ?? "", emergencyContact: nationalPhone(p.emergencyContact as string), emergencyRelation: (p.emergencyRelation as string) ?? "",
    employeeId: s.employee_no ?? "", department: (p.department as string) ?? "", designation: s.designation ?? "",
    joiningDate: (p.joiningDate as string) ?? "", employmentType: (p.employmentType as string) ?? "",
    // An employee on record with a joining date already gone is one who works
    // here, ticked or not before the tick existed.
    joinedEarlier: p.joinedEarlier === true || (typeof p.joiningDate === "string" && !!p.joiningDate && p.joiningDate.slice(0, 10) < todayIsoLocal()),
    shift: (p.shift as string) ?? "", staffCategory: (p.staffCategory as string) ?? "Teaching",
    reportingTo: (p.reportingTo as string) ?? "", isHOD: !!p.isHOD,
    subjects: arr(p.subjects), classes: arr(p.classes), sections: arr(p.sections),
    classTeacherOf: (p.classTeacherOf as string) ?? "", timetableLoad: (p.timetableLoad as string) ?? "",
    role: (p.role as string) ?? "Teacher",
    status: (p.displayStatus as string) ?? (s.status === "active" ? "Active" : "Inactive"),
    enableLogin: p.enableLogin !== false, sendInvite: p.sendInvite !== false,
    permissionProfile: (p.permissionProfile as string) ?? "Teacher Default",
    permissions: arr(p.permissions).length ? arr(p.permissions) : [...PERMISSIONS],
    payrollEnabled: !!payroll.enabled, salaryType: (payroll.salaryType as string) ?? "",
    basicSalary: payroll.basicSalary != null ? String(payroll.basicSalary) : "",
    payFrequency: (payroll.payFrequency as string) ?? "Monthly",
    city: (p.city as string) ?? "", permanentAddress: (p.permanentAddress as string) ?? "",
    fatherName: (p.fatherName as string) ?? "", husbandName: (p.husbandName as string) ?? "",
    bloodGroup: (p.bloodGroup as string) ?? "", rfid: (p.rfid as string) ?? "",
    qualification: (p.qualification as string) ?? "",
    workExperience: Array.isArray(p.workExperience) ? (p.workExperience as { employer: string; role: string; years: string }[]) : [],
    documents: Array.isArray(p.documents) ? (p.documents as { name: string; type: string; url: string }[]) : [],
    custom: customOf(p),
  };
}

/** The custom-field answers on a staff profile (stored under profile.custom). */
export function customOf(profile: Record<string, unknown> | null | undefined): CustomFieldValues {
  const c = profile?.custom;
  return c && typeof c === "object" && !Array.isArray(c) ? { ...(c as CustomFieldValues) } : {};
}

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button type="button" data-feedback="off" onClick={onClick} className={"relative h-6 w-11 shrink-0 rounded-full transition " + (on ? "bg-brand-600" : "bg-slate-200")}>
      <span className={"absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition " + (on ? "left-[1.375rem]" : "left-0.5")} />
    </button>
  );
}

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-xs font-medium text-slate-500">{children}{req && <span className="text-red-500"> *</span>}</label>;
}

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {/* A value the record already holds stays visible even when it is not
            one of today's choices: a Department of "Academics" used to open as
            "Select department", as if the record had none (XP-076). */}
        {value && !options.includes(value) && <option value={value} className="text-ink-800">{value}</option>}
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

function MultiSelect({ value, onChange, options, placeholder }: { value: string[]; onChange: (v: string[]) => void; options: string[]; placeholder: string }) {
  const remaining = options.filter((o) => !value.includes(o));
  return (
    <div className="rounded-xl border border-slate-200 px-2 py-1.5 focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-100">
      <div className="flex flex-wrap items-center gap-1.5">
        {value.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 rounded-md bg-brand-50 py-1 pl-2 pr-1 text-xs font-medium text-brand-700">
            {v}
            <button type="button" data-feedback="off" onClick={() => onChange(value.filter((x) => x !== v))} className="grid h-4 w-4 place-items-center rounded text-brand-400 hover:bg-brand-100 hover:text-brand-700"><X className="h-3 w-3" /></button>
          </span>
        ))}
        <div className="relative min-w-[90px] flex-1">
          <select value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])} className="w-full bg-transparent py-1 text-xs text-slate-400 outline-none" disabled={remaining.length === 0}>
            <option value="">{value.length === 0 ? placeholder : "Add more…"}</option>
            {remaining.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
          </select>
        </div>
      </div>
    </div>
  );
}

function SectionCard({ icon, num, title, note, children }: { icon: React.ReactNode; num: number; title: string; note?: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
      <div className="mb-4 flex items-center gap-2.5">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-brand-50 text-brand-600">{icon}</span>
        <h3 className="text-sm font-bold text-brand-700">{num}. {title}{note && <span className="ml-1 text-xs font-normal text-slate-400">{note}</span>}</h3>
      </div>
      {children}
    </div>
  );
}

/**
 * Required custom fields left empty, as field-level messages — the same words the
 * API uses, so a missing answer is flagged on its own input before the request
 * rather than coming back as one line in a toast.
 *
 * `partial` mirrors the API's edit rule: an answer that was never on the record
 * and was not touched is left alone (the API does not ask for it on an edit);
 * one cleared on this form is still reported.
 */
export function missingCustom(defs: CustomFieldDef[] | undefined, values: CustomFieldValues, partial = false): Record<string, string> {
  const out: Record<string, string> = {};
  for (const d of defs ?? []) {
    if (!d.active || !d.required) continue;
    if (partial && !(d.field_key in values)) continue;
    if (isBlank(values[d.field_key])) out[d.field_key] = `${d.label} is required`;
  }
  return out;
}

/** Empty for the purposes of a required check: unset, blank text, or no choices. */
export function isBlank(v: unknown): boolean {
  if (v === undefined || v === null) return true;
  if (typeof v === "string") return v.trim() === "";
  if (Array.isArray(v)) return v.length === 0;
  return false;
}

export function AddTeacherForm({ saving, onClose, onSubmit, editStaff, serverError }: {
  saving: boolean;
  onClose: () => void;
  onSubmit: (v: TeacherFormValue, draft: boolean) => void;
  editStaff?: StaffRecord;
  /** The save's error, so a rejected custom field is shown on its own input. */
  serverError?: unknown;
}) {
  const CLASSES = useClassNames();
  const SUBJECTS = useSubjectNames();
  // The school's own Department and Designation masters (HR & Payroll), as on
  // Add Employee: this form offered a built-in list instead, so a department
  // the school had created could not be picked here (sheet round 11, BUG-165).
  const DEPARTMENT_NAMES = useDepartmentNames();
  const DESIGNATION_NAMES = useDesignationNames();
  // This form wants bare letters ("A"), not "Section A".
  const SECTIONS = useSectionNames().map((x) => x.replace(/^Section /, ""));
  const isEdit = !!editStaff;
  const [f, setF] = useState<TeacherFormValue>(() => (editStaff ? staffToForm(editStaff) : EMPTY));
  // What the record held when this panel opened, so a required check can tell
  // "the office never recorded this" from "the office has just cleared it".
  const opened = useRef<TeacherFormValue>(editStaff ? staffToForm(editStaff) : EMPTY);
  const [error, setError] = useState("");
  const set = <K extends keyof TeacherFormValue>(k: K, v: TeacherFormValue[K]) => { setF((p) => ({ ...p, [k]: v })); setError(""); };

  // The school's own staff fields, which the API validates on this very save.
  const customQ = useStaffCustomFields();
  const customDefs = customQ.data;
  const hasCustom = (customDefs ?? []).some((d) => d.active);
  useSeedStaffCustom(customDefs, f.custom, (next) => setF((p) => ({ ...p, custom: next })));
  const [customErrors, setCustomErrors] = useState<Record<string, string>>({});
  // A failure from before this form opened (the mutation outlives the modal) is
  // not about anything typed here, so only a new one is attached to the inputs.
  const openedWith = useRef(serverError);
  useEffect(() => {
    if (serverError === openedWith.current) return;
    setCustomErrors(customFieldErrors(serverError));
  }, [serverError]);

  // Read uploaded documents into self-contained data URLs so the actual file is
  // stored on the staff record (viewable later from the profile), not just its name.
  const addDocs = (files: FileList | null) => {
    if (!files) return;
    Array.from(files).forEach((file) => {
      if (file.size > 2 * 1024 * 1024) { setError(`${file.name} is over 2MB — skipped.`); return; }
      const reader = new FileReader();
      reader.onload = () => setF((p) => ({ ...p, documents: [...p.documents, { name: file.name, type: file.type, url: String(reader.result) }] }));
      reader.readAsDataURL(file);
    });
  };

  /** Required, unless this is an edit of a record that never had the value.
   *
   * The same rule ``missingCustom`` already applies to the school's own fields,
   * and the API's own: ``StaffUpdate`` makes every field optional, so a PATCH
   * that leaves one out changes nothing about it. Asking for it here was asking
   * for more than the save needs.
   *
   * It has to be this way round because these fields arrived after the records
   * did. An employee imported, seeded or created before Gender / Joining Date /
   * Employment Type were on the form has none of them, and demanding all three
   * before any other edit could be saved made the whole panel unusable for
   * them: a principal setting a basic salary was refused, and the refusal was
   * off-screen (see the footer), so Save Changes looked simply dead. On the
   * school this was found in, 12 of 19 employees had no Joining Date.
   *
   * A value that WAS on the record and has been cleared here is still reported:
   * that is the office deleting something, not an old record lacking it.
   */
  function needed(key: keyof TeacherFormValue): boolean {
    if (!isEdit) return true;
    return !isBlank(opened.current[key]);
  }

  function validate(): string | null {
    if (!f.fullName.trim()) return "Full name is required.";
    if (!f.employeeId.trim()) return "Employee ID / Staff Code is required.";
    if (!f.email.trim() && needed("email")) return "Email address is required.";
    if (f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email)) return "Enter a valid email address.";
    if (!f.contact.trim() && needed("contact")) return "Contact number is required.";
    if (f.contact.trim() && !isIndianPhone(f.contact)) return "Enter a valid 10-digit Indian mobile number.";
    if (f.emergencyContact.trim() && !isIndianPhone(f.emergencyContact)) return "Emergency contact must be a valid 10-digit Indian mobile.";
    if (!f.gender && needed("gender")) return "Select a gender.";
    if (!f.department && needed("department")) return "Select a department.";
    if (!f.designation && needed("designation")) return "Select a designation.";
    if (!f.joiningDate && needed("joiningDate")) return "Joining date is required.";
    // Checked when it, or the date of birth, is new or changed, as the API does.
    if (f.joiningDate !== opened.current.joiningDate || f.dob !== opened.current.dob || !isEdit) {
      const why = joiningDateProblem(f.joiningDate, f.dob, f.joinedEarlier);
      if (why) return why;
    }
    if (!f.employmentType && needed("employmentType")) return "Select an employment type.";
    if (f.subjects.length === 0 && needed("subjects")) return "Select at least one subject.";
    if (f.classes.length === 0 && needed("classes")) return "Select at least one class.";
    if (f.sections.length === 0 && needed("sections")) return "Select at least one section.";
    if (!f.role && needed("role")) return "Select a role.";
    if (!f.status && needed("status")) return "Select a status.";
    if (f.payrollEnabled && f.basicSalary && Number(f.basicSalary) <= 0) return "Basic salary must be greater than zero.";
    return null;
  }

  function submit(draft: boolean) {
    if (!draft) {
      const err = validate();
      if (err) { setError(err); return; }
    }
    // Checked for a draft too: a draft is still a staff record, and the API
    // refuses one without the school's required fields either way.
    const missing = missingCustom(customDefs, f.custom, isEdit);
    if (Object.keys(missing).length) {
      setCustomErrors(missing);
      setError("Fill in the highlighted fields under Additional Information.");
      return;
    }
    onSubmit(f, draft);
  }

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex" role="dialog" aria-modal="true">
      <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 h-full w-full overflow-y-auto bg-slate-50 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 text-white"><UserPlus className="h-5 w-5" /></span>
            <div>
              <h2 className="text-lg font-bold text-ink-900">{isEdit ? "Edit Staff" : "Add Teacher"}</h2>
              <p className="text-sm text-slate-500">Create a new teacher / staff record for the school.</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5" /></button>
        </div>

        {/* Body */}
        <div className="max-h-[70vh] overflow-y-auto px-6 py-5">
          <div className="grid gap-5 lg:grid-cols-2">
            {/* LEFT COLUMN */}
            <div className="space-y-5">
              <SectionCard icon={<User className="h-4 w-4" />} num={1} title="Basic Details">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <PhotoPicker
                      value={f.photoUrl}
                      onChange={(url) => set("photoUrl", url)}
                      label="Staff Photo"
                      hint="Optional — shown on the staff list and ID cards."
                    />
                  </div>
                  <div><Lbl req>Full Name</Lbl><input value={f.fullName} onChange={(e) => set("fullName", e.target.value)} placeholder="e.g. Anjali Sharma" className={inp} /></div>
                  <div><Lbl req>Email Address</Lbl><input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} placeholder="e.g. anjali@yourschool.edu" className={inp} /></div>
                  <div><Lbl req>Contact Number</Lbl><PhoneInput value={f.contact} onChange={(v) => set("contact", v)} /></div>
                  <div><Lbl req>Gender</Lbl><Sel value={f.gender} onChange={(v) => set("gender", v)} options={GENDERS} placeholder="Select gender" /></div>
                  <div><Lbl>Date of Birth</Lbl><input type="date" value={f.dob} onChange={(e) => set("dob", e.target.value)} className={inp} /></div>
                  {/* A second "Profile Photo" upload sat here whose file went nowhere;
                      the Staff Photo picker above is the one that saves. */}
                  <div className="sm:col-span-2"><Lbl>Address</Lbl><textarea rows={2} value={f.address} onChange={(e) => set("address", e.target.value)} placeholder="Enter full address" className={inp} /></div>
                  <div className="sm:col-span-2"><Lbl>Emergency Contact Name</Lbl><input value={f.emergencyName} onChange={(e) => set("emergencyName", e.target.value)} placeholder="Optional — who to call" className={inp} /></div>
                  <div><Lbl>Emergency Contact</Lbl><PhoneInput value={f.emergencyContact} onChange={(v) => set("emergencyContact", v)} placeholder="Optional — 10-digit mobile" /></div>
                  <div><Lbl>Emergency Relation</Lbl><input value={f.emergencyRelation} onChange={(e) => set("emergencyRelation", e.target.value)} placeholder="e.g. Spouse, Parent (Optional)" className={inp} /></div>
                </div>
              </SectionCard>

              <SectionCard icon={<User className="h-4 w-4" />} num={2} title="Staff Details">
                <div className="grid gap-4 sm:grid-cols-3">
                  <div><Lbl req>Employee ID / Staff Code</Lbl><input value={f.employeeId} onChange={(e) => set("employeeId", e.target.value)} placeholder="e.g. TCH-2025-001" className={inp} /></div>
                  <div><Lbl req>Department</Lbl><Sel value={f.department} onChange={(v) => set("department", v)} options={DEPARTMENT_NAMES} placeholder="Select department" /></div>
                  <div><Lbl req>Designation</Lbl><Sel value={f.designation} onChange={(v) => set("designation", v)} options={DESIGNATION_NAMES} placeholder="Select designation" /></div>
                  <div>
                    <Lbl req>Joining Date</Lbl>
                    <JoiningDateInput value={f.joiningDate} dob={f.dob} joinedEarlier={f.joinedEarlier} className={inp}
                      onChange={(v) => set("joiningDate", v)} onJoinedEarlier={(v) => set("joinedEarlier", v)}
                      check={!isEdit || f.joiningDate !== opened.current.joiningDate || f.dob !== opened.current.dob} />
                  </div>
                  <div><Lbl req>Employment Type</Lbl><Sel value={f.employmentType} onChange={(v) => set("employmentType", v)} options={EMPLOYMENT} placeholder="Select type" /></div>
                  <div><Lbl>Shift <span className="text-slate-400">(Optional)</span></Lbl><Sel value={f.shift} onChange={(v) => set("shift", v)} options={SHIFTS} placeholder="Select shift" /></div>
                  <div><Lbl>Staff Category</Lbl><Sel value={f.staffCategory} onChange={(v) => set("staffCategory", v)} options={CATEGORIES} placeholder="Select category" /></div>
                  <div><Lbl>Reporting To <span className="text-slate-400">(Optional)</span></Lbl><input value={f.reportingTo} onChange={(e) => set("reportingTo", e.target.value)} placeholder="Select reporting person" className={inp} /></div>
                  <div>
                    <Lbl>HOD / Department Head</Lbl>
                    <div className="flex h-[42px] items-center gap-2.5"><Toggle on={f.isHOD} onClick={() => set("isHOD", !f.isHOD)} /><span className="text-xs text-ink-700">Is Head of Department</span></div>
                  </div>
                </div>
              </SectionCard>

              <SectionCard icon={<GraduationCap className="h-4 w-4" />} num={3} title="Academic Assignment">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div><Lbl req>Subjects</Lbl><MultiSelect value={f.subjects} onChange={(v) => set("subjects", v)} options={SUBJECTS} placeholder="Select subjects" /></div>
                  <div><Lbl req>Classes</Lbl><MultiSelect value={f.classes} onChange={(v) => set("classes", v)} options={CLASSES} placeholder="Select classes" /></div>
                  <div><Lbl req>Sections</Lbl><MultiSelect value={f.sections} onChange={(v) => set("sections", v)} options={SECTIONS} placeholder="Select sections" /></div>
                  <div><Lbl>Class Teacher Of <span className="text-slate-400">(Optional)</span></Lbl><input value={f.classTeacherOf} onChange={(e) => set("classTeacherOf", e.target.value)} placeholder="Select class & section" className={inp} /></div>
                  <div className="sm:col-span-2"><Lbl>Timetable Load <span className="text-slate-400">(Optional)</span></Lbl><input value={f.timetableLoad} onChange={(e) => set("timetableLoad", e.target.value)} placeholder="e.g. 28 periods per week" className={inp} /></div>
                </div>
                <div className="mt-3 flex items-start gap-2 rounded-xl bg-brand-50/60 px-3.5 py-2.5 text-xs text-slate-500">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-brand-500" /> This teacher will be assigned to the selected classes, sections and subjects.
                </div>
              </SectionCard>
            </div>

            {/* RIGHT COLUMN */}
            <div className="space-y-5">
              <SectionCard icon={<Shield className="h-4 w-4" />} num={4} title="Access & Permissions">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div><Lbl req>Role</Lbl><Sel value={f.role} onChange={(v) => set("role", v)} options={ROLES} placeholder="Select role" /></div>
                  <div><Lbl req>Status</Lbl><Sel value={f.status} onChange={(v) => set("status", v)} options={STATUSES} placeholder="Select status" /></div>
                </div>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  <div className="flex items-center justify-between">
                    <div><p className="text-sm font-medium text-slate-700">Enable Portal Login</p><p className="text-xs text-slate-400">Allow teacher to login</p></div>
                    <Toggle on={f.enableLogin} onClick={() => set("enableLogin", !f.enableLogin)} />
                  </div>
                  <div className="flex items-center justify-between">
                    <div><p className="text-sm font-medium text-slate-700">Send Invite Email</p><p className="text-xs text-slate-400">Send login credentials</p></div>
                    <Toggle on={f.sendInvite} onClick={() => set("sendInvite", !f.sendInvite)} />
                  </div>
                </div>
                <div className="mt-4"><Lbl>Permission Profile</Lbl><Sel value={f.permissionProfile} onChange={(v) => set("permissionProfile", v)} options={PERMISSION_PROFILES} placeholder="Select profile" /></div>
                <div className="mt-4 border-t border-slate-100 pt-4">
                  <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-400">Permissions</p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {PERMISSIONS.map((p) => {
                      const on = f.permissions.includes(p);
                      return (
                        <button key={p} type="button" data-feedback="off" onClick={() => set("permissions", on ? f.permissions.filter((x) => x !== p) : [...f.permissions, p])} className="flex items-center gap-2 text-left text-sm text-slate-700">
                          <span className={`grid h-4 w-4 shrink-0 place-items-center rounded border ${on ? "border-brand-600 bg-gradient-to-r from-accent-400 to-accent-500 text-white" : "border-slate-300"}`}>{on && <Check className="h-3 w-3" />}</span>
                          {p}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </SectionCard>

              <SectionCard icon={<FileText className="h-4 w-4" />} num={5} title="Documents" note="(Optional)">
                <p className="mb-3 text-xs text-slate-500">Upload documents related to this staff member</p>
                <label className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center transition hover:bg-slate-50">
                  <Upload className="h-5 w-5 text-brand-500" />
                  <span className="text-sm font-semibold text-brand-600">Click to upload <span className="font-normal text-slate-500">or drag and drop</span></span>
                  <span className="text-[11px] text-slate-400">PDF, JPG, PNG (Max 2MB each)</span>
                  <input type="file" accept=".pdf,image/*" multiple className="hidden" onChange={(e) => { addDocs(e.target.files); e.target.value = ""; }} />
                </label>
                {f.documents.length > 0 && (
                  <ul className="mt-3 space-y-1.5">
                    {f.documents.map((d, i) => (
                      <li key={i} className="flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-sm">
                        <FileText className="h-4 w-4 shrink-0 text-brand-500" />
                        <a href={d.url} download={d.name} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate text-slate-700 hover:text-brand-700 hover:underline">{d.name}</a>
                        <button type="button" onClick={() => set("documents", f.documents.filter((_, j) => j !== i))} className="text-slate-400 hover:text-rose-600" title="Remove"><X className="h-4 w-4" /></button>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-3 text-xs text-slate-400">Accepted files: Aadhaar, Resume, Qualification, Experience Letter, etc.</p>
              </SectionCard>

              <SectionCard icon={<IndianRupee className="h-4 w-4" />} num={6} title="Payroll Details" note="(Optional)">
                <div className="mb-4 flex items-center justify-between">
                  <div><p className="text-sm font-medium text-slate-700">Payroll Enabled</p></div>
                  <div className="flex items-center gap-2.5"><Toggle on={f.payrollEnabled} onClick={() => set("payrollEnabled", !f.payrollEnabled)} /><span className="text-xs text-slate-500">Enable payroll for this staff</span></div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div><Lbl>Salary Type</Lbl><Sel value={f.salaryType} onChange={(v) => set("salaryType", v)} options={SALARY_TYPES} placeholder="Select salary type" /></div>
                  <div><Lbl>Pay Frequency</Lbl><Sel value={f.payFrequency} onChange={(v) => set("payFrequency", v)} options={PAY_FREQ} placeholder="Select frequency" /></div>
                  <div className="sm:col-span-2"><Lbl>Basic Salary <span className="text-slate-400">(Optional)</span></Lbl><input value={f.basicSalary} onChange={(e) => set("basicSalary", e.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" placeholder="e.g. 35000" disabled={!f.payrollEnabled} className={`${inp} ${f.payrollEnabled ? "" : "cursor-not-allowed bg-slate-50 text-slate-400"}`} /></div>
                </div>
              </SectionCard>
            </div>
          </div>

          {/* The school's own staff fields (Setup → Custom Fields). Full width:
              the shared inputs lay themselves out in up to three columns. */}
          {hasCustom && (
            <div className="mt-5">
              <SectionCard icon={<ListChecks className="h-4 w-4" />} num={7} title="Additional Information">
                <CustomFieldInputs
                  fields={customDefs ?? []}
                  values={f.custom}
                  onChange={(next) => { set("custom", next); setCustomErrors({}); }}
                  errors={customErrors}
                  disabled={saving}
                />
              </SectionCard>
            </div>
          )}

        </div>

        {/* Footer. The refusal goes here, beside the button that was pressed,
            on the bar that does not scroll — an error the admin has to go
            looking for is an error they do not see. It used to render as the
            last child of the scroll box above, which is capped at 70vh and is
            scrolled back to the top on submit: a principal who filled in a
            basic salary and pressed Save Changes got no toast, no complaint and
            no highlight, because "Select a gender." was sitting several hundred
            pixels below the fold of a box they were looking at the top of. The
            save had been refused all along and looked like a dead button. */}
        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-200 bg-white px-6 py-4">
          {error && <p role="alert" className="mr-auto rounded-xl bg-rose-50 px-4 py-2 text-sm font-medium text-rose-600">{error}</p>}
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          {!isEdit && <button type="button" onClick={() => submit(true)} disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-5 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 disabled:opacity-60"><Save className="h-4 w-4" /> Save as Draft</button>}
          <button type="button" onClick={() => submit(false)} disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">{saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />} {isEdit ? "Save Changes" : "Add Teacher"}</button>
        </div>
      </div>
    </div>
  );
}

/* ---- Shared with the HR & Payroll module ---- */
export function toCreatePayload(v: TeacherFormValue, draft = false) {
  const [first, ...rest] = v.fullName.trim().split(/\s+/);
  return {
    // Left blank, the API gives the school's next EMP-<n>; this used to send
    // EMP-<milliseconds> (Principal BUG-134).
    employee_no: v.employeeId.trim(),
    first_name: first || v.fullName.trim(),
    last_name: rest.join(" ") || null,
    email: v.email.trim() || null,
    phone: v.contact.trim() || null,
    designation: v.designation || "Teacher",
    // A draft is NOT a live teacher — persist it inactive (backend has no "draft"
    // status) and mark profile.draft so the list can surface it as a draft.
    status: draft ? "inactive" : (v.status === "Active" ? "active" : "inactive"),
    profile: {
      photoUrl: v.photoUrl || null,
      gender: v.gender, dob: v.dob, address: v.address,
      emergencyName: v.emergencyName, emergencyContact: v.emergencyContact, emergencyRelation: v.emergencyRelation,
      department: v.department, employmentType: v.employmentType, shift: v.shift,
      staffCategory: v.staffCategory, reportingTo: v.reportingTo, isHOD: v.isHOD, joiningDate: v.joiningDate,
      joinedEarlier: v.joinedEarlier,
      subjects: v.subjects, classes: v.classes, sections: v.sections, classTeacherOf: v.classTeacherOf,
      timetableLoad: v.timetableLoad, role: v.role, displayStatus: v.status,
      permissionProfile: v.permissionProfile, permissions: v.permissions,
      enableLogin: v.enableLogin, sendInvite: v.sendInvite,
      payroll: { enabled: v.payrollEnabled, salaryType: v.salaryType, basicSalary: v.basicSalary ? Number(v.basicSalary) : null, payFrequency: v.payFrequency },
      city: v.city, permanentAddress: v.permanentAddress, fatherName: v.fatherName, husbandName: v.husbandName,
      bloodGroup: v.bloodGroup, rfid: v.rfid, qualification: v.qualification,
      workExperience: v.workExperience, documents: v.documents,
      // Under "custom" because that is the key the API validates and stores a
      // school's own fields under (people.py custom_bag → values_of(profile)),
      // kept apart from this form's own keys so a school-defined field can
      // never overwrite one of them.
      custom: v.custom,
      draft,
    },
  };
}

type StaffTab = "overview" | "personal" | "academic" | "timetable" | "access" | "payroll" | "salary" | "documents";

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
const monthLabel = (m: string) => {
  const d = new Date(`${m}-01T00:00:00`);
  return Number.isNaN(d.getTime()) ? m : d.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
};
const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

/**
 * The months to show on Salary Payments: every month with a payslip, plus each
 * month of the last twelve (not before joining) so a month nobody paid shows up
 * as "Not generated" instead of silently missing. Newest first.
 */
export function salaryMonths(slipMonths: string[], joiningDate: unknown, today = new Date()): string[] {
  const months = new Set(slipMonths);
  const join = typeof joiningDate === "string" && /^\d{4}-\d{2}/.test(joiningDate) ? joiningDate.slice(0, 7) : "";
  for (let i = 0; i < 12; i++) {
    const m = monthKey(new Date(today.getFullYear(), today.getMonth() - i, 1));
    if (join && m < join) break;
    months.add(m);
  }
  return Array.from(months).sort().reverse();
}

function fmtDay(v: unknown): string {
  const s = v == null ? "" : String(v).trim();
  if (!s) return "—";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

/**
 * An employee's profile, laid out like the student profile (/students/[id]):
 * a header with the ways out, an identity card, tabs, and on Overview the stat
 * tiles and two information panels. Opened from Employees and HR.
 */
export function StaffProfileModal({ staff, onClose, onEdit, onPrint }: { staff: StaffRecord; onClose: () => void; onEdit: () => void; onPrint?: () => void }) {
  const p = (staff.profile ?? {}) as Record<string, unknown>;
  const name = `${staff.first_name} ${staff.last_name ?? ""}`.trim();
  const statusLabel = (p.displayStatus as string) ?? (staff.status === "active" ? "Active" : "Inactive");
  const active = statusLabel === "Active";
  const payroll = (p.payroll ?? {}) as Record<string, unknown>;
  const dash = (v: unknown) => { const s = v == null ? "" : String(v); return s.trim() || "—"; };
  const arr = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).map(String).filter(Boolean) : []);
  const [tab, setTab] = useState<StaffTab>("overview");
  // The school's own staff fields, shown under the labels it gave them. Only
  // active definitions with an answer appear (CustomFieldReadout filters).
  const customQ = useStaffCustomFields();
  const customValues = customOf(p);
  const hasCustomValues = hasCustomFieldValues(customQ.data ?? [], customValues);
  // What Employee Payroll Details holds for this person: statutory numbers,
  // bank account and basic pay. Same query (and cache) as that page.
  const payQ = useQuery({ queryKey: ["payroll-details"], queryFn: () => api.payrollDetails() });
  const pay = (payQ.data ?? []).find((d) => d.staff_id === staff.id);
  // Every payslip this person has had: was the salary paid, month by month.
  const slipsQ = useQuery({ queryKey: ["staff-payslips", staff.id], queryFn: () => api.staffPayslips(staff.id) });
  const slips = slipsQ.data ?? [];
  const paidSlips = slips.filter((s) => s.status === "paid");
  const lastPaid = paidSlips.reduce<string>((m, s) => (s.month > m ? s.month : m), "");
  const pendingSlips = slips.filter((s) => s.status !== "paid");
  const pendingNet = pendingSlips.reduce((t, s) => t + Number(s.net || 0), 0);
  // This month's attendance, leave and payroll: the same summary Employee
  // Search and HR already load, so this is read from their cache.
  const hrQ = useQuery({ queryKey: ["hr-summary"], queryFn: () => api.hrSummary() });
  const hr = (hrQ.data?.rows ?? []).find((r) => r.staff_id === staff.id) ?? null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // The office's lists where it filled them in, else what the timetable says
  // this person teaches (StaffTeaching.tsx), the rule the teacher's own
  // Account page uses, so the two pages agree.
  const teaching = useStaffTeaching(staff);
  const typedSubjects = arr(p.subjects);
  const typedClasses = arr(p.classes);
  const subjects = typedSubjects.length ? typedSubjects : teaching.subjects;
  const classes = typedClasses.length ? typedClasses : teaching.classes;
  const fromTimetable = (typed: string[], shown: string[]) => (!typed.length && shown.length ? "From the timetable" : undefined);
  const sections = arr(p.sections);
  const classTeacherOf = (typeof p.classTeacherOf === "string" && p.classTeacherOf.trim()) || teaching.classTeacherOf.join(", ");
  const permissions = arr(p.permissions);
  const docs = Array.isArray(p.documents) ? (p.documents as Array<{ name: string; type?: string; url?: string }>) : [];
  const photoUrl = (p.photoUrl as string) || (p.photo as string) || null;
  const phone = dash(staff.phone);
  const email = dash(staff.email);
  const address = [p.address, p.city].filter((x) => typeof x === "string" && x.trim()).join(", ") || "Not on record";
  const emergency = [p.emergencyName, p.emergencyContact].filter(Boolean).join(", ");
  const emergencyText = emergency ? `${emergency}${p.emergencyRelation ? ` (${String(p.emergencyRelation)})` : ""}` : "—";
  const basicNum = pay?.basic != null && pay.basic !== "" ? Number(pay.basic) : payroll.basicSalary != null ? Number(payroll.basicSalary) : null;
  const basic = basicNum != null && Number.isFinite(basicNum) ? `₹${Math.round(basicNum).toLocaleString("en-IN")}` : "Not set";
  const acct = pay?.bank?.account_no ? `•••• ${String(pay.bank.account_no).slice(-4)}` : "—";
  const list = (xs: string[], none: string) => (xs.length ? <span className="flex flex-wrap justify-end gap-1.5">{xs.map((x) => <Chip key={x}>{x}</Chip>)}</span> : none);

  const tabs: ProfileTab<StaffTab>[] = [
    { key: "overview", label: "Overview" },
    { key: "personal", label: "Personal" },
    { key: "academic", label: "Academic", count: subjects.length },
    { key: "timetable", label: "Timetable", count: teaching.periodsPerWeek },
    { key: "access", label: "Access & Permissions" },
    { key: "payroll", label: "Payroll" },
    { key: "salary", label: "Salary Payments", count: slips.length },
    { key: "documents", label: "Documents", count: docs.length },
  ];

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex" onClick={onClose}>
      <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] bg-slate-900/50 backdrop-blur-sm" />
      <div role="dialog" aria-modal="true" aria-label={`${name}, employee profile`} className="relative z-10 h-full w-full overflow-y-auto bg-slate-50 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
          {/* Page header: what this is, and the ways out of it */}
          <Panel className="flex flex-wrap items-center gap-4 px-5 py-4">
            {/* Back leads, top left, as on the student profile. */}
            <button type="button" onClick={onClose} className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-100">
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-brand-600"><Briefcase className="h-6 w-6" /></span>
            <div className="min-w-[12rem] flex-1">
              <h1 className="font-sans text-xl font-semibold text-ink-900">{name}</h1>
              <p className="text-sm text-slate-500">{dash(staff.designation)}{staff.employee_no ? ` · Employee ID ${staff.employee_no}` : ""}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onPrint && (
                <button type="button" onClick={onPrint} className="inline-flex h-10 items-center gap-2 rounded-lg border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50">
                  <Printer className="h-4 w-4" /> Print ID Card
                </button>
              )}
              <button type="button" onClick={onEdit} className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700">
                <Pencil className="h-4 w-4" /> Edit
              </button>
            </div>
          </Panel>

          {/* Identity */}
          <Panel className="flex flex-wrap items-center gap-5 px-5 py-5">
            <ProfileTile name={name} photoUrl={photoUrl} />
            <div className="min-w-[14rem] flex-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="font-sans text-lg font-bold text-ink-900">{name}</h2>
                <StatusPill label={statusLabel} on={active} />
              </div>
              <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500">
                <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5" /> {phone}</span>
                {email !== "—" && <span className="inline-flex items-center gap-1.5 break-all"><Mail className="h-3.5 w-3.5" /> {email}</span>}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {staff.designation && <Chip>{staff.designation}</Chip>}
              {typeof p.department === "string" && p.department && <Chip>{p.department}</Chip>}
              {typeof p.joiningDate === "string" && p.joiningDate && <Chip>Joined {fmtDay(p.joiningDate)}</Chip>}
            </div>
          </Panel>

          <ProfileTabs tabs={tabs} value={tab} onChange={setTab} />

          {tab === "overview" && (
            <>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                <StatTile
                  label="Attendance This Month"
                  value={hrQ.isLoading ? "…" : hr?.attendance_pct != null ? `${hr.attendance_pct}%` : "—"}
                  hint={hr && hr.attendance_total ? `${hr.attendance_present} of ${hr.attendance_total} days` : "No attendance yet"}
                  icon={<UserCheck className="h-5 w-5" />} tint="bg-gradient-to-br from-sky-500 to-sky-600"
                />
                <StatTile
                  label="Leave Balance"
                  value={hrQ.isLoading ? "…" : hr ? hr.leave_balance : "—"}
                  hint={hr ? `of ${hr.leave_allotment} days this year` : undefined}
                  icon={<CalendarDays className="h-5 w-5" />} tint="bg-gradient-to-br from-rose-400 to-rose-500"
                />
                <StatTile label="Basic Salary" value={payQ.isLoading ? "…" : basic} icon={<IndianRupee className="h-5 w-5" />} tint="bg-gradient-to-br from-brand-500 to-brand-700" />
                <StatTile
                  label="Last Salary Paid"
                  value={slipsQ.isLoading ? "…" : lastPaid ? monthLabel(lastPaid) : "Never"}
                  hint={pendingSlips.length ? `${rupees(pendingNet)} not paid yet` : undefined}
                  hintTone="font-medium text-amber-600"
                  icon={<CalendarCheck className="h-5 w-5" />} tint="bg-gradient-to-br from-violet-500 to-violet-600"
                />
                <StatTile label="Subjects" value={subjects.length} hint={fromTimetable(typedSubjects, subjects)} icon={<BookOpen className="h-5 w-5" />} tint="bg-gradient-to-br from-emerald-500 to-emerald-600" />
                <StatTile label="Classes" value={classes.length} hint={fromTimetable(typedClasses, classes)} icon={<GraduationCap className="h-5 w-5" />} tint="bg-gradient-to-br from-accent-400 to-accent-500" />
              </div>

              <div className="grid gap-5 lg:grid-cols-2">
                <Panel>
                  <PanelHead title="Employee Information" />
                  <div className="px-5 py-3">
                    <IconRow icon={<IdCard className="h-4 w-4" />} label="Employee ID" value={dash(staff.employee_no)} />
                    <IconRow icon={<CakeSlice className="h-4 w-4" />} label="Date of Birth" value={fmtDay(p.dob)} />
                    <IconRow icon={<User className="h-4 w-4" />} label="Gender" value={typeof p.gender === "string" && p.gender ? p.gender.charAt(0).toUpperCase() + p.gender.slice(1) : "—"} />
                    <IconRow icon={<Phone className="h-4 w-4" />} label="Contact Number" value={phone} />
                    <IconRow icon={<Mail className="h-4 w-4" />} label="Email" value={email} wrap />
                    <IconRow icon={<MapPin className="h-4 w-4" />} label="Address" value={address} wrap />
                  </div>
                </Panel>

                <Panel>
                  <PanelHead title="Employment" />
                  <dl className="px-5 py-3">
                    <KeyValue label="Designation" value={dash(staff.designation)} />
                    <KeyValue label="Department" value={dash(p.department)} />
                    <KeyValue label="Role" value={dash(p.role)} />
                    <KeyValue label="Employment Type" value={dash(p.employmentType)} />
                    <KeyValue label="Category" value={dash(p.staffCategory)} />
                    <KeyValue label="Shift" value={dash(p.shift)} />
                    <KeyValue label="Reporting To" value={dash(p.reportingTo)} />
                    <KeyValue label="Head of Department" value={p.isHOD ? "Yes" : "No"} />
                    <KeyValue label="Joining Date" value={fmtDay(p.joiningDate)} />
                    <KeyValue label="Status" value={<StatusPill label={statusLabel} on={active} />} />
                  </dl>
                </Panel>
              </div>
            </>
          )}

          {tab === "personal" && (
            <div className="grid gap-5 lg:grid-cols-2">
              <Panel className={hasCustomValues ? "" : "lg:col-span-2"}>
                <PanelHead icon={<User className="h-5 w-5" />} title="Personal Details" />
                <dl className={`px-5 py-3 ${hasCustomValues ? "" : "lg:grid lg:grid-cols-2 lg:gap-x-12"}`}>
                  <KeyValue label="Father's Name" value={dash(p.fatherName)} />
                  <KeyValue label="Husband's Name" value={dash(p.husbandName)} />
                  <KeyValue label="Blood Group" value={dash(p.bloodGroup)} />
                  <KeyValue label="Qualification" value={dash(p.qualification)} />
                  <KeyValue label="Work Experience" value={dash(p.workExperience)} />
                  <KeyValue label="RFID Card" value={dash(p.rfid)} />
                  <KeyValue label="Current Address" value={dash(p.address)} />
                  <KeyValue label="Permanent Address" value={dash(p.permanentAddress)} />
                  <KeyValue label="City" value={dash(p.city)} />
                  <KeyValue label="Emergency Contact" value={emergencyText} />
                </dl>
              </Panel>
              {hasCustomValues && (
                <Panel>
                  <PanelHead icon={<ListChecks className="h-5 w-5" />} title="Additional Information" />
                  <div className="px-5 py-4">
                    <CustomFieldReadout fields={customQ.data ?? []} values={customValues} />
                  </div>
                </Panel>
              )}
            </div>
          )}

          {tab === "academic" && (
            <Panel>
              <PanelHead icon={<GraduationCap className="h-5 w-5" />} title="Academic Assignment" />
              <dl className="px-5 py-3">
                <KeyValue label="Subjects" value={list(subjects, "None assigned")} />
                <KeyValue label="Classes" value={list(classes, "None assigned")} />
                <KeyValue label="Sections" value={list(sections, "None assigned")} />
                <KeyValue label="Class Teacher Of" value={dash(classTeacherOf)} />
                {teaching.coClassTeacherOf.length > 0 && <KeyValue label="Co-Class Teacher Of" value={list(teaching.coClassTeacherOf, "—")} />}
                <KeyValue
                  label="Timetable Load"
                  value={teaching.periodsPerWeek ? `${teaching.periodsPerWeek} periods a week` : dash(p.timetableLoad)}
                />
              </dl>
            </Panel>
          )}

          {tab === "timetable" && <StaffTimetablePanel teaching={teaching} />}

          {tab === "access" && (
            <Panel>
              <PanelHead icon={<Shield className="h-5 w-5" />} title="Access & Permissions" />
              <dl className="px-5 py-3">
                <KeyValue label="Login Enabled" value={p.enableLogin === false ? "No" : "Yes"} />
                <KeyValue label="Invite Sent" value={p.sendInvite === false ? "No" : "Yes"} />
                <KeyValue label="Permission Profile" value={dash(p.permissionProfile)} />
                <KeyValue label="Permissions" value={list(permissions, "—")} />
              </dl>
            </Panel>
          )}

          {tab === "payroll" && (
            <div className="grid gap-5 lg:grid-cols-2">
              <Panel>
                <PanelHead icon={<IndianRupee className="h-5 w-5" />} title="Salary" />
                <dl className="px-5 py-3">
                  <KeyValue label="Payroll" value={payroll.enabled ? "On" : "Off"} />
                  <KeyValue label="Salary Type" value={dash(payroll.salaryType)} />
                  <KeyValue label="Basic Salary" value={payQ.isLoading ? "…" : basic} />
                  <KeyValue label="Pay Frequency" value={dash(payroll.payFrequency)} />
                  <KeyValue label="Salary Structure" value={pay ? (pay.has_structure ? "Assigned" : "Not assigned") : "—"} />
                  <KeyValue label="This Month" value={hrQ.isLoading ? "…" : hr?.payroll_status ? `${hr.payroll_status}${hr.net_pay != null ? ` · ${rupees(hr.net_pay)}` : ""}` : "Not run"} />
                </dl>
              </Panel>
              <Panel>
                <PanelHead icon={<Landmark className="h-5 w-5" />} title="Statutory & Bank" />
                {payQ.isError ? (
                  <p className="p-5 text-sm text-slate-500">Payroll details could not be read. They are on Staff &gt; Bank & Pay Details.</p>
                ) : (
                  <dl className="px-5 py-3">
                    <KeyValue label="UAN" value={dash(pay?.statutory?.uan)} />
                    <KeyValue label="ESIC IP Number" value={dash(pay?.statutory?.esic_no)} />
                    <KeyValue label="PAN" value={dash(pay?.statutory?.pan)} />
                    <KeyValue label="Account Holder" value={dash(pay?.bank?.holder)} />
                    <KeyValue label="Account Number" value={acct} />
                    <KeyValue label="IFSC" value={dash(pay?.bank?.ifsc)} />
                  </dl>
                )}
              </Panel>
            </div>
          )}

          {tab === "salary" && (() => {
            const byMonth = new Map(slips.map((s) => [s.month, s]));
            const months = salaryMonths(slips.map((s) => s.month), p.joiningDate);
            const pending = pendingSlips.length;
            const totalPaid = paidSlips.reduce((t, s) => t + Number(s.net || 0), 0);
            return (
              <>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <StatTile label="Months Paid" value={slipsQ.isLoading ? "…" : paidSlips.length} icon={<BadgeCheck className="h-5 w-5" />} tint="bg-gradient-to-br from-emerald-500 to-emerald-600" />
                  <StatTile label="Pending" value={slipsQ.isLoading ? "…" : pending} hint={pending ? `${rupees(pendingNet)} not paid yet` : "Nothing pending"} hintTone={pending ? "font-medium text-amber-600" : undefined} icon={<Clock className="h-5 w-5" />} tint="bg-gradient-to-br from-accent-400 to-accent-500" />
                  <StatTile label="Total Paid" value={slipsQ.isLoading ? "…" : rupees(totalPaid)} icon={<Wallet className="h-5 w-5" />} tint="bg-gradient-to-br from-brand-500 to-brand-700" />
                  <StatTile label="Last Salary Paid" value={slipsQ.isLoading ? "…" : lastPaid ? monthLabel(lastPaid) : "Never"} icon={<CalendarCheck className="h-5 w-5" />} tint="bg-gradient-to-br from-violet-500 to-violet-600" />
                </div>
                <Panel>
                  <PanelHead
                    icon={<IndianRupee className="h-5 w-5" />}
                    title="Month by Month"
                    action={<Link href="/employee-salary/payment-process" className="text-sm font-semibold text-brand-700 hover:text-brand-800">Pay Salaries</Link>}
                  />
                  {slipsQ.isLoading ? (
                    <p className="p-5 text-sm text-slate-500">Loading salary records…</p>
                  ) : slipsQ.isError ? (
                    <p className="p-5 text-sm text-rose-600">Salary records could not be read. Reload to try again.</p>
                  ) : (
                    <div className="overflow-x-auto p-5">
                      <table className="w-full min-w-[680px] text-sm">
                        <thead>
                          <tr className="text-left">
                            <th>Month</th>
                            <th className="text-right">Gross</th>
                            <th className="text-right">Deductions</th>
                            <th className="text-right">Net Pay</th>
                            <th>Status</th>
                            <th>Paid On</th>
                          </tr>
                        </thead>
                        <tbody>
                          {months.map((m) => {
                            const s = byMonth.get(m);
                            const gross = s ? Number(s.gross ?? Number(s.basic || 0) + Number(s.allowances || 0)) : 0;
                            const paid = s?.status === "paid";
                            return (
                              <tr key={m}>
                                <td className="font-medium text-ink-900">{monthLabel(m)}</td>
                                <td className="text-right">{s ? rupees(gross) : "—"}</td>
                                <td className="text-right">{s ? rupees(Number(s.deductions || 0)) : "—"}</td>
                                <td className="text-right font-semibold text-ink-900">{s ? rupees(Number(s.net || 0)) : "—"}</td>
                                <td>
                                  {!s ? (
                                    <span className="inline-flex rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">Not generated</span>
                                  ) : paid ? (
                                    <StatusPill label="Paid" on />
                                  ) : (
                                    <span className="inline-flex items-center gap-1.5 rounded-md bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700"><span className="h-1.5 w-1.5 rounded-full bg-amber-500" />Pending</span>
                                  )}
                                </td>
                                <td className="text-slate-600">{paid ? fmtDay(s?.paid_at) : "—"}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                      <p className="mt-3 text-xs text-slate-500">
                        Paid: the salary was released on Pay Salaries. Pending: the salary was created but not released yet. Not generated: no salary was created for that month on Run Payroll.
                      </p>
                    </div>
                  )}
                </Panel>
              </>
            );
          })()}

          {tab === "documents" && (
            <Panel>
              <PanelHead icon={<FileText className="h-5 w-5" />} title="Documents" />
              {docs.length === 0 ? (
                <p className="p-5 text-sm text-slate-500">No documents on file for this employee.</p>
              ) : (
                <ul className="divide-y divide-slate-100 px-5">
                  {docs.map((d, i) => (
                    <li key={i} className="flex items-center justify-between gap-3 py-3">
                      <span className="flex min-w-0 items-center gap-3">
                        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500"><FileText className="h-4 w-4" /></span>
                        <span className="truncate text-sm font-medium text-ink-900">{d.name}</span>
                      </span>
                      {d.url ? (
                        <a href={d.url} download={d.name} target="_blank" rel="noreferrer" className="shrink-0 text-sm font-semibold text-brand-600 hover:underline">View / Download</a>
                      ) : (
                        <span className="shrink-0 text-xs text-slate-400">name only</span>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
