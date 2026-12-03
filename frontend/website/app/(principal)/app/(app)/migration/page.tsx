"use client";

import { useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type MigrationActivity, type MigrationBatch, type MigrationBatchImpact, type MigrationRow } from "@skolar/api";
import {
  Boxes, Check, ChevronRight, Download, FileSpreadsheet, FileUp, Info, Loader2,
  OctagonAlert, Play, Plus, RotateCcw, Trash2, Undo2, Eye, Pencil, History,
} from "lucide-react";
import { Card, StatCard, StatsBar } from "@principal/components/ui";
import { ConfirmModal, ModalShell, Toast, downloadCsv, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { apiErrorMessage } from "@principal/lib/fees";
import { useRequireAadhaar } from "@principal/lib/aadhaar";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/**
 * Bulk Import & Provisioning — the student migration pipeline
 * (/api/erp/migration): Upload File → Map Fields → Validate → Approve
 * (dedupe + stage) → Provision (commit). A batch's `status` tells the stepper
 * where it is; failed/invalid rows can be fixed inline and retried.
 */

/** The target fields a source column can map to (the migration RawRow).
 *  The sheet carries the Add Student form's information under the form's labels
 *  (Principal TEST 1 BUG-005): Search Student's Add Student dialog, plus what
 *  Start Admission adds (height, weight, qualifications, permanent address,
 *  previous education, fee plan, hostel, transport). Each label a template used
 *  before stays an alias, so a file made from an older template still maps.
 *  `required`: every row needs it. `oneOf`: every row needs at least one field
 *  of that group - the student's name, a parent's name, a mobile number.
 *  `aadhaar`: required while the school requires Aadhaar at admission
 *  (Admission Settings), as on the form. The importer refuses the same rows
 *  (migration.py _validate_row). */
type OneOf = "name" | "parent" | "mobile";
type TargetField = { key: string; label: string; required?: boolean; oneOf?: OneOf; aadhaar?: boolean; aliases: string[] };
const TARGET_FIELDS: TargetField[] = [
  // Student details
  { key: "name", label: "Full Name", oneOf: "name", aliases: ["name", "student name", "student's name", "full name", "student full name"] },
  { key: "first_name", label: "First Name", oneOf: "name", aliases: ["first name", "first_name", "firstname"] },
  { key: "last_name", label: "Last Name", aliases: ["last name", "last_name", "lastname", "surname"] },
  { key: "date_of_birth", label: "Date of Birth", required: true, aliases: ["date of birth", "date_of_birth", "dob", "birth date"] },
  { key: "gender", label: "Gender", required: true, aliases: ["gender", "sex"] },
  { key: "blood_group", label: "Blood Group", aliases: ["blood group", "blood_group", "blood"] },
  { key: "category", label: "Category", aliases: ["category", "student category", "caste category", "social category"] },
  { key: "nationality", label: "Nationality", aliases: ["nationality"] },
  { key: "religion", label: "Religion", aliases: ["religion"] },
  { key: "aadhaar", label: "Aadhaar / ID No.", aadhaar: true, aliases: ["student aadhaar", "aadhaar", "aadhar", "aadhaar no", "student aadhar", "aadhar number", "aadhaar number", "id no"] },
  { key: "height", label: "Height (In Feet)", aliases: ["height", "height in feet", "height (feet)"] },
  { key: "weight", label: "Weight (In Kg)", aliases: ["weight", "weight in kg", "weight (kg)"] },
  { key: "pen", label: "Student P.E.N", aliases: ["p.e.n", "pen", "pen no", "student pen"] },
  { key: "apaar", label: "Student APAAR No", aliases: ["apaar no", "apaar", "apaar id", "student apaar"] },
  { key: "smart_card", label: "Smart Card Number", aliases: ["smart card no", "smart card", "smart_card", "rfid", "card no"] },
  // Academic / admission details
  { key: "admission_no", label: "Admission No.", required: true, aliases: ["admission no", "admission_no", "adm no", "admno", "admission number", "student code", "code"] },
  // One row is one student in one session; the same student once per session brings their class history.
  { key: "session", label: "Session", aliases: ["session", "academic year", "academic session", "year"] },
  { key: "class_name", label: "Class", required: true, aliases: ["class", "class name", "class_name", "grade", "standard"] },
  { key: "section_name", label: "Section", required: true, aliases: ["section", "section name", "section_name", "div", "division"] },
  { key: "roll_no", label: "Roll No.", aliases: ["roll no", "roll_no", "roll", "roll number"] },
  { key: "session_status", label: "Session Status", aliases: ["session status", "session_status", "result", "year result", "promotion status"] },
  { key: "orig_admission_date", label: "Admission Date", aliases: ["admission date", "orig_admission_date", "date of admission", "doa", "joining date"] },
  { key: "admission_type", label: "Admission Type", aliases: ["admission type", "admission_type"] },
  { key: "previous_school", label: "Previous School", aliases: ["previous school", "previous_school", "last school"] },
  { key: "reg_no", label: "Registration No", aliases: ["registration no", "reg no", "reg_no", "registration number"] },
  { key: "fee_plan", label: "Fee Plan", aliases: ["fee plan", "fee_plan"] },
  // Start Admission's Academic Information: the class or course passed before joining.
  { key: "prev_course", label: "Course / Class Name", aliases: ["previous course", "previous class", "course", "course name", "prev_course"] },
  { key: "prev_passing_year", label: "Passing Year", aliases: ["passing year", "year of passing", "prev_passing_year"] },
  { key: "prev_marks", label: "Total Marks / Grade", aliases: ["total marks", "marks", "previous marks", "prev_marks"] },
  { key: "prev_institution", label: "College / School Name", aliases: ["college name", "school name", "previous institution", "prev_institution"] },
  // Contact & address
  { key: "email", label: "Email", aliases: ["student email", "student_email", "email", "email id"] },
  { key: "phone", label: "Contact No.", oneOf: "mobile", aliases: ["student phone", "student mobile", "student contact", "phone", "contact", "contact no", "contact number", "phone no"] },
  { key: "address", label: "Residential Address", aliases: ["address", "residential address", "current address"] },
  { key: "permanent_address", label: "Permanent Address", aliases: ["permanent address", "permanent_address"] },
  { key: "state", label: "State", aliases: ["state"] },
  { key: "city", label: "City", aliases: ["city", "town"] },
  { key: "pincode", label: "Pincode", aliases: ["pincode", "pin code", "pin", "zip"] },
  // Parent / guardian
  { key: "father_name", label: "Father's Name", oneOf: "parent", aliases: ["father's name", "father name", "father_name", "father"] },
  { key: "father_phone", label: "Father's Contact", oneOf: "mobile", aliases: ["father's phone", "father phone", "father_phone", "father mobile", "father's contact", "father contact"] },
  { key: "father_email", label: "Father's Email", aliases: ["father's email", "father email", "father_email"] },
  { key: "father_occupation", label: "Father's Occupation", aliases: ["father's occupation", "father occupation", "father_occupation"] },
  { key: "father_qualification", label: "Father's Qualification", aliases: ["father qualification", "father_qualification", "father's education"] },
  { key: "father_aadhaar", label: "Father's Aadhaar", aadhaar: true, aliases: ["father's aadhaar", "father aadhaar", "father_aadhaar", "father's aadhar", "father's aadhar number", "father aadhar number"] },
  { key: "mother_name", label: "Mother's Name", oneOf: "parent", aliases: ["mother's name", "mother name", "mother_name", "mother"] },
  { key: "mother_phone", label: "Mother's Contact", oneOf: "mobile", aliases: ["mother's phone", "mother phone", "mother_phone", "mother mobile", "mother's contact", "mother contact"] },
  { key: "mother_email", label: "Mother's Email", aliases: ["mother's email", "mother email", "mother_email"] },
  { key: "mother_occupation", label: "Mother's Occupation", aliases: ["mother's occupation", "mother occupation", "mother_occupation"] },
  { key: "mother_qualification", label: "Mother's Qualification", aliases: ["mother qualification", "mother_qualification", "mother's education"] },
  { key: "mother_aadhaar", label: "Mother's Aadhaar", aadhaar: true, aliases: ["mother's aadhaar", "mother aadhaar", "mother_aadhaar", "mother's aadhar", "mother's aadhar number", "mother aadhar number"] },
  { key: "guardian_name", label: "Guardian (if different)", oneOf: "parent", aliases: ["guardian name", "guardian_name", "guardian", "parent name", "parent"] },
  { key: "guardian_phone", label: "Guardian Phone", oneOf: "mobile", aliases: ["guardian phone", "guardian_phone", "parent phone", "mobile", "guardian mobile"] },
  { key: "guardian_email", label: "Guardian Email", aliases: ["guardian email", "guardian_email", "parent email"] },
  { key: "guardian_relation", label: "Relation", aliases: ["relation", "guardian relation", "relationship"] },
  // Hostel and transport, as Start Admission records them.
  { key: "hostel_required", label: "Hostel Required", aliases: ["hostel required", "hostel_required", "hostel"] },
  { key: "hostel_name", label: "Hostel Name", aliases: ["hostel name", "hostel_name"] },
  { key: "hostel_room", label: "Hostel Room No", aliases: ["hostel room no", "hostel room", "room no", "hostel_room"] },
  { key: "transport_required", label: "Transport Required", aliases: ["transport required", "transport_required", "transport"] },
  { key: "transport_route", label: "Transport Route Name", aliases: ["transport route name", "transport route", "route", "route name", "transport_route"] },
  { key: "bus_no", label: "Bus No", aliases: ["bus no", "bus number", "bus_no"] },
  // What only a school moving its records in has.
  { key: "legacy_id", label: "Legacy ID", aliases: ["legacy id", "legacy_id", "old id", "student id"] },
  { key: "prior_dues", label: "Prior Dues", aliases: ["prior dues", "prior_dues", "dues", "opening balance", "balance"] },
  { key: "remarks", label: "Remarks", aliases: ["remarks", "admission remarks", "notes"] },
];
const ONE_OF: Record<OneOf, string> = {
  name: "the student's name (Full Name, or First Name)",
  parent: "a parent's name (Father's, Mother's or Guardian Name)",
  mobile: "a mobile number (Contact No., or Father's, Mother's or Guardian Phone)",
};
/** Whether every row needs this column: always, or while the school requires Aadhaar at admission. */
const isRequired = (f: TargetField, requireAadhaar: boolean) => !!f.required || (requireAadhaar && !!f.aadhaar);
/** What the mapping still lacks: required fields, and groups with no field mapped. */
function missingFields(mapped: string[], requireAadhaar: boolean): string[] {
  const out = TARGET_FIELDS.filter((f) => isRequired(f, requireAadhaar) && !mapped.includes(f.key)).map((f) => f.label);
  for (const g of Object.keys(ONE_OF) as OneOf[]) {
    if (!TARGET_FIELDS.some((f) => f.oneOf === g && mapped.includes(f.key))) out.push(ONE_OF[g]);
  }
  return out;
}

/** The downloadable template: every column the import reads, in the Add Student
 *  form's order (Full Name in place of First and Last Name, as on the form), and
 *  two example rows - the same student in last session's class and this
 *  session's, which is how a class history is brought in (one row per student
 *  per session). */
const TEMPLATE_COLUMNS = [
  "name", "date_of_birth", "gender", "blood_group", "category", "nationality", "religion", "aadhaar",
  "height", "weight", "pen", "apaar", "smart_card",
  "admission_no", "session", "class_name", "section_name", "roll_no", "session_status", "orig_admission_date",
  "admission_type", "previous_school", "reg_no", "fee_plan",
  "prev_course", "prev_passing_year", "prev_marks", "prev_institution",
  "email", "phone", "address", "permanent_address", "state", "city", "pincode",
  "father_name", "father_phone", "father_email", "father_occupation", "father_qualification", "father_aadhaar",
  "mother_name", "mother_phone", "mother_email", "mother_occupation", "mother_qualification", "mother_aadhaar",
  "guardian_name", "guardian_phone", "guardian_email", "guardian_relation",
  "hostel_required", "hostel_name", "hostel_room", "transport_required", "transport_route", "bus_no",
  "legacy_id", "prior_dues", "remarks",
] as const;
const EXAMPLE_LAST_YEAR: Record<string, string> = {
  name: "Aarav Mehta", date_of_birth: "2012-06-14", gender: "Male", blood_group: "B+", category: "General",
  nationality: "Indian", religion: "Hindu", aadhaar: "2345 6789 0123", height: "4.8", weight: "38", pen: "", apaar: "",
  smart_card: "", admission_no: "ADM2025001", session: "2025-26", class_name: "Class 7", section_name: "A", roll_no: "12",
  session_status: "Promoted", orig_admission_date: "2025-04-03", admission_type: "New", previous_school: "St. Mary's School",
  reg_no: "REG-2025-10231", fee_plan: "REGULAR", prev_course: "Class 6", prev_passing_year: "2025", prev_marks: "82%",
  prev_institution: "St. Mary's School", email: "", phone: "9876500001", address: "12 MG Road, Shivaji Nagar",
  permanent_address: "12 MG Road, Shivaji Nagar", state: "Maharashtra", city: "Pune", pincode: "411005",
  father_name: "Rakesh Mehta", father_phone: "9876500001", father_email: "rakesh@example.com", father_occupation: "Engineer",
  father_qualification: "Graduate", father_aadhaar: "3456 7890 1234", mother_name: "Priya Mehta", mother_phone: "9876500002",
  mother_email: "", mother_occupation: "Teacher", mother_qualification: "Post Graduate", mother_aadhaar: "4567 8901 2345",
  guardian_name: "", guardian_phone: "", guardian_email: "", guardian_relation: "",
  hostel_required: "No", hostel_name: "", hostel_room: "", transport_required: "Both Way", transport_route: "Route 3",
  bus_no: "MH12 AB 1234", legacy_id: "", prior_dues: "0", remarks: "Joined in Class 7",
};
const EXAMPLE_THIS_YEAR: Record<string, string> = {
  name: "Aarav Mehta", date_of_birth: "2012-06-14", gender: "Male", aadhaar: "2345 6789 0123",
  admission_no: "ADM2025001", session: "2026-27", class_name: "Class 8", section_name: "A", roll_no: "12",
  father_name: "Rakesh Mehta", father_phone: "9876500001", father_aadhaar: "3456 7890 1234",
  mother_name: "Priya Mehta", mother_aadhaar: "4567 8901 2345",
};
const TEMPLATE = {
  samples: [EXAMPLE_LAST_YEAR, EXAMPLE_THIS_YEAR].map((ex) => TEMPLATE_COLUMNS.map((k) => ex[k] ?? "")),
};
/** The template's header row: the form's labels, a required column ending in " *"
 *  (the importer reads the header the same with or without it). Full Name is the
 *  template's only name column, so it is required there. */
function templateHeaders(requireAadhaar: boolean): string[] {
  return TEMPLATE_COLUMNS.map((k) => {
    const f = TARGET_FIELDS.find((x) => x.key === k);
    return f ? `${f.label}${isRequired(f, requireAadhaar) || f.oneOf === "name" ? " *" : ""}` : k;
  });
}

/** What to put in each column, and the example from the template where it has one.
 *  Written from the importer's own checks (migration.py _validate_row), so a sheet
 *  filled by this guide passes validation instead of failing row by row. */
const FIELD_HINT: Record<string, string> = {
  admission_no: "Unique per student. A student already in the school with this number is skipped, not updated.",
  name: "The student's full name, as on the Add Student form. The first word is saved as the first name, the rest as the surname.",
  first_name: "Student's first name, for a sheet that has First Name and Last Name instead of Full Name.",
  last_name: "Surname. Leave blank if none.",
  gender: "Male, Female or Other (M / F are understood). Every row needs it.",
  date_of_birth: "YYYY-MM-DD, e.g. 2012-06-14. Every row needs it.",
  roll_no: "Must not repeat inside the same class and section.",
  class_name: "e.g. Class 8. A class the school already has is used (capital letters and spaces do not matter); one it does not have is added to that session when the principal provisions.",
  section_name: "e.g. A. A section the class does not have yet is added when the principal provisions.",
  legacy_id: "The student's ID in your old software, if any. Also used to spot duplicates.",
  orig_admission_date: "The date the student first joined (the form's Admission Date / Joining Date), YYYY-MM-DD.",
  guardian_name: "Guardian's full name, when the child lives with someone other than the parents. Each row needs a father's, mother's or guardian's name.",
  guardian_phone: "10-digit mobile number starting with 6, 7, 8 or 9 (+91, spaces and dashes are fine). A guardian with this number already on file is reused.",
  guardian_email: "Parent or guardian's email.",
  guardian_relation: "Father, Mother or Guardian.",
  prior_dues: "Amount the student owed before moving here, in rupees. 0 if nothing.",
  session: "The session this row is for, e.g. 2024-25. Blank = this session. A session not set up yet is added (1 April to 31 March) when the principal provisions. Put a student on one row per session to bring their class history.",
  session_status: "How that session ended: Promoted, Passed out, Left or TC issued. Blank = Promoted for a past session.",
  blood_group: "e.g. B+.",
  category: "General, OBC, SC, ST or EWS.",
  religion: "As on the admission form.",
  nationality: "e.g. Indian.",
  aadhaar: "The student's Aadhaar: 12 digits, not starting with 0 or 1. Spaces are fine.",
  height: "In feet, e.g. 4.8.",
  weight: "In kg, e.g. 38.",
  pen: "The student's PEN from UDISE+.",
  apaar: "12 digits.",
  smart_card: "The number on the student's attendance card. Must not repeat.",
  reg_no: "The school's registration number for the student.",
  admission_type: "New, Transfer or Re-admission.",
  previous_school: "The school the student came from.",
  fee_plan: "One of the school's fee plans (Setup > Fee Structure), or REGULAR / CONCESSION. A plan the school does not have is refused.",
  prev_course: "Previous education: the class or course passed before joining, e.g. Class 6.",
  prev_passing_year: "Previous education: the year it was passed, e.g. 2025.",
  prev_marks: "Previous education: total marks or grade, e.g. 82% or A.",
  prev_institution: "Previous education: the school or college it was passed at.",
  email: "The student's own email, if any.",
  phone: "The student's contact number: a 10-digit mobile starting with 6, 7, 8 or 9. Each row needs this or a parent's mobile; when blank, the father's (else the mother's) is saved as the student's contact, as the form does.",
  address: "Residential (current) address.",
  permanent_address: "Permanent address, if different.",
  city: "City or town.",
  state: "State.",
  pincode: "6 digits.",
  father_name: "Father's full name. Each row needs a father's, mother's or guardian's name. Brothers and sisters with the same father's phone share one parent record.",
  father_phone: "10-digit mobile number starting with 6, 7, 8 or 9 (+91, spaces and dashes are fine).",
  father_email: "Father's email.",
  father_occupation: "e.g. Engineer.",
  father_qualification: "e.g. Graduate (Below 10th, 10th Pass, 12th Pass, Diploma, Graduate, Post Graduate, Doctorate, Other).",
  father_aadhaar: "12 digits, not starting with 0 or 1.",
  mother_name: "Mother's full name.",
  mother_phone: "10-digit mobile number starting with 6, 7, 8 or 9 (+91, spaces and dashes are fine).",
  mother_email: "Mother's email.",
  mother_occupation: "e.g. Teacher.",
  mother_qualification: "e.g. Post Graduate.",
  mother_aadhaar: "12 digits, not starting with 0 or 1.",
  hostel_required: "Yes or No.",
  hostel_name: "The hostel, when Hostel Required is Yes.",
  hostel_room: "The room number, when Hostel Required is Yes.",
  transport_required: "No, One Way or Both Way.",
  transport_route: "The route name, when transport is taken.",
  bus_no: "The bus number, when transport is taken.",
  remarks: "Admission remarks, shown on the student's Identifiers tab.",
};
const TEMPLATE_GUIDE = TEMPLATE_COLUMNS.map((k) => {
  const f = TARGET_FIELDS.find((x) => x.key === k)!;
  return { ...f, example: EXAMPLE_LAST_YEAR[k] ?? "", hint: FIELD_HINT[k] ?? "" };
});

/** Minimal CSV parser (quotes, doubled quotes, CRLF); drops empty lines. */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let cur: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { cur.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; cur.push(field); rows.push(cur); cur = []; field = ""; }
    else field += c;
  }
  if (field.length || cur.length) { cur.push(field); rows.push(cur); }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

