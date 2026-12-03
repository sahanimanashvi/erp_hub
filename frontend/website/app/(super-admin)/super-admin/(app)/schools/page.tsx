"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "@super-admin/link";
import { useRouter, useSearchParams } from "@super-admin/navigation";
import {
  ArrowLeft,
  Briefcase,
  Building2,
  CalendarClock,
  CircleDollarSign,
  CheckCircle2,
  Eye,
  Globe,
  History,
  GraduationCap,
  Hourglass,
  ImagePlus,
  KeyRound,
  Layers,
  Loader2,
  Mail,
  MapPin,
  PauseCircle,
  Phone,
  ReceiptText,
  Plus,
  RotateCcw,
  Search,
  Server,
  Sparkles,
  Trash2,
  Upload,
  UserRound,
  Wallet,
  Users,
  X,
} from "lucide-react";
import { api, cp, ApiClientError, type CpDeployment, type CpPayment, type CpPaymentMethod, type CpPaymentStatus, type CpPlan, type CpSchool, type LibraryBoard, type Membership, type School } from "@skolar/api";
import { StatTile } from "@skolar/ui";
import { Card } from "@super-admin/components/ui";
import { DataUnavailable } from "@super-admin/components/actions";
import { COUNTRY_CURRENCY, PinNote, STATE_OPTIONS, SearchSelect, cityForState, cityOptions, usePincodeCheck } from "@super-admin/lib/places";
import { parseCsv as parseCsvRows } from "@principal/lib/sheet";

// Plans are the control plane's (Subscriptions), not a list kept here: this page
// used to offer Basic / Premium / Enterprise while Subscriptions sold others
// (BUG-029). A new school can only be put on an active plan.
const activePlans = (plans: CpPlan[]) => plans.filter((p) => p.active).sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
/** A plan typed in a CSV, by code or by name, to its code; null when there is no such active plan. */
function planCodeFor(raw: string, plans: CpPlan[]): string | null {
  const t = raw.trim().toLowerCase();
  return activePlans(plans).find((p) => p.code.toLowerCase() === t || p.name.toLowerCase() === t)?.code ?? null;
}

// Countries as the principal's School Profile lists them, with Other last.
const COUNTRIES = Object.keys(COUNTRY_CURRENCY).sort((a, b) => a.localeCompare(b)).concat("Other");

/**
 * The boards Add School offers (BUG-019). Two meanings meet here: `schools.board`
 * is a content-bank code ("cbse", "mh-sb") that links the school to the shared
 * syllabus, while the School Profile's "Affiliation board" is one of five names.
 * Each choice carries both. The bank's own boards come first; IB, IGCSE and a
 * state board the bank does not hold link to no bank board, as they would if the
 * principal chose them. Without the bank, the profile's five names alone, so
 * nothing is linked to a bank board nobody has seen.
 */
const PROFILE_BOARDS = ["CBSE", "ICSE", "State Board", "IB", "IGCSE"] as const;
type BoardChoice = { key: string; label: string; code: string | null; profile: string };
function profileBoardOf(b: LibraryBoard): string {
  const names = [b.code, b.name, ...b.aliases].map((x) => x.toLowerCase());
  if (names.includes("cbse")) return "CBSE";
  if (names.includes("icse") || names.includes("cisce")) return "ICSE";
  return "State Board";
}
function boardChoices(bank: LibraryBoard[] | null): BoardChoice[] {
  if (!bank) return PROFILE_BOARDS.map((p) => ({ key: `profile:${p}`, label: p, code: null, profile: p }));
  return [
    ...bank.filter((b) => b.kind === "school").map((b) => ({ key: b.code, label: b.name, code: b.code, profile: profileBoardOf(b) })),
    { key: "profile:IB", label: "IB (International Baccalaureate)", code: null, profile: "IB" },
    { key: "profile:IGCSE", label: "IGCSE (Cambridge)", code: null, profile: "IGCSE" },
    { key: "profile:State Board", label: "Another state board", code: null, profile: "State Board" },
  ];
}
/** The contact mobile as the API takes it: digits, 10 to 12, a + in front allowed (BUG-017). */
const PHONE_RE = /^\+?[0-9]{10,12}$/;

/**
 * The servers a new school may be placed on: active, and not a dedicated one
 * already holding its school. Both are refused by the control plane anyway.
 */
const takesSchools = (d: CpDeployment) => d.status === "active" && !(d.kind === "dedicated" && d.schools > 0);
/**
 * Servers are registered but none takes a school. Placing it straight on this
 * server instead (the path for a platform with no control plane) is what let
 * a Draining server take new schools, outside the server directory.
 */
const NO_OPEN_SERVER =
  "No server is taking new schools: each one is draining, disabled or a dedicated server already in use. "
  + "Set one to Active, or add a server, on the Servers page.";
// A readable one-time password for the provisioned principal.
function genPassword(): string {
  const words = ["Falcon", "Harbor", "Cedar", "Summit", "Orbit", "Willow", "Delta", "Aspen"];
  const w = words[Math.floor(Math.random() * words.length)];
  const n = Math.floor(1000 + Math.random() * 9000);
  return `${w}@${n}`;
}
const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
// Compact select (no w-full) so the filter row stays horizontal.
const sel =
  "shrink-0 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

// No "Due": tenancy stores no such status (payment is the control plane's, and
// the Payment filter asks it), so a "Status: Due" filter could never match.
type Status = "Active" | "Trial" | "Suspended" | "Archived" | "Unknown";
// Everything here comes from the platform. `admin`, `users` and the logo used
// to be read from a per-browser localStorage blob, so any tenant not created in
// *this* browser showed "—" for facts the platform had all along.
type Tenant = {
  id?: string; name: string; slug: string; admin: string; plan: string;
  /** The plan's code, as tenancy and the control plane store it. */
  planCode: string;
  users: string; status: Status;
  /** Content-bank board code, or null. */
  board?: string | null;
  createdAt?: string | null;
  /** Null for a school on another server: the control plane does not keep it. */
  kind: "school" | "college" | null;
  phone?: string | null; city?: string | null; address?: string | null;
  ownerName?: string | null;
  /**
   * Set for a school that lives on another school server: this server's tenancy
   * has no record of it, so it is read from the control plane's directory and
   * changed through it. Its members, owner login and type are on its own server.
   */
  remote?: { server: string };
};

const statusStyles: Record<Status, string> = {
  Active: "bg-emerald-100 text-emerald-700",
  Trial: "bg-brand-100 text-brand-700",
  Suspended: "bg-red-100 text-red-600",
  Archived: "bg-slate-200 text-slate-600",
  // Deliberately loud. An unrecognised lifecycle state must not be mistaken for
  // a healthy tenant — see dbStatusToDisplay.
  Unknown: "bg-amber-100 text-amber-800",
};

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// The logo picked on Add School is made into a small thumbnail and saved to
// the school's own profile (Setup > General's logoUrl), where every portal reads
// it. It used to be kept in this browser's localStorage only, so the school never
// saw it and another super admin's browser showed none.
const LOGO_PX = 160;
/** What the school's profile takes (tenancy app/school_profile.py): an inline image under 512 KB. */
const LOGO_TYPE_RE = /^data:image\/(png|jpeg|webp|gif|svg\+xml);base64,/;
const LOGO_MAX_CHARS = Math.floor((512 * 1024 * 4) / 3) + 64;
function shrinkLogo(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, LOGO_PX / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.max(1, Math.round(img.width * scale));
      c.height = Math.max(1, Math.round(img.height * scale));
      const ctx = c.getContext("2d");
      if (!ctx) return resolve(dataUrl);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      const png = c.toDataURL("image/png");
      resolve(png.length < dataUrl.length ? png : dataUrl);
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}
/**
 * Map a stored lifecycle value to what the operator sees.
 *
 * The default is deliberately NOT "Active". An unrecognised status used to fall
 * through to Active and be counted in the "Signing in normally" KPI — so any
 * future or unexpected state (a `pending_review`, a typo in a migration) would
 * be presented to the operator as a healthy tenant. Showing it as Unknown is the
 * honest answer and the safe one.
 */
function dbStatusToDisplay(s: string): Status {
  switch ((s || "").toLowerCase()) {
    case "active": return "Active";
    case "trial": return "Trial";
    case "suspended": return "Suspended";
    case "archived": return "Archived";
    default: return "Unknown";
  }
}
function schoolToTenant(s: School): Tenant {
  return {
    id: s.id, name: s.name, slug: s.slug,
    kind: s.institution_type === "college" ? "college" : "school",
    // Owner and member count are derived server-side from memberships. An em
    // dash here now means "this tenant genuinely has no principal", not "this
    // browser has never seen it".
    admin: s.owner_email || "—",
    ownerName: s.owner_name ?? null,
    plan: cap(s.plan),
    planCode: s.plan,
    board: s.board ?? null,
    createdAt: s.created_at ?? null,
    users: s.members == null ? "—" : String(s.members),
    status: dbStatusToDisplay(s.status),
    phone: s.phone ?? null,
    city: s.city ?? null,
    address: s.address ?? null,
  };
}
/** A school on another server, from the control plane's directory. Only what it keeps. */
function cpToTenant(r: CpSchool): Tenant {
  return {
    id: r.school_id, name: r.name, slug: r.slug,
    kind: null, admin: "—", ownerName: null,
    plan: r.plan_name || cap(r.plan_code), planCode: r.plan_code,
    board: null, createdAt: null, users: "—",
    status: dbStatusToDisplay(r.status),
    remote: { server: r.deployment_code },
  };
}
/** Where a school comes back to after a suspension or a delete: trial while its subscription is trialing, active otherwise. */
const reopenStatus = (sub: CpSchool | null | undefined) => (sub?.subscription_status === "trialing" ? "trial" : "active");
/**
 * Set a school's lifecycle status where the school lives: this server's tenancy,
 * or, for a school on another server, the control plane, which pushes it there.
 * Returns the control plane's fresh row when it went that way.
 */
async function writeStatus(t: Tenant, status: string): Promise<CpSchool | null> {
  if (!t.id) throw new Error("Missing tenant id — reload and try again.");
  if (t.remote) return cp.updateSchool(t.id, { status });
  await api.updateSchool(t.id, { status });
  return null;
}
// ---- Tenant profile ----
// Laid out like a student's or an employee's profile in the school portal: a
// page header with the ways out, an identity card, tabs, figure tiles and two
// panels of facts. Everything on it is read from the platform: the school
// record and its memberships from tenancy, and its students, staff, plan
// period, server and AI use from the control plane. A fact the platform does
// not keep is not shown, rather than shown as a blank to fill in.

/* Building blocks, the same ones the student profile uses. */
function Panel({ className = "", children }: { className?: string; children: ReactNode }) {
  return <section className={`min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>{children}</section>;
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
function KeyValue({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6 py-2.5">
      <dt className="shrink-0 text-sm text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-right text-sm font-medium text-ink-900">{value}</dd>
    </div>
  );
}
function ProfileStat({ label, value, hint, icon, tint }: { label: string; value: ReactNode; hint?: string; icon: ReactNode; tint: string }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="min-w-0">
        <p className="text-sm text-slate-500">{label}</p>
        <p className="mt-2 truncate text-2xl font-bold tabular-nums text-ink-900">{value}</p>
        {hint && <p className="mt-1 truncate text-xs text-slate-500">{hint}</p>}
      </div>
      <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white shadow-sm ${tint}`}>{icon}</span>
    </div>
  );
}
function Chip({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700">{children}</span>;
}
function TenantStatusPill({ status }: { status: Status }) {
  const dot: Record<Status, string> = {
    Active: "bg-emerald-500", Trial: "bg-brand-500",
    Suspended: "bg-red-500", Archived: "bg-slate-400", Unknown: "bg-amber-500",
  };
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold ${statusStyles[status]}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot[status]}`} />
      {status}
    </span>
  );
}
const SUB_LABEL: Record<CpSchool["subscription_status"], string> = {
  trialing: "Trial", active: "Active", past_due: "Payment due", cancelled: "Cancelled", expired: "Expired",
};
// What a school has paid the platform. The status is worked out by the control
// plane (app/payments.py), so the directory's filter and the profile agree.
const PAY_LABEL: Record<CpPaymentStatus, string> = {
  paid: "Paid", due_soon: "Due soon", overdue: "Overdue", trial: "Trial", cancelled: "Cancelled", not_set: "Not recorded",
};
const PAY_TONE: Record<CpPaymentStatus, string> = {
  paid: "bg-emerald-100 text-emerald-700", due_soon: "bg-amber-100 text-amber-700", overdue: "bg-red-100 text-red-600",
  trial: "bg-brand-100 text-brand-700", cancelled: "bg-slate-200 text-slate-600", not_set: "bg-slate-100 text-slate-500",
};
const PAY_ORDER: CpPaymentStatus[] = ["overdue", "due_soon", "not_set", "trial", "paid", "cancelled"];
const METHOD_LABEL: Record<CpPaymentMethod, string> = {
  upi: "UPI", bank: "Bank transfer", cash: "Cash", cheque: "Cheque", card: "Card", other: "Other",
};
const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
function PaymentPill({ status }: { status: CpPaymentStatus }) {
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${PAY_TONE[status]}`}>{PAY_LABEL[status]}</span>;
}
const isoDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
/** The day before the same date `months` later: 1 Apr + 12 months -> 31 Mar. */
function addMonths(iso: string, months: number): string {
  const [y = 1970, m = 1, d = 1] = iso.split("-").map(Number);
  const end = new Date(y, m - 1 + months, d);
  end.setDate(end.getDate() - 1);
  return isoDay(end);
}

const fmtDay = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const fmtWhen = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";
function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString("en-IN");
}

// The lifecycle states tenancy stores and the super admin may set.
const SETTABLE_STATUSES = ["active", "trial", "suspended", "archived"];

type ProfileTab = "overview" | "members" | "payments" | "subscription" | "ai";

