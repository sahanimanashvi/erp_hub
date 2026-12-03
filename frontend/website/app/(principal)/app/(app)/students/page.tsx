"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "@principal/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, fetchAllPages, type AcademicYear, type SchoolClass, type Section, type StudentRecord } from "@skolar/api";
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Loader2,
  LogIn,
  MoreVertical,
  Pencil,
  Plus,
  Printer,
  Save,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  UsersRound,
  X,
} from "lucide-react";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, PrintIdCardsModal, resolveIdTemplate, savedIdCardOptions, stashLoginAs, type IdCardData } from "@skolar/ui";
import { Card, StatCard, StatsBar, StudentLink } from "@principal/components/ui";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useToast, Toast, ConfirmModal } from "@principal/components/actions";
import { LoginCredentialsModal, PhoneInput, isIndianPhone, today } from "@principal/components/forms";
import { SearchSelect } from "@principal/components/SearchSelect";
import { STATE_OPTIONS, cityForState, cityOptions, stateValue } from "@principal/lib/admission-options";
import { PinNote, usePincodeCheck } from "@principal/lib/pincode-check";
import { PhotoPicker } from "@principal/components/PhotoPicker";
import { useAuth } from "@principal/lib/auth";
import { emergencyFrom, idCardValidTill, schoolAddressOf, type SchoolGeneral } from "@principal/lib/id-cards";
import { parentsFrom, syncGuardians } from "@principal/lib/guardians";
// The form's choice lists, shared with Upload Student's sheet (Principal BUG-005).
import { ADMISSION_TYPES, BLOOD_GROUPS, CATEGORIES, RELIGIONS } from "@principal/lib/student-sheet";
import Link from "@principal/link";
import { compareClasses } from "@principal/lib/class-order";
import { aadhaarErrors, cleanAadhaar, useRequireAadhaar, type AadhaarErrors, type AadhaarField } from "@principal/lib/aadhaar";

// An explicit white fill, so a <select> (which the browser paints its own grey)
// and an autofilled input (blue) look like every other box (BUG-006).
const inp =
  "w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 autofill:shadow-[inset_0_0_0_1000px_#fff]";
// A dropdown drawn like a text box: no native chrome, the portal's own chevron.
const sel = `${inp} appearance-none pr-10 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400`;

