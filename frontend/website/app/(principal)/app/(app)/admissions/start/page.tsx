"use client";

import { useEffect, useRef, useState } from "react";
import Link from "@principal/link";
import { useRouter } from "@principal/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError } from "@skolar/api";
import {
  CustomFieldInputs,
  customFieldErrors,
  initialCustomValues,
  type CustomFieldValues,
} from "@skolar/ui";
import {
  ArrowLeft,
  Bus,
  ListChecks,
  Building2,
  ChevronDown,
  FileText,
  GraduationCap,
  Loader2,
  Plus,
  Save,
  Trash2,
  Upload,
  User,
  UserRound,
  Users,
} from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { PhoneInput, isIndianPhone, isEmailish, today, LoginCredentialsModal } from "@principal/components/forms";
import { useSessionNames, useSessionLabel } from "@principal/lib/academics";
import { STUDENT_CATEGORIES } from "@principal/lib/admissions";
import { useFeePlanNames } from "@principal/lib/fees";
import { raiseAdmissionFee } from "@principal/lib/admission-fee";
import { parentsFrom, syncGuardians } from "@principal/lib/guardians";
import { useUnsavedChanges } from "@principal/lib/unsaved-changes";
import { useAuth } from "@principal/lib/auth";
import { fileToDataUrl } from "@principal/components/PhotoPicker";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { SearchSelect } from "@principal/components/SearchSelect";
import { COURSE_OPTIONS, STATE_OPTIONS, cityForState, cityOptions, stateValue } from "@principal/lib/admission-options";
import { PinNote, usePincodeCheck } from "@principal/lib/pincode-check";
import { compareClasses } from "@principal/lib/class-order";
import { aadhaarErrors, aadhaarErrorsFrom, useRequireAadhaar, type AadhaarErrors, type AadhaarField } from "@principal/lib/aadhaar";

// One look for every box on this form — typed fields, dropdowns, the phone box
// and the searchable pickers alike (BUG-006). The white fill is explicit: left
// to the browser, a <select> is painted its own grey (Firefox, Safari) while an
// input shows the card through it, and an autofilled input turns blue.
const inp =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 autofill:shadow-[inset_0_0_0_1000px_#fff]";

const BLOOD = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"];
const GENDERS = ["Male", "Female", "Other"];
// The same list as the enquiry form, so a converted enquiry's answer is one of these.
const RELIGIONS = ["Hindu", "Muslim", "Christian", "Sikh", "Buddhist", "Jain", "Other"];
const CATEGORIES = STUDENT_CATEGORIES;
// Shown on the Upload Document card so parents know exactly what to bring.
const REQUIRED_DOCS = [
  "Birth Certificate",
  "Transfer Certificate (if applicable)",
  "Aadhaar Card copy",
  "Previous Marksheet / Report Card",
  "Passport-size Photograph",
  "Address Proof",
];
const QUALIFICATIONS = [
  "Below 10th", "10th Pass", "12th Pass", "Diploma", "Graduate", "Post Graduate", "Doctorate", "Other",
];

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

type AcademicRow = { course: string; passingYear: string; marks: string; institution: string };
type DocItem = { name: string; type: string; url: string };

const EMPTY = {
  photoUrl: "",
  // Basic information
  name: "", dob: "", phone: "", email: "", gender: "", bloodGroup: "",
  smartCard: "", aadhar: "", religion: "", category: "General",
  height: "", weight: "", pen: "", apaar: "", fatherAadhar: "", motherAadhar: "",
  enabled: true, remarks: "",
  // Admission information
  session: "", feePlan: "REGULAR", className: "", classId: "", sectionId: "", admissionNo: "",
  joiningDate: "", regNo: "", rollNo: "",
  // Hostel information
  hostelRequired: "No", hostelName: "", hostelRoom: "",
  // Transport information
  transportRequired: "No", transportRoute: "", busNo: "",
  // Parent & communication
  fatherName: "", motherName: "", fatherOccupation: "", motherOccupation: "",
  fatherQualification: "", motherQualification: "", guardianName: "", guardianPhone: "",
  guardianEmail: "", state: "", city: "", pincode: "", currentAddress: "", permanentAddress: "",
};
type FormState = typeof EMPTY;

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return (
    <label className="mb-1.5 block text-sm font-semibold text-slate-700">
      {children}{req && <span className="text-red-500"> *</span>}
    </label>
  );
}

/** Which Aadhaar box a form key is, for clearing its message as it is typed in. */
const AADHAAR_BOX: Record<string, AadhaarField> = { aadhar: "studentAadhaar", fatherAadhar: "fatherAadhar", motherAadhar: "motherAadhar" };

/**
 * An Aadhaar box: a red * while the school requires Aadhaar at admission, and
 * its message underneath, the way the school's own fields show theirs.
 */
function AadhaarBox({ label, id, required, value, onChange, error }: {
  label: string; id: string; required: boolean; value: string; onChange: (v: string) => void; error?: string;
}) {
  return (
    <div>
      <Lbl req={required}>{label}</Lbl>
      <input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="XXXX XXXX XXXX"
        inputMode="numeric"
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        className={error ? `${inp} border-red-300 focus:border-red-400 focus:ring-red-100` : inp}
      />
      {error && <p className="mt-1 text-xs font-semibold text-red-600" role="alert">{error}</p>}
    </div>
  );
}