/** A header as it is matched: case, spaces, punctuation and a trailing "*" do not count. */
const normHeader = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** Auto-map a source header to a target field by its label, key or aliases. */
function guessField(header: string): string {
  const h = normHeader(header);
  if (!h) return "";
  for (const f of TARGET_FIELDS) {
    if ([f.label, f.key, ...f.aliases].some((a) => normHeader(a) === h)) return f.key;
  }
  return "";
}

type Stage = "uploaded" | "validated" | "deduped" | "staged" | "committed" | "failed" | "rolled_back";
const STATUS_LABEL: Record<string, string> = { uploaded: "Uploaded", validated: "Validated", deduped: "Approved", staged: "Approved", committed: "Provisioned", failed: "Failed", rolled_back: "Rolled back" };
const STATUS_STYLE: Record<string, string> = {
  uploaded: "bg-slate-100 text-slate-600", validated: "bg-blue-100 text-blue-700", deduped: "bg-amber-100 text-amber-700", staged: "bg-amber-100 text-amber-700",
  committed: "bg-teal-100 text-teal-700", failed: "bg-red-100 text-red-600", rolled_back: "bg-slate-100 text-slate-500",
};
const fmtOn = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

/** Which of the five pipeline steps a batch has completed (0-5). */
function stepOf(b: MigrationBatch | null): number {
  if (!b) return 0;
  if (b.status === "committed" || (b.status === "failed" && b.completed_at)) return 5;
  if (b.status === "staged" || b.status === "deduped") return 4;
  if (b.status === "validated") return 3;
  if (b.total_rows > 0) return 2;
  return 1;
}
const STEPS = ["Upload File", "Map Fields", "Validate", "Approve", "Provision"];

