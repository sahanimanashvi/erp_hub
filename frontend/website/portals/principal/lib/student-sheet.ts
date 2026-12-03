/**
 * One student record, two ways in (Principal BUG-005): Search Student's
 * Add Student form and Upload Student's Excel sheet.
 *
 * They were not linked. The form asked for some thirty things (blood group,
 * category, religion, Aadhaar, admission date and type, previous school,
 * address, state, city, pincode, father / mother / guardian ...) while the
 * sheet had seven columns, so a school admitting a class from Excel lost
 * everything the form would have kept, and had to open each student again to
 * type it in. The sheet's columns are now the form's fields, named as the form
 * names them and in the form's order; both keep the same choice lists, the
 * same rules, and write the same keys onto the student, and both give the
 * father, mother and guardian their guardian records.
 *
 * Session, class and section are picked on the page for the whole sheet, the
 * way the form picks them for one student.
 */

import { isEmailish, isIndianPhone, sanitizePhone, today } from "@principal/components/forms";
import { stateValue } from "@principal/lib/admission-options";

/** The form's choice lists, shared so the sheet accepts exactly what the form offers. */
export const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"];
export const CATEGORIES = ["General", "OBC", "SC", "ST", "EWS"];
export const RELIGIONS = ["Hindu", "Muslim", "Christian", "Sikh", "Buddhist", "Jain", "Other"];
export const ADMISSION_TYPES = ["New", "Transfer", "Re-admission"];
export const GENDERS = ["Male", "Female", "Other"];

/** What a row fills: the Add Student form's own field names. */
export type StudentSheetFields = {
  fullName: string; dob: string; gender: string; bloodGroup: string; category: string; nationality: string; religion: string; aadhaar: string;
  admissionNo: string; rollNo: string; admissionDate: string; admissionType: string; previousSchool: string;
  email: string; contact: string; address: string; state: string; city: string; pincode: string;
  fatherName: string; fatherContact: string; fatherOccupation: string; motherName: string; motherContact: string; guardianName: string; parentEmail: string;
  fatherAadhar: string; motherAadhar: string;
};

type Column = { key: keyof StudentSheetFields; header: string; example: string; required?: boolean; aliases?: string[] };

/** The sheet's columns: the form's fields, its labels, its order. */
export const STUDENT_SHEET_COLUMNS: Column[] = [
  // Student Details
  { key: "fullName", header: "Full Name", example: "Aarav Mehta", required: true, aliases: ["Name", "Student Name"] },
  { key: "dob", header: "Date of Birth", example: "2015-06-12", aliases: ["DOB"] },
  { key: "gender", header: "Gender", example: "Male" },
  { key: "bloodGroup", header: "Blood Group", example: "B+" },
  { key: "category", header: "Category", example: "General" },
  { key: "nationality", header: "Nationality", example: "Indian" },
  { key: "religion", header: "Religion", example: "Hindu" },
  { key: "aadhaar", header: "Aadhaar / ID No.", example: "", aliases: ["Aadhaar", "Aadhaar No", "ID No"] },
  // Academic Details
  { key: "admissionNo", header: "Admission No.", example: "", aliases: ["Admission No", "Admission Number"] },
  { key: "rollNo", header: "Roll No.", example: "", aliases: ["Roll No", "Roll Number"] },
  { key: "admissionDate", header: "Admission Date", example: "2026-04-01" },
  { key: "admissionType", header: "Admission Type", example: "New" },
  { key: "previousSchool", header: "Previous School", example: "" },
  // Contact & Address
  { key: "email", header: "Email", example: "aarav@email.com" },
  { key: "contact", header: "Contact No.", example: "9876543200", aliases: ["Phone", "Contact", "Mobile", "Contact No"] },
  { key: "address", header: "Residential Address", example: "12 MG Road, Shivaji Nagar", aliases: ["Address"] },
  { key: "state", header: "State", example: "Maharashtra" },
  { key: "city", header: "City", example: "Pune" },
  { key: "pincode", header: "Pincode", example: "411005", aliases: ["Pin Code", "PIN"] },
  // Parent / Guardian
  { key: "fatherName", header: "Father's Name", example: "Rajesh Mehta", aliases: ["Father Name"] },
  { key: "fatherContact", header: "Father's Contact", example: "9876543201", aliases: ["Father Contact", "Father's Phone"] },
  { key: "fatherOccupation", header: "Father's Occupation", example: "Engineer", aliases: ["Father Occupation"] },
  { key: "motherName", header: "Mother's Name", example: "Priya Mehta", aliases: ["Mother Name"] },
  { key: "motherContact", header: "Mother's Contact", example: "9876543202", aliases: ["Mother Contact", "Mother's Phone"] },
  { key: "guardianName", header: "Guardian (if different)", example: "", aliases: ["Guardian", "Guardian Name"] },
  { key: "parentEmail", header: "Parent Email", example: "mehta.family@email.com" },
  // Last, so a sheet filled in before these two columns still lines up. Not
  // required here even when the school requires Aadhaar at admission: imports
  // are not blocked, the numbers can be added to each student afterwards.
  { key: "fatherAadhar", header: "Father's Aadhaar", example: "", aliases: ["Father Aadhaar", "Father's Aadhar"] },
  { key: "motherAadhar", header: "Mother's Aadhaar", example: "", aliases: ["Mother Aadhaar", "Mother's Aadhar"] },
];

