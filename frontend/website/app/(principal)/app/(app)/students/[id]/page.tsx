"use client";

import { useMemo, useState, type ReactNode } from "react";
import Link from "@principal/link";
import { useParams } from "@principal/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  BadgeCheck,
  CakeSlice,
  ChevronDown,
  CreditCard,
  FileText,
  GraduationCap,
  History,
  IdCard,
  IndianRupee,
  ListChecks,
  Mail,
  MapPin,
  Phone,
  ReceiptText,
  UserRound,
  Users,
  Wallet,
} from "lucide-react";
import { api, type Invoice } from "@skolar/api";
import { CustomFieldReadout, hasCustomFieldValues, type CustomFieldValues } from "@skolar/ui";
import { Avatar, Spinner, Badge } from "@principal/components/ui";
import { deriveInvoiceStatus, liveInvoices } from "@principal/lib/fees";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { StudentDocumentVault } from "@principal/components/StudentDocumentVault";
import { sessionRange, StudentAttendanceTab, StudentConductTab, StudentProgressTiles, StudentResultsTab } from "./StudentProgress";

const inr = (n: number) => `₹${Math.max(0, Math.round(n)).toLocaleString("en-IN")}`;
const num = (s: string | null | undefined) => Number(s ?? 0);
function fmtDate(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}
function tone(s: string): "green" | "amber" | "brand" | "slate" {
  if (s === "paid") return "green";
  if (s === "partial") return "brand";
  if (s === "pending" || s === "unpaid") return "amber";
  return "slate";
}
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** How a past session ended, in the words a school uses. */
const ENROLLMENT_STATUS: Record<string, string> = {
  active: "Enrolled", promoted: "Promoted", transferred: "Transferred",
  withdrawn: "Withdrawn", completed: "Completed", cancelled: "Cancelled",
};

/* ── Building blocks: a bordered panel, its heading, an icon row, a label/value row ── */