/** A native select styled as the form's text boxes, with the same chevron as Start Admission. */
function SelectBox({ selectRef, className, children, ...props }: React.SelectHTMLAttributes<HTMLSelectElement> & {
  selectRef?: (el: HTMLSelectElement | null) => void;
}) {
  return (
    <div className="relative">
      <select ref={selectRef} {...props} className={`${sel} ${className ?? ""}`}>{children}</select>
      <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

const genderStyles: Record<string, string> = {
  Male: "bg-blue-100 text-blue-700",
  Female: "bg-pink-100 text-pink-700",
  Other: "bg-brand-100 text-brand-700",
};
const statusStyles: Record<string, string> = {
  Active: "bg-emerald-100 text-emerald-700",
  Inactive: "bg-slate-100 text-slate-500",
};

/** Rows-per-page choices beside Export; the list opens on the first. */
const PER_PAGE = [10, 25, 50, 100];

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function fmtDob(d: string | null | undefined): string {
  if (!d) return "—";
  const [y, m, day] = d.split("-");
  if (!y || !m || !day) return d;
  return `${day} ${MONTHS[Number(m) - 1] ?? m} ${y}`;
}
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function pageList(cur: number, total: number): (number | "…")[] {
  const set = new Set([1, total, cur, cur - 1, cur + 1]);
  const arr = [...set].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const out: (number | "…")[] = [];
  let prev = 0;
  for (const p of arr) {
    if (p - prev > 1) out.push("…");
    out.push(p);
    prev = p;
  }
  return out;
}

/** Flattened row the table renders, derived from a StudentRecord + its profile JSONB. */
type Row = {
  id: string;
  name: string;
  email: string;
  admission: string;
  roll: string;
  className: string;
  sectionName: string;
  classSection: string;
  classId: string;
  sectionId: string;
  yearId: string;
  dob: string;
  gender: string;
  blood: string;
  category: string;
  contact: string;
  parent: string;
  status: string;
  photoUrl: string | null;
  /** YYYY-MM-DD, or "" when the record carries no date at all. */
  admitted: string;
};

/** The admission date, in the order the certificate form reads it: the date
 *  typed on the admission form, then the original date an import carried, then
 *  the day the record was made. */
function admittedOn(s: StudentRecord): string {
  const typed = String((s.profile as Record<string, unknown> | undefined)?.admissionDate ?? "");
  const d = typed || s.orig_admission_date || s.created_at || "";
  return /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : "";
}

export default function StudentsPage() {
  const qc = useQueryClient();
  const { activeSchool } = useAuth();
  const [toast, notify] = useToast();

  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [modal, setModal] = useState<null | "add">(null);
  // Upload Student's "Add one student with the form" lands here with ?add=1
  // and opens Add Student (Principal BUG-005). Read once, after mount.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("add") === "1") setModal("add");
  }, []);
  // Session -> Class -> Section, by id: two sessions both have a "Class 1", and
  // matching by name mixed last year's class into this year's.
  const [yearF, setYearF] = useState<string | null>(null);
  const [cls, setCls] = useState("all");
  const [section, setSection] = useState("all");
  const [status, setStatus] = useState("all");
  const [gender, setGender] = useState("all");
  const [bloodF, setBloodF] = useState("all");
  const [categoryF, setCategoryF] = useState("all");
  // Admission date range (YYYY-MM-DD, "" = open) and New / Continuing.
  const [admFrom, setAdmFrom] = useState("");
  const [admTo, setAdmTo] = useState("");
  const [admKind, setAdmKind] = useState("all");
  const [showMore, setShowMore] = useState(false);
  const [per, setPer] = useState(PER_PAGE[0]!);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [printOpen, setPrintOpen] = useState(false);

  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const templateQ = useQuery({ queryKey: ["setting", "id_card_template"], queryFn: () => api.getSetting("id_card_template") });

  const classes = useMemo(() => classesQ.data?.items ?? [], [classesQ.data]);
  const sections = useMemo(() => sectionsQ.data?.items ?? [], [sectionsQ.data]);

  // section_id -> its class and session, for the table + filters.
  const sectionInfo = useMemo(() => {
    const classById = new Map(classes.map((c) => [c.id, c] as const));
    const map = new Map<string, { className: string; sectionName: string; classId: string; yearId: string }>();
    for (const s of sections) {
      const c = classById.get(s.class_id);
      map.set(s.id, { className: c?.name ?? "—", sectionName: s.name, classId: s.class_id, yearId: c?.academic_year_id ?? "" });
    }
    return map;
  }, [classes, sections]);

  // Both, because an admission moves the school's number series on: leaving the
  // preview cached means the next Add Student dialog offers the number this one
  // has just been issued.
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["students"] });
    qc.invalidateQueries({ queryKey: ["next-admission-no"] });
  };

  // Saved ID-card template + card data for the print flow.
  const idTemplate = useMemo(() => resolveIdTemplate((templateQ.data?.value ?? null) as Parameters<typeof resolveIdTemplate>[0]), [templateQ.data]);
  // ...and its orientation: a design saved in landscape printed upright here (sheet round 12, BUG-03).
  const idOptions = useMemo(() => savedIdCardOptions(templateQ.data?.value as { orientation?: string } | null), [templateQ.data]);
  const schoolName = activeSchool?.school_name ?? "Your School";
  // The school's own address, website and session — see lib/id-cards for what
  // this page used to print instead.
  const generalQ = useQuery({ queryKey: ["setting", "general"], queryFn: () => api.getSetting<SchoolGeneral>("general") });
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const schoolAddress = schoolAddressOf(generalQ.data?.value);
  const website = (generalQ.data?.value?.website ?? "").trim();
  const sessionValidTill = idCardValidTill(yearsQ.data?.items);
  const studentCardData = (s: StudentRecord): IdCardData => {
    const p = (s.profile ?? {}) as Record<string, unknown>;
    const info = s.section_id ? sectionInfo.get(s.section_id) : undefined;
    const classSection = info ? `${info.className} - ${info.sectionName}` : "—";
    const validTill = (p.validTill as string) || sessionValidTill;
    const emergency = s.guardian_name
      ? { name: s.guardian_name, relation: "Guardian", phone: s.guardian_phone || `${p.contact ?? ""}`.trim() || "—" }
      : emergencyFrom(p);
    return {
      role: "student",
      brand: "Skolar Bot",
      schoolName,
      // No invented motto on a real card; a school without one prints none.
      tagline: "",
      name: `${s.first_name} ${s.last_name ?? ""}`.trim(),
      photoUrl: (p.photoUrl as string) || null,
      values: {
        classDesig: classSection,
        // The admission number, which is what this row is labelled and what the
        // template designer calls it; a roll number only stands in when a pupil
        // has no admission number yet (SP-050).
        idNo: s.admission_no || s.roll_no || "",
        blood: (p.bloodGroup as string) || "—",
        address: (p.address as string) || "—",
        // The number the profile shows as Contact Number, in the same order:
        // the primary guardian's, then the one typed on the admission form.
        phone: s.guardian_phone || (p.contact as string) || (p.phone as string) || "—",
        validTill,
      },
      schoolAddress,
      emergency,
      email: (p.email as string) || "",
      website,
      validTill,
      backRows: [
        { label: "Valid Till", value: validTill },
        { label: "Admission No", value: s.admission_no },
        { label: "Class", value: classSection },
      ],
    };
  };
  const selectedStudents = useMemo(
    () => (studentsQ.data?.items ?? []).filter((s) => selected.has(s.id)),
    [studentsQ.data, selected],
  );

  const createMut = useMutation({
    // Admit the student, then re-number the whole section so roll numbers stay
    // in strict alphabetical order of name (the "alphabetic system"), then give
    // them their Student Portal login if the form asked for one.
    mutationFn: async ({ body, login }: { body: Record<string, unknown>; login: { password?: string } | null }) => {
      const created = await api.createStudent(body);
      // Father / mother / guardian as GUARDIAN RECORDS, not only as keys inside
      // students.profile. Parents reads the relational store, so a name typed
      // here was invisible there: the child's profile said "No guardians
      // linked" over a form that named all three.
      await syncGuardians(created.id, parentsFrom((body.profile ?? {}) as Record<string, string>));
      // The student is saved by now. A renumber that fails is reported, not thrown:
      // thrown, it left the dialog open and a second click admitted them twice (STU-017).
      let rollError = "";
      if (body.section_id) {
        try { await resequenceSectionRolls(body.section_id as string); }
        catch (e) { rollError = errMsg(e); }
      }
      // The student is saved either way; a refused login can be made later from
      // the row's menu, so it is reported rather than thrown.
      let made: Awaited<ReturnType<typeof api.createStudentLogin>> | null = null;
      let loginError = "";
      if (login) {
        try { made = await api.createStudentLogin({ student_id: created.id, password: login.password }); }
        catch (e) { loginError = errMsg(e); }
      }
      return { created, made, loginError, rollError };
    },
    onSuccess: ({ made, loginError, rollError }) => {
      invalidate(); setModal(null); setPage(1);
      notify(rollError
        ? `Student added, but the roll numbers were not re-ordered: ${rollError}`
        : loginError ? `Student added, but no login was made: ${loginError}` : "Student added ✓ · roll numbers re-ordered A→Z");
      if (made) setIssued({ name: made.student_name, email: made.username, password: made.password });
    },
    onError: (e) => notify(errMsg(e)),
  });

  // Row actions: view (→ profile), edit (pre-filled modal), and a ⋮ menu.
  const router = useRouter();
  const [editing, setEditing] = useState<StudentRecord | null>(null);
  const [menu, setMenu] = useState<{ id: string; active: boolean; x: number; y: number } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<StudentRecord | null>(null);
  const [credsView, setCredsView] = useState<StudentRecord | null>(null);
  // "Log in as": open the student portal in a new tab, signed in as this
  // student. Principal only; the server enforces the same and logs it.
  const canLoginAs = activeSchool?.role === "principal" || activeSchool?.role === "superadmin";
  const [loginAs, setLoginAs] = useState<StudentRecord | null>(null);
  const [opening, setOpening] = useState(false);
  async function openAs(student: StudentRecord) {
    // Opened inside the click, before the request: a window opened after an
    // await is a popup, and browsers block those.
    const tab = window.open("", "_blank");
    setOpening(true);
    try {
      const sess = await api.impersonateStaff({ student_id: student.id });
      // Same origin: the session waits in storage under a one-time key and
      // only that key goes in the URL, never the token itself.
      const url = `/student/dashboard${stashLoginAs({
        token: sess.access_token, refresh: "", user: sess.user, school: sess.school,
        impersonator: sess.impersonator_email ?? "the principal",
      })}`;
      if (tab) tab.location.href = url;
      else window.location.href = url;
      setLoginAs(null);
      notify(`Opened ${student.first_name}'s portal in a new tab`);
    } catch (e) {
      tab?.close();
      setLoginAs(null);
      notify(e instanceof ApiClientError ? e.message : "Couldn't open that portal. Please try again.");
    } finally {
      setOpening(false);
    }
  }
  // A password that has just been issued. It exists here and nowhere else —
  // auth keeps a hash — so the dialog that shows it is the only chance to read
  // it, and closing the dialog is what throws it away.
  // password null: the login already existed and was linked unchanged.
  const [issued, setIssued] = useState<{ name: string; email: string; password: string | null } | null>(null);
  const rawById = (id: string) => (studentsQ.data?.items ?? []).find((x) => x.id === id) ?? null;

  const deleteMut = useMutation({
    mutationFn: (id: string) => api.deleteStudent(id),
    onSuccess: () => { invalidate(); setConfirmDelete(null); notify("Student deleted ✓"); },
    onError: (e) => notify(errMsg(e)),
  });

  const updateMut = useMutation({
    mutationFn: async ({ id, body }: { id: string; body: Record<string, unknown> }) => {
      const saved = await api.updateStudent(id, body);
      // Editing a father's phone used to change the profile JSON and nothing
      // else, so the guardian record the school actually contacts kept the old
      // number. Keyed on name and relation, so saving twice does not stack up
      // duplicate fathers. The edit body holds only the fields that changed,
      // so a new phone arrives without the father's name: read the parents
      // from the saved record with the edit laid over it, or a changed
      // number never finds whose number it is.
      const profile = { ...(saved.profile ?? {}), ...((body.profile ?? {}) as Record<string, unknown>) };
      await syncGuardians(id, parentsFrom(profile as Record<string, string>));
      return saved;
    },
    onSuccess: () => { invalidate(); setEditing(null); notify("Student updated ✓"); },
    onError: (e) => notify(errMsg(e)),
  });
  // A student's own login. Until now it could only be made in the single moment
  // the admission form was saved with an e-mail in it: a child admitted from
  // the pipeline, imported in bulk, or admitted without an address had none,
  // and no screen in either portal could give them one.
  const loginMut = useMutation({
    mutationFn: (id: string) => api.createStudentLogin({ student_id: id }),
    onSuccess: (made) => {
      invalidate();
      setIssued({ name: made.student_name, email: made.username, password: made.password });
    },
    onError: (e) => notify(errMsg(e)),
  });
  const newPasswordMut = useMutation({
    mutationFn: (id: string) => api.resetStudentPassword(id),
    onSuccess: (made) => setIssued({ name: made.student_name, email: made.username, password: made.password }),
    onError: (e) => notify(errMsg(e)),
  });

  const statusMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => api.updateStudent(id, { status }),
    onSuccess: (_r, v) => { invalidate(); setMenu(null); notify(v.status === "active" ? "Marked active ✓" : "Marked inactive ✓"); },
    onError: (e) => notify(errMsg(e)),
  });

  const rows: Row[] = useMemo(() => {
    return (studentsQ.data?.items ?? []).map((s) => {
      const p = (s.profile ?? {}) as Record<string, unknown>;
      const info = s.section_id ? sectionInfo.get(s.section_id) : undefined;
      const className = info?.className ?? "";
      const sectionName = info?.sectionName ?? "";
      return {
        id: s.id,
        name: `${s.first_name} ${s.last_name ?? ""}`.trim(),
        email: (p.email as string) || "—",
        admission: s.admission_no,
        roll: s.roll_no || "—",
        className,
        sectionName,
        classSection: className ? `${className}${sectionName ? ` - ${sectionName}` : ""}` : "—",
        classId: info?.classId ?? "",
        sectionId: s.section_id ?? "",
        yearId: info?.yearId || s.academic_year_id || "",
        dob: fmtDob(s.date_of_birth),
        gender: s.gender ? cap(s.gender) : "—",
        blood: (p.bloodGroup as string) || "—",
        category: (p.category as string) || "—",
        // The guardian record leads and the admission form's typed parent fills
        // in behind it — the same order the student's own profile uses, so a
        // roster and a profile never name two different fathers.
        contact: s.guardian_phone || (p.contact as string) || "—",
        parent: s.guardian_name || (p.parent as string) || "—",
        status: s.status === "active" ? "Active" : "Inactive",
        photoUrl: (p.photoUrl as string) || (p.photo as string) || null,
        admitted: admittedOn(s),
      };
    });
  }, [studentsQ.data, sectionInfo]);

  // Filter options from the school's real sessions, classes and sections, each
  // narrowed by the one above it. The session starts on the current one.
  const years = useMemo(() => yearsQ.data?.items ?? [], [yearsQ.data]);
  const currentYearId = years.find((y) => y.is_current)?.id ?? "";
  const year = yearF ?? currentYearId;
  const classOptions = useMemo(
    // Teaching order from the name, as Classes & Subjects lists them (Principal TEST 2 BUG-018).
    () => [...classes].filter((c) => !year || c.academic_year_id === year).sort(compareClasses),
    [classes, year],
  );
  // Sections belong to the picked class; none are offered until one is picked.
  const sectionOptions = useMemo(
    () => (cls === "all" ? [] : sections.filter((s) => s.class_id === cls).sort((a, b) => a.name.localeCompare(b.name))),
    [sections, cls],
  );
  // New vs Continuing, from each student's session history: a student enrolled
  // in any session that began before the one being viewed is continuing, any
  // other is new to it. Read only once the filter is used.
  const enrollQ = useQuery({
    queryKey: ["enrollments", "all"],
    queryFn: () => fetchAllPages((limit, offset) => api.enrollments({ limit, offset }), 100_000),
    enabled: admKind !== "all",
  });
  const continuing = useMemo(() => {
    const viewed = years.find((y) => y.id === (year || currentYearId));
    if (!viewed || !enrollQ.data) return null;
    const key = (y: AcademicYear) => y.start_date || y.name;
    const earlier = new Set(years.filter((y) => key(y) < key(viewed)).map((y) => y.id));
    return new Set(enrollQ.data.items.filter((e) => earlier.has(e.academic_year_id)).map((e) => e.student_id));
  }, [years, year, currentYearId, enrollQ.data]);

  const BLOOD_GROUPS = ["A+", "A-", "B+", "B-", "O+", "O-", "AB+", "AB-"];
  const CATEGORIES = ["General", "OBC", "SC", "ST", "EWS"];

  const applyFilter = (setter: (v: string) => void) => (e: React.ChangeEvent<HTMLSelectElement>) => {
    setter(e.target.value);
    setPage(1);
  };
  // Changing a level resets the levels under it (a stale one could hide every result).
  const onYearChange = (e: React.ChangeEvent<HTMLSelectElement>) => { setYearF(e.target.value); setCls("all"); setSection("all"); setPage(1); };
  const onClassChange = (e: React.ChangeEvent<HTMLSelectElement>) => { setCls(e.target.value); setSection("all"); setPage(1); };
  function clearFilters() {
    setYearF(null); setCls("all"); setSection("all"); setStatus("all"); setGender("all"); setBloodF("all"); setCategoryF("all");
    setAdmFrom(""); setAdmTo(""); setAdmKind("all"); setQ(""); setPage(1);
  }
  const activeFilters = [cls, section, status, gender, bloodF, categoryF, admKind].filter((v) => v !== "all").length
    + (admFrom ? 1 : 0) + (admTo ? 1 : 0) + (q.trim() ? 1 : 0) + (year !== currentYearId ? 1 : 0);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((st) => {
      if (s && !(st.name.toLowerCase().includes(s) || st.admission.toLowerCase().includes(s) || st.roll.toLowerCase().includes(s) || st.email.toLowerCase().includes(s)))
        return false;
      // A student with no class yet has no session either; they stay in view so
      // they can be placed, rather than vanishing under the default session.
      if (year && st.yearId && st.yearId !== year) return false;
      if (cls !== "all" && st.classId !== cls) return false;
      if (section !== "all" && st.sectionId !== section) return false;
      if (status !== "all" && st.status !== status) return false;
      if (gender !== "all" && st.gender !== gender) return false;
      if (bloodF !== "all" && st.blood !== bloodF) return false;
      if (categoryF !== "all" && st.category !== categoryF) return false;
      // A date range leaves out a student with no date rather than guessing one.
      if (admFrom && (!st.admitted || st.admitted < admFrom)) return false;
      if (admTo && (!st.admitted || st.admitted > admTo)) return false;
      if (admKind !== "all" && continuing && continuing.has(st.id) !== (admKind === "continuing")) return false;
      return true;
    });
  }, [rows, q, year, cls, section, status, gender, bloodF, categoryF, admFrom, admTo, admKind, continuing]);

  // Selection survives paging but not a filter change: a selection made under one
  // filter is never acted on under another.
  const filterKey = [q, year, cls, section, status, gender, bloodF, categoryF, admFrom, admTo, admKind].join("|");
  useEffect(() => setSelected(new Set()), [filterKey]);
  const allMatchingSelected = filtered.length > 0 && filtered.every((s) => selected.has(s.id));
  const [bulkDelete, setBulkDelete] = useState(false);
  const bulkDeleteMut = useMutation({
    mutationFn: (ids: string[]) => api.bulkDeleteStudents({ ids }),
    onSuccess: (r) => {
      invalidate(); setBulkDelete(false); setSelected(new Set());
      notify(`${r.affected} student${r.affected === 1 ? "" : "s"} deleted${r.skipped ? ` · ${r.skipped} already inactive` : ""}`);
    },
    onError: (e) => { setBulkDelete(false); notify(errMsg(e)); },
  });

  const total = rows.length;
  const boys = rows.filter((s) => s.gender === "Male").length;
  const girls = rows.filter((s) => s.gender === "Female").length;
  // Everybody else: "Other", and the students whose gender was never recorded
  // (an admission conversion does not ask for one). Counted as the remainder
  // rather than by matching values, so a student can never fall between the
  // cards: Boys + Girls + this always equals Total.
  const otherGender = total - boys - girls;
  const uniqueClasses = new Set(rows.map((s) => s.className).filter(Boolean)).size;
  const uniqueSections = new Set(rows.map((s) => s.classSection).filter((v) => v !== "—")).size;
  const activeCount = rows.filter((s) => s.status === "Active").length;

  const pct = (n: number) => (total ? `${((n / total) * 100).toFixed(1)}%` : "—");
  const stats = [
    { label: "Total Students", value: total.toLocaleString(), sub: "Enrolled" },
    { label: "Boys", value: boys.toLocaleString(), sub: pct(boys) },
    { label: "Girls", value: girls.toLocaleString(), sub: pct(girls) },
    // Only when there is somebody to count: a school that records every
    // student's gender keeps the five cards it has always had.
    ...(otherGender > 0
      ? [{ label: "Other / not set", value: otherGender.toLocaleString(), sub: pct(otherGender) }]
      : []),
    { label: "Active", value: activeCount.toLocaleString(), sub: "Currently enrolled" },
    { label: "Active Classes", value: String(uniqueClasses), sub: `Across ${uniqueSections} Sections` },
  ];

  const pageCount = Math.max(1, Math.ceil(filtered.length / per));
  const cur = Math.min(page, pageCount);
  const start = (cur - 1) * per;
  const visible = filtered.slice(start, start + per);

  function exportCsv() {
    const head = ["Name", "Email", "Admission No", "Roll No", "Class-Section", "DOB", "Gender", "Contact", "Parent", "Status"];
    const body = filtered.map((s) =>
      [s.name, s.email, s.admission, s.roll, s.classSection, s.dob, s.gender, s.contact, s.parent, s.status]
        .map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","),
    );
    const blob = new Blob([[head.join(","), ...body].join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeSchool?.school_slug ?? "school"}-students.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Until the session history arrives, New / Continuing cannot be told apart.
  const isLoading = studentsQ.isLoading || (admKind !== "all" && !continuing && !enrollQ.isError);

  return (
    <>
      {/* Header + primary actions */}
      <PageTitle>{"All Students"}</PageTitle>
      {/* KPI cards, with the page's actions beside them */}
      <StatsBar
        actions={
          <>
            {/* Wraps, and each button keeps its label on one line: three fixed-height
                buttons on an unwrappable row are ~600px wide, so on a phone they were
                squeezed until their text broke out of their own borders and the last
                one ran off the screen. */}
            {/* Greyed out, with a not-allowed cursor, until a student is ticked: at half opacity
                it kept its blue label, border and hover, and read as a button that did nothing.
                The tooltip and cursor sit on a wrapper because a disabled button gets no mouse events. */}
            <span className={`inline-flex shrink-0 ${selected.size === 0 ? "cursor-not-allowed" : ""}`} title={selected.size === 0 ? "Select students to print ID cards" : undefined}>
              <button data-feedback="off" onClick={() => setPrintOpen(true)} disabled={selected.size === 0} aria-label={selected.size === 0 ? "Print ID Cards (select students first)" : undefined} className="inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-brand-200 bg-white px-5 text-sm font-semibold text-brand-700 transition enabled:hover:bg-brand-50 disabled:pointer-events-none disabled:border-slate-200 disabled:bg-slate-100 disabled:text-slate-400">
                <Printer className="h-4 w-4" /> Print ID Cards{selected.size > 0 ? ` (${selected.size})` : ""}
              </button>
            </span>
            {/* One importer: Bulk Import takes every detail of a student, any session,
                class or section, and keeps the file and who uploaded it. */}
            <Link href="/migration" data-testid="import-students-link" className="inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
              <Upload className="h-4 w-4" /> Import Students
            </Link>
            <button data-feedback="off" onClick={() => setModal("add")} className="inline-flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">
              <Plus className="h-4 w-4" /> Add Student
            </button>
          </>
        }
      >
        {stats.map((s) => <StatCard key={s.label} label={s.label} value={isLoading ? "—" : s.value} hint={s.sub} />)}
      </StatsBar>

      {/* Filter bar */}
      <Card className="mt-6">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-[220px] flex-1">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search by name, roll no., admission no..." className={`${inp} pl-10`} />
            </div>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Session</label>
            <select value={year} onChange={onYearChange} className={`${inp} w-40`}>
              <option value="">All Sessions</option>
              {years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.is_current ? " (current)" : ""}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Class</label>
            <select value={cls} onChange={onClassChange} className={`${inp} w-40`}>
              <option value="all">All Classes</option>
              {classOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Section</label>
            <select value={section} onChange={applyFilter(setSection)} disabled={cls === "all"} className={`${inp} w-40 disabled:bg-slate-50 disabled:text-slate-400`}>
              <option value="all">{cls === "all" ? "Pick a class first" : "All Sections"}</option>
              {sectionOptions.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Status</label>
            <select value={status} onChange={applyFilter(setStatus)} className={`${inp} w-36`}>
              <option value="all">All Status</option>
              <option value="Active">Active</option>
              <option value="Inactive">Inactive</option>
            </select>
          </div>
          <button data-feedback="off" onClick={() => setShowMore((v) => !v)} className={`inline-flex h-11 items-center gap-2 rounded-xl border px-4 text-sm font-semibold transition ${showMore ? "border-brand-300 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
            <SlidersHorizontal className="h-4 w-4 text-brand-600" /> More Filters
            {activeFilters > 0 && <span className="grid h-5 min-w-[20px] place-items-center rounded-full bg-gradient-to-r from-accent-400 to-accent-500 px-1 text-[10px] font-bold text-white">{activeFilters}</span>}
          </button>
        </div>

        {showMore && (
          <div className="mt-4 flex flex-wrap items-end gap-4 border-t border-slate-100 pt-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Gender</label>
              <select value={gender} onChange={applyFilter(setGender)} className={`${inp} w-40`}>
                <option value="all">All Genders</option>
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
                {/* The roster prints a dash for a student with no gender, so
                    that is the value this filter matches - without it the
                    "Other / not set" card names rows the table cannot list. */}
                <option value="—">Not recorded</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Blood Group</label>
              <select value={bloodF} onChange={applyFilter(setBloodF)} className={`${inp} w-40`}>
                <option value="all">All Blood Groups</option>
                {BLOOD_GROUPS.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Category</label>
              <select value={categoryF} onChange={applyFilter(setCategoryF)} className={`${inp} w-40`}>
                <option value="all">All Categories</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Admitted From</label>
              <input type="date" value={admFrom} max={admTo || undefined} onChange={(e) => { setAdmFrom(e.target.value); setPage(1); }} className={`${inp} w-44`} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Admitted To</label>
              <input type="date" value={admTo} min={admFrom || undefined} onChange={(e) => { setAdmTo(e.target.value); setPage(1); }} className={`${inp} w-44`} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Admission</label>
              <select value={admKind} onChange={applyFilter(setAdmKind)} className={`${inp} w-48`}>
                <option value="all">New &amp; Continuing</option>
                <option value="new">New this session</option>
                <option value="continuing">Continuing</option>
              </select>
              {enrollQ.isError && <p className="mt-1 text-xs text-rose-600">Couldn&apos;t load session history</p>}
            </div>
            {activeFilters > 0 && (
              <button data-feedback="off" onClick={clearFilters} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-ink-700 transition hover:bg-slate-50">
                <X className="h-4 w-4" /> Clear all
              </button>
            )}
          </div>
        )}
      </Card>

      {/* Table */}
      <Card className="mt-6">
        {selected.size > 0 && (
          <div className="mb-4">
            <BulkActionBar
              total={filtered.length}
              noun="students"
              selection={{
                ids: Array.from(selected),
                allMatching: allMatchingSelected,
                isSelected: (id) => selected.has(id),
                toggle: () => {},
                togglePage: () => {},
                pageState: visible.length > 0 && visible.every((s) => selected.has(s.id)) ? "all" : "some",
                selectAllMatching: () => setSelected(new Set(filtered.map((s) => s.id))),
                clear: () => setSelected(new Set()),
                count: () => selected.size,
              }}
            >
              <BulkDeleteButton onClick={() => setBulkDelete(true)} />
            </BulkActionBar>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-500">
            {isLoading ? "Loading…" : filtered.length === 0 ? "No students match your search" : `Showing ${start + 1} to ${Math.min(start + per, filtered.length)} of ${filtered.length.toLocaleString()} students`}
          </p>
          {/* Rows per page, the pager, then Export at the far right. Wraps: on a phone
              the controls plus a nine-button pager are
              far wider than the screen, and the tail of the pager used to be
              clipped away where nobody could reach it. */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <label className="flex items-center gap-2 text-sm text-slate-500">
              Rows per page
              <div className="relative">
                <select value={per} onChange={(e) => { setPer(Number(e.target.value)); setPage(1); }} aria-label="Rows per page"
                  className="h-9 appearance-none rounded-lg border border-slate-200 bg-white pl-3 pr-8 text-sm font-semibold text-slate-700 outline-none transition hover:bg-slate-50 focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
                  {PER_PAGE.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              </div>
            </label>
            <div className="ml-1 flex flex-wrap items-center justify-end gap-1">
              <button onClick={() => setPage((p) => Math.max(1, p - 1))} aria-label="Previous page" disabled={cur === 1} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
              {pageList(cur, pageCount).map((p, i) =>
                p === "…" ? (
                  <span key={`e${i}`} className="px-1 text-slate-400">…</span>
                ) : (
                  <button key={p} onClick={() => setPage(p)} className={p === cur ? "h-9 w-9 rounded-lg bg-brand-600 text-sm font-semibold text-white" : "h-9 w-9 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"}>{p}</button>
                ),
              )}
              <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} aria-label="Next page" disabled={cur === pageCount} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
            </div>
            <button data-feedback="off" onClick={exportCsv} className="ml-1 inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
              <Download className="h-4 w-4" /> Export
            </button>
          </div>
        </div>

        {studentsQ.isError ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-rose-500"><AlertTriangle className="h-6 w-6" /></span>
            <p className="font-semibold text-ink-800">Couldn’t load students</p>
            <p className="max-w-sm text-sm text-slate-500">{errMsg(studentsQ.error)}</p>
            <button data-feedback="off" onClick={() => studentsQ.refetch()} className="mt-1 inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">Retry</button>
          </div>
        ) : isLoading ? (
          <div className="flex items-center justify-center gap-3 py-20 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading students…</div>
        ) : total === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-600"><UsersRound className="h-6 w-6" /></span>
            <h2 className="text-lg font-bold text-ink-900">No students yet</h2>
            <p className="max-w-sm text-sm text-slate-500">Add your first student or import a class list to get started.</p>
            <button data-feedback="off" onClick={() => setModal("add")} className="mt-1 inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> Add Student</button>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[1100px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="py-3 pl-1 pr-3">
                    <input
                      type="checkbox"
                      aria-label="Select every student on this page"
                      className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200"
                      checked={visible.length > 0 && visible.every((s) => selected.has(s.id))}
                      onChange={(e) => setSelected((prev) => {
                        const next = new Set(prev);
                        visible.forEach((s) => (e.target.checked ? next.add(s.id) : next.delete(s.id)));
                        return next;
                      })}
                    />
                  </th>
                  <th className="py-3 pr-3 text-left font-medium">Student</th>
                  <th className="py-3 pr-3 text-left font-medium">Admission No.</th>
                  <th className="py-3 pr-3 text-left font-medium">Roll No.</th>
                  <th className="py-3 pr-3 text-left font-medium">Class - Section</th>
                  <th className="py-3 pr-3 text-left font-medium">Date of Birth</th>
                  <th className="py-3 pr-3 text-left font-medium">Gender</th>
                  <th className="py-3 pr-3 text-left font-medium">Contact</th>
                  <th className="py-3 pr-3 text-left font-medium">Parents</th>
                  <th className="py-3 pr-3 text-left font-medium">Status</th>
                  <th className="py-3 pr-1 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((s) => (
                  <tr key={s.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                    <td className="py-3.5 pl-1 pr-3">
                      <input
                        type="checkbox"
                        aria-label={`Select ${s.name}`}
                        className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200"
                        checked={selected.has(s.id)}
                        onChange={(e) => setSelected((prev) => {
                          const next = new Set(prev);
                          e.target.checked ? next.add(s.id) : next.delete(s.id);
                          return next;
                        })}
                      />
                    </td>
                    <td className="py-3.5 pr-3">
                      <StudentLink id={s.id} name={s.name} photoUrl={s.photoUrl} sub={s.email} />
                    </td>
                    <td className="py-3.5 pr-3 font-mono text-xs text-slate-500">{s.admission}</td>
                    <td className="py-3.5 pr-3 text-ink-700">{s.roll}</td>
                    <td className="py-3.5 pr-3 text-ink-700">{s.classSection}</td>
                    <td className="py-3.5 pr-3 text-ink-700">{s.dob}</td>
                    <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${genderStyles[s.gender] ?? "bg-slate-100 text-slate-500"}`}>{s.gender}</span></td>
                    <td className="py-3.5 pr-3 tabular-nums text-ink-700">{s.contact}</td>
                    <td className="py-3.5 pr-3 text-ink-700">{s.parent}</td>
                    <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[s.status]}`}>{s.status}</span></td>
                    <td className="py-3.5 pr-1">
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => router.push(`/students/${s.id}`)} title="View profile" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Eye className="h-4 w-4" /></button>
                        {canLoginAs && (
                          <button
                            onClick={() => { const r = rawById(s.id); if (r && s.status === "Active") setLoginAs(r); }}
                            disabled={s.status !== "Active"}
                            title={s.status === "Active" ? `Log in as ${s.name}` : "Inactive students can't be opened"}
                            aria-label={`Log in as ${s.name}`}
                            data-testid="login-as"
                            className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-accent-50 hover:text-accent-600 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-400"
                          ><LogIn className="h-4 w-4" /></button>
                        )}
                        <button onClick={() => { const r = rawById(s.id); if (r) setEditing(r); }} title="Edit" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                        <button onClick={() => { const r = rawById(s.id); if (r) setConfirmDelete(r); }} title="Delete" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                        <button onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu(menu?.id === s.id ? null : { id: s.id, active: s.status === "Active", x: b.right, y: b.bottom }); }} title="More actions" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><MoreVertical className="h-4 w-4" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && <tr><td colSpan={11} className="py-8 text-center text-sm text-slate-400">No students match your filters.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {bulkDelete && (
        <BulkDeleteDialog
          count={selected.size}
          noun={selected.size === 1 ? "student" : "students"}
          consequence="They are marked inactive and can no longer sign in. Their attendance, marks, fees and documents are kept, and each can be marked active again."
          allMatching={allMatchingSelected && filtered.length > visible.length}
          busy={bulkDeleteMut.isPending}
          onCancel={() => setBulkDelete(false)}
          onConfirm={() => bulkDeleteMut.mutate(Array.from(selected))}
        />
      )}

      {modal === "add" && (
        <AddStudentModal
          years={years}
          classes={classes}
          sections={sections}
          students={studentsQ.data?.items ?? []}
          saving={createMut.isPending}
          onClose={() => setModal(null)}
          onSave={(body, login) => createMut.mutate({ body, login: login ?? null })}
        />
      )}
      {editing && (
        <AddStudentModal
          editStudent={editing}
          years={years}
          classes={classes}
          sections={sections}
          students={studentsQ.data?.items ?? []}
          saving={updateMut.isPending}
          onClose={() => setEditing(null)}
          onSave={(body) => updateMut.mutate({ id: editing.id, body })}
        />
      )}
      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
          <div className="fixed z-50 w-44 rounded-xl border border-slate-100 bg-white py-1 shadow-xl" style={{ top: menu.y + 4, left: Math.max(8, menu.x - 176) }}>
            <button onClick={() => { const id = menu.id; setMenu(null); router.push(`/students/${id}`); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">View profile</button>
            <button onClick={() => { const r = rawById(menu.id); setMenu(null); if (r) setEditing(r); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Edit details</button>
            <button onClick={() => { const r = rawById(menu.id); setMenu(null); if (r) setCredsView(r); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Login details</button>
            {rawById(menu.id)?.user_id
              ? <button onClick={() => { const id = menu.id; setMenu(null); newPasswordMut.mutate(id); }} disabled={newPasswordMut.isPending} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">Generate new password</button>
              : <button onClick={() => { const id = menu.id; setMenu(null); loginMut.mutate(id); }} disabled={loginMut.isPending} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">Create login</button>}
            <button onClick={() => statusMut.mutate({ id: menu.id, status: menu.active ? "inactive" : "active" })} disabled={statusMut.isPending} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">{menu.active ? "Mark inactive" : "Mark active"}</button>
            <button onClick={() => { const r = rawById(menu.id); setMenu(null); if (r) setConfirmDelete(r); }} className="block w-full px-3.5 py-2 text-left text-sm font-medium text-rose-600 transition hover:bg-rose-50">Delete student</button>
          </div>
        </>
      )}

      {confirmDelete && (
        <ConfirmModal
          title="Delete student"
          message={`Delete ${`${confirmDelete.first_name} ${confirmDelete.last_name ?? ""}`.trim()} (Adm ${confirmDelete.admission_no})? This removes their login (they can no longer sign in and the email can be re-used) and marks them Inactive. All their records are kept.`}
          confirmLabel={deleteMut.isPending ? "Working…" : "Delete"}
          tone="danger"
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => deleteMut.mutate(confirmDelete.id)}
        />
      )}

      {credsView && (() => {
        const p = (credsView.profile ?? {}) as Record<string, unknown>;
        // The sign-in ADDRESS, never a typed-in username: sign-in only accepts
        // an email, so a username on this screen is the one credential that
        // cannot work.
        // A student's record carries the family's e-mail from the enquiry
        // whether or not anybody can sign in with it, so the address proves
        // nothing: the link to an account does.
        const email = credsView.user_id ? ((p.loginEmail as string) || (p.email as string) || "") : "";
        // Nothing to reveal: auth keeps a hash, and the clear-text copy this
        // used to read is no longer written. A new password is issued and
        // shown once.
        const password = "";
        const name = `${credsView.first_name} ${credsView.last_name ?? ""}`.trim();
        const id = credsView.id;
        return email ? (
          <LoginCredentialsModal title="Student login details" name={name} email={email} password={password} onClose={() => setCredsView(null)} />
        ) : (
          <ConfirmModal
            title="No login for this student"
            message="This student cannot sign in yet. Create one now: their own e-mail address if the school has it, otherwise an address made from their admission number. The password is shown once, to hand over."
            confirmLabel={loginMut.isPending ? "Working…" : "Create login"}
            onClose={() => setCredsView(null)}
            onConfirm={() => { setCredsView(null); loginMut.mutate(id); }}
          />
        );
      })()}

      {issued && (
        <LoginCredentialsModal
          title="Student login created"
          name={issued.name}
          email={issued.email}
          password={issued.password ?? undefined}
          existingLogin={!issued.password}
          onClose={() => setIssued(null)}
        />
      )}

      {printOpen && (
        <PrintIdCardsModal
          template={idTemplate}
          cards={selectedStudents.map(studentCardData)}
          onClose={() => setPrintOpen(false)}
          hasTemplate={!!templateQ.data?.value && Object.keys(templateQ.data.value).length > 0}
          options={idOptions}
        />
      )}

      {loginAs && (
        <ConfirmModal
          title={`Log in as ${loginAs.first_name} ${loginAs.last_name ?? ""}`.trim()}
          message={
            <span className="block space-y-2">
              <span className="block">The student portal opens in a new tab, signed in as {loginAs.first_name}. You stay signed in here.</span>
              <span className="block text-slate-500">Anything done there is done as {loginAs.first_name}. The visit ends after 30 minutes or when you press Exit, and it is recorded in the school&apos;s access log.</span>
            </span>
          }
          confirmLabel={opening ? "Opening…" : "Log in"}
          confirmIcon={<LogIn className="h-4 w-4" />}
          busy={opening}
          onClose={() => setLoginAs(null)}
          onConfirm={() => { void openAs(loginAs); }}
        />
      )}
      <Toast message={toast} />
    </>
  );
}

/* ---------- Helpers ---------- */

/** Resolve a class name + section name to a section_id from the school's real sections. */
function resolveSectionId(classes: SchoolClass[], sections: Section[], className: string, sectionName: string): string | null {
  const cl = classes.find((c) => c.name.toLowerCase() === className.toLowerCase() || c.name.toLowerCase() === `class ${className}`.toLowerCase());
  if (!cl) return null;
  const sec = sections.find((s) => s.class_id === cl.id && s.name.toLowerCase() === sectionName.toLowerCase());
  return sec?.id ?? null;
}

/**
 * Classes are per session, so "Class 5" by name alone could be last year's. A
 * class carrying no session shows under every one.
 */
function inSession(c: SchoolClass, yearId: string): boolean {
  return !yearId || !c.academic_year_id || c.academic_year_id === yearId;
}

function SessionSelect({ years, value, onChange, selectRef }: {
  years: AcademicYear[]; value: string; onChange: (yearId: string) => void;
  // So a failed submit can take the admin to this field like any other.
  selectRef?: (el: HTMLSelectElement | null) => void;
}) {
  return (
    <SelectBox selectRef={selectRef} value={value} onChange={(e) => onChange(e.target.value)} disabled={years.length === 0}>
      <option value="">{years.length === 0 ? "No sessions" : "Select session"}</option>
      {years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.is_current ? " (current)" : ""}</option>)}
    </SelectBox>
  );
}

/* ---------- Modals ---------- */

/** A prompt or a short form: a small centred box. Everything else fills the area beside the sidebar. */
function ModalShell({ title, subtitle, onClose, children, compact }: { title: string; subtitle: string; onClose: () => void; children: React.ReactNode; compact?: boolean }) {
  return (
    <div className={compact ? "fixed inset-0 z-50 flex items-center justify-center p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex"} role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div className={compact ? "relative z-10 flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl" : "relative z-10 flex h-full w-full flex-col overflow-hidden bg-white shadow-2xl"}>
        <div className="flex shrink-0 items-start justify-between border-b border-slate-100 px-6 py-5">
          <div>
            <h2 className="text-lg font-bold text-ink-900">{title}</h2>
            <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>
          </div>
          <button onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Sec({ children }: { children: React.ReactNode }) {
  return <p className="border-b border-slate-100 pb-2 text-xs font-bold uppercase tracking-wide text-brand-600">{children}</p>;
}

function Fld({ label, req, full, children }: { label: string; req?: boolean; full?: boolean; children: React.ReactNode }) {
  return (
    <div className={full ? "sm:col-span-2" : ""}>
      <label className="mb-1.5 block text-xs font-medium text-slate-500">
        {label} {req && <span className="text-red-500">*</span>}
      </label>
      {children}
    </div>
  );
}

const ADMISSION_DEFAULTS = {
  fullName: "", dob: "", gender: "male", bloodGroup: "", category: "General", nationality: "Indian", religion: "", aadhaar: "", photoUrl: "",
  yearId: "", classId: "", sectionId: "", rollNo: "", admissionNo: "", admissionDate: "", admissionType: "New", previousSchool: "",
  email: "", contact: "", address: "", city: "", state: "", pincode: "",
  fatherName: "", fatherOccupation: "", fatherContact: "", motherName: "", motherContact: "", guardianName: "", parentEmail: "",
  fatherAadhar: "", motherAadhar: "",
};

type FormState = typeof ADMISSION_DEFAULTS;

/** The form's three Aadhaar boxes: the name the API reports each under, and the form key. */
const AADHAAR_BOXES: [AadhaarField, "aadhaar" | "fatherAadhar" | "motherAadhar"][] = [
  ["studentAadhaar", "aadhaar"], ["fatherAadhar", "fatherAadhar"], ["motherAadhar", "motherAadhar"],
];

/** Full display name, normalized for alphabetical comparison. */
function studentSortKey(s: { first_name: string; last_name: string | null }): string {
  return `${s.first_name} ${s.last_name ?? ""}`.trim().toLowerCase();
}

/**
 * Roll number a student with `fullName` would get in a section, by the alphabetic
 * system: 1 + how many existing names sort before it. Used to preview the roll on
 * the admission form before the student is saved.
 */
function alphabeticRoll(fullName: string, sectionStudents: StudentRecord[]): string {
  const name = fullName.trim().toLowerCase();
  if (!name) return "";
  const before = sectionStudents.filter((s) => studentSortKey(s).localeCompare(name) < 0).length;
  return String(before + 1);
}

/**
 * Re-number every student in a section so roll numbers follow alphabetical name
 * order. The server does it in one transaction: this used to be a PATCH per
 * student, and because the new numbers are a permutation of the ones already in
 * use, every one of them was refused by the "one roll per section" rule and the
 * section was left half-renumbered (STU-016).
 */
async function resequenceSectionRolls(sectionId: string): Promise<void> {
  await api.resequenceSectionRolls(sectionId);
}

/** Build the createStudent payload (core columns + profile) from the form. */
function toStudentPayload(f: FormState, admissionNo: string, autoRoll = false): Record<string, unknown> {
  const [first, ...rest] = f.fullName.trim().split(/\s+/);
  const parent = f.fatherName.trim() || f.guardianName.trim() || f.motherName.trim() || "";
  const contact = f.contact.trim() || f.fatherContact.trim() || f.motherContact.trim() || "";
  return {
    admission_no: admissionNo,
    first_name: first || f.fullName.trim(),
    last_name: rest.join(" ") || null,
    gender: f.gender || null,
    date_of_birth: f.dob || null,
    // An auto-filled roll is a PREVIEW of the place this name will take — and
    // that place is held by whoever sorts there today, so sending it is asking
    // for the 409 that used to stop the admission dead. The student is admitted
    // without a number and the section is re-ordered a moment later, which is
    // what gives everyone, including them, their place (STU-016).
    roll_no: autoRoll ? null : f.rollNo.trim() || null,
    section_id: f.sectionId || null,
    academic_year_id: f.yearId || null,
    profile: {
      photoUrl: f.photoUrl || null,
      bloodGroup: f.bloodGroup, category: f.category, nationality: f.nationality, religion: f.religion, aadhaar: f.aadhaar,
      admissionType: f.admissionType, admissionDate: f.admissionDate, previousSchool: f.previousSchool,
      // Both spellings of the number, always. The admission form writes it to
      // BOTH `phone` and `contact`; this wrote only `contact`, so after one
      // edit the record held two different numbers and which one a screen
      // showed depended on which key it happened to read.
      email: f.email.trim(), contact, phone: contact, address: f.address, city: f.city, state: f.state, pincode: f.pincode,
      parent, fatherName: f.fatherName, fatherOccupation: f.fatherOccupation, fatherContact: f.fatherContact,
      motherName: f.motherName, motherContact: f.motherContact, guardianName: f.guardianName, parentEmail: f.parentEmail,
      fatherAadhar: f.fatherAadhar, motherAadhar: f.motherAadhar,
    },
  };
}

/**
 * The edit payload: only the fields this admin actually changed.
 *
 * The form holds the student's whole record, so sending all of it made every
 * save a full overwrite — and two admins with the record open in two tabs would
 * each silently revert the other's edit, because each was posting the values it
 * had loaded before the other saved. Posting the diff instead lets two edits to
 * different fields both survive, and leaves fields this form has no input for
 * untouched.
 */
function changedStudentPayload(before: FormState, after: FormState, admissionNo: string): Record<string, unknown> {
  const wasBody = toStudentPayload(before, before.admissionNo.trim() || admissionNo);
  const nowBody = toStudentPayload(after, admissionNo);
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

  const body: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(nowBody)) {
    if (key !== "profile" && !same(value, wasBody[key])) body[key] = value;
  }
  // The two halves of the name go together. Both sides of the diff re-split the
  // one Full Name box at its first space, which need not be where the record
  // splits it: "QA Student" + "One" reads back as "QA" + "Student One". Renamed
  // to "QA Student One QA", the first half looked unchanged, only the last was
  // sent, and the record became "QA Student" + "Student One QA" (XP-074).
  if ("first_name" in body || "last_name" in body) {
    body.first_name = nowBody.first_name;
    body.last_name = nowBody.last_name;
  }
  const wasProfile = (wasBody.profile ?? {}) as Record<string, unknown>;
  const nowProfile = (nowBody.profile ?? {}) as Record<string, unknown>;
  const profile: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(nowProfile)) {
    if (!same(value, wasProfile[key])) profile[key] = value;
  }
  if (Object.keys(profile).length > 0) body.profile = profile;
  return body;
}

/** Reverse of toStudentPayload: fill the admission form from an existing student (edit mode). */
function studentToForm(s: StudentRecord, sections: Section[]): FormState {
  const p = (s.profile ?? {}) as Record<string, string | undefined>;
  const classId = sections.find((x) => x.id === s.section_id)?.class_id ?? "";
  return {
    ...ADMISSION_DEFAULTS,
    fullName: `${s.first_name} ${s.last_name ?? ""}`.trim(),
    dob: s.date_of_birth ?? "",
    gender: s.gender ?? "male",
    bloodGroup: p.bloodGroup ?? "", category: p.category ?? "General", nationality: p.nationality ?? "Indian",
    religion: p.religion ?? "", aadhaar: p.aadhaar ?? "", photoUrl: p.photoUrl ?? "",
    yearId: s.academic_year_id ?? "", classId, sectionId: s.section_id ?? "", rollNo: s.roll_no ?? "", admissionNo: s.admission_no ?? "",
    admissionDate: p.admissionDate ?? "", admissionType: p.admissionType ?? "New", previousSchool: p.previousSchool ?? "",
    email: p.email ?? "", contact: p.contact ?? "", address: p.address ?? "", city: p.city ?? "", state: p.state ?? "", pincode: p.pincode ?? "",
    fatherName: p.fatherName ?? "", fatherOccupation: p.fatherOccupation ?? "", fatherContact: p.fatherContact ?? "",
    motherName: p.motherName ?? "", motherContact: p.motherContact ?? "", guardianName: p.guardianName ?? "", parentEmail: p.parentEmail ?? "",
    fatherAadhar: p.fatherAadhar ?? "", motherAadhar: p.motherAadhar ?? "",
  };
}

function AddStudentModal({ years, classes, sections, students, saving, onClose, onSave, editStudent }: {
  years: AcademicYear[]; classes: SchoolClass[]; sections: Section[]; students: StudentRecord[]; saving: boolean;
  onClose: () => void;
  // login: on Add only — null for no login, else the typed password (blank = generated).
  onSave: (body: Record<string, unknown>, login?: { password?: string } | null) => void;
  editStudent?: StudentRecord;
}) {
  const isEdit = !!editStudent;
  const [makeLogin, setMakeLogin] = useState(true);
  const [loginPassword, setLoginPassword] = useState("");
  // The record as it was when this dialog opened, kept so a save can post only
  // what changed (see changedStudentPayload).
  const [opened] = useState<FormState>(() =>
    editStudent
      ? (() => {
          // An older record may carry no session of its own; its class's is the one it is in.
          const form = studentToForm(editStudent, sections);
          return form.yearId ? form : { ...form, yearId: classes.find((c) => c.id === form.classId)?.academic_year_id ?? "" };
        })()
      : { ...ADMISSION_DEFAULTS, yearId: years.find((y) => y.is_current)?.id ?? "" },
  );
  const [f, setF] = useState<FormState>(opened);
  const [error, setError] = useState("");
  // A new admission joins the school's current session unless another is picked.
  // The sessions may still be loading when the dialog opens.
  const currentYearId = years.find((y) => y.is_current)?.id ?? "";
  useEffect(() => {
    if (!isEdit && currentYearId) setF((prev) => (prev.yearId ? prev : { ...prev, yearId: currentYearId }));
  }, [isEdit, currentYearId]);
  const sessionClasses = useMemo(
    () => classes.filter((c) => inSession(c, f.yearId)).sort(compareClasses),
    [classes, f.yearId],
  );
  // Once the admin types a roll number by hand, stop auto-filling it. In edit mode
  // we keep the student's existing roll rather than recomputing it.
  const [rollTouched, setRollTouched] = useState(isEdit);
  // The same rule for the admission number, and for the same reason — except
  // that this one is the SERVER's to issue. The dialog used to compute it in
  // the browser as "ADM-<year>-<number of students + 1>", which is not the next
  // free number and was never the school's own series: the moment a student had
  // been removed, or the series had moved on without the roster, the form
  // offered a number somebody already held and the save came back "This record
  // conflicts with an existing one" (STU-017). Start Admission and Admission
  // Settings have both read the real one from /students/next-admission-no for a
  // while; this is the last page that guessed.
  const [admissionTouched, setAdmissionTouched] = useState(isEdit);
  const nextNoQ = useQuery({
    queryKey: ["next-admission-no"],
    queryFn: () => api.nextAdmissionNo(),
    enabled: !isEdit,
  });
  // Shown, not reserved: two dialogs open at once see the same number, and each
  // save is still issued its own below.
  useEffect(() => {
    const preview = nextNoQ.data?.admission_no;
    if (!isEdit && !admissionTouched && preview) {
      setF((prev) => (prev.admissionNo === preview ? prev : { ...prev, admissionNo: preview }));
    }
  }, [isEdit, admissionTouched, nextNoQ.data?.admission_no]);
  const set = (k: keyof FormState, v: string) => {
    setF((prev) => ({ ...prev, [k]: v }));
    setError("");
    const box = AADHAAR_BOXES.find(([, key]) => key === k)?.[0];
    if (box) setAadhaarErr((prev) => (prev[box] ? { ...prev, [box]: undefined } : prev));
  };

  // "Require Aadhaar at admission" (Admission Settings, on unless the school
  // turned it off): the student's, father's and mother's numbers, each refused
  // beside its own box. The API applies the same rule.
  const requireAadhaar = useRequireAadhaar();
  const [aadhaarErr, setAadhaarErr] = useState<AadhaarErrors>({});
  const aadhaarInput = (box: AadhaarField, k: "aadhaar" | "fatherAadhar" | "motherAadhar") => (
    <>
      <input
        ref={(el) => { fieldRefs.current[k] = el; }}
        value={f[k]}
        onChange={(e) => set(k, e.target.value)}
        placeholder="XXXX XXXX XXXX"
        inputMode="numeric"
        aria-required={requireAadhaar || undefined}
        aria-invalid={aadhaarErr[box] ? true : undefined}
        className={aadhaarErr[box] ? `${inp} border-red-300 focus:border-red-400 focus:ring-red-100` : inp}
      />
      {aadhaarErr[box] && <p className="mt-1 text-xs font-semibold text-red-600" role="alert">{aadhaarErr[box]}</p>}
    </>
  );

  // The fields a failed submit can be about. This dialog is ~2,100px of form in
  // a 400px scroll box, so naming the problem is not the same as showing it:
  // the message used to be appended at the very bottom while the form sat at
  // the top, and from the admin's seat the button simply did nothing (STU-019).
  const fieldRefs = useRef<Record<string, HTMLElement | null>>({});
  function fail(message: string, field: string) {
    setError(message);
    const el = fieldRefs.current[field];
    // Focus alone would scroll it into view, but `block: "center"` puts it
    // where it can be read rather than flush against the dialog's edge.
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus({ preventScroll: true });
  }

  const classSections = useMemo(() => sections.filter((s) => s.class_id === f.classId), [sections, f.classId]);

  // Roll number auto-filled by the alphabetic system: the student's rank by name
  // within the chosen section. Recomputes as the name or section changes.
  const sectionStudents = useMemo(() => students.filter((s) => s.section_id === f.sectionId), [students, f.sectionId]);
  const autoRoll = useMemo(
    () => (f.sectionId ? alphabeticRoll(f.fullName, sectionStudents) : ""),
    [f.sectionId, f.fullName, sectionStudents],
  );
  useEffect(() => {
    if (!rollTouched) setF((prev) => (prev.rollNo === autoRoll ? prev : { ...prev, rollNo: autoRoll }));
  }, [autoRoll, rollTouched]);

  const pinCheck = usePincodeCheck(f.pincode, f.state, f.city);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.fullName.trim()) return fail("Student's full name is required.", "fullName");
    // Only when it was typed: an untouched field is the server's to fill, so an
    // empty one here means "issue the next one", not "the admin forgot".
    if (admissionTouched && !f.admissionNo.trim()) return fail("Admission number is required.", "admissionNo");
    if (years.length > 0 && !f.yearId && (!isEdit || opened.yearId)) return fail("Session is required — pick the session this student is admitted in.", "yearId");
    if (!isEdit && makeLogin && loginPassword && loginPassword.length < 6) return fail("The login password needs at least 6 characters.", "loginPassword");
    // A number typed here must be a real 10-digit mobile. One already on the
    // record and left alone is not re-judged, so an older entry cannot block
    // an unrelated edit (BUG-010).
    for (const [k, who] of [["contact", "Contact number"], ["fatherContact", "Father's contact"], ["motherContact", "Mother's contact"]] as const) {
      const v = f[k].trim();
      if (v && v !== opened[k].trim() && !isIndianPhone(v)) return fail(`${who} must be a valid 10-digit Indian mobile number.`, k);
    }
    if (requireAadhaar) {
      // On an edit only a number the admin changed is judged, as the API does,
      // so a student admitted before the setting can still be edited.
      const judged = AADHAAR_BOXES.filter(([, k]) => !isEdit || cleanAadhaar(f[k]) !== cleanAadhaar(opened[k])).map(([box]) => box);
      const bad = aadhaarErrors({ studentAadhaar: f.aadhaar, fatherAadhar: f.fatherAadhar, motherAadhar: f.motherAadhar }, judged);
      setAadhaarErr(bad);
      const first = AADHAAR_BOXES.find(([box]) => bad[box]);
      if (first) return fail(bad[first[0]]!, first[1]);
    }
    // A pincode that is not in the chosen state (or does not exist) is refused;
    // one already on the record and left alone, with its state, is not re-judged.
    if (pinCheck.blocks && (f.pincode.trim() !== opened.pincode.trim() || f.state !== opened.state)) return fail(pinCheck.text, "pincode");
    if (isEdit) return onSave(changedStudentPayload(opened, f, f.admissionNo.trim()));
    // A number the admin typed is sent as theirs; the previewed one is NOT sent
    // back, so the server allocates from its series under the row lock it holds
    // for exactly this. Two clerks admitting at the same moment then get two
    // numbers rather than one number and a conflict.
    onSave(
      toStudentPayload(f, admissionTouched ? f.admissionNo.trim() : "", !rollTouched),
      makeLogin ? { password: loginPassword || undefined } : null,
    );
  }

  const noClasses = classes.length === 0;

  return (
    <ModalShell title={isEdit ? "Edit Student" : "Add Student"} subtitle={isEdit ? "Update details" : "New admission"} onClose={onClose}>
      <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
        <div className="min-h-0 flex-1 space-y-7 overflow-y-auto px-6 py-5">
          {/* Student details */}
          <div className="space-y-4">
            <Sec>Student Details</Sec>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <PhotoPicker
                  value={f.photoUrl}
                  onChange={(url) => set("photoUrl", url)}
                  label="Student Photo"
                  hint="Optional — shown on the student list and ID cards."
                />
              </div>
              <Fld label="Full Name" req full>
                <input
                  autoFocus
                  ref={(el) => { fieldRefs.current.fullName = el; }}
                  value={f.fullName}
                  onChange={(e) => set("fullName", e.target.value)}
                  placeholder="e.g. Aarav Sharma"
                  className={inp}
                />
              </Fld>
              <Fld label="Date of Birth"><input type="date" max={today()} value={f.dob} onChange={(e) => set("dob", e.target.value)} className={inp} /></Fld>
              <Fld label="Gender">
                <SelectBox value={f.gender} onChange={(e) => set("gender", e.target.value)}>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </SelectBox>
              </Fld>
              <Fld label="Blood Group">
                <SelectBox value={f.bloodGroup} onChange={(e) => set("bloodGroup", e.target.value)} className={f.bloodGroup ? "" : "text-slate-400"}>
                  {["", ...BLOOD_GROUPS].map((b) => <option key={b} value={b} className="text-ink-800">{b || "Select"}</option>)}
                </SelectBox>
              </Fld>
              <Fld label="Category">
                <SelectBox value={f.category} onChange={(e) => set("category", e.target.value)}>
                  {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                </SelectBox>
              </Fld>
              <Fld label="Nationality"><input value={f.nationality} onChange={(e) => set("nationality", e.target.value)} placeholder="Indian" className={inp} /></Fld>
              {/* A list, like Start Admission's (BUG-009). A value saved as free
                  text before is kept and shown as one of the choices. */}
              <Fld label="Religion">
                <SelectBox value={f.religion} onChange={(e) => set("religion", e.target.value)} className={f.religion ? "" : "text-slate-400"}>
                  <option value="" className="text-ink-800">Select</option>
                  {(f.religion && !RELIGIONS.includes(f.religion) ? [f.religion, ...RELIGIONS] : RELIGIONS).map((r) => <option key={r} value={r} className="text-ink-800">{r}</option>)}
                </SelectBox>
              </Fld>
              <Fld label="Aadhaar / ID No." req={requireAadhaar} full>{aadhaarInput("studentAadhaar", "aadhaar")}</Fld>
            </div>
          </div>

          {/* Academic */}
          <div className="space-y-4">
            <Sec>Academic Details</Sec>
            {noClasses && (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
                No classes are set up yet. You can still admit the student now and assign a class later from Setup → Classes &amp; Sections.
              </p>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Fld label="Session" req={years.length > 0} full>
                <SessionSelect
                  years={years}
                  value={f.yearId}
                  selectRef={(el) => { fieldRefs.current.yearId = el; }}
                  onChange={(id) => { set("yearId", id); set("classId", ""); set("sectionId", ""); }}
                />
              </Fld>
              <Fld label="Class">
                <SelectBox value={f.classId} onChange={(e) => { set("classId", e.target.value); set("sectionId", ""); }} disabled={noClasses}>
                  <option value="">{noClasses ? "No classes" : sessionClasses.length === 0 ? "No classes in this session" : "Select class"}</option>
                  {sessionClasses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </SelectBox>
              </Fld>
              <Fld label="Section">
                <SelectBox value={f.sectionId} onChange={(e) => set("sectionId", e.target.value)} disabled={!f.classId || classSections.length === 0}>
                  <option value="">{!f.classId ? "Select class first" : classSections.length === 0 ? "No sections" : "Select section"}</option>
                  {classSections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}
                </SelectBox>
              </Fld>
              <Fld label="Admission No." req>
                <input
                  ref={(el) => { fieldRefs.current.admissionNo = el; }}
                  value={f.admissionNo}
                  onChange={(e) => { setAdmissionTouched(true); set("admissionNo", e.target.value); }}
                  // A hint, never a number: a cleared field showing "ADM-2026-0001"
                  // in grey read as filled in (STU-020). "Reset to auto" below
                  // offers the next number in the series.
                  placeholder="Type an admission number"
                  className={inp}
                />
                {!isEdit && (
                  admissionTouched
                    ? nextNoQ.data?.admission_no && (
                        <button
                          type="button"
                          onClick={() => { setAdmissionTouched(false); set("admissionNo", nextNoQ.data!.admission_no); }}
                          className="mt-1 text-[11px] font-medium text-brand-600 hover:underline"
                        >
                          ↺ Reset to auto ({nextNoQ.data.admission_no})
                        </button>
                      )
                    : <p className="mt-1 text-[11px] text-slate-400">Issued from the school&apos;s own series when you save.</p>
                )}
              </Fld>
              <Fld label="Roll No.">
                <input value={f.rollNo} onChange={(e) => { set("rollNo", e.target.value); setRollTouched(true); }} placeholder={f.sectionId ? "Auto by name (A→Z)" : "Select section first"} className={inp} />
                {f.sectionId && (
                  rollTouched
                    ? <button type="button" onClick={() => { setRollTouched(false); set("rollNo", autoRoll); }} className="mt-1 text-[11px] font-medium text-brand-600 hover:underline">↺ Reset to auto ({autoRoll})</button>
                    : f.fullName.trim() && <p className="mt-1 text-[11px] text-slate-400">Auto-assigned alphabetically. Section is re-ordered A→Z on save.</p>
                )}
              </Fld>
              <Fld label="Admission Date"><input type="date" value={f.admissionDate} onChange={(e) => set("admissionDate", e.target.value)} className={inp} /></Fld>
              <Fld label="Admission Type">
                <SelectBox value={f.admissionType} onChange={(e) => set("admissionType", e.target.value)}>
                  {ADMISSION_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                </SelectBox>
              </Fld>
              <Fld label="Previous School" full><input value={f.previousSchool} onChange={(e) => set("previousSchool", e.target.value)} placeholder="If any" className={inp} /></Fld>
            </div>
          </div>

          {/* Contact & address */}
          <div className="space-y-4">
            <Sec>Contact &amp; Address</Sec>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Fld label="Email"><input type="email" value={f.email} onChange={(e) => set("email", e.target.value)} placeholder="student@email.com" className={inp} /></Fld>
              {/* Digits only, ten at most, as on Start Admission (BUG-010). */}
              <Fld label="Contact No."><div ref={(el) => { fieldRefs.current.contact = el?.querySelector("input") ?? el; }}><PhoneInput value={f.contact} onChange={(v) => set("contact", v)} placeholder="10-digit mobile number" /></div></Fld>
              <Fld label="Residential Address" full><textarea value={f.address} onChange={(e) => set("address", e.target.value)} rows={2} placeholder="House no., street, area" className={inp} /></Fld>
              {/* State, then a city of that state; a city the list lacks can
                  still be typed, and a state saved as free text still shows (BUG-011). */}
              <Fld label="State">
                <SearchSelect
                  value={stateValue(f.state)}
                  onChange={(v) => { setF((prev) => ({ ...prev, state: v, city: cityForState(v, prev.city) })); setError(""); }}
                  options={STATE_OPTIONS}
                  placeholder="Select state"
                  searchPlaceholder="Search state…"
                  emptyText="No state matches"
                  showUnlisted
                />
              </Fld>
              <Fld label="City">
                <SearchSelect
                  value={f.city}
                  onChange={(v) => set("city", v)}
                  options={cityOptions(f.state)}
                  placeholder={f.state ? "Select city" : "Select state first"}
                  searchPlaceholder="Search city…"
                  emptyText="Not listed — type it to use it"
                  disabled={!f.state && !f.city}
                  allowCustom
                />
              </Fld>
              <Fld label="Pincode">
                <input ref={(el) => { fieldRefs.current.pincode = el; }} value={f.pincode} onChange={(e) => set("pincode", e.target.value.replace(/\D/g, "").slice(0, 6))} inputMode="numeric" maxLength={6} placeholder="e.g. 411001" className={inp} />
                <PinNote check={pinCheck} />
              </Fld>
            </div>
          </div>

          {/* Parent / guardian */}
          <div className="space-y-4">
            <Sec>Parent / Guardian</Sec>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <Fld label="Father's Name"><input value={f.fatherName} onChange={(e) => set("fatherName", e.target.value)} placeholder="e.g. Rohit Sharma" className={inp} /></Fld>
              <Fld label="Father's Contact"><div ref={(el) => { fieldRefs.current.fatherContact = el?.querySelector("input") ?? el; }}><PhoneInput value={f.fatherContact} onChange={(v) => set("fatherContact", v)} placeholder="10-digit mobile number" /></div></Fld>
              <Fld label="Father's Occupation"><input value={f.fatherOccupation} onChange={(e) => set("fatherOccupation", e.target.value)} placeholder="e.g. Engineer" className={inp} /></Fld>
              <Fld label="Mother's Name"><input value={f.motherName} onChange={(e) => set("motherName", e.target.value)} placeholder="e.g. Priya Sharma" className={inp} /></Fld>
              <Fld label="Mother's Contact"><div ref={(el) => { fieldRefs.current.motherContact = el?.querySelector("input") ?? el; }}><PhoneInput value={f.motherContact} onChange={(v) => set("motherContact", v)} placeholder="10-digit mobile number" /></div></Fld>
              <Fld label="Guardian (if different)"><input value={f.guardianName} onChange={(e) => set("guardianName", e.target.value)} placeholder="Optional" className={inp} /></Fld>
              <Fld label="Parent Email" full><input type="email" value={f.parentEmail} onChange={(e) => set("parentEmail", e.target.value)} placeholder="parent@email.com" className={inp} /></Fld>
              {/* After Parent Email so Upload Student's sheet keeps the form's order with these two columns last. */}
              <Fld label="Father's Aadhaar" req={requireAadhaar}>{aadhaarInput("fatherAadhar", "fatherAadhar")}</Fld>
              <Fld label="Mother's Aadhaar" req={requireAadhaar}>{aadhaarInput("motherAadhar", "motherAadhar")}</Fld>
            </div>
          </div>

          {/* Student Portal login — on Add only; an existing student's is managed from the row menu. */}
          {!isEdit && (
            <div className="space-y-4">
              <Sec>Student Login</Sec>
              <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                <input type="checkbox" checked={makeLogin} onChange={(e) => setMakeLogin(e.target.checked)} className="h-4 w-4 accent-brand-600" />
                Create a Student Portal login
              </label>
              {makeLogin && (
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <Fld label="Password">
                    <input
                      ref={(el) => { fieldRefs.current.loginPassword = el; }}
                      value={loginPassword}
                      onChange={(e) => { setLoginPassword(e.target.value); setError(""); }}
                      placeholder="Leave blank to auto-generate"
                      autoComplete="new-password"
                      className={inp}
                    />
                  </Fld>
                  <p className="self-end pb-2 text-xs text-slate-500">
                    The username is the student&apos;s email above, or one made from the admission number. Both are shown once after saving.
                  </p>
                </div>
              )}
            </div>
          )}

        </div>

        {/* Beside the button that was pressed, on the bar that does not scroll:
            an error the admin has to go looking for is an error they do not
            see. */}
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 border-t border-slate-100 bg-white px-6 py-4">
          {error && <p role="alert" className="mr-auto text-sm font-medium text-red-600">{error}</p>}
          {/* The other way in (Principal BUG-005): Bulk Import's template has these same fields. */}
          {!isEdit && !error && (
            <Link href="/migration" data-testid="add-upload-link" className="mr-auto inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:underline">
              <Upload className="h-4 w-4" /> Admitting many? Bulk Import takes these fields from a sheet
            </Link>
          )}
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          {/* The dialog does both jobs, so the button has to say which one it is
              about to do: editing a pupil offered "+ Add Student", which reads
              like it is about to admit a second child. */}
          <button type="submit" disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : isEdit ? <Save className="h-4 w-4" /> : <Plus className="h-4 w-4" />} {saving ? "Saving…" : isEdit ? "Save Changes" : "Add Student"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