export default function MigrationPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [upload, setUpload] = useState<null | Upload>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [rowsOpen, setRowsOpen] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [rollingBack, setRollingBack] = useState<MigrationBatch | null>(null);
  // Edit and Delete on each batch of the Overview (sheet Pushkar BUG-171).
  const [renaming, setRenaming] = useState<MigrationBatch | null>(null);
  const [deleting, setDeleting] = useState<MigrationBatch | null>(null);
  const [fixing, setFixing] = useState<MigrationRow | null>(null);
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 8;
  // "Require Aadhaar at admission" (Admission Settings): the three Aadhaar
  // columns are then required, as the Add Student form requires the boxes.
  const requireAadhaar = useRequireAadhaar();

  const batchesQ = useQuery({ queryKey: ["migration-batches"], queryFn: () => api.migrationBatches() });
  const batches = useMemo(() => (batchesQ.data?.items ?? []).slice().sort((a, b) => (b.started_at ?? "").localeCompare(a.started_at ?? "")), [batchesQ.data]);
  const selected = batches.find((b) => b.id === selectedId) ?? batches[0] ?? null;
  const rowsQ = useQuery({ queryKey: ["migration-rows", selected?.id], queryFn: () => api.migrationRows(selected!.id), enabled: !!selected });
  const rows = useMemo(() => (rowsQ.data?.items ?? []) as MigrationRow[], [rowsQ.data]);
  const activityQ = useQuery({ queryKey: ["migration-activity", selected?.id], queryFn: () => api.migrationActivity(selected!.id), enabled: !!selected });
  // The KPIs and the Pipeline Summary, over every batch and counted from the rows.
  const summaryQ = useQuery({ queryKey: ["migration-summary"], queryFn: () => api.migrationSummary() });
  const summary = summaryQ.data;
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["migration-batches"] });
    await qc.invalidateQueries({ queryKey: ["migration-summary"] });
    await qc.invalidateQueries({ queryKey: ["migration-rows"] });
    await qc.invalidateQueries({ queryKey: ["migration-activity"] });
  };

  // KPIs and Pipeline Summary — from the API's count of every batch's rows
  // (sheet Pushkar BUG-170). They were counted here from the batches' status,
  // over the first 100 batches: a batch whose 400 rows were all refused and
  // then "approved" read as Approved with 0 Failed, one that provisioned 93 of
  // 400 read as Provisioned, and Rows Imported added up rows rather than the
  // students actually in the school (one student can be a row per session).
  const totalBatches = summary?.batches ?? batches.length;
  const rowCount = summary?.rows;
  const pendingValidation = summary?.batches_pending_validation ?? 0;
  const failedRows = rowCount?.failed ?? 0;
  const stats = [
    { label: "Total Batches", value: totalBatches, sub: `${summary?.batches_provisioned ?? 0} provisioned`, subTone: "text-emerald-600", key: "batches" },
    { label: "Students Imported", value: summary?.students ?? 0, sub: `${(rowCount?.provisioned ?? 0).toLocaleString("en-IN")} of ${(summary?.total_rows ?? 0).toLocaleString("en-IN")} rows provisioned`, subTone: "text-slate-400", key: "imported" },
    { label: "Pending Validation", value: pendingValidation, sub: pendingValidation ? "Needs review" : "All validated", subTone: pendingValidation ? "text-amber-600" : "text-slate-400", key: "pending" },
    { label: "Failed Rows", value: failedRows, sub: failedRows ? "Fix and retry, or correct the sheet" : "No failures", subTone: failedRows ? "text-red-500" : "text-slate-400", key: "failed" },
  ];
  const alerts = batches.filter((b) => b.error_count > 0 || b.status === "failed").slice(0, 5);
  // Rows of every batch, by where they are in the pipeline.
  const pipeline = [
    { label: "Uploaded", hint: "Not validated yet", value: rowCount?.uploaded ?? 0, dot: "bg-blue-500", key: "uploaded" },
    { label: "Validated", hint: "Passed, waiting for Approve", value: rowCount?.validated ?? 0, dot: "bg-blue-400", key: "validated" },
    { label: "Approved", hint: "Waiting for Provision", value: rowCount?.approved ?? 0, dot: "bg-amber-500", key: "approved" },
    { label: "Provisioned", hint: "Imported into the school", value: rowCount?.provisioned ?? 0, dot: "bg-teal-500", key: "provisioned" },
    { label: "Failed", hint: "Refused: fix and retry", value: rowCount?.failed ?? 0, dot: "bg-red-500", key: "failed" },
    { label: "Skipped", hint: "Already in the school for that session", value: rowCount?.skipped ?? 0, dot: "bg-slate-400", key: "skipped" },
    { label: "Rolled back", hint: "Imported, then taken out", value: rowCount?.rolled_back ?? 0, dot: "bg-slate-300", key: "rolled_back" },
  ];
  // Why the selected batch's rows were refused, in one line: a sheet whose every
  // row failed one rule otherwise showed only "0 provisioned · 400 failed".
  const topProblem = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of rows) {
      if (r.status !== "invalid" && r.status !== "failed") continue;
      for (const e of r.validation_errors ?? []) {
        const k = String(e).split(/[:(]/, 1)[0]!.trim();
        if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
      }
    }
    let best: [string, number] | null = null;
    for (const kv of counts) if (!best || kv[1] > best[1]) best = kv;
    return best;
  }, [rows]);

  const pageCount = Math.max(1, Math.ceil(batches.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const pageBatches = batches.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  // ---- Upload File → Map Fields → create batch + rows ----
  async function onFile(file: File) {
    const text = await file.text();
    const parsed = parseCsv(text);
    if (parsed.length < 2) { setError("The file needs a header row and at least one data row."); return; }
    const headers = parsed[0]!.map((h) => h.trim());
    const mapping: Record<string, string> = {};
    headers.forEach((h) => { const g = guessField(h); if (g && !Object.values(mapping).includes(g)) mapping[h] = g; });
    setUpload({ name: file.name.replace(/\.[^.]+$/, ""), file: file.name, blob: file, headers, rows: parsed.slice(1), mapping });
    setError("");
  }
  const createM = useMutation({
    mutationFn: async () => {
      if (!upload) throw new Error("Choose a file first");
      const lacking = missingFields(Object.values(upload.mapping), requireAadhaar);
      if (lacking.length) throw new Error(`Map a source column to ${lacking.join(", ")} before uploading`);
      const rowsOut = upload.rows.map((r) => {
        const o: Record<string, unknown> = {};
        upload.headers.forEach((h, i) => { const key = upload.mapping[h]; if (key) o[key] = (r[i] ?? "").trim() || null; });
        if (o.prior_dues != null) o.prior_dues = Number(o.prior_dues) || 0;
        // One Full Name, as on the form: the first word is the first name, the rest the surname.
        if (o.name && !o.first_name) {
          const [first, ...rest] = String(o.name).trim().split(/\s+/);
          o.first_name = first;
          if (!o.last_name && rest.length) o.last_name = rest.join(" ");
        }
        if (!o.admission_no || !o.first_name) throw new Error(`Row ${upload.rows.indexOf(r) + 2}: Admission No. and Full Name are required`);
        return o;
      });
      const batch = await api.createMigrationBatch({ source_system: upload.name.slice(0, 64), file_name: upload.file.slice(0, 255) });
      const done = await api.uploadMigrationRows(batch.id, rowsOut);
      // The sheet itself is kept with the batch, so it can be downloaded later.
      let kept = true;
      try {
        await api.keepMigrationFile(batch.id, { file_name: upload.file.slice(0, 255), content_type: upload.blob.type || null, data: await toBase64(upload.blob) });
      } catch { kept = false; }
      return { done, kept };
    },
    onSuccess: async ({ done: b, kept }) => {
      setUpload(null); setUploadOpen(false); setSelectedId(b.id); await refresh();
      notify(kept ? `Batch uploaded — ${b.total_rows} rows mapped ✓` : `Batch uploaded — ${b.total_rows} rows mapped, but the file itself could not be kept`);
    },
    onError: (e) => setError(apiErrorMessage(e, "Could not upload the batch.")),
  });

  // ---- Pipeline steps on the selected batch ----
  const stepM = useMutation({
    mutationFn: async ({ id, step }: { id: string; step: "validate" | "approve" | "commit" | "rollback" | "retry" }) => {
      if (step === "approve") { await api.migrationStep(id, "dedupe"); return api.migrationStep(id, "stage"); }
      return api.migrationStep(id, step);
    },
    onSuccess: async (b, { step }) => {
      await refresh();
      const msg = step === "validate" ? `Validated — ${b.total_rows - b.error_count} valid, ${b.error_count} failed`
        : step === "approve" ? "Batch approved — valid rows staged for provisioning"
          : step === "commit" ? `Provisioned ${b.success_count} student${b.success_count === 1 ? "" : "s"}${b.error_count ? ` · ${b.error_count} failed` : ""}`
            : step === "retry" ? `Failed rows re-processed — ${b.error_count} still failing`
              : "Batch rolled back";
      notify(`${msg} ✓`);
      setRetrying(false); setRollingBack(null);
    },
    onError: (e) => { setRetrying(false); setRollingBack(null); notify(apiErrorMessage(e, "The step could not run.")); },
  });
  const fixM = useMutation({
    mutationFn: ({ row, raw }: { row: MigrationRow; raw: Record<string, string | null> }) => api.fixMigrationRow(row.batch_id, row.id, raw),
    onSuccess: async () => { setFixing(null); await refresh(); notify("Row corrected — retry the failed rows to re-process it ✓"); },
    onError: (e) => notify(apiErrorMessage(e, "Could not save the row.")),
  });

  const renameM = useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => api.renameMigrationBatch(id, name),
    onSuccess: async (b) => { setRenaming(null); await refresh(); notify(`Batch renamed to "${b.source_system}" ✓`); },
    onError: (e) => notify(apiErrorMessage(e, "Could not rename the batch.")),
  });
  const deleteM = useMutation({
    mutationFn: (b: MigrationBatch) => api.deleteMigrationBatch(b.id),
    onSuccess: async (_done, b) => {
      setDeleting(null);
      if (selectedId === b.id || selected?.id === b.id) { setSelectedId(null); setRowsOpen(false); }
      await refresh();
      notify(`Batch "${b.source_system}" deleted ✓`);
    },
    onError: (e) => notify(apiErrorMessage(e, "Could not delete the batch.")),
  });

  const step = stepOf(selected);
  const busy = stepM.isPending;
  const canValidate = !!selected && selected.status === "uploaded" && selected.total_rows > 0;
  // Approve needs a row that passed; Provision needs a row that was approved.
  // A batch whose every row was refused showed both lit, and "approving" it
  // left it counted as Approved with nothing to provision (sheet Pushkar BUG-170).
  const canApprove = !!selected && selected.status === "validated" && selected.error_count < selected.total_rows;
  const canProvision = !!selected && (selected.status === "staged" || selected.status === "deduped") && rows.some((r) => r.status === "staged");
  const canRetry = !!selected && selected.error_count > 0 && selected.status !== "uploaded" && selected.status !== "rolled_back";
  const canRollback = !!selected && selected.status === "committed";

  function exportLog() {
    downloadCsv("import-batch-log", ["Batch", "Source File", "Uploaded By", "Rows", "Provisioned", "Failed", "Started", "Completed", "Status"],
      batches.map((b) => [b.source_system, b.file_name ?? "", b.uploaded_by_name ?? "", b.total_rows, b.success_count, b.error_count, fmtOn(b.started_at), fmtOn(b.completed_at), STATUS_LABEL[b.status] ?? b.status]));
    notify("Log exported ✓");
  }
  async function downloadUploaded(b: MigrationBatch) {
    try {
      const blob = await api.migrationFile(b.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = b.file_name || "import.csv"; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      await qc.invalidateQueries({ queryKey: ["migration-activity", b.id] });
    } catch (e) { notify(apiErrorMessage(e, "The file could not be downloaded.")); }
  }
  function downloadTemplate() {
    downloadCsv("students_import_template", templateHeaders(requireAadhaar), TEMPLATE.samples);
    notify("Students template downloaded ✓");
  }

  return (
    <>
      {/* Header + actions */}
      <PageTitle>{"Import Students"}</PageTitle>
      {/* KPI cards, with the page's actions beside them */}
      <StatsBar
        actions={
          <>
            <button data-feedback="off" onClick={() => setUploadOpen(true)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"><FileUp className="h-4 w-4" /> Upload File</button>
            <button data-feedback="off" onClick={() => setTemplateOpen(true)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Eye className="h-4 w-4" /> View Template</button>
            <button data-feedback="off" onClick={downloadTemplate} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Download className="h-4 w-4" /> Download Template</button>
            <button data-feedback="off" onClick={() => selected && canValidate && stepM.mutate({ id: selected.id, step: "validate" })} disabled={!canValidate || busy} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><Play className="h-4 w-4" /> Run Validation</button>
            <button data-feedback="off" onClick={exportLog} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Download className="h-4 w-4" /> Export Log</button>
          </>
        }
      >
        {stats.map((s) => (
          <StatCard
            key={s.label}
            label={s.label}
            value={<span data-kpi={s.key}>{batchesQ.isLoading ? "…" : s.value.toLocaleString("en-IN")}</span>}
            hint={<span className={s.subTone}>{s.sub}</span>}
          />
        ))}
      </StatsBar>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        {/* Left */}
        <div className="min-w-0 space-y-6">
          {/* Import Pipeline stepper */}
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-semibold text-ink-900">Import Pipeline <span className="text-sm font-normal text-slate-400">{selected ? `(Selected Batch: ${selected.source_system})` : "(no batch selected)"}</span></h2>
              {selected && (
                <div className="flex flex-wrap items-center gap-2">
                  <button onClick={() => stepM.mutate({ id: selected.id, step: "validate" })} disabled={!canValidate || busy} data-step="validate" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"><Play className="h-3.5 w-3.5" /> Validate</button>
                  <button onClick={() => stepM.mutate({ id: selected.id, step: "approve" })} disabled={!canApprove || busy} data-step="approve" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"><Check className="h-3.5 w-3.5" /> Approve</button>
                  <button onClick={() => stepM.mutate({ id: selected.id, step: "commit" })} disabled={!canProvision || busy} data-step="provision" className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3 text-xs font-semibold text-white transition hover:brightness-95 disabled:opacity-40">{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Boxes className="h-3.5 w-3.5" />} Provision</button>
                  <button onClick={() => setRetrying(true)} disabled={!canRetry || busy} data-step="retry" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-40"><RotateCcw className="h-3.5 w-3.5" /> Retry Failed Rows</button>
                  <button onClick={() => setRollingBack(selected)} disabled={!canRollback || busy} data-step="rollback" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-40"><Undo2 className="h-3.5 w-3.5" /> Rollback</button>
                </div>
              )}
            </div>
            <div className="mt-6 flex items-start" data-testid="stepper" data-step-count={step}>
              {STEPS.map((label, i) => {
                const n = i + 1;
                const state = n <= step ? "done" : n === step + 1 ? "active" : "pending";
                return (
                  <div key={label} className="relative flex flex-1 flex-col items-center" data-pipeline-step={label} data-state={state}>
                    {i < STEPS.length - 1 && (
                      <div className={`absolute left-1/2 top-4 h-0.5 w-full ${state === "done" ? "bg-brand-500" : "border-t-2 border-dashed border-slate-300"}`} />
                    )}
                    <div className={`relative z-10 grid h-8 w-8 place-items-center rounded-full text-xs font-semibold ${
                      state === "pending" ? "border-2 border-slate-300 bg-white text-slate-400"
                        : state === "active" ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white ring-4 ring-brand-100"
                          : "bg-gradient-to-r from-accent-400 to-accent-500 text-white"
                    }`}>
                      {state === "done" ? <Check className="h-4 w-4" /> : n}
                    </div>
                    <p className="mt-2 text-xs font-semibold text-slate-700">{label}</p>
                    <p className="text-[10px] text-slate-400">{state === "done" ? "Done" : state === "active" ? "Next" : "Pending"}</p>
                  </div>
                );
              })}
            </div>
            {selected && (
              <p className="mt-4 text-xs text-slate-500">
                {selected.total_rows} rows · <span className="font-semibold text-emerald-600">{selected.success_count} provisioned</span> · <span className="font-semibold text-red-500">{selected.error_count} failed</span>
                {selected.status === "failed" && !selected.completed_at ? " · validation left failures — fix the rows and retry, or approve to provision only the valid ones" : ""}
              </p>
            )}
            {selected && selected.error_count > 0 && topProblem && (
              <p className="mt-1 text-xs text-red-600" data-testid="top-problem">
                Most common problem: <span className="font-semibold">{topProblem[0]}</span> ({topProblem[1]} row{topProblem[1] === 1 ? "" : "s"}).{" "}
                <button data-feedback="off" onClick={() => setRowsOpen(true)} className="font-semibold text-brand-700 hover:underline">View rows</button>
              </p>
            )}
          </Card>

          {/* Table */}
          <Card>
            <h2 className="mb-4 text-lg font-bold text-ink-900">Import Batch Overview</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1000px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="py-3 pr-3 font-medium">Batch Name</th>
                    <th className="py-3 pr-3 font-medium">Source File</th>
                    <th className="py-3 pr-3 font-medium">Uploaded By</th>
                    <th className="py-3 pr-3 font-medium">Rows</th>
                    <th className="py-3 pr-3 font-medium">Provisioned</th>
                    <th className="py-3 pr-3 font-medium">Failed</th>
                    <th className="py-3 pr-3 font-medium">Started</th>
                    <th className="py-3 pr-3 font-medium">Status</th>
                    <th className="py-3 pr-1 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {pageBatches.map((b) => (
                    <tr key={b.id} data-batch={b.source_system} onClick={() => setSelectedId(b.id)} className={`cursor-pointer border-b border-slate-50 last:border-0 hover:bg-slate-50/60 ${selected?.id === b.id ? "bg-brand-50/50" : ""}`}>
                      <td className="py-3.5 pr-3 font-medium text-ink-800">{b.source_system}</td>
                      <td className="py-3.5 pr-3">
                        {b.has_file ? (
                          <button data-feedback="off" onClick={(e) => { e.stopPropagation(); void downloadUploaded(b); }} title="Download the file as it was uploaded" data-testid="download-uploaded" className="inline-flex items-center gap-2 text-left text-brand-700 hover:underline">
                            <FileSpreadsheet className="h-4 w-4 text-emerald-600" /> {b.file_name ?? "file"} <Download className="h-3.5 w-3.5" />
                          </button>
                        ) : <span className="inline-flex items-center gap-2 text-ink-700"><FileSpreadsheet className="h-4 w-4 text-emerald-600" /> {b.file_name ?? "—"}</span>}
                      </td>
                      <td className="py-3.5 pr-3 text-ink-700" data-uploaded-by>{b.uploaded_by_name ?? "—"}</td>
                      <td className="py-3.5 pr-3 tabular-nums text-ink-700">{b.total_rows}</td>
                      <td className="py-3.5 pr-3 font-semibold tabular-nums text-emerald-600">{b.success_count}</td>
                      <td className="py-3.5 pr-3 font-semibold tabular-nums text-red-500" data-failed={b.error_count}>{b.error_count}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{fmtOn(b.started_at)}</td>
                      <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${STATUS_STYLE[b.status] ?? STATUS_STYLE.uploaded}`}>{STATUS_LABEL[b.status] ?? b.status}</span></td>
                      <td className="py-3.5 pr-1">
                        <div className="flex items-center justify-end gap-1">
                          <button onClick={(e) => { e.stopPropagation(); setSelectedId(b.id); setRowsOpen(true); }} title="View rows" aria-label={`View rows of ${b.source_system}`} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><Eye className="h-4 w-4" /></button>
                          <button onClick={(e) => { e.stopPropagation(); setRenaming(b); }} title="Edit batch" aria-label={`Edit ${b.source_system}`} data-testid="edit-batch" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-700"><Pencil className="h-4 w-4" /></button>
                          <button onClick={(e) => { e.stopPropagation(); setDeleting(b); }} title="Delete batch" aria-label={`Delete ${b.source_system}`} data-testid="delete-batch" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {pageBatches.length === 0 && (
                    <tr><td colSpan={9} className="py-8 text-center text-sm text-slate-400">{batchesQ.isLoading ? "Loading batches…" : "No import batches yet — upload a file to start."}</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <p className="text-sm text-slate-500">Showing {batches.length === 0 ? 0 : (safePage - 1) * PAGE_SIZE + 1} to {Math.min(safePage * PAGE_SIZE, batches.length)} of {batches.length} entries</p>
              <div className="flex items-center gap-1">
                <button data-feedback="off" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage === 1} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-40">‹</button>
                <span className="px-2 text-sm text-slate-600">{safePage} / {pageCount}</span>
                <button data-feedback="off" onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage === pageCount} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-40">›</button>
              </div>
            </div>
          </Card>

          {/* Rows of the selected batch */}
          {selected && rowsOpen && (
            <Card>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-bold text-ink-900">Rows · {selected.source_system} <span className="text-sm font-normal text-slate-400">({rows.length})</span></h2>
                <button onClick={() => setRowsOpen(false)} className="text-sm font-semibold text-slate-500 hover:text-slate-800">Hide</button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                      <th className="py-2 pr-3 font-medium">#</th><th className="py-2 pr-3 font-medium">Admission No</th><th className="py-2 pr-3 font-medium">Name</th><th className="py-2 pr-3 font-medium">Class / Section</th><th className="py-2 pr-3 font-medium">Status</th><th className="py-2 pr-3 font-medium">Errors / Provisioning</th><th className="py-2 pr-1 text-right font-medium">Fix</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const raw = r.raw as Record<string, string | null>;
                      const bad = r.status === "invalid" || r.status === "failed";
                      return (
                        <tr key={r.id} data-row-status={r.status} className="border-b border-slate-50 last:border-0">
                          <td className="py-2 pr-3 text-slate-500">{r.row_index + 1}</td>
                          <td className="py-2 pr-3 font-medium text-ink-800">{raw.admission_no}</td>
                          <td className="py-2 pr-3 text-ink-700">{`${raw.first_name ?? ""} ${raw.last_name ?? ""}`.trim()}</td>
                          <td className="py-2 pr-3 text-ink-700">{raw.class_name ?? "—"}{raw.section_name ? ` / ${raw.section_name}` : ""}</td>
                          <td className="py-2 pr-3"><span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${bad ? "bg-red-100 text-red-600" : r.status === "committed" ? "bg-teal-100 text-teal-700" : "bg-slate-100 text-slate-600"}`}>{r.status}</span></td>
                          <td className="py-2 pr-3 text-xs text-slate-500">{bad ? <span className="text-red-600">{(r.validation_errors ?? []).join("; ")}</span> : r.provisioning ? Object.entries(r.provisioning).map(([k, v]) => `${k}: ${v}`).join(" · ") : "—"}</td>
                          <td className="py-2 pr-1 text-right">{bad && <button onClick={() => setFixing(r)} aria-label={`Fix row ${r.row_index + 1}`} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-700"><Pencil className="h-4 w-4" /></button>}</td>
                        </tr>
                      );
                    })}
                    {rows.length === 0 && <tr><td colSpan={7} className="py-6 text-center text-sm text-slate-400">{rowsQ.isLoading ? "Loading rows…" : "No rows in this batch."}</td></tr>}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>

        {/* Right sidebar */}
        <div className="space-y-6">
          {/* No Quick Actions card: it repeated Upload File (which reopens on Map Fields), Download Template and Export Log at the top and the pipeline's Retry Failed Rows. */}
          <Card>
            <h2 className="flex items-center gap-2 font-semibold text-ink-900"><Boxes className="h-4 w-4 text-brand-600" /> Pipeline Summary</h2>
            <p className="mt-1 text-xs text-slate-500">Rows of all {totalBatches} batch{totalBatches === 1 ? "" : "es"} ({(summary?.total_rows ?? 0).toLocaleString("en-IN")} rows), by step</p>
            <div className="mt-4 space-y-3" data-testid="pipeline-summary">
              {pipeline.map((p) => (
                <div key={p.label} className="flex items-start justify-between gap-3 text-sm" data-pipeline={p.key}>
                  <span className="flex items-start gap-2 text-ink-700"><span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${p.dot}`} /><span>{p.label}<span className="block text-[11px] text-slate-400">{p.hint}</span></span></span>
                  <span className="font-semibold tabular-nums text-ink-800">{summaryQ.isLoading ? "…" : p.value.toLocaleString("en-IN")}</span>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <h2 className="flex items-center gap-2 font-semibold text-ink-900"><OctagonAlert className="h-4 w-4 text-brand-600" /> Top Alerts</h2>
            <div className="mt-4 space-y-2.5" data-testid="alerts">
              {alerts.length === 0 ? (
                <p className="text-xs text-slate-400">No batches need attention.</p>
              ) : alerts.map((b) => (
                <button key={b.id} data-feedback="off" onClick={() => { setSelectedId(b.id); setRowsOpen(true); }} className="flex w-full items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5 text-left text-xs text-ink-700 transition hover:bg-slate-50">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${b.status === "failed" ? "bg-red-500" : "bg-amber-500"}`} />
                  <span className="flex-1">{b.source_system}: {b.error_count} failed row{b.error_count === 1 ? "" : "s"}{b.status === "failed" ? " · batch failed" : ""}</span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                </button>
              ))}
            </div>
          </Card>

          {selected && <ActivityCard batch={selected} items={activityQ.data ?? []} loading={activityQ.isLoading} />}

          <div className="rounded-2xl border border-blue-100 bg-blue-50 p-4 text-sm">
            <p className="flex items-start gap-2 text-xs text-ink-700"><Info className="mt-0.5 h-4 w-4 shrink-0 text-blue-500" /> Use the template and validate before provisioning to avoid duplicate and incomplete records.</p>
          </div>
        </div>
      </div>

      {uploadOpen && (
        <UploadModal
          upload={upload} error={error} busy={createM.isPending} requireAadhaar={requireAadhaar}
          onFile={onFile}
          onMap={(header, key) => setUpload((u) => (u ? { ...u, mapping: { ...u.mapping, [header]: key } } : u))}
          onName={(name) => setUpload((u) => (u ? { ...u, name } : u))}
          onClose={() => { setUploadOpen(false); setError(""); }}
          onSubmit={() => createM.mutate()}
        />
      )}

      {templateOpen && <TemplateModal requireAadhaar={requireAadhaar} onClose={() => setTemplateOpen(false)} onDownload={downloadTemplate} />}

      {fixing && (
        <FixRowModal row={fixing} busy={fixM.isPending} onClose={() => setFixing(null)} onSave={(raw) => fixM.mutate({ row: fixing, raw })} />
      )}

      {retrying && selected && (
        <ConfirmModal
          title="Retry failed rows?"
          message={`Re-process the ${selected.error_count} failed row${selected.error_count === 1 ? "" : "s"} of "${selected.source_system}". Rows you corrected are validated again${selected.status === "committed" || (selected.status === "failed" && selected.completed_at) ? " and provisioned" : ""}; rows that still fail stay listed.`}
          confirmLabel={busy ? "Retrying…" : "Retry Now"}
          confirmIcon={<RotateCcw className="h-4 w-4" />}
          onClose={() => setRetrying(false)}
          onConfirm={() => stepM.mutate({ id: selected.id, step: "retry" })}
        />
      )}
      {rollingBack && (
        <ConfirmModal title="Roll back this batch?" message={`Remove the ${rollingBack.success_count} student${rollingBack.success_count === 1 ? "" : "s"} provisioned by "${rollingBack.source_system}".`} confirmLabel="Roll back" tone="danger" confirmIcon={<Trash2 className="h-4 w-4" />} onClose={() => setRollingBack(null)} onConfirm={() => stepM.mutate({ id: rollingBack.id, step: "rollback" })} />
      )}
      {renaming && (
        <RenameBatchModal batch={renaming} busy={renameM.isPending} onClose={() => setRenaming(null)}
          onSave={(name) => renameM.mutate({ id: renaming.id, name })}
          onViewRows={() => { setSelectedId(renaming.id); setRowsOpen(true); setRenaming(null); }} />
      )}
      {deleting && (
        <DeleteBatchModal batch={deleting} busy={deleteM.isPending} onClose={() => setDeleting(null)} onConfirm={() => deleteM.mutate(deleting)} />
      )}
      <Toast message={toast} />
    </>
  );
}

