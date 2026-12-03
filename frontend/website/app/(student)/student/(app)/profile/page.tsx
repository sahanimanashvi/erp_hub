"use client";

/**
 * The student's own profile.
 *
 * Two of the three cards on this page used to be module-level constants. Every
 * student, in every school, saw the same invented person: "Dev Student",
 * dev@skolar.ai, born 15 Aug 2009, Class 10 A, admission no. DS/2024/00125,
 * parents Rajesh and Priya Sharma, an address in Noida — printed inches below
 * their own real name and admission number in the identity card above. The
 * Account Settings and Quick Actions panels were the same story from the other
 * side: eight rows that rendered, hovered and clicked without doing anything.
 *
 * Everything here now comes from the caller's own record. The labels that used
 * to be unreachable (class, section, academic year, class teacher, guardians)
 * arrive together from /api/erp/students/me/profile — one self-service call
 * instead of four staff-only ones that answered 403.
 */

import {
  BookOpen,
  Bell,
  CakeSlice,
  IdCard,
  Users,
  CalendarDays,
  ChevronRight,
  Contact,
  FileText,
  Globe,
  Info,
  Loader2,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  Pencil,
  Phone,
  Settings,
  ShieldCheck,
  Star,
  Trophy,
  UserRound,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import Link from "@student/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Chip, IconRow, KeyValue, Panel as ProfilePanel, PanelHead, ProfileTabs, ProfileTile, StatTile, StatusPill, type ProfileTab } from "@/components/ProfileBlocks";
import {
  ChangePasswordModal,
  ID_DEFAULT_FIELDS,
  PrintIdCardsModal,
  resolveIdTemplate,
  useModalA11y,
  type IdCardData,
} from "@skolar/ui";
import { api } from "@skolar/api";
import { useAuth } from "@student/lib/auth";
import { useStudents } from "@student/lib/student";

/** Grade letter from a percentage — the same bands the Grade Distribution
 *  report uses, so a student is never shown two different letters for one mark. */
function gradeOf(pct: number): { letter: string; note: string } {
  if (pct >= 80) return { letter: "A", note: "Excellent" };
  if (pct >= 60) return { letter: "B", note: "Good" };
  if (pct >= 45) return { letter: "C", note: "Fair" };
  if (pct >= 33) return { letter: "D", note: "Needs work" };
  return { letter: "F", note: "Below pass" };
}

const ACHIEVEMENT_TILE = "bg-amber-100 text-amber-600";

/** "2026-08-04" -> "04 Aug 2026". Sliced, not Date-parsed: an ISO date string
 *  is midnight UTC, which lands on the previous day west of GMT. */
function fmtDay(d: string): string {
  const [y, m, day] = String(d).slice(0, 10).split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mi = Number(m) - 1;
  return y && months[mi] ? `${day} ${months[mi]} ${y}` : String(d);
}

/** A value the school has not recorded shows as a dash, never as a stand-in. */
const DASH = "—";
const orDash = (v: string | null | undefined) => (v && String(v).trim() ? String(v) : DASH);

/** Title-case a stored enum-ish value ("male" -> "Male"). */
const titleCase = (v: string | null | undefined) =>
  v ? v.charAt(0).toUpperCase() + v.slice(1) : null;

/** Small dialog shell — focus-trapped and Escape-closable like every other
 *  modal in the portal. */
function Dialog({
  title, onClose, children, compact,
}: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  /** A prompt or a short form: a small centred box. Everything else fills the area beside the sidebar. */
  compact?: boolean;
}) {
  const ref = useModalA11y<HTMLDivElement>(onClose);
  return (
    <div className={compact ? "fixed inset-0 z-50 flex items-center justify-center p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex"}>
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={compact ? "relative z-10 w-full max-w-md rounded-2xl bg-white shadow-2xl" : "relative z-10 h-full w-full overflow-y-auto bg-white shadow-2xl"}
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <h2 className="font-bold text-ink-900">{title}</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

/** The profile's tabs, as on every profile in the ERP (components/ProfileBlocks). */
type PageTab = "overview" | "personal" | "achievements" | "account";
/** The summary tiles' colours, in the order the tiles are listed. */
const TILE_TINTS = [
  "bg-gradient-to-br from-brand-500 to-brand-700",
  "bg-gradient-to-br from-emerald-500 to-emerald-600",
  "bg-gradient-to-br from-sky-500 to-sky-600",
  "bg-gradient-to-br from-amber-400 to-amber-500",
];

/** Which panels/modals a click has opened. */
type Panel =
  | null
  | "password"
  | "notifications"
  | "language"
  | "edit"
  | "idCard"
  | "documents";

const NOTIFICATION_CHANNELS = [
  { key: "announcements", label: "Announcements", hint: "Notices your school posts" },
  { key: "assignments", label: "Assignments", hint: "New homework and due-date reminders" },
  { key: "grades", label: "Results", hint: "When a result is published" },
  { key: "attendance", label: "Attendance", hint: "When a day is marked absent or late" },
  { key: "fees", label: "Fees", hint: "Invoices raised and payments received" },
  { key: "messages", label: "Messages", hint: "Direct messages from school staff" },
] as const;

// Only English has the portal's text behind it. The other four used to be
// choosable too, and choosing one changed this row's label and nothing else:
// every page stayed in English. They stay listed, marked as coming, but cannot
// be picked until the portal is translated into them; flip `ready` then.
const LANGUAGES = [
  { code: "en-IN", label: "English (India)", ready: true },
  { code: "hi-IN", label: "हिन्दी (Hindi)", ready: false },
  { code: "mr-IN", label: "मराठी (Marathi)", ready: false },
  { code: "ta-IN", label: "தமிழ் (Tamil)", ready: false },
  { code: "bn-IN", label: "বাংলা (Bengali)", ready: false },
];

export default function ProfilePage() {
  const qc = useQueryClient();
  const { selected } = useStudents();
  const { activeSchool } = useAuth();
  const [panel, setPanel] = useState<Panel>(null);
  const [tab, setTab] = useState<PageTab>("overview");

  // One self-service call for the record AND the labels that describe it.
  const profileQ = useQuery({
    queryKey: ["student-me-profile"],
    queryFn: () => api.myStudentProfile(),
    retry: false,
  });
  const profile = profileQ.data ?? null;
  // Prefer the enriched record; fall back to the picker's copy while it loads
  // so the header does not flash a placeholder name.
  const rec = profile?.student ?? selected ?? null;

  // These four numbers used to be constants in this file — "6 courses",
  // "A-", "92%", "8 badges" — shown identically to every student regardless of
  // their record. They come from the same endpoints the Courses, Grades and
  // Attendance pages read, so the profile can no longer disagree with them.
  const coursesQ = useQuery({
    queryKey: ["profile-courses", rec?.section_id],
    queryFn: () => api.courses(rec?.section_id ? { section_id: rec.section_id } : undefined),
    enabled: !!rec,
  });
  const gradesQ = useQuery({ queryKey: ["profile-grades"], queryFn: () => api.myGrades(), enabled: !!rec });
  const attQ = useQuery({ queryKey: ["profile-attendance"], queryFn: () => api.myAttendance(), enabled: !!rec });
  const achQ = useQuery({
    queryKey: ["profile-achievements", rec?.id],
    queryFn: () => api.studentRecords("achievement", rec!.id),
    enabled: !!rec,
  });
  const certsQ = useQuery({
    queryKey: ["profile-certificates"],
    queryFn: () => api.myCertificates(),
    enabled: panel === "documents",
    retry: false,
  });

  // Per-user preference documents. The routes behind these existed only as an
  // API-client wrapper until now, which is why the rows that read them did
  // nothing at all when clicked.
  const notifPrefQ = useQuery({
    queryKey: ["pref", "notifications"],
    queryFn: () => api.getPreference<Record<string, boolean>>("notifications"),
    retry: false,
  });
  const langPrefQ = useQuery({
    queryKey: ["pref", "language"],
    queryFn: () => api.getPreference<{ code?: string }>("language"),
    retry: false,
  });
  const savePref = useMutation({
    mutationFn: ({ key, value }: { key: string; value: Record<string, unknown> }) =>
      api.putPreference(key, value),
    onSuccess: (_d, v) => qc.invalidateQueries({ queryKey: ["pref", v.key] }),
  });

  const notifValue = notifPrefQ.data?.value ?? {};
  // The language the portal is actually shown in. A choice saved before the
  // untranslated options were closed is kept, but the row does not claim it.
  const saved = LANGUAGES.find((l) => l.code === langPrefQ.data?.value?.code);
  const language = saved?.ready ? saved.code : "en-IN";
  const languageLabel = LANGUAGES.find((l) => l.code === language)?.label ?? "English (India)";

  const achievements = useMemo(() => {
    const rows = achQ.data ?? [];
    return [...rows].sort((a, b) => String(b.occurred_on).localeCompare(String(a.occurred_on)));
  }, [achQ.data]);

  const summary = useMemo(() => {
    const courses = coursesQ.data?.items ?? [];
    const results = gradesQ.data ?? [];
    const totalMarks = results.reduce((n, r) => n + (r.marks_obtained ?? 0), 0);
    const totalMax = results.reduce((n, r) => n + (r.max_marks ?? 0), 0);
    const pct = totalMax ? (totalMarks / totalMax) * 100 : 0;
    const grade = results.length ? gradeOf(pct) : null;

    const att = attQ.data ?? [];
    const presentish = att.filter((a) => a.status === "present" || a.status === "late").length;
    const attPct = att.length ? Math.round((presentish / att.length) * 100) : null;

    return [
      { label: "Subjects Enrolled", value: String(courses.length), sub: "Active",
        icon: <BookOpen className="h-5 w-5" />, tile: "bg-brand-50 text-brand-600", href: "/courses" },
      { label: "Average Grade", value: grade ? grade.letter : DASH, sub: grade ? grade.note : "No results yet",
        icon: <Trophy className="h-5 w-5" />, tile: "bg-emerald-50 text-emerald-600", href: "/grades" },
      { label: "Attendance", value: attPct === null ? DASH : `${attPct}%`, sub: attPct === null ? "Not marked yet" : "All recorded days",
        icon: <CalendarDays className="h-5 w-5" />, tile: "bg-blue-50 text-blue-600", href: "/attendance" },
      { label: "Achievements", value: String(achievements.length), sub: "Recorded by the school",
        icon: <Star className="h-5 w-5" />, tile: "bg-amber-50 text-amber-600", href: null },
    ];
  }, [coursesQ.data, gradesQ.data, attQ.data, achievements.length]);

  const name = rec ? `${rec.first_name} ${rec.last_name ?? ""}`.trim() : "Student";
  const admNo = orDash(rec?.admission_no);
  const dob = rec?.date_of_birth ? fmtDay(rec.date_of_birth) : null;
  const gender = titleCase(rec?.gender);
  const schoolName = activeSchool?.school_name ?? "School";

  // `profile` on the student record is the admission form's extended detail
  // (blood group, category, address, …). Read defensively — a school that has
  // never filled the form in leaves it as an empty object, which is a dash, not
  // a made-up value.
  const extra = (rec?.profile ?? {}) as Record<string, unknown>;
  const str = (k: string): string | null => {
    const v = extra[k];
    return typeof v === "string" && v.trim() ? v : null;
  };
  const address = str("address") ?? str("permanent_address") ?? str("current_address");
  // The admission form and the office's Edit Student dialog both write
  // `bloodGroup`; this page read only `blood_group`, so a blood group the
  // school had on file showed the child a dash (SP-036). Both spellings, the
  // camelCase one first, the way doc_issue.py reads the same bag.
  const bloodGroup = str("bloodGroup") ?? str("blood_group");
  const nationality = str("nationality");
  const guardians = profile?.guardians ?? [];
  const guardianOf = (...relations: string[]) =>
    guardians.find((g) => relations.includes(g.relation.toLowerCase()))?.name ?? null;
  const father = guardianOf("father", "guardian_father");
  const mother = guardianOf("mother", "guardian_mother");
  const primaryGuardian = guardians.find((g) => g.is_primary) ?? guardians[0] ?? null;

  const personalLeft = [
    { label: "Full Name", value: name },
    { label: "Gender", value: orDash(gender) },
    { label: "Date of Birth", value: orDash(dob) },
    { label: "Blood Group", value: orDash(bloodGroup) },
    { label: "Nationality", value: orDash(nationality) },
  ];
  const academicLeft = [
    { label: "Class", value: orDash(profile?.class_name) },
    { label: "Section", value: orDash(profile?.section_name) },
    { label: "Admission No.", value: admNo },
  ];
  const academicRight = [
    { label: "Academic Year", value: orDash(profile?.academic_year) },
    { label: "Status", value: orDash(titleCase(rec?.status)) },
    { label: "Class Teacher", value: orDash(profile?.class_teacher) },
  ];

  // ---- Quick Action payloads ------------------------------------------------
  const idCard: IdCardData = useMemo(() => ({
    role: "student",
    brand: "Skolar Bot",
    schoolName,
    tagline: "",
    name,
    values: {
      classDesig: profile?.class_label ?? "",
      idNo: rec?.admission_no ?? "",
      blood: bloodGroup ?? "",
      address: address ?? "",
      phone: profile?.phone ?? "",
    },
    schoolAddress: address ?? "",
    emergency: {
      name: primaryGuardian?.name ?? "",
      relation: primaryGuardian?.relation ?? "",
      phone: primaryGuardian?.phone ?? "",
    },
    email: profile?.email ?? "",
    website: "",
    validTill: "",
    backRows: [
      { label: "Class", value: profile?.class_label ?? DASH },
      { label: "Roll No.", value: rec?.roll_no ?? DASH },
      { label: "Academic Year", value: profile?.academic_year ?? DASH },
    ],
  }), [schoolName, name, profile, rec, bloodGroup, address, primaryGuardian]);

  const settingsRows = [
    { key: "password" as const, title: "Change Password", sub: "Update your account password", icon: <Lock className="h-4 w-4" /> },
    { key: "notifications" as const, title: "Notification Preferences", sub: "Choose what you get told about", icon: <Bell className="h-4 w-4" /> },
    { key: "language" as const, title: "Language", sub: languageLabel, icon: <Globe className="h-4 w-4" /> },
  ];

  // "Privacy Settings" and "Linked Accounts" used to sit here too. Nothing in
  // the platform backs either one — there is no consent store and no OAuth
  // linking — so they were rows that could only ever do nothing. A row that
  // cannot work is worse than an absent one: it promises a setting the student
  // then cannot find. They come back when there is something behind them.


  const status = (rec?.status ?? "active").toLowerCase();
  const photoUrl = str("photoUrl") ?? str("photo");
  const tabs: ProfileTab<PageTab>[] = [
    { key: "overview", label: "Overview" },
    { key: "personal", label: "Personal & Family" },
    { key: "achievements", label: "Achievements", count: achievements.length },
    { key: "account", label: "Account & Settings" },
  ];

  return (
    <div className="space-y-5">
      {/* Page header: what this page is, and what can be done here */}
      <ProfilePanel className="flex flex-wrap items-center gap-4 px-5 py-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-brand-600"><UserRound className="h-6 w-6" /></span>
        <div className="min-w-[12rem] flex-1">
          <h1 className="font-sans text-xl font-semibold text-ink-900">My Profile</h1>
          <p className="text-sm text-slate-500">Your school record and account settings.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setPanel("edit")}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-100"
          >
            <Pencil className="h-4 w-4" /> Edit Profile
          </button>
          <button
            onClick={() => setPanel("idCard")}
            disabled={!rec}
            title={rec ? "Download ID Card" : "Loading your record…"}
            className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <IdCard className="h-4 w-4" /> ID Card
          </button>
          {/* View Documents was only on the Quick Actions card, which is gone. */}
          <button
            onClick={() => setPanel("documents")}
            className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-100"
          >
            <FileText className="h-4 w-4" /> View Documents
          </button>
        </div>
      </ProfilePanel>

      {profileQ.isError && (
        <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <Info className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            We couldn&apos;t load your full school record just now, so some details below may be
            missing. Everything shown is still yours — nothing is a placeholder.
          </span>
        </div>
      )}

      {/* Identity */}
      <ProfilePanel className="flex flex-wrap items-center gap-5 px-5 py-5">
        <ProfileTile name={name} photoUrl={photoUrl} />
        <div className="min-w-[14rem] flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-sans text-lg font-bold text-ink-900">{name}</h2>
            <StatusPill label={titleCase(status) ?? "Active"} on={status === "active"} />
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500">
            {profile?.phone && <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5" /> {profile.phone}</span>}
            {profile?.email && <span className="inline-flex items-center gap-1.5 break-all"><Mail className="h-3.5 w-3.5" /> {profile.email}</span>}
            {!profile?.phone && !profile?.email && <span>Student · Admission No. {admNo}</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {profile?.class_label && <Chip>{profile.class_label}</Chip>}
          {rec?.roll_no && <Chip>Roll {rec.roll_no}</Chip>}
          {profile?.academic_year && <Chip>Session {profile.academic_year}</Chip>}
        </div>
      </ProfilePanel>

      <ProfileTabs tabs={tabs} value={tab} onChange={setTab} />

      {tab === "overview" && (
        <>
          {/* Each figure opens the page it is read from. */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {summary.map((s, i) => {
              const tile = (
                <StatTile label={s.label} value={s.value} hint={s.sub} icon={s.icon} tint={TILE_TINTS[i % TILE_TINTS.length]!} />
              );
              return s.href ? (
                <Link key={s.label} href={s.href} title={`Open ${s.label}`} className="block rounded-xl transition hover:ring-2 hover:ring-brand-100">{tile}</Link>
              ) : (
                <div key={s.label}>{tile}</div>
              );
            })}
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <ProfilePanel>
              <PanelHead title="Student Information" />
              {profileQ.isLoading ? (
                <p className="flex items-center gap-2 p-5 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
              ) : (
                <div className="px-5 py-3">
                  <IconRow icon={<IdCard className="h-4 w-4" />} label="Admission No" value={admNo} />
                  <IconRow icon={<CakeSlice className="h-4 w-4" />} label="Date of Birth" value={orDash(dob)} />
                  <IconRow icon={<UserRound className="h-4 w-4" />} label="Gender" value={orDash(gender)} />
                  <IconRow icon={<Phone className="h-4 w-4" />} label="Contact Number" value={orDash(profile?.phone)} />
                  <IconRow icon={<Mail className="h-4 w-4" />} label="Email" value={orDash(profile?.email)} wrap />
                  <IconRow icon={<MapPin className="h-4 w-4" />} label="Address" value={address ?? "Not on record"} wrap />
                </div>
              )}
            </ProfilePanel>

            <ProfilePanel>
              <PanelHead title="Academic" />
              {profileQ.isLoading ? (
                <p className="flex items-center gap-2 p-5 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
              ) : (
                <dl className="px-5 py-3">
                  {[...academicLeft, ...academicRight].map((r) => (
                    <KeyValue key={r.label} label={r.label} value={r.label === "Status" ? <StatusPill label={r.value} on={status === "active"} /> : r.value} />
                  ))}
                  <KeyValue label="Roll No" value={orDash(rec?.roll_no)} />
                </dl>
              )}
            </ProfilePanel>
          </div>
          <p className="text-xs text-slate-400">
            Held by the school office. A dash means the school hasn&apos;t recorded that detail.
          </p>
        </>
      )}

      {tab === "personal" && (
        <div className="grid gap-5 lg:grid-cols-2">
          <ProfilePanel>
            <PanelHead icon={<Contact className="h-5 w-5" />} title="Personal Information" />
            <dl className="px-5 py-3">
              {personalLeft.map((r) => <KeyValue key={r.label} label={r.label} value={r.value} />)}
              <KeyValue label="Address" value={orDash(address)} />
            </dl>
          </ProfilePanel>
          <ProfilePanel>
            <PanelHead icon={<Users className="h-5 w-5" />} title="Family" />
            <dl className="px-5 py-3">
              <KeyValue label="Father's Name" value={orDash(father)} />
              <KeyValue label="Mother's Name" value={orDash(mother)} />
            </dl>
            {guardians.length > 0 && (
              <div className="border-t border-slate-200 px-5 py-3">
                {guardians.map((g, i) => (
                  <IconRow
                    key={`${i}-${g.name}-${g.relation}`}
                    icon={<UserRound className="h-4 w-4" />}
                    label={`${titleCase(g.relation.replace(/^guardian_/, "")) ?? "Guardian"}${g.is_primary ? " · Primary" : ""}`}
                    value={[g.name, g.phone].filter(Boolean).join(" · ") || DASH}
                  />
                ))}
              </div>
            )}
          </ProfilePanel>
        </div>
      )}

      {tab === "achievements" && (
        <ProfilePanel>
          <PanelHead icon={<Star className="h-5 w-5" />} title="Achievements" />
          {achQ.isLoading ? (
            <p className="p-5 text-sm text-slate-400">Loading…</p>
          ) : achievements.length === 0 ? (
            <p className="p-5 text-sm text-slate-500">
              No achievements recorded yet. Awards and badges your school records will appear here.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 px-5">
              {achievements.map((a) => (
                <li key={a.id} className="flex items-center gap-3 py-3">
                  <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-lg ${ACHIEVEMENT_TILE}`}><Trophy className="h-5 w-5" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink-900">{a.title}</p>
                    <p className="text-xs text-slate-500">{[a.category, a.note, a.points != null ? `${a.points} points` : null].filter(Boolean).join(" · ")}</p>
                  </div>
                  <span className="shrink-0 text-xs text-slate-400">{fmtDay(a.occurred_on)}</span>
                </li>
              ))}
            </ul>
          )}
        </ProfilePanel>
      )}

      {tab === "account" && (
        <div className="grid gap-5 lg:grid-cols-2">
          <ProfilePanel>
            <PanelHead icon={<Settings className="h-5 w-5" />} title="Account Settings" />
            <div className="divide-y divide-slate-100 px-5">
              {settingsRows.map((s) => (
                <button key={s.key} onClick={() => setPanel(s.key)} className="flex w-full items-center gap-3 py-3 text-left transition hover:opacity-80">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500">{s.icon}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-ink-900">{s.title}</p>
                    <p className="truncate text-xs text-slate-500">{s.sub}</p>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
                </button>
              ))}
            </div>
          </ProfilePanel>

          {/* No Quick Actions card: Edit Profile, Download ID Card and View Documents are
              header buttons; Download Report Card opened Grades, which is in the sidebar. */}
        </div>
      )}

      <p className="flex items-center justify-center gap-1.5 text-center text-xs text-slate-400"><ShieldCheck className="h-3.5 w-3.5" /> Your data is secure and encrypted. We respect your privacy.</p>

      {/* ---- Panels ---- */}
      {panel === "password" && (
        <ChangePasswordModal
          onClose={() => setPanel(null)}
          onSubmit={(cur, next) => api.changePassword({ current_password: cur, new_password: next })}
        />
      )}

      {panel === "notifications" && (
        <Dialog title="Notification Preferences" onClose={() => setPanel(null)}>
          <p className="mb-3 text-xs text-slate-500">
            Choose what the bell tells you about. Everything is on unless you turn it off.
          </p>
          <div className="divide-y divide-slate-50">
            {NOTIFICATION_CHANNELS.map((c) => {
              const on = notifValue[c.key] !== false;
              return (
                <label key={c.key} className="flex cursor-pointer items-center gap-3 py-2.5">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={(e) =>
                      savePref.mutate({
                        key: "notifications",
                        value: { ...notifValue, [c.key]: e.target.checked },
                      })
                    }
                    className="h-4 w-4 shrink-0 accent-brand-600"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-ink-800">{c.label}</span>
                    <span className="block text-xs text-slate-500">{c.hint}</span>
                  </span>
                </label>
              );
            })}
          </div>
          <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-400">
            {savePref.isPending ? <><Loader2 className="h-3.5 w-3.5 animate-spin" /> Saving…</> : "Saved automatically."}
          </p>
        </Dialog>
      )}

      {panel === "language" && (
        <Dialog compact title="Language" onClose={() => setPanel(null)}>
          <p className="mb-3 text-xs text-slate-500">
            The portal is in English for now. The other languages below are coming and can be
            chosen once the portal is translated into them. Content your school writes —
            announcements, homework, messages — stays in whatever language they wrote it in.
          </p>
          <div className="space-y-1.5">
            {LANGUAGES.map((l) => (
              <label
                key={l.code}
                className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 text-sm transition ${
                  !l.ready
                    ? "cursor-not-allowed border-slate-200 text-slate-400"
                    : language === l.code
                      ? "cursor-pointer border-brand-300 bg-brand-50 text-ink-800"
                      : "cursor-pointer border-slate-200 text-ink-700 hover:bg-slate-50"
                }`}
              >
                <input
                  type="radio"
                  name="language"
                  checked={language === l.code}
                  disabled={!l.ready}
                  onChange={() => savePref.mutate({ key: "language", value: { code: l.code } })}
                  className="h-4 w-4 accent-brand-600"
                />
                <span className="flex-1">{l.label}</span>
                {!l.ready && (
                  <span className="shrink-0 rounded-full bg-amber-100 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-amber-700">
                    Coming soon
                  </span>
                )}
              </label>
            ))}
          </div>
        </Dialog>
      )}

      {panel === "edit" && (
        <Dialog compact title="Edit Profile" onClose={() => setPanel(null)}>
          {/* Honest about what a student can and cannot change. The record on
              this page is the school's register: a pupil holds no write
              permission on it, and a form that silently 403'd would be a worse
              lie than the button that did nothing. What they CAN change is
              here; what they cannot has a route to someone who can. */}
          <div className="flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
            <span>
              Your name, class, admission number and parents&apos; details are part of the school
              register, so only the school office can change them. Ask them to correct anything
              that looks wrong and it updates here automatically.
            </span>
          </div>
          <div className="mt-3 space-y-2">
            <Link
              href="/messages"
              onClick={() => setPanel(null)}
              className="flex items-center gap-3 rounded-xl border border-slate-200 px-3 py-2.5 text-sm transition hover:border-brand-200 hover:bg-brand-50"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600"><MessageSquare className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-ink-800">Message the school office</span>
                <span className="block text-xs text-slate-500">Ask for a correction to your record</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
            </Link>
            <button
              onClick={() => setPanel("password")}
              className="flex w-full items-center gap-3 rounded-xl border border-slate-200 px-3 py-2.5 text-left text-sm transition hover:border-brand-200 hover:bg-brand-50"
            >
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-500"><Lock className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium text-ink-800">Change your password</span>
                <span className="block text-xs text-slate-500">This one is yours to change</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-slate-300" />
            </button>
          </div>
        </Dialog>
      )}

      {panel === "documents" && (
        <Dialog title="My Documents" onClose={() => setPanel(null)}>
          {certsQ.isLoading ? (
            <p className="flex items-center gap-2 py-6 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
          ) : certsQ.isError ? (
            <p className="py-6 text-sm text-slate-500">Couldn&apos;t load your documents just now.</p>
          ) : (certsQ.data ?? []).length === 0 ? (
            <p className="py-6 text-sm text-slate-500">
              No certificates issued to you yet. Anything your school issues appears on the
              Certificates page.
            </p>
          ) : (
            <ul className="space-y-2">
              {(certsQ.data ?? []).slice(0, 8).map((c) => (
                <li key={c.id} className="flex items-center gap-3 rounded-xl border border-slate-100 px-3 py-2.5">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-amber-50 text-amber-600"><FileText className="h-4 w-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-ink-800">{c.certificate_no}</span>
                    <span className="block text-xs capitalize text-slate-500">{c.status}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Link
            href="/certificates"
            onClick={() => setPanel(null)}
            className="mt-3 flex items-center justify-center gap-1.5 rounded-xl bg-slate-50 py-2 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"
          >
            Open Certificates <ChevronRight className="h-4 w-4" />
          </Link>
        </Dialog>
      )}

      {/* Both of these were dead tiles. The report card in particular already
          existed and worked on /grades — it simply was not wired to this
          button. */}

      {panel === "idCard" && (
        <PrintIdCardsModal
          /* The pupil's own copy of their own card shows their address; the
             school-wide default leaves that row off, because a class set
             printed in the office is a different thing (SP-050). */
          template={resolveIdTemplate({
            fields: ID_DEFAULT_FIELDS.map((f) => (f.key === "address" ? { ...f, on: true } : f)),
          })}
          cards={[idCard]}
          onClose={() => setPanel(null)}
        />
      )}
    </div>
  );
}
