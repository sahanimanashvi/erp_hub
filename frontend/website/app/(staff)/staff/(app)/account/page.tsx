"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  BadgeCheck,
  BookOpen,
  BriefcaseBusiness,
  CakeSlice,
  CalendarDays,
  Clock,
  Droplet,
  IdCard,
  Info,
  Lock,
  Mail,
  MapPin,
  Pencil,
  Phone,
  School,
  ShieldAlert,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ChangePasswordModal } from "@skolar/ui";
import { Spinner, ErrorState } from "@staff/components/ui";
import { Chip, IconRow, KeyValue, Panel, PanelHead, ProfileTabs, ProfileTile, StatTile, StatusPill, type ProfileTab } from "@/components/ProfileBlocks";
import { Toast, useToast } from "@staff/components/actions";
import { useAuth } from "@staff/lib/auth";
import { useStaff } from "@staff/lib/hooks";
import { useMyClasses } from "@staff/lib/my-classes";

/**
 * Account: the teacher's profile and settings, on one page.
 *
 * Laid out as a student's profile is (principal /app/students/[id], and the
 * teacher portal's own /students/[id]): a page header, an identity card, a row
 * of tabs, and the same stat tiles and panels under them, built from the same
 * blocks (components/ProfileBlocks).
 *
 * Profile and Settings were nearly the same page (Teacher TEST 2 BUG-024), so
 * they are one page, and Security is one of its tabs:
 *
 *   Profile       who you are on the school's record (the phone is yours to edit)
 *   Personal      date of birth, blood group, address, emergency contact
 *   Professional  department, subjects, classes, experience, qualification
 *   Security      your password, how you sign in, and the account's summary
 *
 * The Quick Actions card is gone (Teacher TEST 2 BUG-023). It held two buttons:
 * Change Password, which is on the Security tab, and "Account details", which
 * opened /settings — this page.
 *
 * /profile and /settings still work: each redirects here, to its tab
 * (?tab=profile is the Overview, ?tab=security the Security tab).
 *
 * Nationality, Marital Status and Languages Known stay on the Personal tab as
 * dashes: nothing in the platform records them (TCH-030 accepts them as
 * placeholders), and a dash is better than an invented value.
 */
const PAGE_TABS = ["profile", "personal", "professional", "security"] as const;
type PageTab = (typeof PAGE_TABS)[number];
const isPageTab = (v: string | null | undefined): v is PageTab => PAGE_TABS.some((t) => t === v);

// Show a dash for anything empty/missing rather than a fabricated value.
const dash = (v: unknown) => {
  const s = v == null ? "" : String(v).trim();
  return s || "—";
};
const fmtDate = (v: unknown) => {
  if (!v) return "—";
  const d = new Date(String(v));
  return Number.isNaN(d.getTime())
    ? String(v)
    : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};
const strings = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).map((x) => String(x ?? "").trim()).filter(Boolean) : []);

/** Several values as chips in a label/value row, or a dash when there are none. */
function Chips({ items }: { items: string[] }) {
  if (items.length === 0) return <>—</>;
  return <span className="inline-flex flex-wrap justify-end gap-1.5">{items.map((v) => <Chip key={v}>{v}</Chip>)}</span>;
}

const field =
  "h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100";