/** Edit a batch (sheet Pushkar BUG-171): its name. Its rows are corrected one
 *  by one - View rows, then the pencil on a refused row - and re-run with Retry
 *  Failed Rows; an uploaded sheet is not rewritten wholesale. */
function RenameBatchModal({ batch, busy, onClose, onSave, onViewRows }: {
  batch: MigrationBatch; busy: boolean; onClose: () => void; onSave: (name: string) => void; onViewRows: () => void;
}) {
  const [name, setName] = useState(batch.source_system);
  const clean = name.trim().replace(/\s+/g, " ");
  return (
    <ModalShell compact title="Edit batch" subtitle={batch.file_name ?? undefined} onClose={onClose}>
      <form className="space-y-4 px-6 py-5" onSubmit={(e) => { e.preventDefault(); if (clean) onSave(clean); }}>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">Batch Name</label>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={64} autoFocus name="source_system" className={inp} placeholder="e.g. Student Master Import" />
          {!clean && <p className="mt-1 text-xs text-red-600">Give the batch a name.</p>}
        </div>
        <p className="text-xs text-slate-500">
          To correct the students in it, open its rows and use the pencil on a row that was refused, then Retry Failed Rows.{" "}
          <button type="button" data-feedback="off" onClick={onViewRows} className="font-semibold text-brand-700 hover:underline">View rows</button>
        </p>
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={busy || !clean || clean === batch.source_system} data-testid="rename-save" className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Save</button>
        </div>
      </form>
    </ModalShell>
  );
}