function Panel({ className = "", children, testId }: { className?: string; children: ReactNode; testId?: string }) {
  return (
    <section data-testid={testId} className={`min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>
      {children}
    </section>
  );
}

function PanelHead({ icon, title, action }: { icon?: ReactNode; title: string; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-900">
        {icon && <span className="text-brand-600">{icon}</span>}
        {title}
      </h2>
      {action}
    </div>
  );
}

/** An icon in a soft tile, the label small above the value — as on a contact card. */
function IconRow({ icon, label, value, wrap }: { icon: ReactNode; label: string; value: ReactNode; wrap?: boolean }) {
  return (
    <div className="flex items-center gap-4 py-2.5">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500">{icon}</span>
      <div className="min-w-0">
        <p className="text-xs text-slate-500">{label}</p>
        <p className={`text-sm font-medium text-ink-900 ${wrap ? "break-words" : "truncate"}`}>{value}</p>
      </div>
    </div>
  );
}

/** Label on the left, value on the right, one fact per line. */
function KeyValue({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6 py-2.5">
      <dt className="shrink-0 text-sm text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-right text-sm font-medium text-ink-900">{value}</dd>
    </div>
  );
}

/** A figure with what it counts, and a coloured icon tile on the right. */
function StatTile({ label, value, icon, tint }: { label: string; value: ReactNode; icon: ReactNode; tint: string }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="min-w-0">
        <p className="text-sm text-slate-500">{label}</p>
        <p className="mt-2 truncate text-2xl font-bold tabular-nums text-ink-900">{value}</p>
      </div>
      <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white shadow-sm ${tint}`}>{icon}</span>
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const on = status === "active";
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold ${on ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${on ? "bg-emerald-500" : "bg-slate-400"}`} />
      {cap(status)}
    </span>
  );
}

function Chip({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700">{children}</span>;
}

/** The student's photo, or their initials on a brand tile when there is none. */
function ProfileTile({ name, photoUrl }: { name: string; photoUrl: string | null }) {
  const [ok, setOk] = useState(true);
  const letters = name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0] ?? "").join("").toUpperCase();
  return (
    <span className="relative grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-xl font-bold text-white shadow-sm">
      {photoUrl && ok ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photoUrl} alt={name} onError={() => setOk(false)} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        letters || <UserRound className="h-7 w-7" />
      )}
    </span>
  );
}

type Tab = "overview" | "attendance" | "results" | "conduct" | "identifiers" | "guardians" | "fees" | "documents" | "history";

export default function StudentProfilePage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const [tab, setTab] = useState<Tab>("overview");

  const studentQ = useQuery({ queryKey: ["student", id], queryFn: () => api.student(id), enabled: !!id });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const invoicesQ = useQuery({ queryKey: ["student-invoices", id], queryFn: () => api.invoicesForStudent(id), enabled: !!id });
  const guardiansQ = useQuery({ queryKey: ["student-guardians", id], queryFn: () => api.studentGuardians(id), enabled: !!id });
  const historyQ = useQuery({ queryKey: ["promotion-history", id], queryFn: () => api.moduleRecords("promotion-history"), enabled: !!id });
  // Where promotions are recorded now: one enrollment per session, the old one
  // marked promoted (students/promote). This page read only the older
  // "promotion-history" records, which promotion stopped writing, so a pupil
  // promoted since showed "No class history" (STU-083).
  const enrollmentsQ = useQuery({ queryKey: ["student-enrollments", id], queryFn: () => api.studentEnrollments(id), enabled: !!id });
  // A student can pick up a bus two ways: typed on the admission form (which
  // lands in the profile JSON) or assigned on Transport → Assign Student To
  // Route (which is a real assignment row). Only the first was read here, so a
  // student put on a route by the transport office read "Transport —" on their
  // own profile while the fee panel below it billed them for that very route.
  const transportQ = useQuery({ queryKey: ["transport-assign"], queryFn: () => api.transportAssignments(), enabled: !!id });
  const routesQ = useQuery({ queryKey: ["transport-routes"], queryFn: () => api.transportRoutes(), enabled: !!id });
  // The school's own student fields (Setup → Custom Fields). Collected on the
  // admission form and stored under profile.custom; shown here so an answer the
  // school asked for is readable after admission, not only in an export.
  const customQ = useQuery({ queryKey: ["custom-fields", "student"], queryFn: () => api.customFields("student") });
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });

  // The Session picker: the sessions this student was enrolled in, newest first.
  // Picking a past one shows that year's class, attendance, marks, records and
  // invoices; the chip was a plain label, so a principal could not look back.
  const [yearId, setYearId] = useState("");
  const sessions = useMemo(() => {
    const years = new Map((yearsQ.data?.items ?? []).map((y) => [y.id, y]));
    const seen = new Set<string>();
    return [...(enrollmentsQ.data ?? [])]
      .sort((a, b) => Number(b.is_current) - Number(a.is_current))
      .filter((e) => !seen.has(e.academic_year_id) && !!seen.add(e.academic_year_id))
      .map((e) => {
        const y = years.get(e.academic_year_id);
        return { enrollment: e, range: sessionRange({ name: e.session_name ?? y?.name, start_date: y?.start_date, end_date: y?.end_date }, e.is_current) };
      })
      .sort((a, b) => b.range.from.localeCompare(a.range.from));
  }, [enrollmentsQ.data, yearsQ.data]);
  const picked = useMemo(
    () => sessions.find((s) => s.enrollment.academic_year_id === yearId) ?? sessions.find((s) => s.enrollment.is_current) ?? sessions[0] ?? null,
    [sessions, yearId],
  );
  // No enrollment on file: the school's current session, as before.
  const schoolCurrent = (yearsQ.data?.items ?? []).find((y) => y.is_current);
  const range = useMemo(() => picked?.range ?? sessionRange(schoolCurrent, true), [picked, schoolCurrent]);
  const pastEnrollment = picked && !picked.enrollment.is_current ? picked.enrollment : null;

  const student = studentQ.data;
  const section = useMemo(
    () => (sectionsQ.data?.items ?? []).find((s) => s.id === student?.section_id),
    [sectionsQ.data, student],
  );
  const klass = useMemo(
    () => (classesQ.data?.items ?? []).find((c) => c.id === section?.class_id),
    [classesQ.data, section],
  );
  const promotions = useMemo(
    () =>
      (historyQ.data ?? [])
        .map((r) => r.data as Record<string, string>)
        .filter((d) => d.student_id === id)
        .sort((a, b) => String(b.promoted_at ?? "").localeCompare(String(a.promoted_at ?? ""))),
    [historyQ.data, id],
  );
  const busRide = useMemo(() => {
    const assignment = (transportQ.data ?? []).find((a) => a.student_id === id);
    if (!assignment) return "";
    const route = (routesQ.data ?? []).find((r) => r.id === assignment.route_id);
    return [route?.name, route?.vehicle_no && `Bus ${route.vehicle_no}`, assignment.stop_name && `Stop ${assignment.stop_name}`]
      .filter(Boolean)
      .join(" · ");
  }, [transportQ.data, routesQ.data, id]);

  // An invoice belongs to the session its due date (else its issue date) falls in;
  // the current session also carries what is still owed from earlier ones.
  const invoices: Invoice[] = useMemo(() => {
    const all = invoicesQ.data?.items ?? [];
    return all.filter((i) => {
      const d = (i.due_date ?? i.created_at ?? "").slice(0, 10);
      if (range.current) return !d || d >= range.from || num(i.amount) - num(i.amount_paid) > 0;
      return d >= range.from && d <= range.to;
    });
  }, [invoicesQ.data, range]);
  const fees = useMemo(() => {
    // Cancelled invoices stay in the list below, out of these sums - otherwise
    // this card and the invoice register quote two different debts for the same
    // student, the card's higher by whatever the school has voided (STU-077).
    const live = liveInvoices(invoices);
    const total = live.reduce((s, i) => s + num(i.amount), 0);
    const paid = live.reduce((s, i) => s + num(i.amount_paid), 0);
    return { total, paid, outstanding: Math.max(0, total - paid) };
  }, [invoices]);

  if (studentQ.isLoading) return <Spinner />;
  if (studentQ.isError || !student) {
    return (
      <div className="py-16 text-center">
        <p className="text-slate-500">Student not found.</p>
        <Link href="/students" className="mt-4 inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700"><ArrowLeft className="h-4 w-4" /> Back to students</Link>
      </div>
    );
  }

  const name = `${student.first_name} ${student.last_name ?? ""}`.trim();
  const classLabel = klass ? `${klass.name}${section ? ` · ${section.name}` : ""}` : "—";
  const gender = student.gender ? cap(student.gender) : "—";
  const guardians = guardiansQ.data ?? [];
  const primary = guardians[0];
  const profile = (student.profile ?? {}) as Record<string, string | undefined>;
  const address = profile.address || profile.currentAddress || profile.city || "Not on record";
  const photoUrl = profile.photoUrl || profile.photo || null;
  // `||`, not `??`: a phone saved as "" is no number, and printed as-is it left
  // the contact row and the identity card with an icon and nothing beside it.
  const phone = primary?.phone?.trim() || profile.contact?.trim() || profile.phone?.trim() || "—";
  const email = profile.email || "—";
  const rawCustom = (student.profile as Record<string, unknown> | null | undefined)?.custom;
  const customValues: CustomFieldValues =
    rawCustom && typeof rawCustom === "object" && !Array.isArray(rawCustom) ? (rawCustom as CustomFieldValues) : {};
  const customDefs = customQ.data ?? [];
  const hasCustom = hasCustomFieldValues(customDefs, customValues);
  const enrollments = enrollmentsQ.data ?? [];
  const currentSession = enrollments.find((e) => e.is_current)?.session_name ?? "";
  const shownSession = picked?.range.name || currentSession;
  // What the identity card and Academic panel show for the picked session.
  const shownClass = pastEnrollment
    ? { label: pastEnrollment.class_name ? `${pastEnrollment.class_name}${pastEnrollment.section_name ? ` · ${pastEnrollment.section_name}` : ""}` : "", klass: pastEnrollment.class_name, section: pastEnrollment.section_name, roll: pastEnrollment.roll_no }
    : { label: klass ? classLabel : "", klass: klass?.name ?? null, section: section?.name ?? null, roll: student.roll_no ?? null };
  const transport = busRide || (profile.transportRoute ? `${profile.transportRoute}${profile.busNo ? ` · Bus ${profile.busNo}` : ""}` : "");
  const hostel = profile.hostelName ? `${profile.hostelName}${profile.hostelRoom ? ` · Room ${profile.hostelRoom}` : ""}` : "";
  // Identifiers captured on the admission form (Start Admission / Add Student).
  // Shown so the admission record is verifiable from the profile itself.
  const identifiers = [
    { label: "Student Aadhaar", value: profile.aadhar || profile.aadhaar },
    { label: "Father's Aadhaar", value: profile.fatherAadhar },
    { label: "Mother's Aadhaar", value: profile.motherAadhar },
    { label: "Student P.E.N", value: profile.pen },
    { label: "Student APAAR No", value: profile.apaar },
    { label: "Smart Card No", value: profile.smartCard },
    { label: "Registration No", value: profile.regNo },
    { label: "Hostel", value: hostel },
    { label: "Transport", value: transport },
  ];
  const docs = Array.isArray((student.profile as Record<string, unknown>)?.documents)
    ? ((student.profile as Record<string, unknown>).documents as Array<{ name: string; type?: string; url?: string }>)
    : [];

  const tabs: { key: Tab; label: string; count?: number }[] = [
    { key: "overview", label: "Overview" },
    { key: "attendance", label: "Attendance" },
    { key: "results", label: "Results" },
    { key: "conduct", label: "Conduct & Health" },
    { key: "identifiers", label: "Identifiers" },
    { key: "guardians", label: "Parents & Guardians", count: guardians.length },
    { key: "fees", label: "Fees", count: invoices.length },
    { key: "documents", label: "Documents" },
    { key: "history", label: "Class History" },
  ];

  return (
    <div className="space-y-5">
      <PageTitle>{name}</PageTitle>

      {/* Page header: what this page is, and the ways out of it */}
      <Panel className="flex flex-wrap items-center gap-4 px-5 py-4">
        {/* Back leads, top left, where a way out of the page is looked for first. */}
        <Link href="/students" className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-100">
          <ArrowLeft className="h-4 w-4" /> Back
        </Link>
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-brand-600"><GraduationCap className="h-6 w-6" /></span>
        <div className="min-w-[12rem] flex-1">
          <h1 className="font-sans text-xl font-semibold text-ink-900">{name}</h1>
          <p className="text-sm text-slate-500">{classLabel} · Admission No. {student.admission_no}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/students/${id}/portfolio`} className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700">
            <GraduationCap className="h-4 w-4" /> Portfolio
          </Link>
        </div>
      </Panel>

      {/* Identity */}
      <Panel className="flex flex-wrap items-center gap-5 px-5 py-5">
        <ProfileTile name={name} photoUrl={photoUrl} />
        <div className="min-w-[14rem] flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-sans text-lg font-bold text-ink-900">{name}</h2>
            <StatusPill status={student.status} />
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500">
            <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5" /> {phone}</span>
            {email !== "—" && <span className="inline-flex items-center gap-1.5 break-all"><Mail className="h-3.5 w-3.5" /> {email}</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {shownClass.label && <Chip>{shownClass.label}</Chip>}
          {shownClass.roll && <Chip>Roll {shownClass.roll}</Chip>}
          {sessions.length > 1 && picked ? (
            <span className="relative inline-flex items-center">
              <select
                aria-label="Session"
                value={picked.enrollment.academic_year_id}
                onChange={(e) => setYearId(e.target.value)}
                className="cursor-pointer appearance-none rounded-md border border-slate-200 bg-slate-50 py-1 pl-2.5 pr-7 text-xs font-semibold text-slate-700 outline-none transition hover:border-brand-300 hover:bg-white focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              >
                {sessions.map((s) => (
                  <option key={s.enrollment.academic_year_id} value={s.enrollment.academic_year_id}>
                    Session {s.range.name}{s.enrollment.is_current ? " (current)" : ""}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 h-3.5 w-3.5 text-slate-500" />
            </span>
          ) : (
            shownSession && <Chip>Session {shownSession}</Chip>
          )}
        </div>
      </Panel>

      {pastEnrollment && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <span>
            Showing session <strong>{picked?.range.name}</strong>
            {shownClass.label ? <> (Class {shownClass.label})</> : null}: attendance, results, conduct and fees from that year.
          </span>
          <button
            type="button"
            onClick={() => setYearId(sessions.find((s) => s.enrollment.is_current)?.enrollment.academic_year_id ?? "")}
            className="rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-brand-700 shadow-sm ring-1 ring-amber-200 transition hover:bg-brand-50"
          >
            Back to current session
          </button>
        </div>
      )}

      {/* Tabs */}
      <Panel className="overflow-x-auto">
        <div role="tablist" className="flex min-w-max gap-1 px-3">
          {tabs.map((t) => {
            const on = tab === t.key;
            return (
              <button
                key={t.key}
                role="tab"
                aria-selected={on}
                onClick={() => setTab(t.key)}
                className={`relative -mb-px inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3.5 py-3 text-sm font-medium transition ${on ? "border-brand-600 text-brand-700" : "border-transparent text-slate-600 hover:text-ink-900"}`}
              >
                {t.label}
                {t.count != null && t.count > 0 && (
                  <span className={`rounded-full px-1.5 text-[11px] font-semibold ${on ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-500"}`}>{t.count}</span>
                )}
              </button>
            );
          })}
        </div>
      </Panel>

      {tab === "overview" && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatTile label="Total Billed" value={invoicesQ.isLoading ? "…" : inr(fees.total)} icon={<ReceiptText className="h-5 w-5" />} tint="bg-gradient-to-br from-brand-500 to-brand-700" />
            <StatTile label="Paid" value={invoicesQ.isLoading ? "…" : inr(fees.paid)} icon={<BadgeCheck className="h-5 w-5" />} tint="bg-gradient-to-br from-emerald-500 to-emerald-600" />
            <StatTile label="Outstanding" value={invoicesQ.isLoading ? "…" : inr(fees.outstanding)} icon={<IndianRupee className="h-5 w-5" />} tint="bg-gradient-to-br from-accent-400 to-accent-500" />
            <StatTile label="Parents & Guardians" value={guardiansQ.isLoading ? "…" : guardians.length} icon={<Users className="h-5 w-5" />} tint="bg-gradient-to-br from-violet-500 to-violet-600" />
          </div>
          {/* How the child is doing: attendance, marks and conduct, each opening its tab's detail. */}
          <StudentProgressTiles studentId={id} range={range} />

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel>
              <PanelHead title="Student Information" />
              <div className="px-5 py-3">
                <IconRow icon={<IdCard className="h-4 w-4" />} label="Admission No" value={student.admission_no} />
                <IconRow icon={<CakeSlice className="h-4 w-4" />} label="Date of Birth" value={fmtDate(student.date_of_birth)} />
                <IconRow icon={<UserRound className="h-4 w-4" />} label="Gender" value={gender} />
                <IconRow icon={<Phone className="h-4 w-4" />} label="Contact Number" value={phone} />
                <IconRow icon={<Mail className="h-4 w-4" />} label="Email" value={email} wrap />
                <IconRow icon={<MapPin className="h-4 w-4" />} label="Address" value={address} wrap />
              </div>
            </Panel>

            <Panel>
              <PanelHead title="Academic" />
              <dl className="px-5 py-3">
                <KeyValue label="Class" value={shownClass.klass ?? "—"} />
                <KeyValue label="Section" value={shownClass.section ?? "—"} />
                <KeyValue label="Roll No" value={shownClass.roll ?? "—"} />
                <KeyValue label="Session" value={shownSession || "—"} />
                <KeyValue label="Status" value={<StatusPill status={student.status} />} />
                <KeyValue label="Transport" value={transport || "—"} />
                <KeyValue label="Hostel" value={hostel || "—"} />
                <KeyValue label="Primary Guardian" value={primary ? `${`${primary.first_name} ${primary.last_name ?? ""}`.trim()} (${cap(primary.relation ?? "")})` : "—"} />
              </dl>
            </Panel>
          </div>
        </>
      )}

      {tab === "attendance" && <StudentAttendanceTab studentId={id} range={range} />}
      {tab === "results" && <StudentResultsTab studentId={id} range={range} />}
      {tab === "conduct" && <StudentConductTab studentId={id} range={range} />}

      {tab === "identifiers" && (
        <div className="grid gap-5 lg:grid-cols-2">
          {/* Government identifiers + admission remarks (from the admission form) */}
          <Panel testId="identifiers-card" className={hasCustom ? "" : "lg:col-span-2"}>
            <PanelHead icon={<IdCard className="h-5 w-5" />} title="Identifiers & Admission Details" />
            <dl className={`px-5 py-3 ${hasCustom ? "" : "lg:grid lg:grid-cols-2 lg:gap-x-12"}`}>
              {identifiers.map((f) => <KeyValue key={f.label} label={f.label} value={f.value || "—"} />)}
            </dl>
            <div className="border-t border-slate-200 px-5 py-4">
              <p className="text-sm text-slate-500">Admission Remarks</p>
              <p className="mt-1 whitespace-pre-wrap text-sm text-ink-900">{profile.remarks || "—"}</p>
            </div>
          </Panel>

          {/* The school's own fields — only active ones that hold an answer */}
          {hasCustom && (
            <Panel>
              <PanelHead icon={<ListChecks className="h-5 w-5" />} title="Additional Information" />
              <div className="px-5 py-4">
                <CustomFieldReadout fields={customDefs} values={customValues} />
              </div>
            </Panel>
          )}
        </div>
      )}

      {tab === "guardians" && (
        <Panel>
          <PanelHead icon={<Users className="h-5 w-5" />} title="Parents & Guardians" />
          <div className="p-5">
            {guardiansQ.isLoading ? (
              <Spinner />
            ) : guardians.length === 0 ? (
              <p className="text-sm text-slate-500">No guardians linked to this student.</p>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {guardians.map((g, i) => {
                  const gname = `${g.first_name} ${g.last_name ?? ""}`.trim();
                  return (
                    <div key={g.id} className="rounded-xl border border-slate-200 p-4">
                      <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
                        <Avatar name={gname} className="h-11 w-11 text-base" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold text-ink-900">{gname}</p>
                          <p className="text-xs capitalize text-slate-500">{g.relation}</p>
                        </div>
                        {i === 0 && <Chip>Primary</Chip>}
                      </div>
                      <div className="mt-1">
                        <IconRow icon={<Phone className="h-4 w-4" />} label="Phone" value={g.phone ?? "—"} />
                        <IconRow icon={<Mail className="h-4 w-4" />} label="Email" value={g.email ?? "—"} wrap />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Panel>
      )}

      {tab === "fees" && (
        <>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <StatTile label="Total Billed" value={inr(fees.total)} icon={<ReceiptText className="h-5 w-5" />} tint="bg-gradient-to-br from-brand-500 to-brand-700" />
            <StatTile label="Paid" value={inr(fees.paid)} icon={<BadgeCheck className="h-5 w-5" />} tint="bg-gradient-to-br from-emerald-500 to-emerald-600" />
            <StatTile label="Outstanding" value={inr(fees.outstanding)} icon={<IndianRupee className="h-5 w-5" />} tint="bg-gradient-to-br from-accent-400 to-accent-500" />
          </div>
          <Panel>
            <PanelHead
              icon={<Wallet className="h-5 w-5" />}
              title="Invoices"
              action={
                <Link href="/billing" className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 hover:text-brand-800">
                  <CreditCard className="h-4 w-4" /> Manage in Fees
                </Link>
              }
            />
            {invoicesQ.isLoading ? (
              <div className="p-5"><Spinner /></div>
            ) : invoices.length === 0 ? (
              <p className="p-5 text-sm text-slate-500">{range.current ? "No invoices." : `No invoices in session ${range.name}.`}</p>
            ) : (
              <div className="overflow-x-auto p-5">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="text-left">
                      <th>Fee</th>
                      <th>Due Date</th>
                      <th className="text-right">Amount</th>
                      <th className="text-right">Paid</th>
                      <th className="text-right">Due</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {invoices.map((i) => (
                      <tr key={i.id}>
                        <td className="font-medium text-ink-900">{i.title}</td>
                        <td className="text-slate-600">{fmtDate(i.due_date)}</td>
                        <td className="text-right text-ink-900">{inr(num(i.amount))}</td>
                        <td className="text-right text-emerald-700">{inr(num(i.amount_paid))}</td>
                        <td className="text-right font-semibold text-ink-900">{inr(num(i.amount) - num(i.amount_paid))}</td>
                        <td><Badge tone={tone(i.status)}>{deriveInvoiceStatus(i)}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}

      {tab === "documents" && (
        <div className="space-y-5">
          {/* Documents uploaded during admission */}
          <Panel>
            <PanelHead icon={<FileText className="h-5 w-5" />} title="Admission Documents" />
            {docs.length === 0 ? (
              <p className="p-5 text-sm text-slate-500">No documents uploaded for this student.</p>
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

          <StudentDocumentVault studentId={id} />
        </div>
      )}

      {tab === "history" && (
        <Panel>
          <PanelHead icon={<History className="h-5 w-5" />} title="Class History" />
          <div className="p-5">
            {historyQ.isLoading || enrollmentsQ.isLoading ? (
              <Spinner />
            ) : (enrollmentsQ.data ?? []).length > 0 ? (
              <ol className="relative space-y-4 border-l border-slate-200 pl-6">
                {(enrollmentsQ.data ?? []).map((e) => (
                  <li key={e.id} className="relative">
                    <span className={`absolute -left-[31px] top-0.5 grid h-4 w-4 place-items-center rounded-full border-2 border-white ${e.is_current ? "bg-brand-600" : "bg-slate-300"}`} />
                    <p className="text-sm font-semibold text-ink-900">
                      {[e.class_name, e.section_name].filter(Boolean).join(" - ") || "—"}
                      {e.roll_no ? <span className="font-normal text-slate-500"> · Roll {e.roll_no}</span> : null}
                    </p>
                    <p className="text-xs text-slate-500">
                      {e.session_name ? `Session ${e.session_name} · ` : ""}
                      {e.is_current ? "Current" : ENROLLMENT_STATUS[e.status] ?? e.status}
                      {e.enrolled_on ? ` · from ${fmtDate(e.enrolled_on)}` : ""}
                    </p>
                  </li>
                ))}
              </ol>
            ) : promotions.length === 0 ? (
              <p className="text-sm text-slate-500">No class history recorded yet — admissions and promotions from now on will appear here.</p>
            ) : (
              <ol className="relative space-y-4 border-l border-slate-200 pl-6">
                {promotions.map((p, i) => (
                  <li key={i} className="relative">
                    <span className="absolute -left-[31px] top-0.5 h-4 w-4 rounded-full border-2 border-white bg-slate-300" />
                    <p className="text-sm font-semibold text-ink-900">{p.from_label || "—"} → {p.to_label || "—"}</p>
                    <p className="text-xs text-slate-500">{p.session ? `Session ${p.session} · ` : ""}{fmtDate(p.promoted_at ?? null)}</p>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </Panel>
      )}
    </div>
  );
}