export default function AccountPage() {
  const [toast, notify] = useToast();
  const { user, activeSchool, logout } = useAuth();
  const staffQ = useStaff();
  const staff = staffQ.data ?? null;

  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [pwModal, setPwModal] = useState(false);

  /*  The tab is in the address (?tab=security), so /settings can
   *  redirect to it and a tab can be bookmarked. Read off the URL after mount
   *  rather than with useSearchParams(), which would put the page behind a
   *  Suspense boundary at prerender. A #hash is honoured too.  */
  const [pageTab, setPageTabState] = useState<PageTab>("profile");
  useEffect(() => {
    const fromQuery = new URLSearchParams(window.location.search).get("tab");
    const fromHash = window.location.hash.replace(/^#/, "");
    if (isPageTab(fromQuery)) setPageTabState(fromQuery);
    else if (isPageTab(fromHash)) setPageTabState(fromHash);
  }, []);
  const setPageTab = useCallback((next: PageTab) => {
    setPageTabState(next);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", next);
    url.hash = "";
    window.history.replaceState(window.history.state, "", url.toString());
  }, []);

  // --- Real data, derived from the auth user + the teacher's staff record ---
  const p = useMemo(() => (staff?.profile ?? {}) as Record<string, unknown>, [staff]);

  const fullName =
    user?.full_name?.trim() ||
    `${staff?.first_name ?? ""} ${staff?.last_name ?? ""}`.trim() ||
    "Teacher";
  const schoolName = activeSchool?.school_name ?? "—";
  const roleRaw = (p.role as string) || activeSchool?.role || "Teacher";
  const roleLabel = roleRaw.charAt(0).toUpperCase() + roleRaw.slice(1);

  const email = dash(user?.email ?? staff?.email);
  const phone = dash(staff?.phone);
  const photoUrl = (typeof p.photoUrl === "string" && p.photoUrl) || (typeof p.photo === "string" && p.photo) || null;

  const emergency = p.emergencyContact
    ? `${dash(p.emergencyContact)}${p.emergencyRelation ? ` (${String(p.emergencyRelation)})` : ""}`
    : "—";

  const expYears = Array.isArray(p.workExperience)
    ? (p.workExperience as Array<{ years?: string | number }>).reduce((sum, w) => sum + (Number(w.years) || 0), 0)
    : 0;
  const experience = expYears > 0 ? `${expYears} ${expYears === 1 ? "Year" : "Years"}` : "—";
  const workHistory = Array.isArray(p.workExperience)
    ? (p.workExperience as Array<Record<string, unknown>>).filter((w) => String(w.employer ?? "").trim() || String(w.role ?? "").trim())
    : [];

  /*  What this teacher actually teaches, rather than what HR typed.
   *
   *  These two rows read `profile.subjects` and `profile.classes` — free-text
   *  arrays on the staff record that only exist if the office filled them in.
   *  A teacher who is class teacher of 5-A and takes Maths periods for it saw
   *  "—" in both, on their own profile (#476).
   *
   *  The portal already knows the truth: `useMyClasses` derives a teacher's
   *  sections from their timetable slots, their teaching assignments and the
   *  sections they are class teacher of — the same rule the API enforces. The
   *  office's own list is still preferred where it exists, because a school may
   *  record something the timetable does not show (a class taken on cover, a
   *  subject taught elsewhere); the derived list is the fallback, which is what
   *  turns a dash into an answer.  */
  const myClasses = useMyClasses();
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });

  const assignedClasses = useMemo(() => {
    if (strings(p.classes).length) return strings(p.classes);
    return [...new Set(myClasses.options.map((o) => o.label))];
  }, [p.classes, myClasses.options]);

  const taughtSubjects = useMemo(() => {
    if (strings(p.subjects).length) return strings(p.subjects);
    const nameById = new Map((subjectsQ.data?.items ?? []).map((x) => [x.id, x.name] as const));
    const names = new Set<string>();
    for (const ids of myClasses.subjectIdsBySection.values()) {
      for (const id of ids) {
        const name = nameById.get(id);
        if (name) names.add(name);
      }
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [p.subjects, myClasses.subjectIdsBySection, subjectsQ.data]);

  const statusLabel = staff ? ((p.displayStatus as string) || (staff.status === "active" ? "Active" : "Inactive")) : "—";
  const statusActive = statusLabel === "Active";

  const accountSummary = [
    { label: "Account Type", value: `${roleLabel} Account`, icon: <UserRound className="h-4 w-4" />, tile: "bg-brand-50 text-brand-600" },
    { label: "Status", value: statusLabel, icon: <ShieldCheck className="h-4 w-4" />, tile: "bg-emerald-50 text-emerald-600", accent: statusActive },
    { label: "Last Login", value: "—", icon: <Clock className="h-4 w-4" />, tile: "bg-blue-50 text-blue-600" },
    { label: "Account Created", value: "—", icon: <CalendarDays className="h-4 w-4" />, tile: "bg-brand-50 text-brand-600" },
  ];

  // The one real linked identity is the account's own auth provider.
  const provider = (user?.auth_provider ?? "").toLowerCase();
  const providerMeta =
    provider.includes("google")
      ? { name: "Google", logo: "G", color: "text-[#4285F4]" }
      : provider.includes("microsoft") || provider.includes("azure") || provider.includes("outlook")
        ? { name: "Microsoft", logo: "⊞", color: "text-[#0078D4]" }
        : { name: "Email & Password", logo: "@", color: "text-ink-700" };
  const linked = user ? [{ ...providerMeta, email: user.email }] : [];

  /*  Inline edit, now wired to something.
   *
   *  This was a local draft and a toast: Save Changes displayed "Profile
   *  updated" within 150ms and fired ZERO requests, and the field reverted the
   *  moment the modal closed. It was not a validation block either — clearing
   *  the name entirely and typing "not-a-phone!!" produced the same cheerful
   *  message and the same silent discard. A teacher correcting their phone
   *  number would have believed the school could reach them on it.
   *
   *  Only the fields a person may actually change about themselves are
   *  editable. Role, School and Employee ID were free-text inputs, which a
   *  teacher should never have had even if the save had worked — they are the
   *  office's record of an employee, and the API refuses them.  */
  const [draftPhone, setDraftPhone] = useState("");
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const startEdit = () => { setDraftPhone(staff?.phone ?? ""); setSaveErr(null); setEditing(true); setPageTab("profile"); };
  const cancelEdit = () => { setEditing(false); setSaveErr(null); };

  const saveProfile = useMutation({
    mutationFn: () => api.updateMyStaffRecord({ phone: draftPhone.trim() || null }),
    onSuccess: () => {
      // Re-read rather than trusting the local draft, so what is shown is what
      // was actually stored.
      qc.invalidateQueries({ queryKey: ["staff-me"] });
      setEditing(false);
      notify("Profile updated ✓");
    },
    // The API's own sentence — "Enter a phone number using digits, spaces,
    // + - ( ) only" — beats a generic failure, and it is the message that tells
    // the teacher what to change.
    onError: (e: Error) => setSaveErr(e.message || "Couldn't save — please try again."),
  });

  /*  No Quick Actions card (Teacher TEST 2 BUG-023).
   *
   *  It once held "Notification Settings", "Privacy Settings" and "Update
   *  Photo", which opened nothing and were removed. What was left were Change
   *  Password — on the Security tab, once — and "Account details", which went
   *  to /settings: this page now.  */

  const loading = !user || staffQ.isLoading;

  /*  Nationality, Marital Status and Languages Known:
   *  No backend source for these — shown as "—" rather than fabricated values.  */
  const placeholderRows = [
    { label: "Nationality", value: "—" },
    { label: "Marital Status", value: "—" },
    { label: "Languages Known", value: "—" },
  ];

  const tabs: ProfileTab<PageTab>[] = [
    { key: "profile", label: "Profile" },
    { key: "personal", label: "Personal" },
    { key: "professional", label: "Professional", count: taughtSubjects.length },
    { key: "security", label: "Security" },
  ];

  return (
    <>
      {loading ? (
        <Spinner />
      ) : pageTab !== "security" && staffQ.isError ? (
        <ErrorState message="We couldn't load your profile. Please refresh and try again." />
      ) : (
      <div className="space-y-5">
        {/* Page header: what this page is, and what can be done here */}
        <Panel className="flex flex-wrap items-center gap-4 px-5 py-4">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-brand-600"><UserRound className="h-6 w-6" /></span>
          <div className="min-w-[12rem] flex-1">
            <h1 className="font-sans text-xl font-semibold text-ink-900">My Profile</h1>
            <p className="text-sm text-slate-500">Your staff details and how you sign in.</p>
          </div>
          {editing ? (
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={cancelEdit} disabled={saveProfile.isPending} className="inline-flex h-10 items-center rounded-lg border border-slate-200 bg-slate-50 px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50">Cancel</button>
              <button onClick={() => saveProfile.mutate()} disabled={saveProfile.isPending} className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60">
                {saveProfile.isPending ? "Saving…" : "Save Changes"}
              </button>
            </div>
          ) : (
            <button onClick={startEdit} className="inline-flex h-10 items-center gap-2 rounded-lg bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700"><Pencil className="h-4 w-4" /> Edit Profile</button>
          )}
        </Panel>

        {/* Identity */}
        <Panel className="flex flex-wrap items-center gap-5 px-5 py-5">
          <ProfileTile name={fullName} photoUrl={photoUrl} />
          <div className="min-w-[14rem] flex-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="font-sans text-lg font-bold text-ink-900">{fullName}</h2>
              <StatusPill label={statusLabel} on={statusActive} />
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500">
              <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5" /> {phone}</span>
              {email !== "—" && <span className="inline-flex items-center gap-1.5 break-all"><Mail className="h-3.5 w-3.5" /> {email}</span>}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Chip>{roleLabel}</Chip>
            {staff?.designation && <Chip>{staff.designation}</Chip>}
            {staff?.employee_no && <Chip>{staff.employee_no}</Chip>}
          </div>
        </Panel>

        {!staff && (
          <p className="rounded-xl bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-700">
            Your login isn&apos;t linked to a staff record yet, so some HR details below show as &ldquo;—&rdquo;.
          </p>
        )}

        <ProfileTabs tabs={tabs} value={pageTab} onChange={setPageTab} />

        {pageTab === "profile" && (
          <>
            {editing && (
              <Panel>
                <PanelHead icon={<Pencil className="h-5 w-5" />} title="Edit your phone number" />
                <div className="space-y-3 px-5 py-4">
                  <label className="block max-w-sm">
                    <span className="text-sm text-slate-500">Phone</span>
                    <input value={draftPhone} onChange={(e) => setDraftPhone(e.target.value)} className={`${field} mt-1`} autoFocus />
                  </label>
                  {saveErr && <p className="text-sm font-medium text-rose-600">{saveErr}</p>}
                  <p className="text-xs text-slate-400">Your name, email, role and employee ID are held by the school office.</p>
                </div>
              </Panel>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <StatTile label="Classes" value={assignedClasses.length} hint={assignedClasses.slice(0, 3).join(", ") || "None assigned yet"} icon={<School className="h-5 w-5" />} tint="bg-gradient-to-br from-brand-500 to-brand-700" />
              <StatTile label="Subjects" value={taughtSubjects.length} hint={taughtSubjects.slice(0, 3).join(", ") || "None assigned yet"} icon={<BookOpen className="h-5 w-5" />} tint="bg-gradient-to-br from-emerald-500 to-emerald-600" />
              <StatTile label="Experience" value={experience} hint="Before joining" icon={<BriefcaseBusiness className="h-5 w-5" />} tint="bg-gradient-to-br from-accent-400 to-accent-500" />
              <StatTile label="Joined On" value={fmtDate(p.joiningDate)} icon={<CalendarDays className="h-5 w-5" />} tint="bg-gradient-to-br from-violet-500 to-violet-600" />
            </div>

            <div className="grid gap-5 lg:grid-cols-2">
              <Panel>
                <PanelHead title="Staff Information" />
                <div className="px-5 py-3">
                  <IconRow icon={<IdCard className="h-4 w-4" />} label="Employee ID" value={dash(staff?.employee_no)} />
                  <IconRow icon={<Mail className="h-4 w-4" />} label="Email" value={email} wrap />
                  <IconRow icon={<Phone className="h-4 w-4" />} label="Contact Number" value={phone} />
                  <IconRow icon={<CakeSlice className="h-4 w-4" />} label="Date of Birth" value={fmtDate(p.dob)} />
                  <IconRow icon={<UserRound className="h-4 w-4" />} label="Gender" value={dash(p.gender)} />
                  <IconRow icon={<MapPin className="h-4 w-4" />} label="Address" value={dash(p.address)} wrap />
                </div>
              </Panel>

              <Panel>
                <PanelHead title="Employment" />
                <dl className="px-5 py-3">
                  <KeyValue label="School" value={schoolName} />
                  <KeyValue label="Role" value={roleLabel} />
                  <KeyValue label="Designation" value={dash(staff?.designation)} />
                  <KeyValue label="Department" value={dash(p.department)} />
                  <KeyValue label="Joined On" value={fmtDate(p.joiningDate)} />
                  <KeyValue label="Status" value={<StatusPill label={statusLabel} on={statusActive} />} />
                </dl>
              </Panel>
            </div>
            {/* Kept from Settings, whose own copy of these rows is gone (BUG-024). */}
            <p className="text-xs text-slate-400">
              Staff details are maintained by the school office — ask them to correct anything wrong here.
            </p>
          </>
        )}

        {pageTab === "personal" && (
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel>
              <PanelHead icon={<UserRound className="h-5 w-5" />} title="Personal Information" />
              <dl className="px-5 py-3">
                <KeyValue label="Date of Birth" value={fmtDate(p.dob)} />
                <KeyValue label="Gender" value={dash(p.gender)} />
                <KeyValue label="Blood Group" value={dash(p.bloodGroup)} />
                <KeyValue label="Address" value={dash(p.address)} />
                <KeyValue label="Permanent Address" value={dash(p.permanentAddress)} />
                <KeyValue label="City" value={dash(p.city)} />
                {placeholderRows.map((r) => <KeyValue key={r.label} label={r.label} value={r.value} />)}
              </dl>
            </Panel>
            <Panel>
              <PanelHead icon={<ShieldAlert className="h-5 w-5" />} title="Emergency Contact" />
              <div className="px-5 py-3">
                <IconRow icon={<UserRound className="h-4 w-4" />} label="Name" value={dash(p.emergencyName)} />
                <IconRow icon={<Phone className="h-4 w-4" />} label="Phone" value={emergency} />
                <IconRow icon={<Droplet className="h-4 w-4" />} label="Blood Group" value={dash(p.bloodGroup)} />
              </div>
            </Panel>
          </div>
        )}

        {pageTab === "professional" && (
          <div className="grid gap-5 lg:grid-cols-2">
            <Panel>
              <PanelHead icon={<BadgeCheck className="h-5 w-5" />} title="Professional Information" />
              <dl className="px-5 py-3">
                <KeyValue label="Department" value={dash(p.department)} />
                <KeyValue label="Designation" value={dash(staff?.designation)} />
                <KeyValue label="Subjects" value={<Chips items={taughtSubjects} />} />
                <KeyValue label="Classes Assigned" value={<Chips items={assignedClasses} />} />
                <KeyValue label="Experience" value={experience} />
                <KeyValue label="Qualification" value={dash(p.qualification)} />
              </dl>
            </Panel>
            <Panel>
              <PanelHead icon={<Clock className="h-5 w-5" />} title="Work Experience" />
              {workHistory.length === 0 ? (
                <p className="p-5 text-sm text-slate-500">No earlier employment recorded.</p>
              ) : (
                <dl className="px-5 py-3">
                  {workHistory.map((w, i) => (
                    <KeyValue
                      key={i}
                      label={dash(w.employer)}
                      value={`${dash(w.role)}${String(w.years ?? "").trim() ? ` · ${String(w.years).trim()} yr` : ""}`}
                    />
                  ))}
                </dl>
              )}
            </Panel>
          </div>
        )}

        {pageTab === "security" && (
        <div role="tabpanel" className="grid gap-5 xl:grid-cols-3">
          <div className="space-y-6 xl:col-span-2">
            {/* The password, once: it was on Profile's Quick Actions and on
                Settings' Security card (BUG-023, BUG-024). */}
            <Panel className="p-5">
              <h2 className="mb-4 text-base font-bold text-ink-900">Password</h2>
              <button
                onClick={() => setPwModal(true)}
                className="flex w-full items-center gap-3 rounded-2xl border border-slate-100 bg-white p-3 text-left transition hover:border-brand-200 hover:bg-brand-50/40"
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-slate-600"><Lock className="h-4 w-4" /></span>
                <span>
                  <span className="block text-sm font-semibold text-ink-800">Change Password</span>
                  <span className="block text-xs text-slate-500">Update your account password</span>
                </span>
              </button>
              {/* The old Security rows read "—" for Two-Factor Auth and Active
                  Sessions. Nothing in the platform offers either, so it is said
                  plainly rather than left as a dash. */}
              <p className="mt-4 flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                Two-factor authentication isn&apos;t available on this portal yet. Your account is
                protected by your password alone.
              </p>
            </Panel>

            {/* Linked Accounts: how you sign in, and as whom. */}
            <Panel className="p-5">
              <h2 className="mb-4 font-semibold text-ink-900">Linked Accounts</h2>
              <div className="space-y-3">
                {linked.map((l) => (
                  <div key={l.name} className="flex items-center gap-3">
                    <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-100 bg-white text-lg font-bold ${l.color}`}>{l.logo}</span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink-800">{l.name}</p>
                      <p className="truncate text-xs text-slate-400">{l.email}</p>
                    </div>
                    <span className="flex shrink-0 items-center gap-1 text-xs font-semibold text-emerald-600">Connected <BadgeCheck className="h-4 w-4" /></span>
                  </div>
                ))}
              </div>
            </Panel>
          </div>

          <div className="space-y-6">
            {/* Account Summary */}
            <Panel className="p-5">
              <h2 className="mb-4 font-semibold text-ink-900">Account Summary</h2>
              <div className="space-y-4">
                {accountSummary.map((a) => (
                  <div key={a.label} className="flex items-center gap-3">
                    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${a.tile}`}>{a.icon}</span>
                    <span className="flex-1 text-sm text-ink-700">{a.label}</span>
                    <span className={`flex items-center gap-1.5 text-sm font-semibold ${a.accent ? "text-emerald-600" : "text-ink-800"}`}>
                      {a.accent && <span className="h-2 w-2 rounded-full bg-emerald-500" />}{a.value}
                    </span>
                  </div>
                ))}
              </div>
            </Panel>
          </div>
        </div>
        )}
      </div>
      )}

      {pwModal && (
        <ChangePasswordModal
          onClose={() => setPwModal(false)}
          onSubmit={(cur, next) => api.changePassword({ current_password: cur, new_password: next })}
          // The server revokes every refresh token on a change; sign this
          // portal out too, as the parent portal does (Parent BUG-118), or it
          // stays signed in until its access token runs out.
          onChanged={() => logout()}
        />
      )}
      <Toast message={toast} />
    </>
  );
}