/** Delete a batch (sheet Pushkar BUG-171): the batch and its rows, never the
 *  students. While students it brought in (or past-session class records it
 *  added) are still in the school, the dialog says so and points to Rollback,
 *  and Delete stays off; the API refuses the same. */
function DeleteBatchModal({ batch, busy, onClose, onConfirm }: { batch: MigrationBatch; busy: boolean; onClose: () => void; onConfirm: () => void }) {
  const impactQ = useQuery({ queryKey: ["migration-impact", batch.id], queryFn: () => api.migrationBatchImpact(batch.id), staleTime: 0 });
  const impact: MigrationBatchImpact | undefined = impactQ.data;
  const takesPeople = !!impact && (impact.students > 0 || impact.class_records > 0);
  const n = (k: number, w: string) => `${k.toLocaleString("en-IN")} ${w}${k === 1 ? "" : "s"}`;
  return (
    <ModalShell compact title="Delete this batch?" subtitle={batch.source_system} onClose={onClose}>
      <div className="space-y-4 px-6 py-5 text-sm text-ink-700" data-testid="delete-batch-impact">
        {impactQ.isLoading ? (
          <p className="flex items-center gap-2 text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Checking what this batch brought in…</p>
        ) : impactQ.isError || !impact ? (
          <p className="text-red-600">{apiErrorMessage(impactQ.error, "Could not check what this batch brought in.")}</p>
        ) : (
          <>
            <p>This removes the batch &quot;{batch.source_system}&quot; and its {n(impact.rows, "row")} from Import Students{batch.has_file ? ", with the kept file" : ""}.</p>
            {takesPeople ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-900" data-testid="delete-batch-rollback-first">
                <p className="font-semibold">Roll this batch back first.</p>
                <p className="mt-1">
                  It still has{" "}
                  {[impact.students > 0 ? n(impact.students, "student") : "", impact.class_records > 0 ? n(impact.class_records, "past-session class record") : ""].filter(Boolean).join(" and ")}{" "}
                  in the school. Deleting a batch never removes students: use Rollback to take them out, then delete the batch.
                </p>
              </div>
            ) : (
              <p className="text-slate-500">No student in the school came from this batch, so no student is removed.</p>
            )}
            <p className="text-xs text-slate-500">What was done to the batch stays in the school&apos;s Audit Log.</p>
          </>
        )}
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={onConfirm} disabled={busy || !impact || takesPeople} data-testid="delete-batch-confirm" className="inline-flex h-11 items-center gap-2 rounded-xl bg-red-600 px-5 text-sm font-semibold text-white transition hover:bg-red-700 disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete batch</button>
        </div>
      </div>
    </ModalShell>
  );
}