function Sel({ value, onChange, options, labelOf, placeholder }: {
  value: string; onChange: (v: string) => void; options: string[]; labelOf?: (v: string) => string; placeholder: string;
}) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{labelOf ? labelOf(o) : o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

function Card({ title, icon, action, back, children }: {
  title: string; icon: React.ReactNode; action?: React.ReactNode; back?: React.ReactNode; children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          {back}
          <h2 className="flex items-center gap-2 text-base font-bold text-ink-900">{icon}{title}</h2>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function RadioRow({ label, req, options, value, onChange }: {
  label: string; req?: boolean; options: string[]; value: string; onChange: (v: string) => void;
}) {
  return (
    <div>
      <Lbl req={req}>{label}</Lbl>
      <div className="flex flex-wrap gap-5 pt-1.5">
        {options.map((o) => (
          <label key={o} className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
            <input
              type="radio"
              checked={value === o}
              onChange={() => onChange(o)}
              className="h-4 w-4 border-slate-300 text-brand-600 focus:ring-brand-200"
            />
            {o}
          </label>
        ))}
      </div>
    </div>
  );
}

/** Generated registration number, e.g. REG-2026-40318. */
function genRegNo(): string {
  return `REG-${new Date().getFullYear()}-${Math.floor(10000 + Math.random() * 90000)}`;
}

/** Admission Settings: the admission fee raiseAdmissionFee bills. */
type AdmissionSeries = Record<string, unknown>;

export default function AddStudentPage() {
  const SESSIONS = useSessionNames();
  const sessionLabelOf = useSessionLabel();
  const FEE_PLANS = useFeePlanNames(); // plans from Setup → Fee Structure + defaults
  const router = useRouter();
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  // The student's login is the principal's to create (tenancy checks the role);
  // an employee admitting through an office module saves the admission only.
  const { activeSchool } = useAuth();
  const isHead = activeSchool?.role === "principal" || activeSchool?.role === "superadmin";
  const [f, setF] = useState<FormState>({ ...EMPTY });
  const [photoErr, setPhotoErr] = useState("");
  // The picker filters to images, but "All files" or a drop still hands it a
  // pdf, which fileToDataUrl cannot decode: say so, as PhotoPicker does,
  // rather than drop the file without a word.
  async function pickPhoto(file?: File) {
    if (!file) return;
    setPhotoErr("");
    if (!file.type.startsWith("image/")) {
      setPhotoErr("That file is not an image.");
      return;
    }
    try {
      set("photoUrl", await fileToDataUrl(file));
    } catch (e) {
      setPhotoErr(e instanceof Error ? e.message : "Could not read that image.");
    }
  }

  // Cancel, Back and a sidebar click used to throw away forty-odd fields, a
  // photograph and a document checklist without a word. This asks first, and
  // only when there is work to lose: the form arrives pre-filled when an
  // enquiry is being converted, and warning about work the user did not do is
  // the prompt people learn to dismiss without reading.
  const baseline = useRef<FormState>({ ...EMPTY });
  const saved = useRef(false);
  useUnsavedChanges(!saved.current && JSON.stringify(f) !== JSON.stringify(baseline.current));
  const [rows, setRows] = useState<AcademicRow[]>([]);
  const [docs, setDocs] = useState<DocItem[]>([]);
  const [err, setErr] = useState("");
  // The school's own student fields (master spec §5). Defined in Settings →
  // Custom Fields, rendered here, validated by the API, stored under
  // profile.custom — so a field a school added is actually collected.
  const customQ = useQuery({
    queryKey: ["custom-fields", "student"],
    queryFn: () => api.customFields("student"),
  });
  const [custom, setCustom] = useState<CustomFieldValues>({});
  // Field-level messages from the API, attached to their own inputs (§45).
  const [customErrors, setCustomErrors] = useState<Record<string, string>>({});
  const [creds, setCreds] = useState<{ email: string; password: string | null; emailed: boolean } | null>(null);
  // "Require Aadhaar at admission" (Admission Settings, on unless the school
  // turned it off): the student's, father's and mother's numbers are required,
  // each refused beside its own box. The API refuses them too.
  const requireAadhaar = useRequireAadhaar();
  const [aadhaarErr, setAadhaarErr] = useState<AadhaarErrors>({});

  // Admission Settings, for the admission fee. The admission NUMBER is issued by
  // the server from the school's series when the field is left blank; this only
  // shows which one is next.
  const seriesQ = useQuery({ queryKey: ["setting", "admission_settings"], queryFn: () => api.getSetting("admission_settings") });
  const series = (seriesQ.data?.value ?? {}) as AdmissionSeries;
  const nextNoQ = useQuery({ queryKey: ["next-admission-no"], queryFn: () => api.nextAdmissionNo() });

  // Converting an enquiry: /admissions/start?enquiry=<id> pre-fills the form from it
  // and, once the student is admitted, marks that enquiry converted (enrolled).
  const [enquiryId, setEnquiryId] = useState<string>("");
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("enquiry");
    if (id) setEnquiryId(id);
  }, []);
  const enquiryQ = useQuery({ queryKey: ["admission", enquiryId], queryFn: () => api.admission(enquiryId), enabled: !!enquiryId });

  // Real academic structure — so the admitted student gets a section_id and shows up
  // in attendance, class rosters, section homework/exams and fees. Without a section
  // the record saves but is invisible to every class-scoped module.
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  // The session the child joins: the one picked, else the school's current one.
  // Classes are per session, so the class list (and the enrollment the server
  // opens) follow it — "Class 5" by name alone could be last year's.
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const years = yearsQ.data?.items ?? [];
  const session = f.session || years.find((y) => y.is_current)?.name || "";
  const yearIdOf = (name: string) => years.find((y) => y.name === name)?.id ?? null;
  const yearId = yearIdOf(session);
  const inSession = (c: { academic_year_id?: string | null }, yid: string | null) => !yid || !c.academic_year_id || c.academic_year_id === yid;
  // The chosen class's sections, asked of the server for that class rather
  // than fetched school-wide and filtered here. Filtering a list we did not
  // fetch for this purpose is the fragile part: when it arrives short the
  // field just goes quiet — "No sections — create one" over a class that has
  // two — and because Section is required, the form cannot be saved and says
  // nothing about why.
  const sectionsQ = useQuery({
    queryKey: ["sections", f.classId],
    queryFn: () => api.sections(f.classId),
    enabled: Boolean(f.classId),
  });
  const classes = (classesQ.data?.items ?? []).filter((c) => inSession(c, yearId)).sort(compareClasses);
  const sectionsForClass = f.classId ? sectionsQ.data?.items ?? [] : [];

  // Pre-fill from the enquiry once it (and the class list, for the class id) has loaded.
  const prefilled = useRef(false);
  useEffect(() => {
    const e = enquiryQ.data;
    if (!e || prefilled.current || classesQ.isLoading || yearsQ.isLoading) return;
    prefilled.current = true;
    // The class of that name in the session the enquiry is for.
    const enquiryYear = yearIdOf(e.academic_year || session);
    const cls = (classesQ.data?.items ?? []).find((c) => c.name === e.class_applied && inSession(c, enquiryYear));
    const remarks = (e.notes ?? "").split("\n")[0] ?? "";
    setF((p) => ({
      ...p,
      name: e.applicant_name ?? p.name,
      phone: e.phone ?? p.phone,
      email: e.email ?? p.email,
      fatherName: e.parent_name ?? p.fatherName,
      session: e.academic_year || p.session,
      className: cls?.name ?? e.class_applied ?? p.className,
      classId: cls?.id ?? p.classId,
      remarks: remarks || p.remarks,
    }));
  }, [enquiryQ.data, classes, classesQ.isLoading, yearsQ.isLoading]);

  // Whatever the pre-fill put there is where this form started.
  useEffect(() => {
    if (prefilled.current) baseline.current = { ...f };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefilled.current]);

  const set = <K extends keyof FormState>(k: K, val: FormState[K]) => {
    setF((p) => ({ ...p, [k]: val }));
    setErr("");
    const box = AADHAAR_BOX[k as string];
    if (box) setAadhaarErr((p) => (p[box] ? { ...p, [box]: undefined } : p));
  };

  // Prefill Registration No after mount (avoids a random-value hydration mismatch).
  useEffect(() => {
    setF((p) => (p.regNo ? p : { ...p, regNo: genRegNo() }));
  }, []);

  // Academic repeater rows.
  const addRow = () => setRows((r) => [...r, { course: "", passingYear: "", marks: "", institution: "" }]);
  const setRow = (i: number, k: keyof AcademicRow, v: string) =>
    setRows((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const delRow = (i: number) => setRows((r) => r.filter((_, j) => j !== i));

  // Documents (pdf/doc/jpeg, max 1MB each). Read the file into a self-contained
  // data URL so the actual file is stored on the student record — not just its name.
  const onFiles = (files: FileList | null) => {
    if (!files) return;
    Array.from(files).forEach((file) => {
      if (file.size > 1024 * 1024) { notify(`Skipped ${file.name} — over 1MB`); return; }
      const reader = new FileReader();
      reader.onload = () => setDocs((d) => [...d, { name: file.name, type: file.type, url: String(reader.result) }]);
      reader.readAsDataURL(file);
    });
  };

  const save = useMutation({
    mutationFn: async (body: Record<string, unknown>) => {
      const email = f.email.trim();
      const emailValid = isEmailish(email);
      // If the student has an email, provision a Student login and email the
      // generated credentials to them (one credential per email → 409 if it exists).
      let login: { user_id: string; emailed: boolean; temp_password: string | null } | null = null;
      if (emailValid && isHead) {
        login = await api.provisionMemberLogin({ email, full_name: f.name.trim(), role: "student" });
      }
      // Link the student record to the login user so the student portal can resolve
      // their own data (timetable, results, fees…) via the self-service endpoints.
      const finalBody = login
        // Not the password: it was kept in clear text here and read back by
        // Login details. It is shown once, in the credentials dialog below.
        ? { ...body, user_id: login.user_id, profile: { ...(body.profile as Record<string, unknown>), loginEmail: email, username: email } }
        : body;
      const created = await api.createStudent(finalBody);
      // Father / mother / guardian as GUARDIAN RECORDS, not only as keys inside
      // students.profile. Parents reads the relational store, so a name typed
      // here was invisible there — the child's profile said "No guardians
      // linked" over a form that named all three, and none of them could be
      // given a parent login.
      await syncGuardians(created.id, parentsFrom(f));
      // The admission fee the school configured. Admitting used to leave "No
      // invoices" on the student's Fees tab while Admission Settings said
      // ₹1000, so the money the school expects to collect existed only as a
      // number on a settings screen.
      const billed = await raiseAdmissionFee({
        settings: series,
        className: f.className,
        studentId: created.id,
        studentName: f.name.trim(),
        recipientUserId: login?.user_id,
        enquiryId: enquiryId || undefined,
      });
      qc.invalidateQueries({ queryKey: ["next-admission-no"] });
      if (enquiryId) {
        // Converting an enquiry: link it to the new student and mark it converted.
        await api.updateAdmission(enquiryId, { enrolled_student_id: created.id, stage: "enrolled", ...(billed ? { fee_status: "admission_invoiced" } : {}), notes: `${enquiryQ.data?.notes ?? ""}\nConverted to admission ${created.admission_no}`.trim() });
        qc.invalidateQueries({ queryKey: ["admissions"] });
        return login;
      }
      // Mirror this direct admission into the pipeline as an "enrolled" record, so the
      // Admissions Pipeline shows direct admissions alongside enquiry-based ones.
      try {
        await api.createAdmission({
          applicant_name: f.name.trim(),
          academic_year: session || undefined,
          class_applied: f.className || undefined,
          parent_name: (f.fatherName || f.guardianName || f.motherName || "").trim() || undefined,
          phone: f.phone || undefined,
          email: emailValid ? email : undefined,
          source: "walk_in",
          stage: "enrolled",
          // Named and priced, like a converted enquiry: the mirror row used to
          // say "Enrolled" with nothing to open, and "Not Started" over the fee
          // that had just been raised.
          enrolled_student_id: created.id,
          ...(billed ? { fee_status: "admission_invoiced" } : {}),
          notes: "Direct admission (New Admission form)",
        });
      } catch {
        /* pipeline logging is best-effort — never fail the admission over it */
      }
      return login;
    },
    onSuccess: (login) => {
      // Saved: what is on screen is now a record, so leaving is not a loss and
      // must not be interrupted by a prompt.
      saved.current = true;
      // Refresh the Students roster + Search (and admissions) so the new student
      // shows immediately, despite the global 60s query staleTime.
      qc.invalidateQueries({ queryKey: ["students"] });
      qc.invalidateQueries({ queryKey: ["admissions"] });
      if (login) {
        // Show the generated User ID + password so the principal can hand them over.
        setCreds({ email: f.email.trim(), password: login.temp_password, emailed: login.emailed });
      } else {
        notify(!isHead && isEmailish(f.email.trim()) ? "Student admitted. Only the principal can create their login." : "Student admitted ✓");
        setTimeout(() => router.push("/students"), 650);
      }
    },
    onError: (e) => {
      // A rejected custom field is shown on the field, not as one line at the top:
      // "Aadhaar number must be 12 digits" belongs beside the box it is about.
      const fields = customFieldErrors(e);
      setCustomErrors(fields);
      setAadhaarErr(aadhaarErrorsFrom(e));
      setErr(Object.keys(fields).length ? "Check the highlighted fields below." : errMsg(e));
    },
  });

  // Defaults a school set on its own fields, applied once the definitions load.
  const customReady = useRef(false);
  useEffect(() => {
    if (customReady.current || !customQ.data) return;
    customReady.current = true;
    setCustom(initialCustomValues(customQ.data));
  }, [customQ.data]);

  function buildPayload(): Record<string, unknown> {
    const parts = f.name.trim().split(/\s+/);
    const first = parts[0] ?? f.name.trim();
    const last = parts.slice(1).join(" ") || null;
    // Blank = the server issues the next number in the school's series (with a
    // lock, so two admissions at once can't share one). A typed number is kept.
    const admissionNo = f.admissionNo.trim() || null;
    const parent = f.fatherName.trim() || f.guardianName.trim() || f.motherName.trim() || "";
    return {
      admission_no: admissionNo,
      first_name: first,
      last_name: last,
      gender: f.gender ? f.gender.toLowerCase() : null,
      date_of_birth: f.dob || null,
      roll_no: f.rollNo.trim() || null,
      section_id: f.sectionId || null,
      academic_year_id: yearId,
      status: "active",
      profile: {
        photoUrl: f.photoUrl || null,
        // Basic
        dob: f.dob ?? "", phone: f.phone ?? "", contact: f.phone ?? "", email: f.email ?? "",
        gender: f.gender ?? "", bloodGroup: f.bloodGroup ?? "", smartCard: f.smartCard ?? "",
        aadhar: f.aadhar ?? "", religion: f.religion ?? "", category: f.category ?? "",
        height: f.height ?? "", weight: f.weight ?? "", pen: f.pen ?? "", apaar: f.apaar ?? "",
        fatherAadhar: f.fatherAadhar ?? "", motherAadhar: f.motherAadhar ?? "",
        enabled: f.enabled, remarks: f.remarks ?? "",
        // Academic
        academic: rows,
        // Admission
        session, feePlan: f.feePlan ?? "", className: f.className ?? "",
        admissionNo, joiningDate: f.joiningDate ?? "", regNo: f.regNo ?? "", rollNo: f.rollNo ?? "",
        // Hostel
        hostelRequired: f.hostelRequired ?? "", hostelName: f.hostelName ?? "", hostelRoom: f.hostelRoom ?? "",
        // Transport
        transportRequired: f.transportRequired ?? "", transportRoute: f.transportRoute ?? "", busNo: f.busNo ?? "",
        // Parent & communication
        fatherName: f.fatherName ?? "", motherName: f.motherName ?? "",
        fatherOccupation: f.fatherOccupation ?? "", motherOccupation: f.motherOccupation ?? "",
        fatherQualification: f.fatherQualification ?? "", motherQualification: f.motherQualification ?? "",
        guardianName: f.guardianName ?? "", guardianPhone: f.guardianPhone ?? "", guardianEmail: f.guardianEmail ?? "",
        parent, state: f.state ?? "", city: f.city ?? "", pincode: f.pincode ?? "",
        currentAddress: f.currentAddress ?? "", permanentAddress: f.permanentAddress ?? "",
        address: f.currentAddress ?? "",
        // Documents — full files (name + type + data URL) so the principal can view them.
        documents: docs,
        // The school's own fields. Under "custom" because that is the key the API
        // validates and stores them under, kept apart from this form's own keys so
        // a school cannot define a field that silently overwrites one of them.
        custom,
      },
    };
  }

  const pinCheck = usePincodeCheck(f.pincode, f.state, f.city);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) return setErr("Student's name is required.");
    if (!isIndianPhone(f.phone)) return setErr("Enter a valid 10-digit Indian mobile number.");
    // The address is what creates the student's login. An invalid one was
    // stored and the login step then silently skipped itself, so the student
    // was admitted with no way to sign in and nobody was told.
    if (f.email.trim() && !isEmailish(f.email))
      return setErr("Enter a valid email — it is what creates the student's login.");
    if (f.guardianPhone.trim() && !isIndianPhone(f.guardianPhone)) return setErr("Guardian phone must be a valid 10-digit Indian mobile.");
    if (f.dob && f.dob > today()) return setErr("Date of birth cannot be in the future.");
    if (!f.fatherName.trim()) return setErr("Father's name is required.");
    if (pinCheck.blocks) return setErr(pinCheck.text);
    if (!f.classId) return setErr("Class is required.");
    if (sectionsQ.isLoading) return setErr("Still loading this class's sections — one moment.");
    if (sectionsForClass.length && !f.sectionId)
      return setErr("Section is required — pick the section this student joins.");
    if (requireAadhaar) {
      const bad = aadhaarErrors({ studentAadhaar: f.aadhar, fatherAadhar: f.fatherAadhar, motherAadhar: f.motherAadhar });
      setAadhaarErr(bad);
      const first = (Object.keys(bad) as AadhaarField[])[0];
      if (first) {
        document.getElementById(`aadhaar-${first}`)?.focus();
        return setErr("Check the highlighted fields above: this school requires Aadhaar numbers at admission.");
      }
    }
    save.mutate(buildPayload());
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"New Admission"}</PageTitle>

      {enquiryId && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-brand-100 bg-brand-50/60 px-5 py-3 text-sm text-ink-700" data-testid="enquiry-banner">
          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
          <p>
            {enquiryQ.isLoading ? "Loading enquiry…" : enquiryQ.data
              ? <>Converting enquiry <span className="font-semibold">{enquiryQ.data.application_no}</span> ({enquiryQ.data.applicant_name}) — the form is pre-filled from it; submitting admits the student and marks the enquiry converted.</>
              : "Enquiry not found — filling the form manually."}
          </p>
        </div>
      )}

      <form onSubmit={submit} className="space-y-5">
        {/* 1. Basic Information */}
        <Card
          title="Basic Information"
          icon={<UserRound className="h-4 w-4 text-brand-600" />}
          back={
            <Link href="/admissions" aria-label="Back to admissions" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-ink-800">
              <ArrowLeft className="h-4 w-4" />
            </Link>
          }
        >
          <div className="grid gap-5 lg:grid-cols-[220px_1fr]">
            {/* Photo */}
            <div>
              <div className="grid aspect-square w-full max-w-[220px] place-items-center overflow-hidden rounded-2xl border border-slate-200 bg-slate-50 text-slate-300">
                {f.photoUrl ? <img src={f.photoUrl} alt="" className="h-full w-full object-cover" /> : <User className="h-20 w-20" />}
              </div>
              <label className="mt-3 flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-slate-200 py-2 text-sm font-semibold text-ink-700 transition hover:bg-slate-50">
                <Upload className="h-4 w-4" /> Photo
                <input type="file" accept="image/*" hidden onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              {photoErr && <p className="mt-2 text-xs text-rose-600">{photoErr}</p>}
            </div>
            {/* Fields */}
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div><Lbl req>Name</Lbl><input value={f.name} onChange={(e) => set("name", e.target.value)} placeholder="Enter Name" className={inp} /></div>
              <div><Lbl>Date of Birth</Lbl><input type="date" max={today()} value={f.dob} onChange={(e) => set("dob", e.target.value)} className={inp} /></div>
              <div><Lbl req>Phone</Lbl><PhoneInput value={f.phone} onChange={(x) => set("phone", x)} /></div>
              <div><Lbl>Email</Lbl><input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} placeholder="Enter Email" className={inp} /></div>
              <div><Lbl>Gender</Lbl><Sel value={f.gender} onChange={(x) => set("gender", x)} options={GENDERS} placeholder="Select…" /></div>
              <div><Lbl>Blood Group</Lbl><Sel value={f.bloodGroup} onChange={(x) => set("bloodGroup", x)} options={BLOOD} placeholder="Select…" /></div>
              <div><Lbl>Smart Card Number</Lbl><input value={f.smartCard} onChange={(e) => set("smartCard", e.target.value)} placeholder="Enter Smart Card Number" className={inp} /></div>
              <AadhaarBox label="Aadhar Number" id="aadhaar-studentAadhaar" required={requireAadhaar} value={f.aadhar} onChange={(x) => set("aadhar", x)} error={aadhaarErr.studentAadhaar} />
              <div><Lbl>Religion</Lbl><Sel value={f.religion} onChange={(x) => set("religion", x)} options={RELIGIONS} placeholder="Select…" /></div>
              <div><Lbl>Student Category</Lbl><Sel value={f.category} onChange={(x) => set("category", x)} options={CATEGORIES} placeholder="Select…" /></div>
              <div><Lbl>Height (In Feet)</Lbl><input value={f.height} onChange={(e) => set("height", e.target.value)} placeholder="e.g. 5.4" className={inp} /></div>
              <div><Lbl>Weight (In Kg)</Lbl><input value={f.weight} onChange={(e) => set("weight", e.target.value)} placeholder="e.g. 45" className={inp} /></div>
              <div><Lbl>Student P.E.N</Lbl><input value={f.pen} onChange={(e) => set("pen", e.target.value)} placeholder="Enter P.E.N" className={inp} /></div>
              <div><Lbl>Student APAAR No</Lbl><input value={f.apaar} onChange={(e) => set("apaar", e.target.value)} placeholder="Enter APAAR No" className={inp} /></div>
              <AadhaarBox label="Father's Aadhar Number" id="aadhaar-fatherAadhar" required={requireAadhaar} value={f.fatherAadhar} onChange={(x) => set("fatherAadhar", x)} error={aadhaarErr.fatherAadhar} />
              <AadhaarBox label="Mother's Aadhar Number" id="aadhaar-motherAadhar" required={requireAadhaar} value={f.motherAadhar} onChange={(x) => set("motherAadhar", x)} error={aadhaarErr.motherAadhar} />
              <div className="flex items-end">
                <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-700">
                  <input type="checkbox" checked={f.enabled} onChange={(e) => set("enabled", e.target.checked)} className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-200" />
                  Enabled
                </label>
              </div>
              <div className="sm:col-span-2 lg:col-span-3"><Lbl>Remarks</Lbl><textarea value={f.remarks} onChange={(e) => set("remarks", e.target.value)} rows={2} placeholder="Any additional notes" className={inp} /></div>
            </div>
          </div>
        </Card>

        {/* 2. Academic Information */}
        <Card
          title="Academic Information"
          icon={<GraduationCap className="h-4 w-4 text-brand-600" />}
          action={
            <button type="button" onClick={addRow} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">
              <Plus className="h-4 w-4" /> Add Row
            </button>
          }
        >
          <div className="space-y-3">
            {rows.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 px-4 py-6 text-center text-sm text-slate-400">No academic records added. Use “Add Row” to add previous qualifications.</p>
            ) : rows.map((x, i) => (
              <div key={i} className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1fr_1fr_auto]">
                <div>
                  <Lbl>Course / Class Name</Lbl>
                  {/* A class or course already passed: Nursery to Class 12, or a
                      college course; anything else through "Other / Custom" (BUG-008). */}
                  <SearchSelect
                    value={x.course}
                    onChange={(v) => setRow(i, "course", v)}
                    options={COURSE_OPTIONS}
                    placeholder="Select class / course"
                    searchPlaceholder="Search class or course…"
                    emptyText="No match — type it to use your own"
                    allowCustom
                  />
                </div>
                <div><Lbl>Passing Year</Lbl><input value={x.passingYear} onChange={(e) => setRow(i, "passingYear", e.target.value)} placeholder="e.g. 2024" className={inp} /></div>
                <div><Lbl>Total Marks / Grade</Lbl><input value={x.marks} onChange={(e) => setRow(i, "marks", e.target.value)} placeholder="e.g. 88% / A" className={inp} /></div>
                <div><Lbl>College / School Name</Lbl><input value={x.institution} onChange={(e) => setRow(i, "institution", e.target.value)} placeholder="Enter Name" className={inp} /></div>
                <button type="button" onClick={() => delRow(i)} className="grid h-11 w-11 place-items-center rounded-xl border border-slate-200 text-slate-400 transition hover:border-red-300 hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
              </div>
            ))}
          </div>
        </Card>

        {/* 3. Admission Information */}
        <Card title="Admission Information" icon={<FileText className="h-4 w-4 text-brand-600" />}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div><Lbl req>Session</Lbl><Sel value={session} onChange={(x) => setF((p) => ({ ...p, session: x, classId: "", className: "", sectionId: "" }))} options={SESSIONS} labelOf={sessionLabelOf} placeholder="Select Session" /></div>
            <div><Lbl req>Fee Plan</Lbl><Sel value={f.feePlan} onChange={(x) => set("feePlan", x)} options={FEE_PLANS} placeholder="Select Fee Plan" /></div>
            <div>
              <Lbl req>Class</Lbl>
              <div className="relative">
                <select
                  value={f.classId}
                  onChange={(e) => {
                    const cid = e.target.value;
                    const cname = classes.find((c) => c.id === cid)?.name ?? "";
                    setF((p) => ({ ...p, classId: cid, className: cname, sectionId: "" }));
                    setErr("");
                  }}
                  className={`${inp} appearance-none pr-9 ${f.classId ? "" : "text-slate-400"}`}
                >
                  <option value="">{classesQ.isLoading ? "Loading…" : "Select Class"}</option>
                  {classes.map((c) => <option key={c.id} value={c.id} className="text-ink-800">{c.name}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              </div>
            </div>
            <div>
              <Lbl req>Section</Lbl>
              <div className="relative">
                <select
                  value={f.sectionId}
                  disabled={!f.classId}
                  onChange={(e) => set("sectionId", e.target.value)}
                  className={`${inp} appearance-none pr-9 ${f.sectionId ? "" : "text-slate-400"} disabled:cursor-not-allowed disabled:bg-slate-50`}
                >
                  <option value="">
                    {!f.classId ? "Select class first" : sectionsForClass.length ? "Select Section" : "No sections — create one"}
                  </option>
                  {sectionsForClass.map((s) => <option key={s.id} value={s.id} className="text-ink-800">{s.name}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              </div>
            </div>
            <div><Lbl>Admission No</Lbl><input value={f.admissionNo} onChange={(e) => set("admissionNo", e.target.value)} placeholder={nextNoQ.data?.admission_no ? `Next in series: ${nextNoQ.data.admission_no}` : "Issued automatically if blank"} className={inp} /></div>
            <div><Lbl>Joining Date</Lbl><input type="date" value={f.joiningDate} onChange={(e) => set("joiningDate", e.target.value)} className={inp} /></div>
            <div><Lbl>Registration No</Lbl><input value={f.regNo} onChange={(e) => set("regNo", e.target.value)} placeholder="REG-…" className={inp} /></div>
            <div><Lbl>Roll Number</Lbl><input value={f.rollNo} onChange={(e) => set("rollNo", e.target.value)} placeholder="Enter Roll Number" className={inp} /></div>
          </div>
        </Card>

        {/* 4. Hostel Information */}
        <Card title="Hostel Information" icon={<Building2 className="h-4 w-4 text-brand-600" />}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <RadioRow label="Hostel Required" req options={["No", "Yes"]} value={f.hostelRequired} onChange={(x) => set("hostelRequired", x)} />
            <div><Lbl>Hostel Name</Lbl><input value={f.hostelName} onChange={(e) => set("hostelName", e.target.value)} disabled={f.hostelRequired === "No"} placeholder="Enter Hostel Name" className={`${inp} disabled:bg-slate-50 disabled:text-slate-400`} /></div>
            <div><Lbl>Hostel Room No</Lbl><input value={f.hostelRoom} onChange={(e) => set("hostelRoom", e.target.value)} disabled={f.hostelRequired === "No"} placeholder="Enter Room No" className={`${inp} disabled:bg-slate-50 disabled:text-slate-400`} /></div>
          </div>
        </Card>

        {/* 5. Transport Information */}
        <Card title="Transport Information" icon={<Bus className="h-4 w-4 text-brand-600" />}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <RadioRow label="Transport Required" req options={["No", "One Way", "Both Way"]} value={f.transportRequired} onChange={(x) => set("transportRequired", x)} />
            <div><Lbl>Transport Route Name</Lbl><input value={f.transportRoute} onChange={(e) => set("transportRoute", e.target.value)} disabled={f.transportRequired === "No"} placeholder="Enter Route Name" className={`${inp} disabled:bg-slate-50 disabled:text-slate-400`} /></div>
            <div><Lbl>Bus No</Lbl><input value={f.busNo} onChange={(e) => set("busNo", e.target.value)} disabled={f.transportRequired === "No"} placeholder="Enter Bus No" className={`${inp} disabled:bg-slate-50 disabled:text-slate-400`} /></div>
          </div>
        </Card>

        {/* 6. Parent and Communication Details */}
        <Card title="Parent and Communication Details" icon={<Users className="h-4 w-4 text-brand-600" />}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div><Lbl req>Father Name</Lbl><input value={f.fatherName} onChange={(e) => set("fatherName", e.target.value)} placeholder="Enter Father Name" className={inp} /></div>
            <div><Lbl>Mother Name</Lbl><input value={f.motherName} onChange={(e) => set("motherName", e.target.value)} placeholder="Enter Mother Name" className={inp} /></div>
            <div><Lbl>Father Occupation</Lbl><input value={f.fatherOccupation} onChange={(e) => set("fatherOccupation", e.target.value)} placeholder="Enter Occupation" className={inp} /></div>
            <div><Lbl>Mother Occupation</Lbl><input value={f.motherOccupation} onChange={(e) => set("motherOccupation", e.target.value)} placeholder="Enter Occupation" className={inp} /></div>
            <div><Lbl>Father Qualification</Lbl><Sel value={f.fatherQualification} onChange={(x) => set("fatherQualification", x)} options={QUALIFICATIONS} placeholder="Select…" /></div>
            <div><Lbl>Mother Qualification</Lbl><Sel value={f.motherQualification} onChange={(x) => set("motherQualification", x)} options={QUALIFICATIONS} placeholder="Select…" /></div>
            <div><Lbl>Guardian Name</Lbl><input value={f.guardianName} onChange={(e) => set("guardianName", e.target.value)} placeholder="Enter Guardian Name" className={inp} /></div>
            <div><Lbl>Guardian Phone</Lbl><PhoneInput value={f.guardianPhone} onChange={(x) => set("guardianPhone", x)} placeholder="Optional — 10-digit mobile" /></div>
            <div><Lbl>Guardian Email</Lbl><input type="email" value={f.guardianEmail} onChange={(e) => set("guardianEmail", e.target.value)} placeholder="Enter Guardian Email" className={inp} /></div>
            {/* State, then a city of that state; a city the list lacks can be typed (BUG-011). */}
            <div>
              <Lbl>State</Lbl>
              <SearchSelect
                value={stateValue(f.state)}
                onChange={(v) => setF((p) => ({ ...p, state: v, city: cityForState(v, p.city) }))}
                options={STATE_OPTIONS}
                placeholder="Select State"
                searchPlaceholder="Search state…"
                emptyText="No state matches"
                showUnlisted
              />
            </div>
            <div>
              <Lbl>City</Lbl>
              <SearchSelect
                value={f.city}
                onChange={(v) => set("city", v)}
                options={cityOptions(f.state)}
                placeholder={f.state ? "Select City" : "Select state first"}
                searchPlaceholder="Search city…"
                emptyText="Not listed — type it to use it"
                disabled={!f.state && !f.city}
                allowCustom
              />
            </div>
            <div>
              <Lbl>Pincode</Lbl>
              <input value={f.pincode} onChange={(e) => set("pincode", e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" maxLength={6} placeholder="Enter Pincode" className={inp} />
              <PinNote check={pinCheck} />
            </div>
            <div className="sm:col-span-2 lg:col-span-3"><Lbl>Current Address</Lbl><textarea value={f.currentAddress} onChange={(e) => set("currentAddress", e.target.value)} rows={2} placeholder="Enter Current Address" className={inp} /></div>
            <div className="sm:col-span-2 lg:col-span-3"><Lbl>Permanent Address</Lbl><textarea value={f.permanentAddress} onChange={(e) => set("permanentAddress", e.target.value)} rows={2} placeholder="Enter Permanent Address" className={inp} /></div>
          </div>
        </Card>

        {/* 7. The school's own fields (master spec §5) */}
        {(customQ.data ?? []).some((cf) => cf.active) && (
          <Card title="Additional Information" icon={<ListChecks className="h-4 w-4 text-brand-600" />}>
            <CustomFieldInputs
              fields={customQ.data ?? []}
              values={custom}
              onChange={(next) => { setCustom(next); setCustomErrors({}); }}
              errors={customErrors}
              disabled={save.isPending}
            />
          </Card>
        )}

        {/* 8. Upload Document */}
        <Card
          title="Upload Document"
          icon={<FileText className="h-4 w-4 text-brand-600" />}
          action={
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-95">
              <Upload className="h-4 w-4" /> Upload Files
              <input type="file" accept=".pdf,.doc,.docx,image/jpeg" multiple hidden onChange={(e) => onFiles(e.target.files)} />
            </label>
          }
        >
          <div className="mb-4 rounded-xl border border-brand-100 bg-brand-50/60 p-3.5">
            <p className="text-xs font-semibold text-slate-700">Documents to submit</p>
            <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {REQUIRED_DOCS.map((d) => (
                <li key={d} className="flex items-center gap-2 text-xs text-ink-700"><FileText className="h-3.5 w-3.5 shrink-0 text-brand-500" /> {d}</li>
              ))}
            </ul>
          </div>
          <p className="mb-3 text-xs text-slate-400">[pdf, doc and jpeg file accepted and Max 1MB each]</p>
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-2.5">File Name</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Download/View</th>
                  <th className="px-4 py-2.5 text-right">Remove</th>
                </tr>
              </thead>
              <tbody>
                {docs.length === 0 ? (
                  <tr><td colSpan={4} className="px-4 py-6 text-center text-sm text-slate-400">No documents added yet.</td></tr>
                ) : docs.map((d, i) => (
                  <tr key={i} className="border-b border-slate-50 last:border-0">
                    <td className="px-4 py-2.5 text-slate-700">{d.name}</td>
                    <td className="px-4 py-2.5"><span className="inline-flex rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-700">Ready</span></td>
                    <td className="px-4 py-2.5"><a href={d.url} download={d.name} target="_blank" rel="noreferrer" className="text-sm font-semibold text-brand-600 hover:underline">View / Download</a></td>
                    <td className="px-4 py-2.5 text-right"><button type="button" onClick={() => setDocs((prev) => prev.filter((_, j) => j !== i))} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {err && <p className="text-sm font-semibold text-red-600">{err}</p>}

        {/* 9. Footer */}
        <div className="flex items-center justify-end gap-3 pb-4">
          <Link href="/admissions" className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold leading-[2.75rem] text-slate-700 transition hover:bg-slate-50">Cancel</Link>
          <button type="submit" disabled={save.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Submit
          </button>
        </div>
      </form>

      {creds && (
        <LoginCredentialsModal
          title="Student login created"
          name={f.name.trim()}
          subtitle={f.className || undefined}
          email={creds.email}
          password={creds.password ?? undefined}
          existingLogin={!creds.password}
          emailed={creds.password ? creds.emailed : null}
          onClose={() => { setCreds(null); router.push("/students"); }}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