/** The first, older sheet: seven columns, which a school may still have saved. */
const LEGACY_ORDER: (keyof StudentSheetFields)[] = ["fullName", "contact", "email", "gender", "dob", "rollNo", "admissionNo"];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");

/** The sample file: the header row and one filled-in example. */
export function sampleSheet(): string[][] {
  return [STUDENT_SHEET_COLUMNS.map((c) => c.header), STUDENT_SHEET_COLUMNS.map((c) => c.example)];
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const serialToIso = (n: number) => new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86_400_000).toISOString().slice(0, 10);

/** YYYY-MM-DD, DD/MM/YYYY, DD-MM-YYYY, "12 Jun 2015" or an Excel serial -> YYYY-MM-DD; "" when blank; null when not a real date. */
export function sheetDate(raw: string): string | null {
  const s = raw.trim();
  if (!s) return "";
  let y = 0, m = 0, d = 0, mt: RegExpMatchArray | null;
  if ((mt = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/))) { y = +mt[1]!; m = +mt[2]!; d = +mt[3]!; }
  else if ((mt = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/))) { d = +mt[1]!; m = +mt[2]!; y = +mt[3]!; }
  else if ((mt = s.match(/^(\d{1,2})[ -]([A-Za-z]{3})[A-Za-z]*[ -,]+(\d{4})$/))) { d = +mt[1]!; m = MONTHS[mt[2]!.toLowerCase()] ?? 0; y = +mt[3]!; }
  else if (/^\d{4,6}$/.test(s)) return serialToIso(Number(s));
  else return null;
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1 || d > daysIn(y, m)) return null;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** A value from one of the form's lists, matched without regard to case; "" when blank, null when not on the list. */
function fromList(raw: string, list: string[]): string | null {
  const v = raw.trim();
  if (!v) return "";
  return list.find((o) => o.toLowerCase() === v.toLowerCase() || norm(o) === norm(v)) ?? null;
}

/** Short forms a sheet often carries for the form's Male / Female / Other. */
const GENDER_SHORT: Record<string, string> = { m: "Male", boy: "Male", f: "Female", girl: "Female", o: "Other", others: "Other" };

export type SheetRow = { rowNo: number; fields: StudentSheetFields };

/**
 * Read a sheet's rows (header row first) into the form's fields, checking each
 * row by the form's rules. A row with any problem is reported, never imported.
 */