/** The template on screen: every column the import reads, what to put in it, and
 *  the classes and sections this school has, since a section that does not exist
 *  is the usual reason a row fails. */
function TemplateModal({ requireAadhaar, onClose, onDownload }: { requireAadhaar: boolean; onClose: () => void; onDownload: () => void }) {
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const classSections = useMemo(() => {
    const secs = sectionsQ.data?.items ?? [];
    return [...(classesQ.data?.items ?? [])]
      .sort((a, b) => (a.level ?? 0) - (b.level ?? 0) || a.name.localeCompare(b.name, undefined, { numeric: true }))
      .map((c) => ({
        id: c.id,
        name: c.name,
        sections: secs.filter((s) => s.class_id === c.id).map((s) => s.name).sort(),
      }));
  }, [classesQ.data, sectionsQ.data]);
  const loading = classesQ.isLoading || sectionsQ.isLoading;
  const repeated = new Set(classSections.map((c) => c.name).filter((n, i, all) => all.indexOf(n) !== i));

  return (
    <ModalShell title="Student Import Template" subtitle="One row per student per session. The first row of your file holds these column names." onClose={onClose}>
      <div className="space-y-6 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">The columns are the Add Student form&apos;s fields, by the form&apos;s names. Columns marked <span className="font-semibold text-rose-600">Required</span> must be filled on every row (in the downloaded file their names end in *); each row also needs the student&apos;s name, one parent&apos;s name and one mobile number. The rest can be left blank.</p>
          <button type="button" onClick={onDownload} className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700"><Download className="h-4 w-4" /> Download Template</button>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full min-w-[720px] text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr><th className="px-4 py-3">Column</th><th className="px-4 py-3">Required</th><th className="px-4 py-3">Example</th><th className="px-4 py-3">What to fill</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {TEMPLATE_GUIDE.map((f) => (
                <tr key={f.key} data-template-column={f.key}>
                  <td className="px-4 py-3 font-medium text-ink-900">
                    {f.label}
                  </td>
                  <td className="px-4 py-3">{isRequired(f, requireAadhaar) ? <span className="font-semibold text-rose-600" data-required>Required</span>
                    : f.oneOf === "name" ? <span className="font-semibold text-rose-600" data-required>Required</span>
                      : f.oneOf ? <span className="font-semibold text-rose-600" title={`Each row needs ${ONE_OF[f.oneOf]}`}>Required: any one {f.oneOf === "parent" ? "parent's name" : "mobile number"}</span>
                        : <span className="text-slate-400">Optional</span>}</td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-700">{f.example || "—"}</td>
                  <td className="px-4 py-3 text-slate-600">{f.hint}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
          <p className="flex items-center gap-2 font-semibold"><OctagonAlert className="h-4 w-4" /> Rows are refused when</p>
          <ul className="mt-2 list-disc space-y-1 pl-6">
            <li>Full Name, Admission No., Gender, Date of Birth, Class or Section is empty, or the row has no parent&apos;s name or no mobile number (Contact No. or a parent&apos;s);</li>
            <li data-testid="aadhaar-rule">{requireAadhaar
              ? <>an Aadhaar number is missing: this school requires the student&apos;s, father&apos;s and mother&apos;s Aadhaar at admission (Admission Settings), on this sheet as on the Add Student form;</>
              : <>(Aadhaar numbers are optional: this school does not require Aadhaar at admission, see Admission Settings);</>}</li>
            <li>a mobile number is not 10 digits, a date is not YYYY-MM-DD, the gender is not Male, Female or Other, an Aadhaar or APAAR number is not 12 digits, Hostel Required is not Yes or No, Transport Required is not No, One Way or Both Way, or the Fee Plan is not one of the school&apos;s;</li>
            <li>two students in the same class and section have the same roll number, or the same student appears twice in one session;</li>
            <li>the Session, Class or Section is not set up and the upload is not done by the principal (only the principal&apos;s uploads add them).</li>
          </ul>
          <p className="mt-2">One row is one student in one session. To bring a student&apos;s class history, put them on one row per session (same Admission No, a different Session). A student already in the school gets only the sessions they don&apos;t have yet, and details already on their profile are kept.</p>
        </div>

        <div>
          <h3 className="text-sm font-semibold text-ink-900">Classes and sections in your school</h3>
          <p className="mt-0.5 text-xs text-slate-500">A row naming one of these goes into it (capital letters and spaces do not matter). A session, class or section that is not here is added when the principal provisions the batch, and every later row naming it goes into the same one.</p>
          {loading ? (
            <div className="mt-3 flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
          ) : classSections.length === 0 ? (
            <p className="mt-3 text-sm text-slate-500">No classes are set up yet. The classes and sections your sheet names are added when the principal provisions it.</p>
          ) : (
            <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {classSections.map((c) => (
                <div key={c.id} className={`rounded-xl border px-3 py-2 text-sm ${repeated.has(c.name) ? "border-amber-300 bg-amber-50" : "border-slate-200"}`}>
                  <span className="font-medium text-ink-900">{c.name}</span>
                  <span className="ml-2 text-slate-500">{c.sections.length ? c.sections.join(", ") : "no sections"}</span>
                  {repeated.has(c.name) && <p className="mt-0.5 text-xs text-amber-800">Two classes share this name (one per session, or a duplicate). A row goes to the one in its own session.</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </ModalShell>
  );
}

type Upload = { name: string; file: string; blob: File; headers: string[]; rows: string[][]; mapping: Record<string, string> };

/** A file's bytes as base64, to keep it with its batch. */
function toBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",", 2)[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

const ACTION_LABEL: Record<string, string> = {
  uploaded: "Uploaded", file_kept: "File kept", validated: "Validated", row_fixed: "Fixed a row", retried: "Retried rows",
  committed: "Provisioned", rolled_back: "Rolled back", file_downloaded: "Downloaded the file", renamed: "Renamed",
};

/** Who did what to the selected batch, newest first. */
function ActivityCard({ batch, items, loading }: { batch: MigrationBatch; items: MigrationActivity[]; loading: boolean }) {
  return (
    <Card>
      <h2 className="flex items-center gap-2 font-semibold text-ink-900"><History className="h-4 w-4 text-brand-600" /> Activity <span className="truncate text-sm font-normal text-slate-400">· {batch.source_system}</span></h2>
      {batch.uploaded_by_name && <p className="mt-1 text-xs text-slate-500">Uploaded by <span className="font-semibold text-ink-700">{batch.uploaded_by_name}</span> on {fmtOn(batch.started_at)}</p>}
      <ol className="mt-4 max-h-96 space-y-3 overflow-y-auto" data-testid="batch-activity">
        {loading ? <li className="flex items-center gap-2 text-xs text-slate-400"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…</li>
          : items.length === 0 ? <li className="text-xs text-slate-400">Nothing recorded for this batch yet.</li>
            : items.map((a) => (
              <li key={a.id} className="border-l-2 border-brand-100 pl-3 text-xs">
                <p className="font-semibold text-ink-800">{ACTION_LABEL[a.action] ?? a.action} <span className="font-normal text-slate-400">· {fmtOn(a.created_at)}</span></p>
                <p className="text-slate-600">{a.actor_name ?? "Someone"}{a.summary ? `: ${a.summary}` : ""}</p>
              </li>
            ))}
      </ol>
    </Card>
  );
}

function UploadModal({ upload, error, busy, requireAadhaar, onFile, onMap, onName, onClose, onSubmit }: {
  upload: Upload | null;
  error: string; busy: boolean; requireAadhaar: boolean;
  onFile: (f: File) => void; onMap: (header: string, key: string) => void; onName: (n: string) => void; onClose: () => void; onSubmit: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const mapped = upload ? Object.values(upload.mapping) : [];
  const missing = upload ? missingFields(mapped, requireAadhaar) : [];
  return (
    <ModalShell title={upload ? "Map Fields" : "Upload File"} subtitle={upload ? `${upload.file} · ${upload.rows.length} data rows — match each source column to a field` : "Choose a CSV export (use the template for the expected columns)"} onClose={onClose}>
      <div className="space-y-4 px-6 py-5">
        <div className="flex flex-wrap items-center gap-3">
          <input ref={fileRef} type="file" accept=".csv,text/csv" data-testid="import-file" onChange={(e) => { const f = e.target.files?.[0]; if (f) onFile(f); }} className="block text-sm text-slate-600 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-2 file:text-sm file:font-semibold file:text-brand-700" />
          {upload && <span className="text-xs text-slate-500">Step 1 done · {upload.headers.length} columns detected</span>}
        </div>
        {upload && (
          <>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Batch Name</label>
              <input value={upload.name} onChange={(e) => onName(e.target.value)} className={inp} placeholder="e.g. Student Master Import" />
            </div>
            <div className="overflow-hidden rounded-xl border border-slate-200">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-slate-100 bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-400"><th className="px-3 py-2 font-medium">Source Column</th><th className="px-3 py-2 font-medium">Sample</th><th className="px-3 py-2 font-medium">Target Field</th></tr></thead>
                <tbody>
                  {upload.headers.map((h, i) => (
                    <tr key={h + i} className="border-b border-slate-50 last:border-0">
                      <td className="px-3 py-2 font-medium text-ink-800">{h}</td>
                      <td className="px-3 py-2 text-xs text-slate-500">{upload.rows[0]?.[i] ?? ""}</td>
                      <td className="px-3 py-2">
                        <select value={upload.mapping[h] ?? ""} onChange={(e) => onMap(h, e.target.value)} data-map-source={h} className="w-full rounded-lg border border-slate-200 px-2 py-1.5 text-sm text-ink-800">
                          <option value="">— skip —</option>
                          {TARGET_FIELDS.map((f) => <option key={f.key} value={f.key}>{f.label}{isRequired(f, requireAadhaar) || f.oneOf ? " *" : ""}</option>)}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {missing.length > 0 && <p className="text-xs font-medium text-amber-600">Required: {missing.join(", ")}</p>}
          </>
        )}
        {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
      </div>
      <div className="sticky bottom-0 flex items-center justify-end gap-3 border-t border-slate-100 bg-white px-6 py-4">
        <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
        <button type="button" onClick={onSubmit} disabled={!upload || busy || missing.length > 0} data-testid="upload-submit" className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Upload &amp; Create Batch</button>
      </div>
    </ModalShell>
  );
}

const FIX_FIELDS = ["admission_no", "first_name", "last_name", "gender", "date_of_birth", "session", "class_name", "section_name", "roll_no",
  "phone", "father_name", "father_phone", "mother_name", "mother_phone", "guardian_name", "guardian_phone",
  "aadhaar", "father_aadhaar", "mother_aadhaar", "fee_plan", "hostel_required", "transport_required"] as const;

function FixRowModal({ row, busy, onClose, onSave }: { row: MigrationRow; busy: boolean; onClose: () => void; onSave: (raw: Record<string, string | null>) => void }) {
  const raw = row.raw as Record<string, string | null>;
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(FIX_FIELDS.map((k) => [k, raw[k] ?? ""])));
  return (
    <ModalShell title={`Fix row ${row.row_index + 1}`} subtitle={(row.validation_errors ?? []).join("; ") || "Correct the values, then Retry Failed Rows"} onClose={onClose}>
      <div className="grid grid-cols-2 gap-3 px-6 py-5">
        {FIX_FIELDS.map((k) => (
          <div key={k}>
            <label className="mb-1 block text-xs font-medium text-slate-500">{TARGET_FIELDS.find((f) => f.key === k)?.label ?? k}</label>
            <input value={values[k] ?? ""} name={k} onChange={(e) => setValues((v) => ({ ...v, [k]: e.target.value }))} className={inp} />
          </div>
        ))}
      </div>
      <div className="sticky bottom-0 flex items-center justify-end gap-3 border-t border-slate-100 bg-white px-6 py-4">
        <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
        <button type="button" onClick={() => onSave(Object.fromEntries(FIX_FIELDS.map((k) => [k, (values[k] ?? "").trim() || null])))} disabled={busy} data-testid="fix-save" className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Save Row</button>
      </div>
    </ModalShell>
  );
}