function TenantProfile({
  tenant,
  onBack,
  onUpdate,
  onCpUpdate,
  onMembersChanged,
  notify,
  names,
}: {
  /** Display names from the control plane's plans and the content bank's boards. */
  names: { plan: (code: string) => string; board: (code: string | null | undefined) => string };
  tenant: Tenant;
  onBack: () => void;
  onUpdate: (t: Tenant) => void;
  /** The directory's copy of the control-plane row, kept in step after a payment. */
  onCpUpdate?: (row: CpSchool) => void;
  /** A member was added or removed: the directory re-reads the owner and the count. */
  onMembersChanged?: () => void;
  notify: (m: string) => void;
}) {
  const [tab, setTab] = useState<ProfileTab>("overview");
  // The saved status, never a hoped-for one: it was set before the save and
  // kept when the save failed, so a refused change still showed as made.
  const status = tenant.status;
  const remote = tenant.remote;
  const planLabel = names.plan(tenant.planCode);
  const [resetPw, setResetPw] = useState<{ password: string; emailed: boolean } | null>(null);
  const [resetting, setResetting] = useState(false);
  const hasOwner = !!tenant.admin && tenant.admin !== "—";

  // The logo on the school's own profile (Setup > General), where Add School
  // saves it and the principal can change it. A school on another server keeps
  // its profile there, out of this server's reach.
  const [logo, setLogo] = useState<string | null>(null);
  useEffect(() => {
    setLogo(null);
    if (!tenant.id || remote) return;
    let live = true;
    api.schoolLogo(tenant.id).then((r) => { if (live) setLogo(r.logo_url); }).catch(() => undefined);
    return () => { live = false; };
  }, [tenant.id, remote]);

  // Memberships are the only per-tenant population tenancy keeps, so the role
  // breakdown is counted from them rather than estimated. The list comes back
  // a hundred at a time; the total is the server's count, not the list's length.
  const [members, setMembers] = useState<Membership[]>([]);
  const [memberTotal, setMemberTotal] = useState<number | null>(null);
  const [loadingMembers, setLoadingMembers] = useState(true);
  const [memberErr, setMemberErr] = useState("");
  async function loadMembers() {
    if (!tenant.id || remote) { setLoadingMembers(false); return; }
    setLoadingMembers(true);
    try {
      const page = await api.schoolMemberships(tenant.id);
      setMembers(page.items ?? []);
      setMemberTotal(page.meta?.total ?? page.items?.length ?? 0);
      setMemberErr("");
    } catch (e) {
      setMemberErr(errMsg(e));
    } finally {
      setLoadingMembers(false);
    }
  }
  useEffect(() => { loadMembers(); }, [tenant.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // The control plane's record of this school: students and staff (synced from
  // the school's server), the plan period, the server it lives on, AI this month.
  const [cpRow, setCpRow] = useState<CpSchool | null>(null);
  const [cpState, setCpState] = useState<"loading" | "ok" | "none">("loading");
  useEffect(() => {
    let live = true;
    cp.schools()
      .then((all) => {
        if (!live) return;
        const row = all.find((s) => s.school_id === tenant.id) ?? all.find((s) => s.slug === tenant.slug) ?? null;
        setCpRow(row);
        setCpState(row ? "ok" : "none");
      })
      .catch(() => { if (live) setCpState("none"); });
    return () => { live = false; };
  }, [tenant.id, tenant.slug]);
  const cpVal = (v: (r: CpSchool) => ReactNode): ReactNode => (cpState === "loading" ? "…" : cpRow ? v(cpRow) : "—");

  // Payments the school has made to the platform (super admin only).
  const [payments, setPayments] = useState<CpPayment[]>([]);
  const [payState, setPayState] = useState<"idle" | "loading" | "ok" | "error">("idle");
  async function loadPayments(id: string) {
    setPayState("loading");
    try {
      setPayments(await cp.schoolPayments(id));
      setPayState("ok");
    } catch {
      setPayState("error");
    }
  }
  useEffect(() => { if (cpRow && payState === "idle") loadPayments(cpRow.school_id); }, [cpRow]); // eslint-disable-line react-hooks/exhaustive-deps
  const today = isoDay(new Date());
  const blankPay = () => {
    const from = cpRow?.period_end && cpRow.period_end >= today
      ? isoDay(new Date(new Date(cpRow.period_end).getTime() + 86_400_000))
      : today;
    return { amount: "", paid_on: today, from, to: addMonths(from, 12), method: "bank" as CpPaymentMethod, reference: "", note: "", extend: true };
  };
  const [pay, setPay] = useState(blankPay);
  const [payBusy, setPayBusy] = useState(false);
  const [payDel, setPayDel] = useState<string | null>(null);
  useEffect(() => { setPay(blankPay()); }, [cpRow?.school_id]); // eslint-disable-line react-hooks/exhaustive-deps
  async function recordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!cpRow || payBusy) return;
    const amt = Math.round(Number(pay.amount) * 100);
    if (!Number.isFinite(amt) || amt <= 0) { notify("Enter the amount paid."); return; }
    if (pay.from && pay.to && pay.to < pay.from) { notify("The period cannot end before it starts."); return; }
    if (pay.extend && !pay.to) { notify("Give the date this payment pays up to."); return; }
    setPayBusy(true);
    try {
      const r = await cp.addSchoolPayment(cpRow.school_id, {
        amount: amt, paid_on: pay.paid_on, period_start: pay.from || null, period_end: pay.to || null,
        method: pay.method, reference: pay.reference.trim() || null, note: pay.note.trim() || null,
        extend_subscription: pay.extend,
      });
      setCpRow(r.school);
      onCpUpdate?.(r.school);
      setPayments((xs) => [r.payment, ...xs].sort((a, b) => b.paid_on.localeCompare(a.paid_on)));
      notify(`${rupees(amt)} recorded${pay.extend && pay.to ? `; paid until ${fmtDay(pay.to)}` : ""}.`);
      setPay(blankPay());
    } catch (err) {
      notify(errMsg(err));
    } finally {
      setPayBusy(false);
    }
  }
  async function deletePayment(p: CpPayment) {
    if (!cpRow || payDel) return;
    if (!window.confirm(`Delete the ${rupees(p.amount)} payment of ${fmtDay(p.paid_on)}?\n\nOnly the record goes; the subscription's paid-until date stays as it is.`)) return;
    setPayDel(p.id);
    try {
      await cp.deleteSchoolPayment(cpRow.school_id, p.id);
      setPayments((xs) => xs.filter((x) => x.id !== p.id));
      // Totals and status come from the server; re-read this school's row.
      const fresh = (await cp.schools()).find((x) => x.school_id === cpRow.school_id);
      if (fresh) { setCpRow(fresh); onCpUpdate?.(fresh); }
      notify("Payment deleted.");
    } catch (err) {
      notify(errMsg(err));
    } finally {
      setPayDel(null);
    }
  }

  const roleCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of members) m.set(x.role, (m.get(x.role) ?? 0) + 1);
    return m;
  }, [members]);
  const totalMembers = memberTotal ?? members.length;

  // Add / remove a member — both hit the tenancy service.
  const [newEmail, setNewEmail] = useState("");
  const [newRole, setNewRole] = useState("teacher");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  async function addMember() {
    if (!tenant.id || adding) return;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(newEmail.trim())) { notify("Enter a valid email address."); return; }
    setAdding(true);
    try {
      await api.addMember(tenant.id, { email: newEmail.trim(), role: newRole });
      notify(`${newEmail.trim()} added as ${newRole}.`);
      setNewEmail("");
      await loadMembers();
      onMembersChanged?.();
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setAdding(false);
    }
  }
  async function removeMember(m: Membership) {
    if (removing) return;
    const who = m.full_name || m.email || `this ${m.role}`;
    if (!window.confirm(`Remove ${who} (${m.role}) from ${tenant.name}?\n\nThey lose access to the school.`)) return;
    setRemoving(m.id);
    try {
      await api.removeMember(m.id);
      notify("Member removed.");
      await loadMembers();
      onMembersChanged?.();
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setRemoving(null);
    }
  }

  // No "Principal portal" button (BUG-023). It opened /app with no school, which
  // is the principal sign-in, and the super admin has no principal login there.
  // Opening this school's portal as the super admin needs the principal portal to
  // accept a super admin session (today it treats any role but principal as an
  // employee with office modules only), so it waits for that auth change.

  const [saving, setSaving] = useState(false);
  async function save(patch: Record<string, string>, next: Partial<Tenant>, msg: string) {
    if (!tenant.id) { notify("Missing tenant id — reload and try again."); return; }
    setSaving(true);
    try {
      await api.updateSchool(tenant.id, patch);
      onUpdate({ ...tenant, ...next });
      notify(msg);
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setSaving(false);
    }
  }
  /**
   * Changing lifecycle state from this dropdown asks first.
   *
   * Two of the three options are destructive and neither looked it: picking
   * "Archived" soft-deleted the tenant and removed it from the directory on a
   * single click, with no dialog — while the Delete button one screen away, doing
   * exactly the same thing, did confirm. The least visible control must not be
   * the least guarded one.
   */
  const changeStatus = async (s: string) => {
    const warn =
      s === "archived"
        ? `Archive ${tenant.name}?\n\nIt moves to the archived schools and its people can no longer sign in. Data is preserved, so it can be restored from there.`
        : s === "suspended"
          ? `Suspend ${tenant.name}?\n\nEveryone in this school is blocked from signing in until it is reactivated.`
          : status === "Archived"
            ? `Restore ${tenant.name} as ${cap(s)}?\n\nIt returns to the directory and its people can sign in again.`
            : null;
    if (warn && !window.confirm(warn)) return;
    if (!tenant.id) { notify("Missing tenant id — reload and try again."); return; }
    // The status shown changes only once the server has it.
    setSaving(true);
    try {
      const row = await writeStatus(tenant, s);
      if (row) { setCpRow(row); onCpUpdate?.(row); }
      onUpdate({ ...tenant, status: dbStatusToDisplay(s) });
      notify(`Status set to ${cap(s)}.`);
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setSaving(false);
    }
  };
  const changeKind = async () => {
    const to = tenant.kind === "college" ? "school" : "college";
    if (!window.confirm(`Make ${tenant.name} a ${to}? Everyone who signs in to it will see the ${to} ERP from their next sign-in. Nothing already recorded is removed.`)) return;
    await save({ institution_type: to }, { kind: to }, `${tenant.name} is now a ${to}.`);
  };

  const copy = (label: string, value: string) => {
    navigator.clipboard?.writeText(value).then(() => notify(`${label} copied`)).catch(() => {});
  };
  // Generate a new password, persist it to the owner's real login, then reveal it.
  // Only shows the modal once the backend confirms the reset actually took.
  const resetOwnerPassword = async () => {
    if (resetting) return;
    if (!hasOwner) { notify("No owner email recorded for this school."); return; }
    const pw = genPassword();
    setResetting(true);
    try {
      const res = await api.resetSchoolAdminPassword({ email: tenant.admin, password: pw, school_name: tenant.name });
      setResetPw({ password: pw, emailed: res.emailed });
      notify(res.emailed ? `New password emailed to ${tenant.admin}` : "Password reset (email delivery is off)");
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setResetting(false);
    }
  };

  const nf = (n: number) => n.toLocaleString("en-IN");
  const kindLabel = tenant.kind === "college" ? "College" : tenant.kind === "school" ? "School" : "Institution";
  const letters = tenant.name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0] ?? "").join("").toUpperCase();
  const tabs: { key: ProfileTab; label: string; count?: number }[] = [
    { key: "overview", label: "Overview" },
    // Members live on the school's own server.
    ...(remote ? [] : [{ key: "members" as const, label: "Members", count: loadingMembers ? undefined : totalMembers }]),
    { key: "payments", label: "Payments", count: cpRow?.payments_count },
    { key: "subscription", label: "Subscription" },
    ...(tenant.id ? [{ key: "ai" as const, label: "Skolar AI" }] : []),
  ];
  const btnGhost = "inline-flex h-10 items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-4 text-sm font-medium text-slate-700 transition hover:bg-slate-100 disabled:opacity-50";

  return (
    <div className="space-y-5">
      {/* Page header: what this page is, and the ways out of it */}
      <Panel className="flex flex-wrap items-center gap-4 px-5 py-4">
        <span className="grid h-12 w-12 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-brand-600"><Building2 className="h-6 w-6" /></span>
        <div className="min-w-[12rem] flex-1">
          <h1 className="font-sans text-xl font-semibold text-ink-900">{tenant.name}</h1>
          <p className="text-sm text-slate-500">{kindLabel} · <span className="font-mono">{tenant.slug}</span> · {planLabel} plan</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={onBack} className={btnGhost}><ArrowLeft className="h-4 w-4" /> Back</button>
          {/* The owner's login is on the school's own server. */}
          {!remote && (
            <button onClick={resetOwnerPassword} disabled={resetting} className={btnGhost}>
              {resetting ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />} {resetting ? "Resetting…" : "Reset owner password"}
            </button>
          )}
        </div>
      </Panel>

      {/* Identity */}
      <Panel className="flex flex-wrap items-center gap-5 px-5 py-5">
        <span className="relative grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-xl font-bold text-white shadow-sm">
          {logo
            // eslint-disable-next-line @next/next/no-img-element
            ? <img loading="lazy" decoding="async" src={logo} alt={tenant.name} className="absolute inset-0 h-full w-full bg-white object-contain" />
            : letters || <Building2 className="h-7 w-7" />}
        </span>
        <div className="min-w-[14rem] flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-sans text-lg font-bold text-ink-900">{tenant.name}</h2>
            <TenantStatusPill status={status} />
            {cpRow && <PaymentPill status={cpRow.payment_status} />}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-500">
            {tenant.phone && <span className="inline-flex items-center gap-1.5"><Phone className="h-3.5 w-3.5" /> {tenant.phone}</span>}
            {hasOwner && <span className="inline-flex items-center gap-1.5 break-all"><Mail className="h-3.5 w-3.5" /> {tenant.admin}</span>}
            {!tenant.phone && !hasOwner && <span>{remote ? `Contact details are kept on server ${remote.server}` : "No contact recorded"}</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {tenant.kind && <Chip>{kindLabel}</Chip>}
          <Chip>{planLabel} plan</Chip>
          {tenant.board && <Chip>{names.board(tenant.board)}</Chip>}
          {cpRow?.deployment_code && <Chip>Server {cpRow.deployment_code}</Chip>}
          {tenant.city && <Chip>{tenant.city}</Chip>}
        </div>
      </Panel>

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
            <ProfileStat label="Students" value={cpVal((r) => nf(r.students))} hint={cpRow?.synced_at ? `Synced ${fmtWhen(cpRow.synced_at)}` : undefined}
              icon={<GraduationCap className="h-5 w-5" />} tint="bg-gradient-to-br from-brand-500 to-brand-700" />
            <ProfileStat label="Staff" value={cpVal((r) => nf(r.staff))} hint={cpRow?.deployment_code ? `On server ${cpRow.deployment_code}` : undefined}
              icon={<Briefcase className="h-5 w-5" />} tint="bg-gradient-to-br from-emerald-500 to-emerald-600" />
            <ProfileStat label="Members" value={remote ? "—" : loadingMembers ? "…" : nf(totalMembers)}
              hint={remote ? `Kept on server ${remote.server}` : "People with a login and a role"}
              icon={<Users className="h-5 w-5" />} tint="bg-gradient-to-br from-violet-500 to-violet-600" />
            <ProfileStat label="AI This Month" value={cpVal((r) => `${compact(r.tokens_this_month)} tokens`)}
              hint={cpRow ? `$${(cpRow.cost_micros_this_month / 1_000_000).toFixed(2)} spent` : undefined}
              icon={<Sparkles className="h-5 w-5" />} tint="bg-gradient-to-br from-accent-400 to-accent-500" />
          </div>

          {/* Has the school paid the platform? */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <ProfileStat label="Payment" value={cpVal((r) => PAY_LABEL[r.payment_status])}
              hint={cpRow?.period_end ? `${cpRow.period_end < today ? "Ended" : "Paid until"} ${fmtDay(cpRow.period_end)}` : cpRow ? "No paid-until date" : undefined}
              icon={<Wallet className="h-5 w-5" />}
              tint={cpRow?.payment_status === "overdue" ? "bg-gradient-to-br from-red-500 to-red-600"
                : cpRow?.payment_status === "due_soon" ? "bg-gradient-to-br from-amber-400 to-amber-500"
                : "bg-gradient-to-br from-emerald-500 to-emerald-600"} />
            <ProfileStat label="Total Paid" value={cpVal((r) => rupees(r.paid_total))}
              hint={cpRow ? `${cpRow.payments_count} payment${cpRow.payments_count === 1 ? "" : "s"} recorded` : undefined}
              icon={<CircleDollarSign className="h-5 w-5" />} tint="bg-gradient-to-br from-brand-500 to-brand-700" />
            <ProfileStat label="Last Payment" value={cpVal((r) => fmtDay(r.last_paid_on))}
              hint={payments[0] ? `${rupees(payments[0].amount)} by ${METHOD_LABEL[payments[0].method] ?? payments[0].method}` : undefined}
              icon={<ReceiptText className="h-5 w-5" />} tint="bg-gradient-to-br from-violet-500 to-violet-600" />
            <ProfileStat label="Next Due" value={cpVal((r) => (r.period_end ? fmtDay(isoDay(new Date(new Date(r.period_end).getTime() + 86_400_000))) : "—"))}
              hint={cpRow?.period_end ? (() => {
                const days = Math.round((new Date(cpRow.period_end).getTime() - new Date(today).getTime()) / 86_400_000);
                return days < 0 ? `${-days} day${days === -1 ? "" : "s"} overdue` : `in ${days + 1} day${days === 0 ? "" : "s"}`;
              })() : undefined}
              icon={<CalendarClock className="h-5 w-5" />} tint="bg-gradient-to-br from-sky-500 to-sky-600" />
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel>
              <PanelHead title={`${kindLabel} Information`} />
              <div className="px-5 py-3">
                <IconRow icon={<Building2 className="h-4 w-4" />} label={`${kindLabel} name`} value={tenant.name} />
                <IconRow icon={<Globe className="h-4 w-4" />} label="Subdomain slug" value={<span className="font-mono">{tenant.slug}</span>} />
                <IconRow icon={<UserRound className="h-4 w-4" />} label="Owner admin (principal)"
                  value={hasOwner ? (tenant.ownerName ? `${tenant.ownerName} · ${tenant.admin}` : tenant.admin) : remote ? `Kept on server ${remote.server}` : "—"} wrap />
                <IconRow icon={<Phone className="h-4 w-4" />} label="Phone" value={tenant.phone || "—"} />
                <IconRow icon={<GraduationCap className="h-4 w-4" />} label="Board (content bank)" value={tenant.board ? names.board(tenant.board) : "Not set"} />
                <IconRow icon={<MapPin className="h-4 w-4" />} label="Address"
                  value={[tenant.address, tenant.city].filter(Boolean).join(", ") || "—"} wrap />
              </div>
            </Panel>

            <Panel>
              <PanelHead title="Subscription & Server" action={
                <button onClick={() => setTab("subscription")} className="text-sm font-semibold text-brand-600 hover:underline">Manage</button>
              } />
              <dl className="px-5 py-3">
                <KeyValue label="Plan" value={cpRow?.plan_name || planLabel} />
                <KeyValue label="Subscription" value={cpVal((r) => SUB_LABEL[r.subscription_status] ?? cap(r.subscription_status))} />
                <KeyValue label="Period" value={cpVal((r) => (r.period_start || r.period_end ? `${fmtDay(r.period_start)} – ${fmtDay(r.period_end)}` : "—"))} />
                <KeyValue label="Renews / ends" value={cpVal((r) => fmtDay(r.period_end))} />
                <KeyValue label="Payment" value={cpRow ? <PaymentPill status={cpRow.payment_status} /> : cpVal(() => "—")} />
                <KeyValue label="Sign-in status" value={<TenantStatusPill status={status} />} />
                <KeyValue label="Server" value={cpVal((r) => r.deployment_code || "—")} />
                <KeyValue label="Last synced" value={cpVal((r) => fmtWhen(r.synced_at))} />
                <KeyValue label="Institution type" value={
                  remote ? `Kept on server ${remote.server}` : (
                    <span className="inline-flex items-center gap-2">
                      {kindLabel}
                      <button type="button" disabled={saving} onClick={changeKind} className="text-xs font-semibold text-brand-700 hover:underline disabled:opacity-50">
                        Change to {tenant.kind === "college" ? "school" : "college"}
                      </button>
                    </span>
                  )
                } />
              </dl>
            </Panel>
          </div>

          {/* Who holds a role here, by role: counted from the memberships. */}
          {!loadingMembers && members.length > 0 && (
            <Panel>
              <PanelHead icon={<Users className="h-5 w-5" />} title="People by role" action={
                <button onClick={() => setTab("members")} className="text-sm font-semibold text-brand-600 hover:underline">View all</button>
              } />
              <div className="flex flex-wrap gap-2 px-5 py-4">
                {[...roleCount.entries()].sort((a, b) => b[1] - a[1]).map(([r, n]) => (
                  <span key={r} className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm">
                    <span className="font-medium text-ink-800">{cap(r)}</span>
                    <span className="rounded-full bg-white px-1.5 text-xs font-semibold tabular-nums text-slate-600 ring-1 ring-slate-200">{nf(n)}</span>
                  </span>
                ))}
              </div>
            </Panel>
          )}
        </>
      )}

      {tab === "members" && (
        <Panel>
          <PanelHead icon={<Users className="h-5 w-5" />} title="Members" />
          <div className="px-5 py-4">
            {/* Add a member — creates a real membership in this school. */}
            <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-100 bg-slate-50/60 p-3">
              <div className="min-w-[200px] flex-1">
                <label className="mb-1 block text-xs font-semibold text-slate-500">Email of an existing login</label>
                <input value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="person@school.edu" className={inp} />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-500">Role</label>
                <select value={newRole} onChange={(e) => setNewRole(e.target.value)} className={sel}>
                  {["principal", "teacher", "student", "parent", "staff", "accountant", "hr"].map((r) => (
                    <option key={r} value={r}>{cap(r)}</option>
                  ))}
                </select>
              </div>
              <button onClick={addMember} disabled={adding}
                className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">
                {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Add
              </button>
            </div>

            {loadingMembers ? (
              <p className="flex items-center justify-center gap-2 py-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading members…</p>
            ) : memberErr ? (
              <p className="py-10 text-center text-sm text-slate-500">{memberErr}</p>
            ) : members.length === 0 ? (
              <p className="py-10 text-center text-sm text-slate-500">No one holds a role in this school yet.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[520px] text-sm">
                  <thead>
                    <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                      <th className="pb-3 font-medium">User</th>
                      <th className="pb-3 font-medium">Role</th>
                      <th className="pb-3 font-medium">Status</th>
                      <th className="pb-3 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((m) => (
                      <tr key={m.id} className="border-t border-slate-100">
                        <td className="py-3 text-slate-600">
                          {m.full_name || m.email ? (
                            <>
                              <span className="font-medium text-ink-800">{m.full_name || m.email}</span>
                              {m.full_name && m.email && <span className="ml-1.5 text-xs text-slate-400">{m.email}</span>}
                            </>
                          ) : (
                            <span className="font-mono text-xs text-slate-500">{m.user_id?.slice(0, 8) ?? "—"}</span>
                          )}
                        </td>
                        <td className="py-3 font-medium text-ink-800">{cap(m.role)}</td>
                        <td className="py-3 text-slate-600">{cap(m.status ?? "")}</td>
                        <td className="py-3 text-right">
                          <button onClick={() => removeMember(m)} disabled={removing === m.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-500 transition hover:border-red-300 hover:bg-red-50 hover:text-red-600 disabled:opacity-50">
                            {removing === m.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />} Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {totalMembers > members.length && (
                  <p className="mt-3 text-xs text-slate-500">Showing the first {nf(members.length)} of {nf(totalMembers)} members.</p>
                )}
                <p className="mt-3 text-xs text-slate-400">
                  Each membership is resolved to the person behind it. A row falls back to a user id only when the
                  login itself has been deleted and the membership outlived it.
                </p>
              </div>
            )}
          </div>
        </Panel>
      )}

      {tab === "payments" && (
        cpState === "loading" ? (
          <Panel><p className="flex items-center justify-center gap-2 py-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p></Panel>
        ) : !cpRow ? (
          <Panel><p className="px-5 py-10 text-center text-sm text-slate-500">This school is not in the platform directory yet, so payments cannot be recorded. Sync its server from Servers first.</p></Panel>
        ) : (
          <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_380px]">
            <Panel>
              <PanelHead icon={<History className="h-5 w-5" />} title="Payment history" action={<PaymentPill status={cpRow.payment_status} />} />
              <div className="px-5 py-4">
                <div className="mb-4 grid gap-3 sm:grid-cols-3">
                  {([
                    ["Total paid", rupees(cpRow.paid_total)],
                    ["Paid until", fmtDay(cpRow.period_end)],
                    ["Last payment", fmtDay(cpRow.last_paid_on)],
                  ] as const).map(([k, v]) => (
                    <div key={k} className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                      <p className="text-xs text-slate-500">{k}</p>
                      <p className="mt-0.5 text-base font-semibold tabular-nums text-ink-900">{v}</p>
                    </div>
                  ))}
                </div>
                {payState === "loading" ? (
                  <p className="flex items-center justify-center gap-2 py-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading payments…</p>
                ) : payState === "error" ? (
                  <p className="py-10 text-center text-sm text-slate-500">
                    Couldn&apos;t load the payments.{" "}
                    <button onClick={() => loadPayments(cpRow.school_id)} className="font-semibold text-brand-600 hover:underline">Try again</button>
                  </p>
                ) : payments.length === 0 ? (
                  <p className="py-10 text-center text-sm text-slate-500">No payments recorded for this school yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[640px] text-sm">
                      <thead>
                        <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                          <th className="pb-3 font-medium">Paid on</th>
                          <th className="pb-3 text-right font-medium">Amount</th>
                          <th className="pb-3 pl-4 font-medium">Pays for</th>
                          <th className="pb-3 font-medium">Method</th>
                          <th className="pb-3 font-medium">Reference</th>
                          <th className="pb-3" />
                        </tr>
                      </thead>
                      <tbody>
                        {payments.map((p) => (
                          <tr key={p.id} className="border-t border-slate-100 align-top">
                            <td className="py-3 text-ink-800">
                              {fmtDay(p.paid_on)}
                              {p.recorded_by && <p className="text-xs text-slate-400">by {p.recorded_by}</p>}
                            </td>
                            <td className="py-3 text-right font-semibold tabular-nums text-ink-900">{rupees(p.amount)}</td>
                            <td className="py-3 pl-4 text-slate-600">{p.period_start || p.period_end ? `${fmtDay(p.period_start)} – ${fmtDay(p.period_end)}` : "—"}</td>
                            <td className="py-3 text-slate-600">{METHOD_LABEL[p.method] ?? p.method}</td>
                            <td className="py-3 text-slate-600">
                              {p.reference || "—"}
                              {p.note && <p className="text-xs text-slate-400">{p.note}</p>}
                            </td>
                            <td className="py-3 text-right">
                              <button onClick={() => deletePayment(p)} disabled={payDel === p.id} aria-label={`Delete payment of ${fmtDay(p.paid_on)}`}
                                className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600 disabled:opacity-50">
                                {payDel === p.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </Panel>

            <Panel>
              <PanelHead icon={<Plus className="h-5 w-5" />} title="Record a payment" />
              <form onSubmit={recordPayment} className="space-y-3 px-5 py-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-500">Amount (₹)</label>
                    <input value={pay.amount} onChange={(e) => setPay((x) => ({ ...x, amount: e.target.value.replace(/[^0-9.]/g, "") }))}
                      inputMode="decimal" placeholder="e.g. 50000" className={inp} data-testid="pay-amount" />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-500">Paid on</label>
                    <input type="date" value={pay.paid_on} max={today} onChange={(e) => setPay((x) => ({ ...x, paid_on: e.target.value }))} className={inp} />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">Pays for</label>
                  <div className="grid grid-cols-2 gap-3">
                    <input type="date" aria-label="Period from" value={pay.from} onChange={(e) => setPay((x) => ({ ...x, from: e.target.value }))} className={inp} />
                    <input type="date" aria-label="Period to" value={pay.to} min={pay.from || undefined} onChange={(e) => setPay((x) => ({ ...x, to: e.target.value }))} className={inp} />
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {([[1, "1 month"], [3, "3 months"], [6, "6 months"], [12, "1 year"]] as const).map(([m, l]) => (
                      <button key={m} type="button" disabled={!pay.from} onClick={() => setPay((x) => ({ ...x, to: addMonths(x.from, m) }))}
                        className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-600 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700 disabled:opacity-50">
                        {l}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-500">Method</label>
                    <select value={pay.method} onChange={(e) => setPay((x) => ({ ...x, method: e.target.value as CpPaymentMethod }))} className={`${sel} w-full`}>
                      {(Object.keys(METHOD_LABEL) as CpPaymentMethod[]).map((m) => <option key={m} value={m}>{METHOD_LABEL[m]}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-500">Reference</label>
                    <input value={pay.reference} maxLength={120} onChange={(e) => setPay((x) => ({ ...x, reference: e.target.value }))} placeholder="UTR / cheque no." className={inp} />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-500">Note</label>
                  <input value={pay.note} maxLength={2000} onChange={(e) => setPay((x) => ({ ...x, note: e.target.value }))} placeholder="Optional" className={inp} />
                </div>
                <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-slate-100 bg-slate-50/60 p-3">
                  <input type="checkbox" checked={pay.extend} onChange={(e) => setPay((x) => ({ ...x, extend: e.target.checked }))} className="mt-0.5 h-4 w-4 rounded border-slate-300 text-brand-600" />
                  <span className="text-xs text-slate-600">
                    <span className="block text-sm font-medium text-ink-800">Extend the subscription to {pay.to ? fmtDay(pay.to) : "the period's end"}</span>
                    Marks the school active and paid until that date. Untick to record the money only.
                  </span>
                </label>
                <button type="submit" disabled={payBusy} data-testid="pay-submit"
                  className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">
                  {payBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wallet className="h-4 w-4" />} Record payment
                </button>
                <p className="text-xs text-slate-400">Only super admins see this. The school is never shown its payments here.</p>
              </form>
            </Panel>
          </div>
        )
      )}

      {tab === "subscription" && (
        <div className="grid gap-5 lg:grid-cols-2">
          <Panel>
            <PanelHead icon={<CalendarClock className="h-5 w-5" />} title="Plan & term" action={
              <Link href="/subscriptions" className="text-sm font-semibold text-brand-600 hover:underline">Change on Subscriptions</Link>
            } />
            {/* Set on Subscriptions, not here: that page pushes the plan's AI and
                modules to the school's server. Writing only the plan name from
                here left the school's AI (the Student AI tutor included) as it was. */}
            <dl className="px-5 py-3">
              <KeyValue label="Plan" value={cpRow?.plan_name || planLabel} />
              <KeyValue label="Subscription" value={cpVal((r) => SUB_LABEL[r.subscription_status] ?? cap(r.subscription_status))} />
              <KeyValue label="Starts" value={cpVal((r) => fmtDay(r.period_start))} />
              <KeyValue label="Renews / ends" value={cpVal((r) => fmtDay(r.period_end))} />
              <KeyValue label="AI" value={cpVal((r) => (r.ai_enabled_override === false ? "Off for this school" : r.ai_enabled_override ? "On (set for this school)" : "As the plan sets"))} />
              {cpRow?.notes && <KeyValue label="Notes" value={cpRow.notes} />}
            </dl>
          </Panel>
          <Panel>
            <PanelHead icon={<PauseCircle className="h-5 w-5" />} title="Sign-in status" />
            <div className="space-y-3 px-5 py-4">
              <div className="flex items-center gap-3">
                <span className="text-sm text-slate-500">Now</span>
                <TenantStatusPill status={status} />
              </div>
              {/* Trial is a status of its own. Without it here, a trial school's
                  dropdown fell back to its first option and read "Active" (BUG-021);
                  a state the list does not set (Unknown) shows as itself. */}
              <select value={status.toLowerCase()} onChange={(e) => changeStatus(e.target.value)} disabled={saving} className={`${sel} w-full`}>
                {!SETTABLE_STATUSES.includes(status.toLowerCase()) && <option value={status.toLowerCase()} disabled>{status}</option>}
                {SETTABLE_STATUSES.map((p) => <option key={p} value={p}>{cap(p)}</option>)}
              </select>
              <p className="text-xs text-slate-500">Suspending blocks sign-in for everyone in this school. Archiving moves it to the archived schools; its data is kept and it can be restored.</p>
            </div>
          </Panel>
        </div>
      )}

      {/* Skolar AI link — the school's own id, which the ERP already sends to Skolar AI
          with every sign-in. Entering it (with the owner email) when creating the school's
          Skolar AI tenant is what links the two. */}
      {tab === "ai" && tenant.id && (
        <Panel>
          <PanelHead icon={<Sparkles className="h-5 w-5" />} title="Skolar AI link" />
          <div className="px-5 py-4">
            <dl>
              <KeyValue label="Link ID" value={
                <span className="inline-flex items-center gap-2">
                  <span className="break-all font-mono">{tenant.id}</span>
                  <button onClick={() => copy("Link ID", tenant.id!)}
                    className="shrink-0 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-ink-700 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700">
                    Copy
                  </button>
                </span>
              } />
              <KeyValue label="Register with email" value={hasOwner ? tenant.admin : "—"} />
              <KeyValue label="AI tokens this month" value={cpVal((r) => nf(r.tokens_this_month))} />
            </dl>
            <p className="mt-3 text-xs text-slate-500">
              In Skolar AI admin, create the school with this link ID and the principal&apos;s email. Staff and students then
              open Skolar AI from the ERP straight into their school.
            </p>
          </div>
        </Panel>
      )}

      {/* Reset owner password — generates a new credential to hand to the principal */}
      {resetPw && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => setResetPw(null)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-lg font-semibold text-ink-900">New owner password</h3>
                {/* Only what the server says happened: email delivery can be off or fail. */}
                <p className="mt-1 text-sm text-slate-500">
                  {resetPw.emailed
                    ? `Also emailed to ${tenant.admin}.`
                    : "It was not emailed (email delivery is off or failed), so give it to the principal yourself."}{" "}
                  The principal changes it from Settings → Security after signing in.
                </p>
              </div>
              <button onClick={() => setResetPw(null)} className="text-slate-400 transition hover:text-ink-700"><X className="h-5 w-5" /></button>
            </div>
            <div className="mt-4 space-y-3">
              {([["Login email", tenant.admin], ["New password", resetPw.password]] as [string, string][]).map(([k, v]) => (
                <div key={k} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
                  <div className="min-w-0">
                    <p className="text-xs text-slate-400">{k}</p>
                    <p className="truncate font-mono text-sm font-semibold text-ink-800">{v}</p>
                  </div>
                  <button onClick={() => copy(k, v)} className="shrink-0 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-ink-700 transition hover:border-brand-300 hover:text-brand-600">Copy</button>
                </div>
              ))}
            </div>
            <button onClick={() => setResetPw(null)} className="mt-5 w-full rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-95">Done</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---- Add School onboarding modal ----
function AddSchoolModal({
  existingSlugs,
  archivedSlugs,
  onShowArchived,
  plans,
  onRetryPlans,
  boards,
  onClose,
  onCreate,
}: {
  /** Every slug in use: live and archived schools, here and on other servers. */
  existingSlugs: string[];
  /** Slug to name, for the deleted (archived) schools that still hold their slug. */
  archivedSlugs: Map<string, string>;
  /** Close the form and list the archived schools, to restore one. */
  onShowArchived: () => void;
  /** The control plane's plans; null while loading, "error" when they could not be read. */
  plans: CpPlan[] | null | "error";
  onRetryPlans: () => void;
  /** The content bank's boards; null when the bank could not be read. */
  boards: LibraryBoard[] | null;
  onClose: () => void;
  onCreate: (t: Tenant) => void;
}) {
  const [f, setFState] = useState({
    name: "", slug: "", adminName: "", adminEmail: "", phone: "",
    city: "", address: "", plan: "", status: "Trial" as Status,
    kind: "school" as "school" | "college",
    country: "India", state: "", pincode: "", board: "",
  });
  const planList = Array.isArray(plans) ? activePlans(plans) : [];
  // The first active plan, once the plans arrive, unless one was already picked.
  useEffect(() => {
    if (!f.plan && planList[0]) setFState((p) => ({ ...p, plan: planList[0]!.code }));
  }, [planList.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const choices = useMemo(() => boardChoices(boards), [boards]);
  const india = f.country === "India";
  // India Post's answer for the pincode against the state and city picked, as
  // the School Profile checks it: a pincode in another state stops the save.
  const pinCheck = usePincodeCheck(india ? f.pincode : "", f.state, f.city);
  const [logo, setLogo] = useState<string | null>(null);
  const [logoName, setLogoName] = useState("");
  const [error, setError] = useState("");
  // The logo's refusal is kept apart from `error`: `error` renders at the foot
  // of a form taller than the window, so a message set from the logo button at
  // the top was written off-screen and the upload looked like it did nothing.
  const [logoError, setLogoError] = useState("");
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<
    {
      email: string; password: string | null; school: string; existed: boolean; profileSeeded: boolean;
      /** Whether the server says it emailed the credentials. */
      emailed: boolean;
      /** A logo was picked and the school's profile did not take it. */
      logoLost: boolean;
      /** The school's own sign-in page, when every school has its own address. */
      loginUrl: string | null;
    } | null
  >(null);
  // What the platform already knows about the owner email typed above. Checked
  // as the operator leaves the field, so a collision is visible BEFORE anything
  // is written rather than discovered afterwards by the person whose password
  // was reset.
  const [emailInUse, setEmailInUse] = useState<{ full_name: string | null; schools: string[] } | null>(null);
  const [checkingEmail, setCheckingEmail] = useState(false);
  const [resetExisting, setResetExisting] = useState(false);
  // Which server the school is created on. The control plane lists them; with
  // no control plane (or no server registered) the school is created here, as
  // it always was. With servers registered but none open, it is not created.
  const [servers, setServers] = useState<CpDeployment[]>([]);
  const [serverId, setServerId] = useState("");
  const [noOpenServer, setNoOpenServer] = useState(false);
  useEffect(() => {
    let live = true;
    cp.deployments()
      .then((ds) => {
        if (!live) return;
        const open = ds.filter(takesSchools);
        setServers(open);
        setServerId((open.find((d) => d.is_primary) ?? open[0])?.id ?? "");
        setNoOpenServer(ds.length > 0 && open.length === 0);
      })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);
  const logoRef = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof f, v: string) => setFState((p) => ({ ...p, [k]: v }));
  // Backend requires slug ^[a-z0-9-]+$ — normalise so underscores/spaces/caps
  // can't slip through and 422 the create call.
  const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const autoSlug = f.slug ? slugify(f.slug) : slugify(f.name);
  // A name in another script (Devanagari, say) has no a-z or 0-9 to make a slug
  // from: the slug came out empty and the server's refusal did not say why.
  const needsSlug = !!f.name.trim() && !f.slug && autoSlug.length < 2;
  const archivedOwner = autoSlug ? archivedSlugs.get(autoSlug) : undefined;

  function onLogo(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setLogoError("Logo must be an image.");
      // Let the same file be picked again once it is the right type: without
      // this the input keeps its value and choosing it again fires no change.
      e.target.value = "";
      return;
    }
    setLogoError("");
    const reader = new FileReader();
    reader.onload = () => {
      void shrinkLogo(reader.result as string).then((url) => {
        // Refused here rather than by the server after the school exists: the
        // school's profile takes these image types, under 512 KB.
        if (!LOGO_TYPE_RE.test(url)) { setLogoError("Use a PNG, JPG, WEBP, GIF or SVG image."); return; }
        if (url.length > LOGO_MAX_CHARS) { setLogoError("That image is too large. Use one under 512 KB."); return; }
        setLogo(url);
        setLogoName(file.name);
      });
    };
    reader.readAsDataURL(file);
  }
  /** Ask whether this address already belongs to someone, before we write. */
  async function checkEmail(raw: string) {
    const email = raw.trim();
    setEmailInUse(null);
    setResetExisting(false);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return;
    setCheckingEmail(true);
    try {
      const res = await api.checkAdminEmail(email);
      setEmailInUse(res.exists ? { full_name: res.full_name, schools: res.schools } : null);
    } catch {
      // A failed check must not block onboarding; the server-side guard is what
      // actually protects the existing account's password.
    } finally {
      setCheckingEmail(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!f.name.trim()) return setError("School name is required.");
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.adminEmail.trim())) return setError("A valid owner-admin email is required.");
    if (autoSlug.length < 2) {
      return setError(f.slug
        ? "The slug needs at least 2 letters (a to z) or digits."
        : "The name has no English letters or digits to make a slug from. Type a slug in Slug / subdomain: a to z, 0 to 9 and -.");
    }
    if (archivedOwner) return setError(`Slug "${autoSlug}" belongs to ${archivedOwner}, which was deleted (archived). Restore it instead, or choose another slug.`);
    if (existingSlugs.includes(autoSlug)) return setError(`Slug "${autoSlug}" is already taken.`);
    if (!planList.some((p) => p.code === f.plan)) {
      return setError(plans === "error" ? "The plans could not be loaded. Load them again before creating the school." : "Choose a plan.");
    }
    const phone = f.phone.replace(/[\s-]/g, "");
    if (phone && !PHONE_RE.test(phone)) return setError("Enter the contact mobile as 10 to 12 digits (a + in front is allowed).");
    if (india) {
      if (f.city.trim() && !f.state) return setError("Choose the state before the city.");
      if (f.pincode && !/^[1-9][0-9]{5}$/.test(f.pincode)) return setError("An Indian pincode is 6 digits and does not start with 0.");
      if (pinCheck.blocks) return setError(pinCheck.text);
    }
    const board = choices.find((c) => c.key === f.board) ?? null;
    if (noOpenServer) return setError(NO_OPEN_SERVER);
    setError("");
    setBusy(true);
    const password = genPassword();
    try {
      /**
       * One call, one transaction.
       *
       * This used to be three independent requests — create school, provision
       * admin, force-reset the admin's password. Both failure modes were real:
       * a failure after the first left an orphan tenant with no owner login,
       * visible in the directory and removable only by hand; and the third call
       * ran unconditionally, so onboarding against an address that already
       * belonged to a principal, teacher or parent silently reset that person's
       * password across every Skolar portal they use.
       *
       * The server now creates the tenant and the membership together and only
       * sets a password for a login it actually created — unless the operator
       * has explicitly ticked the box, having been shown who the account
       * belongs to.
       */
      const school = {
        name: f.name.trim(),
        slug: autoSlug,
        plan: f.plan,
        status: f.status.toLowerCase(),
        phone: phone || null,
        city: f.city.trim() || null,
        address: f.address.trim() || null,
        // School or college: decides which ERP the institution's portals show.
        institution_type: f.kind,
        board: board?.code ?? null,
      };
      // What the school's own profile (Setup > General) starts with, beyond the
      // school record: the principal finds the place and board filled in.
      const profile = {
        country: f.country,
        state: f.state.trim() || null,
        pincode: india ? f.pincode || null : null,
        board: board?.profile ?? null,
        // Saved to the school's own profile, so every portal shows it.
        ...(logo ? { logo_url: logo, logo_name: logoName || "School logo" } : {}),
      };
      const admin = {
        email: f.adminEmail.trim(),
        password,
        full_name: f.adminName.trim() || `${f.name.trim()} Principal`,
        role: "principal",
      };
      // Through the control plane when there is one: the school is created on
      // the chosen server and entered in the subscription directory in the
      // same step. Without one, directly here, exactly as before.
      const res = serverId
        ? await cp.provisionSchool({
            deployment_id: serverId, plan_code: school.plan,
            subscription_status: f.status === "Trial" ? "trialing" : "active",
            school, admin, reset_existing_password: resetExisting, profile,
          }).then((r) => ({ ...r, school: { ...r.school, plan: school.plan, status: school.status, members: 1 } as School }))
        : await api.provisionSchool({ school, admin, reset_existing_password: resetExisting, profile });
      onCreate({
        name: res.school.name, slug: res.school.slug, admin: res.admin_email,
        plan: cap(res.school.plan), planCode: res.school.plan, users: String(res.school.members ?? 1), kind: f.kind,
        status: dbStatusToDisplay(res.school.status),
      });
      setCreated({
        email: res.admin_email,
        password: res.password_set ? (res.temp_password ?? password) : null,
        school: res.school.name,
        existed: res.admin_existed,
        // An older school server does not say; only a "false" is news.
        profileSeeded: res.profile_seeded !== false,
        emailed: res.emailed === true,
        // An older school server does not know the logo and says nothing.
        logoLost: !!logo && res.logo_saved !== true,
        loginUrl: res.login_url ?? null,
      });
    } catch (err) {
      setError(errMsg(err));
      setBusy(false);
    }
  }

  const field = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
  const lbl = "mb-1 block text-xs font-semibold text-slate-500";

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50 backdrop-blur-sm">
      <div className="h-full w-full overflow-y-auto bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
          <div>
            <h3 className="text-lg font-bold text-ink-900">{created ? `${f.kind === "college" ? "College" : "School"} created` : "Add School or College"}</h3>
            <p className="text-sm text-slate-500">{created ? "Share these login details with the principal." : "Onboard a new school or college to the platform."}</p>
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-ink-700"><X className="h-5 w-5" /></button>
        </div>

        {created ? (
          <div className="px-6 py-6">
            <div className="mb-4 flex items-center gap-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              <span>
                <b>{created.school}</b> is live.{" "}
                {created.existed
                  ? "Its owner already had a Skolar login, which now also has a principal role here."
                  : "Its principal login has been created."}
              </span>
            </div>
            {created.password ? (
              <>
                <p className="text-sm font-semibold text-slate-700">Principal credentials</p>
                <p className="text-xs text-slate-400">
                  {created.emailed
                    ? "These have also been emailed to the principal."
                    : "These were not emailed (email delivery is off or failed). Give them to the principal yourself."}{" "}
                  {created.loginUrl ? (
                    <>They sign in at <a href={created.loginUrl} target="_blank" rel="noreferrer" className="font-semibold text-brand-600 underline">{created.loginUrl}</a>, then change the password from Settings → Security.</>
                  ) : (
                    "They sign in at the Principal portal, then change the password from Settings → Security."
                  )}
                </p>
                <div className="mt-3 space-y-2.5">
                  {([["Login email", created.email], ["Password", created.password]] as [string, string][]).map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5">
                      <div className="min-w-0">
                        <p className="text-[11px] uppercase tracking-wide text-slate-400">{k}</p>
                        <p className="truncate font-mono text-sm font-semibold text-ink-800">{v}</p>
                      </div>
                      <button type="button" onClick={() => navigator.clipboard?.writeText(v)}
                        className="shrink-0 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-ink-700 transition hover:bg-slate-50">Copy</button>
                    </div>
                  ))}
                </div>
                <button type="button" onClick={() => navigator.clipboard?.writeText(`Login: ${created.email}\nPassword: ${created.password}`)}
                  className="mt-3 text-xs font-semibold text-brand-600 hover:text-brand-700">Copy both</button>
              </>
            ) : (
              /* No password is shown because none was set. Printing a generated
                 one here would be worse than useless: it would not work, and the
                 operator would hand it over believing it did. */
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                <p className="font-semibold">No new password was issued</p>
                <p className="mt-1">
                  <span className="font-mono">{created.email}</span> already had a Skolar login, so it keeps the
                  password its owner already uses — resetting it would have locked them out of the other portals they
                  sign in to. If they need a new one, use <b>Reset owner password</b> on the tenant&apos;s profile.
                </p>
              </div>
            )}
            {created.logoLost && (
              <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                The logo was not saved to the school&apos;s profile on its server. The principal can upload it on Setup → General.
              </p>
            )}
            {!created.profileSeeded && (
              <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
                The school&apos;s profile could not be started on its server, so its state, city, pincode and board are not
                filled in on Setup → General. The principal enters them there.
              </p>
            )}
            <div className="mt-6 flex justify-end">
              <button type="button" onClick={onClose} className="rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 py-2.5 text-sm font-semibold text-white transition hover:brightness-95">Done</button>
            </div>
          </div>
        ) : (
        <form onSubmit={submit} className="space-y-4 px-6 py-5">
          {/* Logo */}
          <div className="flex items-center gap-4">
            <button type="button" onClick={() => logoRef.current?.click()}
              className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50 text-slate-400 transition hover:border-brand-300 hover:text-brand-500">
              {logo ? <img loading="lazy" decoding="async" src={logo} alt="logo" className="h-full w-full object-cover" /> : <ImagePlus className="h-6 w-6" />}
            </button>
            <div>
              <p className="text-sm font-semibold text-slate-700">{f.kind === "college" ? "College" : "School"} logo</p>
              {logoError
                ? <p className="text-xs font-medium text-rose-600">{logoError}</p>
                : <p className="text-xs text-slate-400">PNG or JPG, square works best. Saved to the school&apos;s profile, so every portal shows it.</p>}
              <div className="mt-1.5 flex gap-2">
                <button type="button" onClick={() => logoRef.current?.click()} className="text-xs font-semibold text-brand-600 hover:text-brand-700">Upload</button>
                {logo && <button type="button" onClick={() => { setLogo(null); setLogoName(""); }} className="text-xs font-semibold text-slate-400 hover:text-ink-700">Remove</button>}
              </div>
            </div>
            <input ref={logoRef} type="file" accept="image/*" hidden onChange={onLogo} />
          </div>

          <div>
            <p className={lbl}>This institution is a *</p>
            <div className="grid grid-cols-2 gap-3" role="radiogroup" aria-label="Institution type">
              {([
                ["school", "School", "Classes and sections, school exams, report cards, UDISE"],
                ["college", "College", "Departments, programmes, batches and semesters, credits and SGPA / CGPA"],
              ] as const).map(([k, title, sub]) => (
                <button key={k} type="button" role="radio" aria-checked={f.kind === k} onClick={() => set("kind", k)}
                  className={`rounded-2xl border-2 p-3 text-left transition ${f.kind === k ? "border-brand-500 bg-brand-50/60" : "border-slate-200 hover:border-brand-300"}`}>
                  <p className={`text-sm font-bold ${f.kind === k ? "text-brand-700" : "text-ink-900"}`}>{title}</p>
                  <p className="mt-0.5 text-xs text-slate-500">{sub}</p>
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-slate-400">Its people sign in to the {f.kind === "college" ? "college" : "school"} ERP. You can change this later on the institution&apos;s profile.</p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className={lbl}>{f.kind === "college" ? "College" : "School"} name *</label>
              <input className={field} value={f.name} onChange={(e) => set("name", e.target.value)} placeholder={f.kind === "college" ? "The college's full name" : "The school's full name"} />
            </div>
            <div>
              <label className={lbl}>Slug / subdomain</label>
              <input className={field} value={f.slug} onChange={(e) => set("slug", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"))} placeholder={autoSlug || "green-valley"} />
              {needsSlug ? (
                <p className="mt-1 text-xs font-medium text-amber-700">
                  Type a slug: the name has no English letters or digits to make one from (a to z, 0 to 9 and -).
                </p>
              ) : archivedOwner ? (
                <p className="mt-1 text-xs font-medium text-amber-700">
                  <span className="font-mono">{autoSlug}</span> belongs to {archivedOwner}, which was deleted.{" "}
                  <button type="button" onClick={onShowArchived} className="font-semibold underline">Restore it</button> or choose another slug.
                </p>
              ) : (
                <p className="mt-1 text-xs text-slate-400">
                  Tenant slug: <span className="font-mono font-semibold text-brand-600">{autoSlug || "your-school"}</span>
                </p>
              )}
            </div>
            <div>
              <label className={lbl}>Plan *</label>
              {plans === "error" ? (
                <p className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                  The plans could not be loaded.{" "}
                  <button type="button" onClick={onRetryPlans} className="font-semibold underline">Try again</button>
                </p>
              ) : (
                <select className={field} value={f.plan} onChange={(e) => set("plan", e.target.value)} disabled={!plans}>
                  {!plans && <option value="">Loading plans…</option>}
                  {plans && planList.length === 0 && <option value="">No active plan — add one on Subscriptions</option>}
                  {planList.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
                </select>
              )}
            </div>
            {noOpenServer && (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800 sm:col-span-2" role="alert">{NO_OPEN_SERVER}</p>
            )}
            {servers.length > 1 && (
              <div>
                <label className={lbl}>Server</label>
                <select className={field} value={serverId} onChange={(e) => setServerId(e.target.value)}>
                  {servers.map((d) => (
                    <option key={d.id} value={d.id}>{d.name} — {d.kind === "dedicated" ? "dedicated" : `shared, ${d.schools} schools`}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className={lbl}>Owner admin name</label>
              <input className={field} value={f.adminName} onChange={(e) => set("adminName", e.target.value)} placeholder="Principal name" />
            </div>
            <div className="sm:col-span-2">
              <label className={lbl}>Owner admin email *</label>
              <input
                className={field}
                value={f.adminEmail}
                onChange={(e) => { set("adminEmail", e.target.value); setEmailInUse(null); }}
                onBlur={(e) => checkEmail(e.target.value)}
                placeholder="principal@school.edu"
              />
              {checkingEmail && <p className="mt-1 text-xs text-slate-400">Checking this address…</p>}
              {emailInUse && (
                <div className="mt-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-800">
                  <p className="font-semibold">
                    This address already belongs to a Skolar account
                    {emailInUse.full_name ? ` — ${emailInUse.full_name}` : ""}.
                  </p>
                  {emailInUse.schools.length > 0 && (
                    <p className="mt-1">Currently holds: {emailInUse.schools.join(", ")}.</p>
                  )}
                  <p className="mt-1">
                    Onboarding will reuse that login and add a principal role here. Their existing password is kept, so
                    no credentials are shown afterwards.
                  </p>
                  <label className="mt-2 flex items-start gap-2 font-medium">
                    <input
                      type="checkbox"
                      checked={resetExisting}
                      onChange={(e) => setResetExisting(e.target.checked)}
                      className="mt-0.5 h-3.5 w-3.5 rounded border-amber-300"
                    />
                    <span>
                      Also set a new password for this account. This changes it across every Skolar portal they use —
                      only do this if the account is theirs to reset.
                    </span>
                  </label>
                </div>
              )}
            </div>
            <div>
              <label className={lbl}>Contact mobile</label>
              {/* Digits only, a + only in front (BUG-017); the API refuses anything else too. */}
              <input className={field} value={f.phone} inputMode="tel" maxLength={13}
                onChange={(e) => set("phone", e.target.value.replace(/[^0-9+]/g, "").replace(/(?!^)\+/g, "").slice(0, 13))}
                placeholder="10-digit mobile, or +91 and the number" />
              <p className="mt-1 text-xs text-slate-400">10 to 12 digits.</p>
            </div>
            <div>
              <label className={lbl}>Board affiliated</label>
              <select className={field} value={f.board} onChange={(e) => set("board", e.target.value)}>
                <option value="">Not chosen yet</option>
                {choices.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
              </select>
              <p className="mt-1 text-xs text-slate-400">
                {boards ? "Boards in the content bank link the school to its syllabus." : "The content bank could not be read, so the school is not linked to a bank board yet."}
              </p>
            </div>

            {/* The place, as the School Profile asks it (BUG-014, BUG-015): India's
                states and their cities from one list, with the pincode checked
                against India Post; for another country, typed. */}
            <div>
              <label className={lbl}>Country</label>
              <select className={field} value={f.country}
                onChange={(e) => { const country = e.target.value; setFState((p) => (country === p.country ? p : { ...p, country, state: "", city: "", pincode: "" })); }}>
                {COUNTRIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <div>
              <label className={lbl}>State</label>
              {india ? (
                <SearchSelect
                  value={f.state}
                  onChange={(st) => setFState((p) => ({ ...p, state: st, city: cityForState(st, p.city) }))}
                  options={STATE_OPTIONS}
                  showUnlisted
                  placeholder="Select state…"
                  searchPlaceholder="Type to search states…"
                />
              ) : <input className={field} value={f.state} maxLength={80} onChange={(e) => set("state", e.target.value)} placeholder="State, province or region" />}
            </div>
            <div>
              <label className={lbl}>City</label>
              {india ? (
                <SearchSelect
                  value={f.city}
                  onChange={(c) => set("city", c)}
                  options={cityOptions(f.state)}
                  allowCustom
                  customLabel="Other (type the city)"
                  disabled={!f.state}
                  placeholder={f.state ? "Select city…" : "Choose the state first"}
                  searchPlaceholder="Type to search cities…"
                />
              ) : <input className={field} value={f.city} maxLength={80} onChange={(e) => set("city", e.target.value)} placeholder="City" />}
            </div>
            {india && (
              <div>
                <label className={lbl}>Pincode</label>
                <input className={field} value={f.pincode} inputMode="numeric" maxLength={6} aria-label="Pincode"
                  onChange={(e) => set("pincode", e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="e.g. 411001" />
                <PinNote check={pinCheck} />
              </div>
            )}
            <div className="sm:col-span-2">
              <label className={lbl}>Address</label>
              <input className={field} value={f.address} onChange={(e) => set("address", e.target.value)} placeholder="Street, area…" />
            </div>
            <div>
              <label className={lbl}>Status</label>
              <select className={field} value={f.status} onChange={(e) => set("status", e.target.value)}>
                <option value="Trial">Trial</option>
                <option value="Active">Active</option>
              </select>
            </div>

          </div>

          {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-600">{error}</p>}

          <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
            <button type="button" onClick={onClose} disabled={busy} className="rounded-xl border border-slate-200 px-5 py-2.5 text-sm font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50">Cancel</button>
            <button type="submit" disabled={busy} className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 py-2.5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} {busy ? "Creating…" : `Create ${f.kind === "college" ? "College" : "School"}`}
            </button>
          </div>
        </form>
        )}
      </div>
    </div>
  );
}

export default function SchoolsPage() {
  const [rows, setRows] = useState<Tenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [fStatus, setFStatus] = useState("all");
  const [fPlan, setFPlan] = useState("all");
  const [fPay, setFPay] = useState("all");
  // School or college (BUG-020), and the board (BUG-022).
  const [fKind, setFKind] = useState("all");
  const [fBoard, setFBoard] = useState("all");
  // The control plane's row per school id: payment status, paid-until date.
  // Read beside the directory; if it fails the list still shows, without them.
  const [cpBy, setCpBy] = useState<Map<string, CpSchool> | null>(null);
  const [sort, setSort] = useState("name");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [showAdd, setShowAdd] = useState(false);
  const [viewTenant, setViewTenant] = useState<Tenant | null>(null);
  const [toast, setToast] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  // Tracked and cancelled, so a burst of toasts (a bulk suspend, a CSV import)
  // doesn't leave a queue of timers firing setState into an unmounted tree.
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);
  const notify = (m: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(m);
    toastTimer.current = setTimeout(() => setToast(""), 2600);
  };

  /**
   * The open tenant lives in the URL (`/schools?tenant=<slug>`), not only in
   * component state.
   *
   * It used to be state alone, so the address bar read `/schools` whether you
   * were looking at the directory or at one tenant. Browser Back left the module
   * entirely instead of returning to the list, and a specific tenant could not be
   * bookmarked, deep-linked or sent to a colleague. Pushing a query param costs
   * nothing and makes Back mean what it looks like it means.
   */
  const router = useRouter();
  const searchParams = useSearchParams();
  const tenantParam = searchParams.get("tenant");

  // `/schools?new=1` opens Add School straight away: the dashboard's Add School
  // button links here. The parameter is dropped on close, so Back and a reload
  // do not reopen the form.
  const wantsNew = searchParams.get("new") === "1";
  useEffect(() => { if (wantsNew) setShowAdd(true); }, [wantsNew]);
  function closeAdd() {
    setShowAdd(false);
    if (wantsNew) router.replace("/schools", { scroll: false });
  }

  // The control plane's plans (Subscriptions) and the content bank's boards:
  // names for the list, choices for Add School, its filters and the CSV import.
  const [plans, setPlans] = useState<CpPlan[] | null | "error">(null);
  function loadPlans() {
    setPlans(null);
    cp.plans().then(setPlans).catch(() => setPlans("error"));
  }
  useEffect(() => { loadPlans(); }, []);
  const [bank, setBank] = useState<LibraryBoard[] | null>(null);
  useEffect(() => {
    let live = true;
    api.libraryBoards().then((r) => { if (live) setBank(r.boards); }).catch(() => undefined);
    return () => { live = false; };
  }, []);
  const planBy = useMemo(() => new Map(Array.isArray(plans) ? plans.map((p) => [p.code, p]) : []), [plans]);
  const boardBy = useMemo(() => new Map((bank ?? []).map((b) => [b.code, b])), [bank]);
  const names = useMemo(() => ({
    plan: (code: string) => planBy.get(code)?.name ?? cap(code),
    board: (code: string | null | undefined) => (code ? boardBy.get(code)?.name ?? code.toUpperCase() : "Not set"),
  }), [planBy, boardBy]);

  function openTenant(t: Tenant | null) {
    setViewTenant(t);
    router.push(t ? `/schools?tenant=${encodeURIComponent(t.slug)}` : "/schools", { scroll: false });
  }

  // Follow the URL — a Back/Forward press, or a link opened cold.
  useEffect(() => {
    if (!tenantParam) { setViewTenant(null); return; }
    const match = rows.find((r) => r.slug === tenantParam);
    if (match) setViewTenant(match);
  }, [tenantParam, rows]);

  // The servers the control plane knows: Add School and the CSV import create
  // schools on one, and a directory school on another server is marked with it.
  // None (no control plane) means everything is on this server, as before.
  const [servers, setServers] = useState<CpDeployment[] | null>(null);

  // Every tenant, a hundred at a time (the server's largest page). The list
  // used to stop at the first hundred, and the KPIs and the slug check with it.
  // Archived ones are read too, for the archived view and the slug check, and
  // kept out of the live list and every count of "schools on the platform".
  const [loadError, setLoadError] = useState("");
  async function allLocalSchools(): Promise<School[]> {
    // By id: a school created between two page reads shifts the next page by one.
    const out = new Map<string, School>();
    for (let offset = 0; offset < 100_000; offset += 100) {
      const page = await api.schools({ offset });
      for (const x of page.items ?? []) out.set(x.id, x);
      if (!page.meta?.has_next || !page.items?.length) break;
    }
    return [...out.values()];
  }
  async function loadSchools() {
    setLoading(true);
    try {
      const [local, cpRows, deps] = await Promise.all([
        allLocalSchools(),
        cp.schools().catch(() => null),
        cp.deployments().catch(() => null),
      ]);
      // A school made on another server is in the control plane's directory
      // only: this server's tenancy never had it, so it never showed here. One
      // on this (the primary) server but missing here is a stale directory row,
      // not a school, and stays out.
      const ids = new Set(local.map((x) => x.id));
      const primary = new Set((deps ?? []).filter((d) => d.is_primary).map((d) => d.id));
      const elsewhere = (cpRows ?? []).filter((r) => !ids.has(r.school_id) && !primary.has(r.deployment_id));
      setRows([...local.map(schoolToTenant), ...elsewhere.map(cpToTenant)]);
      setCpBy(cpRows ? new Map(cpRows.map((r) => [r.school_id, r])) : null);
      setServers(deps);
      setLoadError("");
    } catch (e) {
      // A failed read is NOT an empty platform. Rendering 0/0/0/0 and "No
      // schools yet — click Add School to create one" told the operator the
      // platform had never onboarded anyone, when in fact tenancy was down.
      setLoadError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { loadSchools(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const remoteCount = useMemo(() => rows.filter((t) => t.remote && t.status !== "Archived").length, [rows]);
  // One school read again after its members change on its profile: the owner
  // and the member count are worked out from memberships, and the directory
  // (and the open profile, which follows it) kept the old ones until a reload.
  async function refreshTenant(id: string) {
    try {
      const fresh = schoolToTenant(await api.school(id));
      setRows((rs) => rs.map((r) => (r.id === id ? fresh : r)));
      setViewTenant((v) => (v?.id === id ? fresh : v));
    } catch {
      // The member change itself went through; the next reload shows the rest.
    }
  }

  // Delete a school from the database (archives it — reversible, data preserved).
  async function deleteSchool(t: Tenant) {
    if (!t.id) { notify("Demo row — not in the database."); return; }
    if (!window.confirm(`Delete "${t.name}"?\n\nIt moves to the archived schools and nobody in it can sign in. Its data is kept (not erased), so it can be restored from Status: Archived.`)) return;
    setDeleting(t.id);
    try {
      if (t.remote) await writeStatus(t, "archived");
      else await api.deleteSchool(t.id);
      notify(`"${t.name}" deleted. It can be restored from Status: Archived.`);
      await loadSchools();
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setDeleting(null);
    }
  }
  // What the delete dialog promised: an archived school is put back, as trial
  // while its subscription is trialing and active otherwise, with its data and
  // its slug.
  async function restoreSchool(t: Tenant) {
    if (!t.id || deleting) return;
    const to = reopenStatus(payOf(t));
    if (!window.confirm(`Restore "${t.name}"?\n\nIt returns to the directory ${to === "trial" ? "on trial" : "as active"}, and its people can sign in again.`)) return;
    setDeleting(t.id);
    try {
      await writeStatus(t, to);
      notify(`"${t.name}" restored${to === "trial" ? " on trial" : ""}.`);
      await loadSchools();
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setDeleting(null);
    }
  }

  const payOf = (t: Tenant): CpSchool | undefined => (t.id ? cpBy?.get(t.id) : undefined);
  const payRank = (t: Tenant) => PAY_ORDER.indexOf(payOf(t)?.payment_status ?? "not_set");
  // Live schools are the directory; deleted (archived) ones are a view of their
  // own (Status: Archived), where they can be restored.
  const live = useMemo(() => rows.filter((t) => t.status !== "Archived"), [rows]);
  const archived = useMemo(() => rows.filter((t) => t.status === "Archived"), [rows]);
  const showArchived = () => { clearFilters(); setFStatus("archived"); };
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    let out = (fStatus === "archived" ? archived : live).filter((t) => {
      if (fStatus !== "all" && t.status.toLowerCase() !== fStatus) return false;
      if (fPlan !== "all" && t.planCode !== fPlan) return false;
      if (fPay !== "all" && (cpBy?.get(t.id ?? "")?.payment_status ?? "not_set") !== fPay) return false;
      if (fKind !== "all" && t.kind !== fKind) return false;
      if (fBoard !== "all" && (t.board ?? "none") !== fBoard) return false;
      // The placeholder promised city; the search now looks at it.
      if (q && ![t.name, t.slug, t.admin, t.city ?? ""].some((v) => v.toLowerCase().includes(q))) return false;
      return true;
    });
    const byName = (a: Tenant, b: Tenant) => a.name.localeCompare(b.name);
    out = [...out].sort((a, b) =>
      sort === "name-desc" ? byName(b, a)
      // Newest first by the day the school was created; a row without a date last.
      : sort === "newest" ? (b.createdAt ?? "").localeCompare(a.createdAt ?? "") || byName(a, b)
      : sort === "oldest" ? (a.createdAt || "9999").localeCompare(b.createdAt || "9999") || byName(a, b)
      : sort === "plan" ? names.plan(a.planCode).localeCompare(names.plan(b.planCode)) || byName(a, b)
      : sort === "status" ? a.status.localeCompare(b.status) || byName(a, b)
      : sort === "payment" ? payRank(a) - payRank(b) || byName(a, b)
      : byName(a, b),
    );
    return out;
  }, [live, archived, query, fStatus, fPlan, fPay, fKind, fBoard, cpBy, sort, names]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtering = fStatus !== "all" || fPlan !== "all" || fPay !== "all" || fKind !== "all" || fBoard !== "all" || !!query.trim();
  function clearFilters() {
    setQuery(""); setFStatus("all"); setFPlan("all"); setFPay("all"); setFKind("all"); setFBoard("all");
  }
  // Plans to filter by: the active ones, and any plan a listed school is on.
  const planFilter = useMemo(() => {
    const codes = new Set([...(Array.isArray(plans) ? activePlans(plans).map((p) => p.code) : []), ...rows.map((t) => t.planCode)]);
    return [...codes].map((code) => ({ code, name: names.plan(code) })).sort((a, b) => a.name.localeCompare(b.name));
  }, [plans, rows, names]);
  // Boards to filter by: the bank's school boards and any a listed school has.
  const boardFilter = useMemo(() => {
    const codes = new Set([...(bank ?? []).filter((b) => b.kind === "school").map((b) => b.code), ...rows.map((t) => t.board).filter((b): b is string => !!b)]);
    return [...codes].map((code) => ({ code, name: names.board(code) })).sort((a, b) => a.name.localeCompare(b.name));
  }, [bank, rows, names]);

  // Every figure here is counted from the school records themselves. "Trials"
  // and "Renewal Due" used to sit alongside these; both were always zero because
  // the platform stores neither a trial window nor a renewal date.
  const stats = useMemo(() => {
    const by = (s: Status) => live.filter((t) => t.status === s).length;
    const plansInUse = new Set(live.map((t) => t.planCode).filter(Boolean));
    // "—" rather than 0 whenever the list could not be read: a zero here is a
    // claim about the platform, and we have no basis for it.
    const n = (v: number) => (loadError ? "—" : String(v));
    const unknown = by("Unknown");
    return [
      { label: "Total Schools", value: n(live.length), icon: <Building2 className="h-6 w-6" />, tone: "violet" as const, delta: "Live on the platform" },
      { label: "Active", value: n(by("Active")), icon: <CheckCircle2 className="h-6 w-6" />, tone: "emerald" as const, delta: "Signing in normally" },
      // Trial is its own state (BUG-021): counted, not folded into Active.
      { label: "Trial", value: n(by("Trial")), icon: <Hourglass className="h-6 w-6" />, tone: "sky" as const, delta: "Onboarded on trial" },
      { label: "Suspended", value: n(by("Suspended")), icon: <PauseCircle className="h-6 w-6" />, tone: "amber" as const, delta: "Sign-in blocked" },
      unknown > 0
        ? { label: "Unknown status", value: n(unknown), icon: <Layers className="h-6 w-6" />, tone: "amber" as const, delta: "Not recognised — needs a look" }
        : { label: "Plans in use", value: n(plansInUse.size), icon: <Layers className="h-6 w-6" />, tone: "slate" as const, delta: "Distinct plans" },
    ];
  }, [live, loadError]);

  function toggleRow(slug: string) {
    setSelected((prev) => { const n = new Set(prev); n.has(slug) ? n.delete(slug) : n.add(slug); return n; });
  }
  // Selection is of what the list shows (BUG-025): select all takes the rows the
  // filters leave, and a row hidden by a filter is never part of a bulk action.
  // An archived school is restored one at a time, never bulk-suspended.
  const selectable = filtered.filter((t) => t.id && t.status !== "Archived");
  const shownSelected = selectable.filter((t) => selected.has(t.slug));
  const allShown = selectable.length > 0 && shownSelected.length === selectable.length;
  const someShown = shownSelected.length > 0 && !allShown;
  const allRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (allRef.current) allRef.current.indeterminate = someShown; }, [someShown]);
  function toggleAll() {
    setSelected((prev) => {
      const n = new Set(prev);
      for (const t of selectable) {
        if (allShown) n.delete(t.slug);
        else n.add(t.slug);
      }
      return n;
    });
  }
  // Suspend every selected tenant for real — one PATCH each — then reload from
  // the database so the table reflects what was actually saved. This used to
  // recolour the rows in local state only, which looked identical and undid
  // itself on the next refresh.
  const [bulkBusy, setBulkBusy] = useState(false);
  // The status pill is the switch (BUG-006): a school that is on (Active,
  // Trial) is made inactive, which is "suspended" (nobody in it can sign in), and a
  // suspended one is put back. The old Active toggle beside it put every school
  // back as "active", so a trial school switched off and on again had silently
  // become a paying one. Now it returns as its subscription has it: trial while
  // the control plane's subscription is trialing, active otherwise.
  const [toggling, setToggling] = useState<string | null>(null);
  const canToggle = (t: Tenant) => !!t.id && (t.status === "Active" || t.status === "Trial" || t.status === "Suspended");
  /** Keep the directory's control-plane row in step after a change made through it. */
  const keepCp = (row: CpSchool | null) => { if (row) setCpBy((m) => new Map(m ?? []).set(row.school_id, row)); };
  async function toggleStatus(t: Tenant) {
    if (!t.id || toggling || !canToggle(t)) return;
    const reopen = t.status === "Suspended";
    const to = reopen ? reopenStatus(payOf(t)) : "suspended";
    const msg = reopen
      ? `Make ${t.name} ${to === "trial" ? "active again, on trial" : "active"}?\n\nEveryone in it can sign in again.`
      : `Make ${t.name} inactive?\n\nIt is ${t.status.toLowerCase()} now. Everyone in this school is blocked from signing in until it is made active again. Nothing is deleted.`;
    if (!window.confirm(msg)) return;
    setToggling(t.id);
    try {
      // The row changes only once the server has the new status.
      keepCp(await writeStatus(t, to));
      setRows((rs) => rs.map((r) => (r.id === t.id ? { ...r, status: dbStatusToDisplay(to) } : r)));
      notify(`${t.name} is now ${reopen ? (to === "trial" ? "on trial" : "active") : "inactive"}.`);
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setToggling(null);
    }
  }

  async function suspendSelected() {
    if (shownSelected.length === 0 || bulkBusy) return;
    const targets = shownSelected;
    if (targets.length === 0) { notify("Nothing selected that exists in the database."); return; }
    if (!window.confirm(
      `Suspend ${targets.length} tenant${targets.length > 1 ? "s" : ""}?\n\n` +
      `${targets.map((t) => t.name).join(", ")}\n\n` +
      "Everyone in these schools is blocked from signing in until they are reactivated.",
    )) return;
    setBulkBusy(true);
    let ok = 0;
    const failed: string[] = [];
    for (const t of targets) {
      try {
        await writeStatus(t, "suspended");
        ok += 1;
      } catch {
        failed.push(t.name);
      }
    }
    setSelected(new Set());
    await loadSchools();
    setBulkBusy(false);
    notify(failed.length ? `Suspended ${ok}; failed for ${failed.join(", ")}.` : `Suspended ${ok} tenant${ok > 1 ? "s" : ""}.`);
  }

  // Bulk-create schools from a CSV. Header row required; `name` and
  // `admin_email` are needed on every row. `slug` is derived from the name when
  // absent; `plan` is an active plan's name or code (the first active plan when
  // empty); `status` is active or trial; `server` names a server by its code or
  // name when there is more than one (the primary otherwise).
  //
  // Each row takes the path Add School takes: through the control plane when
  // there is one, so the school is entered in the subscription directory with
  // its plan's AI and modules pushed to it. The import used to call this
  // server's tenancy directly, and an imported school had no subscription.
  type ImportRow = {
    row: number; name: string; ok: boolean; note: string;
    cred?: { email: string; password: string; emailed: boolean };
  };
  const [importing, setImporting] = useState(false);
  const [importLog, setImportLog] = useState<ImportRow[] | null>(null);
  /** Rows as header -> value, with the row number the file shows. */
  function parseCsv(text: string): { row: number; cells: Record<string, string> }[] {
    // Quotes, doubled quotes inside them and CRLF, by the shared reader: a quoted
    // "Pune, Maharashtra" used to split on its comma and shift every column after.
    const rowsIn = parseCsvRows(text.replace(/^\uFEFF/, ""));
    if (rowsIn.length < 2) return [];
    const head = rowsIn[0]!.map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
    return rowsIn.slice(1).map((cells, i) => ({
      row: i + 2,
      cells: Object.fromEntries(head.map((h, j) => [h, (cells[j] ?? "").trim()])),
    }));
  }
  async function onCsv(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Clearing the input first means picking the SAME file twice still fires a
    // change event — otherwise a retry after a failure looks like a dead control.
    e.target.value = "";
    if (!file || importing) return;
    let records: { row: number; cells: Record<string, string> }[] = [];
    try {
      records = parseCsv(await file.text());
    } catch {
      notify("Couldn't read that file.");
      return;
    }
    if (records.length === 0) { notify("That CSV has no rows below the header."); return; }
    // The plan column names one of the control plane's active plans (BUG-029);
    // without them no row can be put on a plan that exists.
    if (!Array.isArray(plans)) { notify("The plans could not be loaded, so no school can be put on a plan. Try again in a moment."); if (plans === "error") loadPlans(); return; }
    const defaultPlan = activePlans(plans)[0]?.code;
    if (!defaultPlan) { notify("There is no active plan. Add one on Subscriptions first."); return; }
    if (!records.some((r) => r.cells.name)) { notify('The CSV needs a "name" column. Columns: name, slug, plan, status, admin_email, admin_name, phone, city, address, server.'); return; }
    const usable = records.filter((r) => r.cells.name).length;
    // The same servers Add School offers; the primary unless a row names one.
    const open = (servers ?? []).filter(takesSchools);
    if ((servers ?? []).length > 0 && open.length === 0) { notify(NO_OPEN_SERVER); return; }
    const home = open.find((d) => d.is_primary) ?? open[0] ?? null;
    if (!window.confirm(`Create ${usable} school(s) from "${file.name}"${home ? ` on ${open.length > 1 ? "the servers named, or " : ""}${home.name}` : ""}?`)) { notify("Import cancelled."); return; }

    setImporting(true);
    notify(`Importing ${usable} school(s) from ${file.name}…`);
    const log: ImportRow[] = [];
    const taken = new Set(rows.map((t) => t.slug));
    const archivedBy = new Map(archived.map((t) => [t.slug, t.name]));
    const slugify = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    for (const { row, cells: r } of records) {
      const name = (r.name || "").trim();
      if (!name) continue;
      const fail = (note: string) => log.push({ row, name, ok: false, note });
      const slug = slugify(r.slug || name);
      if (slug.length < 2) {
        fail(r.slug ? "the slug needs at least 2 letters (a to z) or digits" : "the name has no English letters or digits to make a slug from; add a slug column (a to z, 0 to 9 and -)");
        continue;
      }
      if (archivedBy.has(slug)) { fail(`slug "${slug}" belongs to ${archivedBy.get(slug)}, which was deleted; restore it instead, or give another slug`); continue; }
      if (taken.has(slug)) { fail(`slug "${slug}" is already taken`); continue; }
      const email = (r.admin_email || r.email || "").trim();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        // Every tenant needs an owner. Creating one without a login is exactly
        // the orphan the single-tenant flow now refuses to leave behind.
        fail("no valid admin_email");
        continue;
      }
      const plan = r.plan?.trim() ? planCodeFor(r.plan, plans) : defaultPlan;
      if (!plan) { fail(`no active plan called "${r.plan!.trim()}"`); continue; }
      const status = (r.status || "active").trim().toLowerCase();
      if (status !== "active" && status !== "trial") { fail('status must be "active" or "trial"'); continue; }
      const phone = (r.phone || "").replace(/[\s-]/g, "");
      if (phone && !PHONE_RE.test(phone)) { fail("phone must be 10 to 12 digits"); continue; }
      const want = (r.server || "").trim().toLowerCase();
      const server = want ? open.find((d) => d.code.toLowerCase() === want || d.name.toLowerCase() === want) : home;
      if (want && !server) { fail(`no active server called "${r.server!.trim()}"`); continue; }
      const school = {
        name, slug, plan, status,
        phone: phone || null,
        city: (r.city || "").trim() || null,
        address: (r.address || "").trim() || null,
      };
      const admin = { email, password: genPassword(), full_name: (r.admin_name || `${name} Principal`).trim(), role: "principal" };
      try {
        // Same one-transaction path as the Add-School form, for the same two
        // reasons: no orphan tenants on a partial failure, and no silent
        // password reset on an address that already belongs to someone.
        const res = server
          ? await cp.provisionSchool({
              deployment_id: server.id, plan_code: plan,
              subscription_status: status === "trial" ? "trialing" : "active",
              school, admin,
            })
          : await api.provisionSchool({ school, admin });
        taken.add(slug);
        const where = server && open.length > 1 ? ` on ${server.name}` : "";
        if (res.password_set && res.temp_password) {
          log.push({
            row, name, ok: true, note: `created${where}`,
            cred: { email, password: res.temp_password, emailed: res.emailed === true },
          });
        } else {
          log.push({ row, name, ok: true, note: `created${where}; ${email} already had a login, so its password is unchanged` });
        }
      } catch (err) {
        fail(errMsg(err));
      }
    }
    setImporting(false);
    setImportLog(log);
    await loadSchools();
  }

  const toastEl = toast ? (
    <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-lg">
      {toast}
    </div>
  ) : null;

  // A tenant's profile page (opened by clicking a school name). It returns
  // before the list below, so it carries the toast too: without it every
  // message the profile sent (a refused email, "Member removed.") was set and
  // never shown (SA-041).
  if (viewTenant)
    return (
      <>
        <TenantProfile
          tenant={viewTenant}
          names={names}
          onCpUpdate={keepCp}
          onMembersChanged={() => { if (viewTenant.id) void refreshTenant(viewTenant.id); }}
          onBack={() => openTenant(null)}
          notify={notify}
          onUpdate={(updated) => {
            setViewTenant(updated);
            setRows((rs) => rs.map((r) => (r.slug === updated.slug ? updated : r)));
          }}
        />
        {toastEl}
      </>
    );

  return (
    <>
      {/* Header + primary actions */}
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">Schools</h1>
          <p className="mt-1 text-sm text-slate-500">Create, monitor, and control every school tenant on the platform.</p>
        </div>
        <div className="flex items-center gap-3">
          <button onClick={() => setShowAdd(true)}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">
            <Plus className="h-4 w-4" /> Add School
          </button>
          <button onClick={() => fileRef.current?.click()} disabled={importing}
            title="CSV columns: name, slug, plan (a plan's name or code; the first active plan when empty), status (active or trial), admin_email, admin_name, phone, city, address, server (a server's code or name; the primary when empty)"
            className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
            {importing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} {importing ? "Importing…" : "Import CSV"}
          </button>
          <input ref={fileRef} type="file" accept=".csv" hidden onChange={onCsv} />
        </div>
      </div>

      {/* KPI cards */}
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {stats.map((s) => (
          <StatTile key={s.label} label={s.label} value={s.value} icon={s.icon} tone={s.tone} delta={s.delta} />
        ))}
      </div>

      {/* Filter / search bar */}
      <Card className="mt-6 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search school name, slug, city, admin email..." className={`${inp} pl-10`} />
        </div>
        <select className={sel} value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
          <option value="all">Status: All</option>
          <option value="active">Status: Active</option>
          <option value="trial">Status: Trial</option>
          <option value="suspended">Status: Suspended</option>
          <option value="unknown">Status: Unrecognised</option>
          {/* Deleted schools: listed here, and restored from here. */}
          <option value="archived">Status: Archived (deleted)</option>
        </select>
        <select className={sel} value={fKind} onChange={(e) => setFKind(e.target.value)} aria-label="Schools or colleges">
          <option value="all">Type: All</option>
          <option value="school">Type: Schools</option>
          <option value="college">Type: Colleges</option>
        </select>
        <select className={sel} value={fPlan} onChange={(e) => setFPlan(e.target.value)} aria-label="Plan">
          <option value="all">Plan: All</option>
          {planFilter.map((p) => <option key={p.code} value={p.code}>Plan: {p.name}</option>)}
        </select>
        <select className={sel} value={fBoard} onChange={(e) => setFBoard(e.target.value)} aria-label="Board">
          <option value="all">Board: All</option>
          {boardFilter.map((b) => <option key={b.code} value={b.code}>Board: {b.name}</option>)}
          <option value="none">Board: Not set</option>
        </select>
        <select className={sel} value={fPay} onChange={(e) => setFPay(e.target.value)} disabled={!cpBy}
          title={cpBy ? "Whether the school has paid the platform" : "Payment details could not be loaded"} data-testid="filter-payment">
          <option value="all">Payment: All</option>
          {PAY_ORDER.map((p) => <option key={p} value={p}>Payment: {PAY_LABEL[p]}</option>)}
        </select>
        <select className={sel} value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort">
          <option value="name">Sort: Name A to Z</option>
          <option value="name-desc">Sort: Name Z to A</option>
          <option value="newest">Sort: Newest first</option>
          <option value="oldest">Sort: Oldest first</option>
          <option value="plan">Sort: Plan</option>
          <option value="status">Sort: Status</option>
          <option value="payment">Sort: Payment (overdue first)</option>
        </select>
        {filtering && (
          <button type="button" onClick={clearFilters}
            className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-brand-600 transition hover:bg-brand-50">
            <X className="h-4 w-4" /> Clear filters
          </button>
        )}
      </Card>

      {/* Tenant directory */}
      <div className="mt-6">
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-semibold text-ink-900">{fStatus === "archived" ? "Archived Tenants" : "Tenant Directory"}</h2>
              <p className="mt-1 text-sm text-slate-500">
                {loadError ? "Unavailable"
                  : fStatus === "archived" ? `${filtered.length} of ${archived.length} deleted tenants · restore one to put it back`
                  : `${filtered.length} of ${live.length} live tenants`}
                {shownSelected.length ? ` · ${shownSelected.length} selected` : ""}
                {!loadError && fStatus !== "archived" && remoteCount > 0 ? ` · ${remoteCount} on other servers` : ""}
                {!loadError && fStatus !== "archived" && archived.length > 0 && (
                  <>
                    {" · "}
                    <button type="button" onClick={showArchived} className="font-semibold text-brand-600 hover:underline">
                      {archived.length} archived
                    </button>
                  </>
                )}
              </p>
            </div>
            {shownSelected.length > 0 && (
              <button onClick={suspendSelected} disabled={bulkBusy}
                className="inline-flex h-9 items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 text-xs font-semibold text-red-600 transition hover:bg-red-100 disabled:opacity-50">
                {bulkBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <PauseCircle className="h-4 w-4" />} Suspend selected
              </button>
            )}
          </div>
          {/* Fits the card (BUG-007): no minimum width and no sideways scroll. The
              columns that matter least give way first on a narrow screen (members,
              then payment, then owner); all of it is on the school's profile. */}
          <div className="mt-5">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="pb-3 font-medium">
                    <span className="flex items-center gap-3">
                      {/* Selects what the filters show, not the whole platform (BUG-025). */}
                      <input ref={allRef} type="checkbox" checked={allShown} onChange={toggleAll} disabled={selectable.length === 0}
                        aria-label={allShown ? "Clear the selection" : `Select all ${selectable.length} shown`}
                        title={allShown ? "Clear the selection" : `Select all ${selectable.length} shown`}
                        className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200" />
                      School
                    </span>
                  </th>
                  <th className="hidden pb-3 pl-3 font-medium md:table-cell">Owner Admin</th>
                  <th className="pb-3 pl-3 font-medium">Plan</th>
                  <th className="hidden pb-3 pl-3 text-right font-medium xl:table-cell" title="People holding a role in this school">Members</th>
                  <th className="hidden pb-3 pl-3 font-medium lg:table-cell">Payment</th>
                  <th className="pb-3 pl-3 font-medium">Status</th>
                  <th className="pb-3 pl-3 text-right font-medium"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {loading && (
                  <tr><td colSpan={7} className="py-8 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
                )}
                {!loading && loadError && (
                  <tr><td colSpan={7} className="px-1 py-6">
                    <DataUnavailable
                      title="Couldn't load the tenant directory"
                      detail={`${loadError} — this is a service problem. It does not mean the platform has no schools.`}
                      onRetry={loadSchools}
                      retrying={loading}
                    />
                  </td></tr>
                )}
                {!loading && !loadError && filtered.length === 0 && (
                  <tr><td colSpan={7} className="py-8 text-center text-slate-400">
                    {fStatus === "archived" ? (archived.length === 0 ? "No deleted schools." : "No deleted schools match your filters.")
                      : rows.length === 0 ? "No schools yet — click “Add School” to create one." : "No tenants match your filters."}
                  </td></tr>
                )}
                {filtered.map((t) => (
                  <tr key={t.slug} className="border-t border-slate-100 align-top">
                    <td className="py-4">
                      <div className="flex min-w-0 items-start gap-3">
                        {/* Named, because the bulk action above it is destructive: a
                            screen-reader user selecting rows before "Suspend selected"
                            could not otherwise tell which tenant a checkbox belonged to. */}
                        <input type="checkbox" checked={selected.has(t.slug)} onChange={() => toggleRow(t.slug)} disabled={!t.id || t.status === "Archived"}
                          aria-label={`Select ${t.name}`} title={`Select ${t.name}`}
                          className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 text-brand-600 focus:ring-brand-200" />
                        <div className="min-w-0">
                          <button onClick={() => openTenant(t)} className="break-words text-left font-medium text-ink-800 transition hover:text-brand-700 hover:underline" title="Open profile">
                            {t.name}
                          </button>
                          {/* The slug, not "<slug>.skolarbot.com". Per-tenant subdomains
                              are not provisioned — none of those addresses resolves — so
                              printing one made the directory advertise a working-looking
                              domain for every tenant that does not exist. */}
                          <p className="break-all font-mono text-xs text-slate-500">{t.slug || "— no slug set"}</p>
                          <span className="mt-1 flex flex-wrap gap-1">
                            {t.kind && (
                              <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ${t.kind === "college" ? "bg-violet-50 text-violet-700" : "bg-sky-50 text-sky-700"}`}>
                                {t.kind === "college" ? "College" : "School"}
                              </span>
                            )}
                            {t.remote && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700"
                                title="Lives on another school server: changed through the control plane; its members and owner login are on that server.">
                                <Server className="h-3 w-3" /> Server {t.remote.server}
                              </span>
                            )}
                            {t.board && <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">{names.board(t.board)}</span>}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td className="hidden py-4 pl-3 text-ink-700 md:table-cell">
                      {t.ownerName && <p className="font-medium text-ink-800">{t.ownerName}</p>}
                      <p className="break-all">{t.remote ? <span className="text-xs text-slate-500">Kept on server {t.remote.server}</span> : t.admin}</p>
                      {(t.phone || t.city) && (
                        <p className="mt-0.5 text-xs text-slate-500">{[t.phone, t.city].filter(Boolean).join(" · ")}</p>
                      )}
                    </td>
                    <td className="py-4 pl-3 text-ink-700">
                      {names.plan(t.planCode)}
                      {payOf(t)?.deployment_code && <p className="mt-0.5 text-xs text-slate-500">Server {payOf(t)!.deployment_code}</p>}
                    </td>
                    <td className="hidden py-4 pl-3 text-right tabular-nums text-ink-700 xl:table-cell">
                      {t.users}
                      {payOf(t) && (
                        <p className="mt-0.5 text-xs text-slate-500">
                          {payOf(t)!.students.toLocaleString("en-IN")} students · {payOf(t)!.staff.toLocaleString("en-IN")} staff
                        </p>
                      )}
                    </td>
                    <td className="hidden py-4 pl-3 lg:table-cell">
                      {payOf(t) ? (
                        <>
                          <PaymentPill status={payOf(t)!.payment_status} />
                          {payOf(t)!.period_end && <p className="mt-1 text-[11px] text-slate-500">until {fmtDay(payOf(t)!.period_end)}</p>}
                        </>
                      ) : <span className="text-xs text-slate-400">—</span>}
                    </td>
                    <td className="py-4 pl-3">
                      {/* The pill is the on / off switch (BUG-006), and always says the
                          real status: Trial stays Trial. */}
                      {canToggle(t) ? (
                        <button type="button" onClick={() => toggleStatus(t)} disabled={toggling === t.id} data-testid="toggle-active"
                          title={t.status === "Suspended" ? "Inactive: nobody can sign in. Click to make it active again." : `${t.status}: click to make it inactive (blocks sign-in).`}
                          className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ring-transparent transition hover:ring-current disabled:opacity-50 ${statusStyles[t.status]}`}>
                          {toggling === t.id && <Loader2 className="h-3 w-3 animate-spin" />}
                          {t.status}
                        </button>
                      ) : (
                        <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[t.status]}`}>{t.status}</span>
                      )}
                    </td>
                    <td className="py-4 pl-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        <button onClick={() => openTenant(t)} title="View the school's full profile" aria-label={`View ${t.name}`}
                          className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-600 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700">
                          <Eye className="h-4 w-4" />
                        </button>
                        {t.status === "Archived" ? (
                          <button onClick={() => restoreSchool(t)} disabled={deleting === t.id} title="Restore this school" aria-label={`Restore ${t.name}`}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 transition hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-50">
                            {deleting === t.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />} Restore
                          </button>
                        ) : (
                          <button onClick={() => deleteSchool(t)} disabled={deleting === t.id} title="Delete school" aria-label={`Delete ${t.name}`}
                            className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:border-red-300 hover:bg-red-50 hover:text-red-600 disabled:opacity-50">
                            {deleting === t.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      </div>

      {/* CSV import result — row by row: what was created, what wasn't and why, and any logins minted */}
      {importLog && (
        <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" onClick={() => setImportLog(null)}>
          <div className="h-full w-full overflow-y-auto bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between">
              <h3 className="text-lg font-semibold text-ink-900">CSV import finished</h3>
              <button onClick={() => setImportLog(null)} className="text-slate-400 transition hover:text-ink-700"><X className="h-5 w-5" /></button>
            </div>
            {(() => {
              const made = importLog.filter((r) => r.ok).length;
              const failed = importLog.length - made;
              const creds = importLog.filter((r) => r.cred);
              const unsent = creds.filter((r) => !r.cred!.emailed).length;
              return (
                <>
                  <p className="mt-2 text-sm text-slate-600">{made} created{failed ? `, ${failed} not created` : ""}.</p>
                  <ul className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm">
                    {importLog.map((r) => (
                      <li key={`${r.row}-${r.name}`} className="flex items-start gap-3 px-3 py-2">
                        <span className="w-14 shrink-0 text-xs tabular-nums text-slate-400">Row {r.row}</span>
                        {r.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <X className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />}
                        <span className="min-w-0">
                          <span className="font-medium text-ink-800">{r.name}</span>
                          <span className={`ml-1.5 text-xs ${r.ok ? "text-slate-500" : "text-red-700"}`}>{r.note}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  {creds.length > 0 && (
                    <>
                      <p className="mt-4 text-sm font-semibold text-slate-700">Principal logins created</p>
                      {/* Only what the server says it emailed. */}
                      <p className="text-xs text-slate-400">
                        {unsent === 0 ? "Each was also emailed to its principal. " : unsent === creds.length
                          ? "None of these were emailed (email delivery is off or failed): give each school its login yourself. "
                          : `${unsent} of these were not emailed (marked below): give those schools their login yourself. `}
                        Copy them now — they are not shown again.
                      </p>
                      <div className="mt-2 space-y-2">
                        {creds.map((r) => (
                          <div key={r.cred!.email + r.row} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
                            <p className="text-xs text-slate-400">{r.name}{r.cred!.emailed ? " · emailed" : " · not emailed"}</p>
                            <p className="font-mono text-sm font-semibold text-ink-800">{r.cred!.email} · {r.cred!.password}</p>
                          </div>
                        ))}
                      </div>
                      <button onClick={() => navigator.clipboard?.writeText(creds.map((r) => `${r.name}: ${r.cred!.email} / ${r.cred!.password}`).join("\n"))}
                        className="mt-3 text-xs font-semibold text-brand-600 hover:text-brand-700">Copy all credentials</button>
                    </>
                  )}
                </>
              );
            })()}
            <button onClick={() => setImportLog(null)} className="mt-5 w-full rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-95">Done</button>
          </div>
        </div>
      )}

      {showAdd && (
        <AddSchoolModal
          existingSlugs={rows.map((r) => r.slug)}
          archivedSlugs={new Map(archived.map((r) => [r.slug, r.name]))}
          onShowArchived={() => { closeAdd(); showArchived(); }}
          plans={plans}
          onRetryPlans={loadPlans}
          boards={bank}
          onClose={closeAdd}
          onCreate={(t) => {
            // Owner email, member count and the logo come back from the server
            // on the reload, so they are correct in every browser rather than
            // only in the one that did the onboarding.
            notify(`School "${t.name}" created.`);
            loadSchools();
          }}
        />
      )}

      {toastEl}
    </>
  );
}
