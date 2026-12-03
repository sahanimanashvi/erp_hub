"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Certificate, type CertType, type StudentRecord, type StaffRecord } from "@skolar/api";
import { AlertTriangle, ChevronDown, Printer, X, ScrollText } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { useAuth } from "@principal/lib/auth";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { compareClasses } from "@principal/lib/class-order";


const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";


/** What the form can fill in from the chosen student's or employee's record
 *  (still editable): Principal BUG-126, BUG-131, BUG-124, BUG-123. */
export type CFill =
  | "rollNo" | "dob" | "admissionDate" | "enrollment" | "pen" | "apaar" | "guardianRelation"
  | "classSection" | "designation";

export type CField = {
  key: string;
  label: string;
  type?: "text" | "date" | "number" | "select";
  required?: boolean;
  /** A select's choices: a fixed list, or the school's sessions, class
   *  sections or staff designations (BUG-123, BUG-124, BUG-127). */
  options?: string[] | "sessions" | "classSections" | "designations";
  fill?: CFill;
  /** A date not after today (BUG-130). */
  notFuture?: boolean;
  /** A date not before the date in this other field (a period's end). */
  notBefore?: string;
  /** A number: whole, from 0 (counts of days, an amount). */
  count?: boolean;
  /** Worked out from other fields and not typed (BUG-129). */
  computed?: (values: Record<string, string>) => string;
  /** The Attendance Certificate's period and counts (Principal BUG-022): for a
   *  chosen student the counts are read from the attendance register over the
   *  period, not typed; "Enter the counts by hand" hides the period instead. */
  register?: "start" | "end" | "workingDays" | "present";
};

const today = () => new Date().toLocaleDateString("en-CA");

/** Every certificate form's own date, the one it is issued on (Principal
 *  BUG-125): asked on every form, required, not in the future. The API refuses
 *  an issued certificate without it (certificates.issue_date_of). */
export const ISSUE_DATE: CField = { key: "issueDate", label: "Date of Issue", type: "date", required: true, notFuture: true };

/** What a field says is wrong with what was typed, or "". */
function fieldProblem(f: CField, values: Record<string, string>, fields: CField[]): string {
  const v = (values[f.key] ?? "").trim();
  if (!v) return "";
  if (f.type === "number" && (!/^\d+(\.\d+)?$/.test(v) || (f.count && !/^\d+$/.test(v)))) return `${f.label} has to be ${f.count ? "a whole number" : "a number"}.`;
  if (f.type === "date" && f.notFuture && v > today()) return `${f.label} cannot be in the future.`;
  if (f.type === "date" && f.notBefore) {
    const lo = (values[f.notBefore] ?? "").trim();
    const loLabel = fields.find((x) => x.key === f.notBefore)?.label ?? f.notBefore;
    if (lo && v < lo) return `${f.label} cannot be before ${loLabel}.`;
  }
  return "";
}

const fmtIssued = (iso: string) =>
  new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}