export function readStudentSheet(rows: string[][]): { rows: SheetRow[]; problems: string[]; headerless: boolean } {
  const first = (rows[0] ?? []).map((x) => norm(x));
  // Column -> field, from the header row: the form's label or a known alias.
  const index = new Map<keyof StudentSheetFields, number>();
  for (const c of STUDENT_SHEET_COLUMNS) {
    const names = [c.header, ...(c.aliases ?? [])].map(norm);
    const at = first.findIndex((h) => h && names.includes(h));
    if (at >= 0) index.set(c.key, at);
  }
  const headerless = !index.has("fullName");
  if (headerless) LEGACY_ORDER.forEach((k, i) => index.set(k, i));
  const body = headerless ? rows : rows.slice(1);

  const problems: string[] = [];
  const out: SheetRow[] = [];
  const seenAdm = new Map<string, number>();
  body.forEach((r, i) => {
    const rowNo = i + (headerless ? 1 : 2);
    const cell = (k: keyof StudentSheetFields) => { const at = index.get(k); return at === undefined ? "" : (r[at] ?? "").trim(); };
    const f = Object.fromEntries(STUDENT_SHEET_COLUMNS.map((c) => [c.key, cell(c.key)])) as StudentSheetFields;
    const errs: string[] = [];

    if (!f.fullName) errs.push("Full Name is required");
    const dob = sheetDate(f.dob);
    if (dob === null) errs.push(`Date of Birth "${f.dob}" is not a valid date (use YYYY-MM-DD)`);
    else if (dob && dob > today()) errs.push(`Date of Birth ${dob} is in the future`);
    else f.dob = dob;
    const admDate = sheetDate(f.admissionDate);
    if (admDate === null) errs.push(`Admission Date "${f.admissionDate}" is not a valid date (use YYYY-MM-DD)`);
    else f.admissionDate = admDate;

    // Lists, as the form's dropdowns offer them; a blank takes the form's default.
    const gender = fromList(GENDER_SHORT[f.gender.trim().toLowerCase()] ?? f.gender, GENDERS);
    if (gender === null) errs.push(`Gender "${f.gender}" must be Male, Female or Other`);
    else f.gender = gender.toLowerCase();
    const lists: [keyof StudentSheetFields, string, string[], string][] = [
      ["bloodGroup", "Blood Group", BLOOD_GROUPS, ""],
      ["category", "Category", CATEGORIES, "General"],
      ["religion", "Religion", RELIGIONS, ""],
      ["admissionType", "Admission Type", ADMISSION_TYPES, "New"],
    ];
    for (const [k, label, list, fallback] of lists) {
      const v = fromList(f[k], list);
      if (v === null) errs.push(`${label} "${f[k]}" must be one of ${list.join(", ")}`);
      else f[k] = v || fallback;
    }
    f.nationality = f.nationality || "Indian";
    if (f.state) f.state = stateValue(f.state);

    // Numbers: a real 10-digit Indian mobile, as the form's phone boxes require.
    for (const [k, label] of [["contact", "Contact No."], ["fatherContact", "Father's Contact"], ["motherContact", "Mother's Contact"]] as const) {
      if (!f[k]) continue;
      const clean = sanitizePhone(f[k]);
      if (!isIndianPhone(clean)) errs.push(`${label} "${f[k]}" is not a valid 10-digit mobile number`);
      else f[k] = clean;
    }
    for (const [k, label] of [["email", "Email"], ["parentEmail", "Parent Email"]] as const) {
      if (f[k] && !isEmailish(f[k])) errs.push(`${label} "${f[k]}" is not an e-mail address`);
    }

    if (f.admissionNo) {
      const prev = seenAdm.get(f.admissionNo.toLowerCase());
      if (prev) errs.push(`Admission No. "${f.admissionNo}" is repeated (also on row ${prev})`);
      else seenAdm.set(f.admissionNo.toLowerCase(), rowNo);
    }
    if (errs.length) problems.push(`Row ${rowNo}: ${errs.join("; ")}.`);
    else out.push({ rowNo, fields: f });
  });
  return { rows: out, problems, headerless };
}

/**
 * The student record a row becomes: the same columns and profile keys the
 * Add Student form writes (students/page.tsx toStudentPayload), so a student
 * admitted from the sheet reads exactly like one admitted by hand.
 */
export function sheetRowToStudent(
  f: StudentSheetFields,
  at: { sectionId: string | null; yearId: string | null; session: string; className: string; feePlan: string },
): Record<string, unknown> {
  const [first, ...rest] = f.fullName.trim().split(/\s+/);
  const parent = f.fatherName || f.guardianName || f.motherName || "";
  const contact = f.contact || f.fatherContact || f.motherContact || "";
  return {
    // Blank: the server issues the next number in the school's series.
    admission_no: f.admissionNo || null,
    first_name: first || f.fullName.trim(),
    last_name: rest.join(" ") || null,
    gender: f.gender || null,
    date_of_birth: f.dob || null,
    roll_no: f.rollNo || null,
    section_id: at.sectionId,
    academic_year_id: at.yearId,
    status: "active",
    profile: {
      bloodGroup: f.bloodGroup, category: f.category, nationality: f.nationality, religion: f.religion, aadhaar: f.aadhaar,
      admissionType: f.admissionType, admissionDate: f.admissionDate, previousSchool: f.previousSchool,
      email: f.email, contact, phone: contact, address: f.address, city: f.city, state: f.state, pincode: f.pincode,
      parent, fatherName: f.fatherName, fatherOccupation: f.fatherOccupation, fatherContact: f.fatherContact,
      motherName: f.motherName, motherContact: f.motherContact, guardianName: f.guardianName, parentEmail: f.parentEmail,
      fatherAadhar: f.fatherAadhar, motherAadhar: f.motherAadhar,
      session: at.session, fee_plan: at.feePlan, feePlan: at.feePlan, class: at.className, className: at.className, uploaded: true,
    },
  };
}