export function CertificateForm({ heading, audience, certType, fields, check }: {
  heading: string;
  audience: "student" | "employee";
  /** What this screen issues. Recorded against the certificate so it shows up on
   *  the register — and, for a student, on their own Certificates page. */
  certType: CertType;
  fields: CField[];
  /** A rule across fields (present days within working days), checked on Submit. */
  check?: (values: Record<string, string>) => string;
}) {
  const { activeSchool } = useAuth();
  const school = activeSchool?.school_name ?? "";
  const [toast, notify] = useToast();
  const qc = useQueryClient();

  // Session and class by id: a class belongs to one session, and class names
  // repeat every year, so the class list follows the session (BUG-132).
  const [sessionPick, setSession] = useState<string | null>(null);
  const [klass, setKlass] = useState("");
  const [subject, setSubject] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<{ name: string; rows: [string, string][] } | null>(null);
  /** The certificate this person already holds, once Submit has found one. Set
   *  means the warning is up and the next Submit is the deliberate one. */
  const [duplicate, setDuplicate] = useState<Certificate | null>(null);
  const [checking, setChecking] = useState(false);

  const isStudent = audience === "student";
  // The screen's own fields, after the date every certificate carries.
  const allFields: CField[] = fields.some((f) => f.key === ISSUE_DATE.key) ? fields : [ISSUE_DATE, ...fields];
  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff(), enabled: !isStudent });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const years = useMemo(() => [...(yearsQ.data?.items ?? [])].sort((a, b) => Number(b.is_current) - Number(a.is_current) || b.name.localeCompare(a.name)), [yearsQ.data]);
  const sessionId = sessionPick ?? years.find((y) => y.is_current)?.id ?? "";
  const sessionName = years.find((y) => y.id === sessionId)?.name ?? "";
  const sessionClasses = useMemo(
    () => [...(classesQ.data?.items ?? [])]
      .filter((c) => !sessionId || !c.academic_year_id || c.academic_year_id === sessionId)
      .sort(compareClasses),  // Principal BUG-018
    [classesQ.data, sessionId],
  );
  const className = sessionClasses.find((c) => c.id === klass)?.name ?? "";

  const classById = useMemo(() => new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const)), [classesQ.data]);
  /** section id -> class name, for printing. */
  const sectionClass = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sectionsQ.data?.items ?? []) m.set(s.id, classById.get(s.class_id) ?? "");
    return m;
  }, [sectionsQ.data, classById]);
  /** section id -> class id, for narrowing the student list. */
  const sectionClassId = useMemo(() => new Map((sectionsQ.data?.items ?? []).map((s) => [s.id, s.class_id] as const)), [sectionsQ.data]);
  /** "Class 8 - A" per section, for a Class / Section choice. */
  const sectionLabel = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of sectionsQ.data?.items ?? []) m.set(s.id, `${classById.get(s.class_id) ?? ""} - ${s.name}`.trim());
    return m;
  }, [sectionsQ.data, classById]);

  const options = useMemo<string[]>(() => {
    if (isStudent) {
      const list = (studentsQ.data?.items ?? []) as StudentRecord[];
      const inClass = klass ? list.filter((s) => !!s.section_id && sectionClassId.get(s.section_id) === klass) : list;
      return inClass.map((s) => `${`${s.first_name} ${s.last_name ?? ""}`.trim()}${s.admission_no ? ` (${s.admission_no})` : ""}`);
    }
    const list = (staffQ.data?.items ?? []) as StaffRecord[];
    return list.map((s) => `${`${s.first_name} ${s.last_name ?? ""}`.trim()}${s.employee_no ? ` (${s.employee_no})` : ""}`);
  }, [isStudent, studentsQ.data, staffQ.data, klass, sectionClassId]);

  /** A select field's choices. */
  const choices = (f: CField): string[] => {
    if (Array.isArray(f.options)) return f.options;
    if (f.options === "sessions") return years.map((y) => y.name);
    if (f.options === "classSections") {
      const ids = new Set(sessionClasses.map((c) => c.id));
      // In the order /sections returns them (Nursery, LKG, UKG, Class 1 … 12, then
      // section). A text sort, even a numeric one, put LKG and Nursery after Class 12 (Teacher BUG-005).
      return (sectionsQ.data?.items ?? []).filter((s) => !sessionId || ids.has(s.class_id)).map((s) => sectionLabel.get(s.id) ?? s.name);
    }
    if (f.options === "designations") {
      return [...new Set(((staffQ.data?.items ?? []) as StaffRecord[]).map((s) => (s.designation ?? "").trim()).filter(Boolean))].sort();
    }
    return [];
  };

  const set = (k: string, v: string) => setValues((p) => ({ ...p, [k]: v }));

  /** The record behind the chosen "Name (ADM123)" label — the select carries a
   *  display string, but the certificate has to be filed against real ids. */
  const picked = useMemo(() => {
    const adm = subject.match(/\(([^)]*)\)\s*$/)?.[1];
    const name = subject.replace(/\s*\([^)]*\)$/, "").trim();
    if (isStudent) {
      const list = (studentsQ.data?.items ?? []) as StudentRecord[];
      return list.find((x) => (adm ? x.admission_no === adm : `${x.first_name} ${x.last_name ?? ""}`.trim() === name));
    }
    const list = (staffQ.data?.items ?? []) as StaffRecord[];
    return list.find((x) => (adm ? x.employee_no === adm : `${x.first_name} ${x.last_name ?? ""}`.trim() === name));
  }, [subject, isStudent, studentsQ.data, staffQ.data]);

  // An Attendance Certificate for a chosen student certifies the register's
  // counts for a period; typing them is the by-hand mode, for a period not kept
  // in Skolar (Principal BUG-022). The API counts them again from the period.
  const regKey = (r: NonNullable<CField["register"]>) => fields.find((f) => f.register === r)?.key ?? "";
  const usesRegister = isStudent && fields.some((f) => f.register);
  const [byHand, setByHand] = useState(false);
  const fromRegister = usesRegister && !byHand;
  const periodFrom = (values[regKey("start")] ?? "").trim();
  const periodTo = (values[regKey("end")] ?? "").trim();
  const periodOk = !!periodFrom && !!periodTo && periodFrom <= periodTo && periodTo <= today();
  const pickedId = (picked as { id?: string } | undefined)?.id ?? "";
  const totalsQ = useQuery({
    queryKey: ["attendance-student-totals", pickedId, periodFrom, periodTo],
    queryFn: () => api.studentAttendanceTotals(pickedId, periodFrom, periodTo),
    enabled: fromRegister && !!pickedId && periodOk,
  });
  const totals = fromRegister && pickedId && periodOk ? totalsQ.data : undefined;
  /** What the form says, with the register's counts in place of typed ones. */
  const shown = useMemo(() => {
    if (!fromRegister) return values;
    return {
      ...values,
      [regKey("workingDays")]: totals ? String(totals.working_days) : "",
      [regKey("present")]: totals ? String(totals.present) : "",
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, fromRegister, totals]);
  const readOnlyCount = (f: CField) => fromRegister && (f.register === "workingDays" || f.register === "present");
  // By hand there is no period to count over, so it is not asked.
  const visibleFields = allFields.filter((f) => !(usesRegister && byHand && (f.register === "start" || f.register === "end")));

  // The period starts as the session so far: its first day to today (or its last, if over).
  useEffect(() => {
    if (!usesRegister) return;
    const y = years.find((x) => x.id === sessionId);
    if (!y?.start_date) return;
    const end = y.end_date && y.end_date.slice(0, 10) < today() ? y.end_date.slice(0, 10) : today();
    setValues((p) => ({ ...p, [regKey("start")]: y.start_date!.slice(0, 10), [regKey("end")]: end }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [usesRegister, sessionId, years]);

  // Fill what the record already holds when a student or employee is picked;
  // every filled box stays editable (BUG-123, BUG-124, BUG-126, BUG-131).
  useEffect(() => {
    if (!picked) return;
    const st = isStudent ? (picked as StudentRecord) : undefined;
    const sf = isStudent ? undefined : (picked as StaffRecord);
    const p = (st?.profile ?? {}) as Record<string, unknown>;
    const str = (x: unknown) => (x == null ? "" : String(x).trim());
    const relation = str(p.fatherName) ? "Father" : str(p.motherName) ? "Mother" : str(p.guardianName) ? "Guardian" : "";
    const filled: Record<CFill, string> = {
      rollNo: str(st?.roll_no),
      dob: str(st?.date_of_birth).slice(0, 10),
      admissionDate: (str(p.admissionDate) || str(st?.orig_admission_date) || str(st?.created_at)).slice(0, 10),
      enrollment: str(p.regNo) || str(st?.admission_no),
      pen: str(p.pen),
      apaar: str(p.apaar),
      guardianRelation: relation,
      classSection: st?.section_id ? sectionLabel.get(st.section_id) ?? "" : "",
      designation: str(sf?.designation),
    };
    setValues((prev) => {
      const next = { ...prev };
      // Another person picked: their details, not the last one's.
      for (const f of fields) if (f.fill) next[f.key] = filled[f.fill] || "";
      return next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, sectionLabel]);

  const issueMut = useMutation({
    mutationFn: (body: Parameters<typeof api.createCertificate>[0]) => api.createCertificate(body),
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ["certificates"] });
      notify(`Certificate ${c.certificate_no} issued ✓`);
    },
    // The preview still opens on failure — the operator can print, but they are
    // told the register does not have it, rather than being left to assume it does.
    onError: (e, body) => {
      // A leaving certificate never opened its preview; its own handler says why.
      if (body.cert_type === "transfer" || body.cert_type === "migration") return;
      notify(e instanceof Error ? `Printed, but not saved: ${e.message}` : "Printed, but not saved to the register");
    },
  });

  // While the preview is up the sheet belongs to the certificate: `print-isolate`
  // + `print-root` (globals.css) blank the shell, the page behind and the dialog
  // chrome, so Print produces the certificate alone instead of a clipped copy on
  // a dimmed screenshot of the app.
  useEffect(() => {
    if (!preview) return;
    document.body.classList.add("print-isolate");
    return () => document.body.classList.remove("print-isolate");
  }, [preview]);

  /** The number this person already has for this certificate, if any.
   *
   *  Asked of the register at Submit, not held in a cached query: the one that
   *  matters most is the certificate the previous Submit has just written, and a
   *  cache can still be refetching when the second click comes in. A rejected
   *  one is not a certificate anybody holds, so it does not count.
   */
  async function alreadyIssued(name: string, admNo: string | undefined): Promise<Certificate | null> {
    const page = await api.certificates({ cert_type: certType, q: admNo || name, limit: 50 });
    const same = (c: Certificate) => {
      if (picked?.id && c.student_id) return c.student_id === picked.id;
      if (admNo && c.adm_no) return c.adm_no.trim().toLowerCase() === admNo.trim().toLowerCase();
      return c.student_name.trim().toLowerCase() === name.trim().toLowerCase();
    };
    return page.items.find((c) => c.status !== "rejected" && same(c)) ?? null;
  }

  /** The attendance figures this form was filled in with, if it has those fields.
   *
   *  An Attendance Certificate's body prints `attendance.present`,
   *  `attendance.total` and `attendance.percentage`, and nothing resolved those
   *  for a certificate — so however carefully the office filled the form in, the
   *  stored copy read "attended school on  of  working days … an attendance of
   *  %" (CERT-028). The numbers were only ever shown in the on-screen preview.
   *
   *  Read by field key, so the only screen that sends them is the one that asks
   *  for them (certificate/attendance/page.tsx).
   */
  function attendanceFigures() {
    const count = (key: string) => {
      const raw = (shown[key] ?? "").trim();
      if (!raw) return undefined;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? Math.round(n) : undefined;
    };
    const present = count("totalPresent");
    const total = count("totalWorkingDays");
    const pctField = fields.find((f) => f.key === "attendancePercent");
    const percentage = ((pctField?.computed ? pctField.computed(shown) : shown.attendancePercent) ?? "").trim() || undefined;
    if (present === undefined && total === undefined && percentage === undefined) return undefined;
    // With the period the API counts them from the register itself (Principal BUG-022).
    if (fromRegister) return { present, total, start: periodFrom, end: periodTo };
    return { present, total, percentage };
  }

  /** A transfer / migration certificate's leaving details, read by field key
   *  from the screens that ask for them. They were filled in and never sent, so
   *  the TC printed none of them (Parent BUG-112). */
  function leavingDetails() {
    if (certType !== "transfer" && certType !== "migration") return undefined;
    const reason = (values.leavingReason ?? values.purpose ?? "").trim();
    const last = (values.leavingDate ?? "").trim();
    const conduct = (values.candidateCharacter ?? "").trim();
    // "Candidate Qualified For Higher Classes": whether the last class was passed.
    const q = (values.qualifiedHigher ?? "").trim();
    const qualified: "Yes" | "No" | undefined = q === "Yes" || q === "No" ? q : undefined;
    return { reason, last_date: last || undefined, conduct: conduct || undefined, qualified };
  }

  async function submit({ anyway }: { anyway?: boolean } = {}) {
    if (!subject) return notify(isStudent ? "Please select a student" : "Please select an employee");
    for (const f of visibleFields) if (f.required && !f.computed && !readOnlyCount(f) && !(values[f.key] ?? "").trim()) return notify(`${f.label} is required`);
    const wrong = visibleFields.map((f) => fieldProblem(f, values, allFields)).find(Boolean) || check?.(shown) || "";
    if (wrong) return notify(wrong);
    if (fromRegister) {
      if (totalsQ.isError) return notify("Could not read the attendance register. Try again.");
      if (!totals) return notify("Reading the attendance register…");
      if (!totals.working_days) return notify("No attendance is marked for this student in that period. Choose another period, or enter the counts by hand.");
    }
    const name = subject.replace(/\s*\([^)]*\)$/, "");
    const admNo = isStudent
      ? (picked as StudentRecord | undefined)?.admission_no ?? undefined
      : (picked as StaffRecord | undefined)?.employee_no ?? undefined;

    // Every Submit used to issue a new numbered certificate, so closing the
    // preview and clicking again handed the same person a second one, silently
    // (CERT-022). Now the first Submit for somebody who already has this
    // certificate warns and issues nothing; issuing a second copy is a separate,
    // deliberate click, because schools do legitimately re-issue.
    if (!anyway) {
      setChecking(true);
      try {
        const existing = await alreadyIssued(name, admNo);
        if (existing) {
          setDuplicate(existing);
          notify(`${name} already has ${heading} ${existing.certificate_no}`);
          return;
        }
      } catch {
        // The register could not be asked. Say so rather than silently going
        // back to issuing duplicates, but do not hold up the certificate.
        notify("Could not check for an earlier certificate — issuing anyway");
      } finally {
        setChecking(false);
      }
    }
    setDuplicate(null);
    const rows: [string, string][] = fields
      .filter((f) => visibleFields.includes(f))
      .map((f) => [f.label, ((f.computed ? f.computed(shown) : shown[f.key]) ?? "").trim() || "—"]);
    if (isStudent) { if (sessionName) rows.unshift(["Session", sessionName]); if (className) rows.unshift(["Class", className]); }
    // Dated as the form says, not by the clock (BUG-125).
    rows.push(["Date of Issue", fmtIssued(values[ISSUE_DATE.key] ?? "")]);
    // A leaving certificate opens only once the register has it: one the API
    // refuses (a child still studying, no reason) must not be printable (BUG-110).
    const leaving = certType === "transfer" || certType === "migration";
    if (!leaving) setPreview({ name, rows });
    // Record it. Until now Submit only opened this preview, so nothing a school
    // issued from these screens reached the certificate register — or the
    // student's own Certificates page, which reads that register.
    const section = isStudent && picked && "section_id" in picked ? sectionClass.get(picked.section_id ?? "") : undefined;
    issueMut.mutate({
      student_id: isStudent ? picked?.id : undefined,
      student_name: name,
      adm_no: admNo,
      class_section: className || section || undefined,
      cert_type: certType,
      status: "issued",
      attendance: attendanceFigures(),
      transfer: leavingDetails(),
      issued_date: (values[ISSUE_DATE.key] ?? "").trim(),
    }, leaving ? {
      onSuccess: () => setPreview({ name, rows }),
      onError: (e) => notify(e instanceof Error ? e.message : "The certificate was not issued."),
    } : undefined);
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{heading}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Search {isStudent ? "Student" : "Employee"} For Certificate</h2>

        {isStudent ? (
          <div className="mb-4 grid gap-4 lg:grid-cols-2">
            <div>
              <Lbl>Session :</Lbl>
              <div className="relative">
                <select value={sessionId} onChange={(e) => { setSession(e.target.value); setKlass(""); setSubject(""); setDuplicate(null); }} className={`${inp} appearance-none pr-9`}>
                  {years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.is_current ? " (current)" : ""}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              </div>
            </div>
            <div>
              <Lbl>Class :</Lbl>
              <div className="relative">
                <select value={klass} onChange={(e) => { setKlass(e.target.value); setSubject(""); setDuplicate(null); }} className={`${inp} appearance-none pr-9 ${klass ? "" : "text-slate-400"}`}>
                  <option value="">{sessionClasses.length ? "Select…" : "No classes in this session"}</option>
                  {sessionClasses.map((c) => <option key={c.id} value={c.id} className="text-ink-800">{c.name}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              </div>
            </div>
            <div className="lg:col-span-2 lg:max-w-[calc(50%-0.5rem)]"><Lbl>Student :</Lbl><Sel value={subject} onChange={(v) => { setSubject(v); setDuplicate(null); }} options={options} placeholder="Select…" /></div>
          </div>
        ) : (
          <div className="mb-4 grid gap-4 lg:grid-cols-2">
            <div><Lbl>Employee :</Lbl><Sel value={subject} onChange={(v) => { setSubject(v); setDuplicate(null); }} options={options} placeholder="Select…" /></div>
          </div>
        )}

        <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
          {visibleFields.map((f) => (
            <div key={f.key}>
              <Lbl req={f.required && !f.computed && !readOnlyCount(f)}>{f.label}</Lbl>
              {f.computed ? (
                <input value={f.computed(shown)} readOnly tabIndex={-1} aria-readonly className={`${inp} bg-slate-50 text-slate-600`} placeholder="Worked out for you" />
              ) : readOnlyCount(f) ? (
                <input value={shown[f.key] ?? ""} readOnly tabIndex={-1} aria-readonly data-from-register className={`${inp} bg-slate-50 text-slate-600`} placeholder={pickedId ? (periodOk ? "Reading the register…" : "Choose the period") : "Choose a student"} />
              ) : f.type === "select" ? (
                <Sel value={values[f.key] ?? ""} onChange={(v) => set(f.key, v)} options={[...choices(f), ...(values[f.key] && !choices(f).includes(values[f.key]!) ? [values[f.key]!] : [])]} placeholder="Select…" />
              ) : (
                <input
                  value={values[f.key] ?? ""}
                  onChange={(e) => set(f.key, f.type === "number" ? e.target.value.replace(f.count ? /[^\d]/g : /[^\d.]/g, "") : e.target.value)}
                  type={f.type === "date" ? "date" : "text"}
                  inputMode={f.type === "number" ? (f.count ? "numeric" : "decimal") : undefined}
                  max={f.type === "date" && f.notFuture ? today() : undefined}
                  min={f.type === "date" && f.notBefore ? values[f.notBefore] || undefined : undefined}
                  aria-invalid={fieldProblem(f, values, allFields) ? true : undefined}
                  className={`${inp} ${fieldProblem(f, values, allFields) ? "border-rose-400 bg-rose-50" : ""}`}
                />
              )}
              {fieldProblem(f, values, allFields) && <p className="mt-1 text-xs text-rose-600">{fieldProblem(f, values, allFields)}</p>}
            </div>
          ))}
        </div>

        {usesRegister && (
          <div className="mt-4 rounded-xl border border-slate-100 bg-slate-50/60 p-4 text-sm text-slate-600" data-testid="attendance-source">
            {fromRegister ? (
              !pickedId ? (
                <p>Choose a student: their working days and days present are counted from the attendance register for the period.</p>
              ) : !periodOk ? (
                <p>Choose the period the certificate covers; it cannot end after today.</p>
              ) : totalsQ.isError ? (
                <p className="text-rose-600">Could not read the attendance register for this student.</p>
              ) : totals ? (
                totals.working_days ? (
                  <p>From the attendance register: marked on <span className="font-semibold text-ink-800">{totals.working_days}</span> days between {fmtIssued(periodFrom)} and {fmtIssued(periodTo)}, attended <span className="font-semibold text-ink-800">{totals.present}</span>{totals.late ? ` (${totals.late} of them late)` : ""}.</p>
                ) : (
                  <p className="text-amber-700">No attendance is marked for this student between {fmtIssued(periodFrom)} and {fmtIssued(periodTo)}. Choose another period, or enter the counts by hand.</p>
                )
              ) : (
                <p>Reading the attendance register…</p>
              )
            ) : (
              <p>Counts entered by hand, for a period the school did not keep in Skolar. They print exactly as typed.</p>
            )}
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
              <input type="checkbox" checked={byHand} onChange={(e) => { setByHand(e.target.checked); setDuplicate(null); }} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
              Enter the counts by hand instead
            </label>
          </div>
        )}

        {duplicate && (
          <div role="alert" className="mt-5 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-start gap-2.5 text-sm text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
              <span>
                <span className="font-semibold">Duplicate certificate.</span>{" "}
                {duplicate.student_name} already has {heading}{" "}
                <span className="font-semibold">{duplicate.certificate_no}</span>
                {duplicate.issued_date ? `, issued ${fmtIssued(duplicate.issued_date)}` : ""}.
                Nothing has been issued.
              </span>
            </p>
            <div className="flex shrink-0 items-center gap-2">
              <button onClick={() => setDuplicate(null)} className="inline-flex h-9 items-center rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold text-amber-900 transition hover:bg-amber-100">Cancel</button>
              <button onClick={() => submit({ anyway: true })} className="inline-flex h-9 items-center rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white transition hover:brightness-95">Issue another anyway</button>
            </div>
          </div>
        )}

        <div className="mt-5 flex justify-end">
          <button onClick={() => submit()} disabled={checking} className="inline-flex h-11 items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-8 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">{checking ? "Checking…" : "Submit"}</button>
        </div>
      </section>

      {preview && (
        <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50 print:static print:block print:bg-transparent" onClick={() => setPreview(null)}>
          <div className="h-full w-full overflow-auto bg-white shadow-xl print:h-auto print:overflow-visible print:shadow-none" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4 print:hidden">
              <h3 className="text-base font-bold text-ink-900">Certificate Preview</h3>
              <div className="flex items-center gap-2">
                <button onClick={() => window.print()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3 text-xs font-semibold text-white transition hover:brightness-95"><Printer className="h-3.5 w-3.5" /> Print</button>
                <button onClick={() => setPreview(null)} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50"><X className="h-4 w-4" /></button>
              </div>
            </div>
            <div className="p-8 print-root">
              <div className="rounded-xl border border-slate-200 p-8">
                <div className="mb-6 text-center">
                  <span className="mx-auto mb-2 grid h-12 w-12 place-items-center rounded-full bg-brand-50 text-brand-600"><ScrollText className="h-6 w-6" /></span>
                  <h4 className="text-xl font-bold uppercase tracking-wide text-ink-900">{school}</h4>
                  <p className="mt-1 text-sm font-semibold text-brand-700">{heading}</p>
                </div>
                <p className="mb-5 text-sm leading-relaxed text-slate-700">This is to certify that <span className="font-semibold text-ink-900">{preview.name}</span> {isStudent ? "is/was a bonafide student of this institution." : "is/was an employee of this institution."} The details are as follows:</p>
                <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
                  {preview.rows.map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-3 border-b border-dashed border-slate-100 py-1.5 text-sm">
                      <dt className="text-slate-500">{k}</dt><dd className="font-medium text-ink-800">{v}</dd>
                    </div>
                  ))}
                </dl>
                <div className="mt-10 flex justify-end"><div className="text-center text-sm text-slate-500"><div className="mb-1 h-10" /><div className="border-t border-slate-300 px-6 pt-1 font-semibold text-slate-700">Principal</div></div></div>
              </div>
            </div>
          </div>
        </div>
      )}

      <Toast message={toast} />
    </div>
  );
}
