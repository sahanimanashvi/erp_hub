"use client";

import {
  AlertTriangle,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  ChevronLeft,
  ChevronRight as ChevRight,
  ClipboardList,
  Download,
  Eye,
  FileClock,
  Lock,
  Mail,
  Pencil,
  Plus,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  UserCog,
  UserPlus,
  Users,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type RichMember } from "@skolar/api";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import { useAuth } from "@principal/lib/auth";
import { deleteEach } from "@principal/lib/bulk";
import { Avatar, Card, StatCard, StatsBar } from "@principal/components/ui";
import { ConfirmModal, FormModal, ModalShell, Toast, useToast } from "@principal/components/actions";
import { downloadCsv } from "@principal/lib/exports";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useDepartmentNames } from "@principal/lib/staff-masters";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** The KPI row, counted off the real membership list. */
function statsFor(members: { status: string }[]) {
  const n = (s: string) => members.filter((m) => m.status === s).length;
  return [
    { label: "Total Members", value: String(members.length), sub: "All users in this school" },
    { label: "Active Users", value: String(n("Active")), sub: "Currently active users" },
    { label: "Pending Invites", value: String(n("Pending Invite")), sub: "Awaiting acceptance" },
    { label: "Suspended", value: String(n("Suspended") + n("Inactive")), sub: "Access revoked" },
  ];
}

type Role = "Principal" | "Teacher" | "Accountant" | "HR" | "Staff" | "Tutor";
// "Inactive" is a student the school marked inactive on the Students page: their
// sign-in is closed until they are marked active there again (XP-079).
type Status = "Active" | "Pending Invite" | "Suspended" | "Inactive";
type Member = {
  /** The membership row this line is, so an action has something to act on. */
  id: string;
  userId: string;
  name: string;
  email: string;
  role: Role;
  dept: string;
  scope: string;
  status: Status;
  lastActive: string;
};

/* The screen's words for a role and a status, and the values the tenancy API
   stores. `invited` is a login that exists but is not an active member yet;
   only `active` passes the context switch that mints a school-scoped token,
   which is what stops a revoked member signing in. */
const ROLE_TO_API: Record<Role, string> = {
  Principal: "principal", Teacher: "teacher", Accountant: "accountant",
  HR: "hr", Staff: "staff", Tutor: "teacher",
};
const ROLE_FROM_API: Record<string, Role> = {
  principal: "Principal", teacher: "Teacher", accountant: "Accountant",
  hr: "HR", staff: "Staff", student: "Staff", parent: "Staff",
};
const STATUS_TO_API: Record<Status, string> = {
  Active: "active", "Pending Invite": "invited", Suspended: "suspended", Inactive: "inactive",
};
const STATUS_FROM_API: Record<string, Status> = {
  active: "Active", invited: "Pending Invite", pending: "Pending Invite",
  suspended: "Suspended", disabled: "Suspended", inactive: "Inactive",
};

/** Department and designation from the member's staff record, where the staff
 *  form keeps them (a membership has no such columns): BUG-346. */
type StaffInfo = { dept: string; designation: string };

/**
 * The department chosen on Add / Edit Member for someone with no staff record
 * (a membership has no department column, and no migration is needed for
 * this): one settings document, `member_departments`, keyed by login. Someone
 * with a staff record has it saved on that record instead, the one the staff
 * form edits, so the two screens never disagree (BUG-346).
 */
const MEMBER_DEPT_KEY = "member_departments";
type MemberDeptDoc = { by_user?: Record<string, string> };
/** The Department choice that means none. */
const NO_DEPT = "Not assigned";
/** Marks a department typed in before the list, kept as it is when editing. */
const KEEP_SUFFIX = " (current, not on the list)";

/** The Department dropdown: the school's departments (Employee > Department),
 *  plus, when editing, the member's own department if it is not on that list. */
function departmentOptions(names: string[], current?: string): string[] {
  const keep = current && current !== "—" && !names.includes(current) ? [`${current}${KEEP_SUFFIX}`] : [];
  return [NO_DEPT, ...keep, ...names];
}
/** The department a Department choice saves: "" for none. */
function chosenDepartment(choice: string | undefined): string {
  const v = (choice ?? "").trim();
  if (!v || v === NO_DEPT) return "";
  return v.endsWith(KEEP_SUFFIX) ? v.slice(0, -KEEP_SUFFIX.length) : v;
}

function fromApi(m: RichMember, staff?: Map<string, StaffInfo>, memberDepts?: Record<string, string>): Member {
  const s = staff?.get(String(m.user_id));
  return {
    id: m.id,
    userId: m.user_id,
    name: m.full_name || (m.email ?? "").split("@")[0] || "Member",
    email: m.email ?? "",
    role: ROLE_FROM_API[m.role] ?? "Staff",
    dept: s?.dept || memberDepts?.[String(m.user_id)] || m.department || "—",
    scope: s?.designation || m.designation || "—",
    status: STATUS_FROM_API[m.status] ?? "Active",
    lastActive: m.joined_at ? new Date(m.joined_at).toLocaleDateString() : "—",
  };
}

const roleStyles: Record<Role, string> = {
  Principal: "bg-brand-100 text-brand-700",
  Teacher: "bg-blue-100 text-blue-700",
  Accountant: "bg-teal-100 text-teal-700",
  HR: "bg-fuchsia-100 text-fuchsia-700",
  Staff: "bg-amber-100 text-amber-700",
  Tutor: "bg-purple-100 text-purple-700",
};
const statusStyles: Record<Status, string> = {
  Active: "bg-emerald-100 text-emerald-700",
  "Pending Invite": "bg-amber-100 text-amber-700",
  Suspended: "bg-red-100 text-red-600",
  Inactive: "bg-slate-100 text-slate-600",
};

// The role summary, access alerts and audit log below are computed from the
// school's real memberships and its RBAC audit trail. They were constants —
// "78 teachers", "Aarav Sharma signed in from Chrome" — which every school,
// including a brand-new one with one principal, saw as its own.
const ROLE_PLURAL: Record<Role, string> = {
  Principal: "Principal", Teacher: "Teachers", Accountant: "Accountants",
  HR: "HR", Staff: "Staff", Tutor: "Tutors",
};

/** An audit action in words, e.g. "membership.role_changed" → "Membership role changed". */
function actionWords(action: string) {
  const t = action.replace(/[._]/g, " ").trim();
  return t.charAt(0).toUpperCase() + t.slice(1);
}

const roles: Role[] = ["Principal", "Teacher", "Accountant", "HR", "Staff", "Tutor"];
const statuses: Status[] = ["Active", "Pending Invite", "Suspended"];

/**
 * One filter as a compact button: its name, or "Name: choice" once one is
 * picked, as wide as that text. The native list opens from the button (the
 * select lies over it, invisible), so it keeps the keyboard and the phone
 * picker (BUG-345).
 */
function FilterButton({ label, all, value, options, onChange }: { label: string; all: string; value: string; options: string[]; onChange: (v: string) => void }) {
  const on = value !== "all";
  return (
    <div className={`relative inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium transition focus-within:ring-2 focus-within:ring-brand-100 ${on ? "border-brand-300 bg-brand-50 text-brand-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
      <span className="max-w-[8rem] truncate">{on ? `${label}: ${value}` : label}</span>
      <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" aria-hidden />
      <select aria-label={label} title={on ? `${label}: ${value}` : label} value={value} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0">
        <option value="all">{all}</option>
        {options.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </div>
  );
}

/** Compact page-number list with ellipsis, e.g. [1, "…", 4, 5, 6, "…", 19]. */
function pageList(current: number, total: number): (number | "…")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const out: (number | "…")[] = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) out.push("…");
  for (let i = start; i <= end; i++) out.push(i);
  if (end < total - 1) out.push("…");
  out.push(total);
  return out;
}

export default function MembersPage() {
  // Every button on this screen used to change React state over an invented
  // roster and fire no request: an invite was never created, "Resend invite"
  // only flashed a toast, and Disable Access left the member signing in
  // perfectly well. The list is the school's real memberships now, and each
  // action calls the tenancy API.
  const { activeSchool, user } = useAuth();
  const schoolId = activeSchool?.school_id ?? "";
  const qc = useQueryClient();
  const membersQ = useQuery({
    queryKey: ["rbac-members", schoolId],
    queryFn: () => api.rbacMembers(schoolId),
    enabled: !!schoolId,
  });
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staffByUser = useMemo(() => {
    const map = new Map<string, StaffInfo>();
    for (const x of staffQ.data?.items ?? []) {
      if (!x.user_id) continue;
      const dept = String((x.profile as Record<string, unknown> | undefined)?.department ?? "").trim();
      map.set(String(x.user_id), { dept, designation: (x.designation ?? "").trim() });
    }
    return map;
  }, [staffQ.data]);
  const memberDeptQ = useQuery({ queryKey: ["setting", MEMBER_DEPT_KEY], queryFn: () => api.getSetting<MemberDeptDoc>(MEMBER_DEPT_KEY) });
  const memberDepts = (memberDeptQ.data?.value as MemberDeptDoc | undefined)?.by_user;
  const deptNames = useDepartmentNames();
  const members: Member[] = useMemo(
    () => (membersQ.data?.items ?? []).map((m) => fromApi(m, staffByUser, memberDepts)),
    [membersQ.data, staffByUser, memberDepts],
  );

  /** Save a member's department where it is kept (BUG-346): on their staff
   *  record when they have one, otherwise in `member_departments`. "" clears it. */
  async function saveDepartment(userId: string, dept: string) {
    const staffRow = (staffQ.data?.items ?? []).find((x) => x.user_id && String(x.user_id) === String(userId));
    if (staffRow) {
      await api.updateStaff(staffRow.id, { profile: { department: dept } });
      await qc.invalidateQueries({ queryKey: ["staff"] });
      return;
    }
    const cur = await api.getSetting<MemberDeptDoc>(MEMBER_DEPT_KEY);
    const byUser = { ...((cur.value as MemberDeptDoc | undefined)?.by_user ?? {}) };
    if (dept) byUser[String(userId)] = dept;
    else delete byUser[String(userId)];
    await api.putSetting<MemberDeptDoc>(MEMBER_DEPT_KEY, { by_user: byUser });
    await qc.invalidateQueries({ queryKey: ["setting", MEMBER_DEPT_KEY] });
  }
  // An error from a dialog's save stays in that dialog, and no success message
  // goes with it (BUG-347, BUG-350).
  const [modalError, setModalError] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["rbac-members", schoolId] });

  const auditQ = useQuery({
    queryKey: ["school-rbac-audit", schoolId],
    queryFn: () => api.schoolRbacAudit(schoolId),
    enabled: !!schoolId,
  });
  const nameByUser = useMemo(
    () => new Map(members.filter((m) => m.userId).map((m) => [m.userId as string, m.name])),
    [members],
  );
  const auditLog = (auditQ.data?.items ?? []).slice(0, 20).map((e) => ({
    who: (e.actor_user_id && nameByUser.get(e.actor_user_id)) || (e.actor_role ? `A ${e.actor_role.replace(/_/g, " ")}` : "System"),
    action: actionWords(e.action),
    when: new Date(e.created_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }),
  }));
  const roleSummary = (Object.keys(ROLE_PLURAL) as Role[]).map((r) => ({
    label: ROLE_PLURAL[r],
    value: String(members.filter((m) => m.role === r).length),
  }));
  const pendingInvites = members.filter((m) => m.status === "Pending Invite").length;
  const suspendedCount = members.filter((m) => m.status === "Suspended").length;
  const alerts = [
    pendingInvites
      ? { label: `${pendingInvites} invite${pendingInvites === 1 ? "" : "s"} awaiting acceptance`, icon: AlertTriangle, tone: "text-amber-500" }
      : { label: "No invites pending", icon: AlertTriangle, tone: "text-slate-300" },
    suspendedCount
      ? { label: `${suspendedCount} account${suspendedCount === 1 ? "" : "s"} suspended`, icon: AlertTriangle, tone: "text-red-500" }
      : { label: "No suspended accounts", icon: AlertTriangle, tone: "text-slate-300" },
  ];
  const fail = (e: unknown) => notify(e instanceof Error ? e.message : "Something went wrong");
  const failIn = (e: unknown) => setModalError(e instanceof Error ? e.message : "Something went wrong");

  const inviteMut = useMutation({
    mutationFn: (v: { email: string; full_name?: string; role: Role; status: Status }) =>
      api.createRbacMember(schoolId, {
        email: v.email, full_name: v.full_name, role: ROLE_TO_API[v.role],
        status: STATUS_TO_API[v.status] as "active" | "invited" | "suspended",
        send_invite: true,
      }),
    onSuccess: () => refresh(),
  });
  const updateMut = useMutation({
    mutationFn: (v: { id: string; status?: Status; role?: Role }) =>
      api.updateMember(v.id, {
        ...(v.status ? { status: STATUS_TO_API[v.status] } : {}),
        ...(v.role ? { role: ROLE_TO_API[v.role] } : {}),
      }),
    onSuccess: () => refresh(),
  });
  const resendMut = useMutation({
    mutationFn: (id: string) => api.resetMemberInvite(id),
  });
  const removeMut = useMutation({
    mutationFn: (id: string) => api.removeMember(id),
    onSuccess: () => refresh(),
  });

  const [modal, setModal] = useState<null | "member" | "invite" | "bulk" | "access" | "audit">(null);
  const [toast, notify] = useToast();

  // Filters + search
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [deptFilter, setDeptFilter] = useState("all");
  const [scopeFilter, setScopeFilter] = useState("all");

  // Pagination
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);

  // Row actions
  const [viewing, setViewing] = useState<Member | null>(null);
  const [editing, setEditing] = useState<Member | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Member | null>(null);
  // Keyed by the membership, not the email: one login can hold two memberships here
  // (a teacher who is also a parent), and the menu then edited the other one (BUG-041).
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);

  const depts = Array.from(new Set(members.map((m) => m.dept).filter((d) => d !== "—")));
  const dupNames = useMemo(() => {
    const c = new Map<string, number>();
    for (const m of members) c.set(m.name.trim().toLowerCase(), (c.get(m.name.trim().toLowerCase()) ?? 0) + 1);
    return new Set([...c].filter(([, n]) => n > 1).map(([k]) => k));
  }, [members]);
  const scopes = Array.from(new Set(members.map((m) => m.scope).filter((s) => s !== "—")));

  const filtered = members.filter((m) => {
    if (query) {
      const q = query.toLowerCase();
      if (!m.name.toLowerCase().includes(q) && !m.email.toLowerCase().includes(q)) return false;
    }
    if (roleFilter !== "all" && m.role !== roleFilter) return false;
    if (statusFilter !== "all" && m.status !== statusFilter) return false;
    if (deptFilter !== "all" && m.dept !== deptFilter) return false;
    if (scopeFilter !== "all" && m.scope !== scopeFilter) return false;
    return true;
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const currentPage = Math.min(page, totalPages);
  const startIdx = (currentPage - 1) * perPage;
  const paged = filtered.slice(startIdx, startIdx + perPage);
  const showingFrom = total === 0 ? 0 : startIdx + 1;
  const showingTo = Math.min(startIdx + perPage, total);

  // Bulk remove. The signed-in person's own membership is never selectable:
  // removing it would lock them out of this school mid-action.
  const isMe = (m: Member) => !!user && (m.userId === user.id || (!!m.email && m.email.toLowerCase() === user.email.toLowerCase()));
  const removable = filtered.filter((m) => !isMe(m));
  const meInView = filtered.length > removable.length;
  const filterKey = [query, roleFilter, statusFilter, deptFilter, scopeFilter].join("|");
  const selection = useBulkSelection(paged.filter((m) => !isMe(m)).map((m) => m.id), filterKey);
  const selectedCount = selection.count(removable.length);
  const [bulkOpen, setBulkOpen] = useState(false);
  const bulkMut = useMutation({
    mutationFn: () => deleteEach(selection.allMatching ? removable.map((m) => m.id) : selection.ids, (id) => api.removeMember(id)),
    onSuccess: (r) => {
      refresh(); setBulkOpen(false); selection.clear();
      const reasons = Array.from(new Set(r.failed.map((f) => f.reason))).slice(0, 2).join("; ");
      notify(`${r.done} member${r.done === 1 ? "" : "s"} removed${r.failed.length ? ` · ${r.failed.length} not removed${reasons ? `: ${reasons}` : ""}` : ""}${selection.allMatching && meInView ? " · your own membership was kept" : ""}`);
    },
    onError: (e) => { setBulkOpen(false); fail(e); },
  });

  const activeFilters = [roleFilter, statusFilter, deptFilter, scopeFilter].filter((f) => f !== "all").length + (query ? 1 : 0);

  function resetFilters() {
    setQuery("");
    setRoleFilter("all");
    setStatusFilter("all");
    setDeptFilter("all");
    setScopeFilter("all");
    setPage(1);
    notify("Filters cleared");
  }

  async function addMember(v: Record<string, string>) {
    const status = (v.status ?? "Active") as Status;
    const dept = chosenDepartment(v.department);
    let created: RichMember;
    try {
      created = await inviteMut.mutateAsync({
        email: (v.email ?? "").trim(), full_name: (v.name ?? "").trim(),
        role: (v.role ?? "Staff") as Role, status,
      });
    } catch (e) { return failIn(e); }
    setModal(null); setPage(1); setModalError("");
    if (!dept) return notify(`${v.name ?? ""} added`);
    try {
      await saveDepartment(created.user_id, dept);
      notify(`${v.name ?? ""} added to ${dept}`);
    } catch (e) {
      notify(`${v.name ?? ""} added, but the department was not saved: ${e instanceof Error ? e.message : "try Edit"}`);
    }
  }

  async function addInvite(v: Record<string, string>) {
    try {
      await inviteMut.mutateAsync({
        email: (v.email ?? "").trim(), full_name: (v.name ?? "").trim(),
        role: (v.role ?? "Staff") as Role, status: "Pending Invite",
      });
      setModal(null); setPage(1); setModalError("");
      notify(`Invite sent to ${v.email ?? ""}`);
    } catch (e) { failIn(e); }
  }

  async function bulkInvite(v: Record<string, string>) {
    const rows: { name: string; email: string; role: Role }[] = [];
    for (const line of (v.rows ?? "").split("\n")) {
      const [name = "", email = "", role = "Staff"] = line.split(",").map((c) => c.trim());
      if (!name || !email) continue;
      rows.push({ name, email, role: roles.includes(role as Role) ? (role as Role) : "Staff" });
    }
    if (!rows.length) { setModal(null); return notify("No valid rows found"); }
    let sent = 0;
    const failures: string[] = [];
    for (const r of rows) {
      try {
        await inviteMut.mutateAsync({ email: r.email, full_name: r.name, role: r.role, status: "Pending Invite" });
        sent++;
      } catch (e) {
        failures.push(`${r.email}: ${e instanceof Error ? e.message : "failed"}`);
      }
    }
    setModal(null); setPage(1);
    notify(
      failures.length
        ? `${sent} invite${sent === 1 ? "" : "s"} sent, ${failures.length} skipped \u2014 ${failures[0]}`
        : `${sent} invite${sent === 1 ? "" : "s"} sent`,
    );
  }

  async function saveEdit(v: Record<string, string>) {
    if (!editing) return;
    try {
      // The role only when it changed: a student's or parent's sign-in reads as
      // "Staff" here, and sending that back turned them into staff (Principal BUG-041).
      const role = (v.role ?? editing.role) as Role;
      await updateMut.mutateAsync({
        id: editing.id,
        status: (v.status ?? editing.status) as Status,
        ...(role !== editing.role ? { role } : {}),
      });
    } catch (e) { return failIn(e); }
    const dept = chosenDepartment(v.department);
    if (dept !== (editing.dept === "—" ? "" : editing.dept)) {
      try {
        await saveDepartment(editing.userId, dept);
      } catch (e) {
        return setModalError(`Role and status were saved; the department was not: ${e instanceof Error ? e.message : "try again"}`);
      }
    }
    setEditing(null); setModalError("");
    notify(`${editing.name} updated`);
  }

  async function deleteMember(m: Member) {
    try {
      await removeMut.mutateAsync(m.id);
      setConfirmDelete(null); setMenu(null);
      notify(`${m.name} removed`);
    } catch (e) { fail(e); }
  }

  async function toggleSuspend(m: Member) {
    const next: Status = m.status === "Suspended" ? "Active" : "Suspended";
    try {
      await updateMut.mutateAsync({ id: m.id, status: next });
      setMenu(null);
      notify(next === "Suspended" ? `${m.name} suspended` : `${m.name} reactivated`);
    } catch (e) { setMenu(null); fail(e); }
  }

  async function resendInvite(m: Member) {
    setMenu(null);
    try {
      await resendMut.mutateAsync(m.id);
      notify(`Invite resent to ${m.email}`);
    } catch (e) { fail(e); }
  }

  function resendPendingInvites() {
    const pending = members.filter((m) => m.status === "Pending Invite");
    if (!pending.length) return notify("No pending invites");
    void Promise.allSettled(pending.map((m) => resendMut.mutateAsync(m.id))).then((rs) => {
      const ok = rs.filter((r) => r.status === "fulfilled").length;
      notify(`Invite resent to ${ok} pending member${ok === 1 ? "" : "s"}`);
    });
  }

  function exportAccessList() {
    // Blank where there is nothing, not "—", which Excel showed as "â€”"; the
    // file carries a byte-order mark so names in any script open cleanly (BUG-349).
    const blank = (v: string) => (v === "—" ? "" : v);
    downloadCsv(
      "access-list.csv",
      [["Name", "Email", "Role", "Department", "Designation", "Status", "Last Active"],
        ...filtered.map((m) => [m.name, m.email, m.role, blank(m.dept), blank(m.scope), m.status, blank(m.lastActive)])],
    );
    notify("Access list exported");
  }

  const menuMember = menu ? members.find((m) => m.id === menu.id) ?? null : null;

  return (
    <>
      {/* Header + actions */}
      <PageTitle>{"Users & Roles"}</PageTitle>
      {/* KPI cards, with the page's actions beside them */}
      <StatsBar
        actions={
          <>
            <button data-feedback="off" onClick={() => setModal("member")} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> Add Member</button>
            <button data-feedback="off" onClick={() => setModal("invite")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><UserPlus className="h-4 w-4" /> Invite User</button>
            <button data-feedback="off" onClick={() => setModal("bulk")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><Users className="h-4 w-4" /> Bulk Invite</button>
            <button data-feedback="off" onClick={exportAccessList} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Download className="h-4 w-4" /> Export Access List</button>
            <button data-feedback="off" onClick={resendPendingInvites} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Send className="h-4 w-4" /> Resend Invites</button>
            <button data-feedback="off" onClick={() => setModal("audit")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><FileClock className="h-4 w-4" /> Audit Log</button>
          </>
        }
      >
        {statsFor(members).map((s) => (
          <StatCard key={s.label} label={s.label} value={s.value} hint={s.sub} />
        ))}
      </StatsBar>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        {/* Left */}
        <div className="min-w-0 space-y-6">
          {/* Filter bar: one line of compact dropdown buttons, each as wide as its
              label (BUG-345). They were the text-box class, whose w-full beat
              the w-auto beside it, so each select took a whole row. */}
          <Card className="flex flex-wrap items-center gap-2 !p-3">
            <FilterButton label="Role" all="All roles" value={roleFilter} options={roles} onChange={(v) => { setRoleFilter(v); setPage(1); }} />
            <FilterButton label="Status" all="All statuses" value={statusFilter} options={statuses} onChange={(v) => { setStatusFilter(v); setPage(1); }} />
            <FilterButton label="Department" all="All departments" value={deptFilter} options={depts} onChange={(v) => { setDeptFilter(v); setPage(1); }} />
            <FilterButton label="Designation" all="All designations" value={scopeFilter} options={scopes} onChange={(v) => { setScopeFilter(v); setPage(1); }} />
            <div className="relative min-w-[6rem] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} placeholder="Search name or email" aria-label="Search members" className="h-9 w-full rounded-lg border border-slate-200 pl-8 pr-3 text-xs text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
            </div>
            <button onClick={resetFilters} disabled={!activeFilters} title="Clear filters" className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-default disabled:opacity-50"><SlidersHorizontal className="h-3.5 w-3.5 text-brand-600" /> Clear{activeFilters ? ` (${activeFilters})` : ""}</button>
          </Card>

          {selectedCount > 0 && (
            <BulkActionBar selection={selection} total={removable.length} noun="members">
              <BulkDeleteButton label="Remove selected" onClick={() => setBulkOpen(true)} />
            </BulkActionBar>
          )}

          {/* Table */}
          <Card>
            <h2 className="mb-4 text-lg font-bold text-ink-900">School Members Overview</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="w-8 py-3 pr-3">{paged.some((m) => !isMe(m)) && <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every member on this page" />}</th>
                    <th className="py-3 pr-3 font-medium">Name</th>
                    <th className="py-3 pr-3 font-medium">Role</th>
                    <th className="py-3 pr-3 font-medium">Department</th>
                    <th className="py-3 pr-3 font-medium">Designation</th>
                    <th className="py-3 pr-3 font-medium">Status</th>
                    <th className="py-3 pr-3 font-medium">Last Active</th>
                    <th className="py-3 pr-1 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paged.map((m) => (
                    <tr key={m.email} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="py-3.5 pr-3">{!isMe(m) && <SelectCheckbox checked={selection.isSelected(m.id)} onChange={() => selection.toggle(m.id)} label={`Select ${m.name}`} />}</td>
                      <td className="py-3.5 pr-3">
                        <div className="flex items-center gap-3">
                          <Avatar name={m.name} seed={m.email} className="h-8 w-8" />
                          {/* The email under the name tells two people of one name apart (BUG-348). */}
                          <span className="min-w-0">
                            <span className="block font-medium text-ink-800">{m.name}{dupNames.has(m.name.trim().toLowerCase()) && <span className="ml-1.5 rounded bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700" title="Another member has this name; the email tells them apart">same name</span>}</span>
                            <span className="block truncate text-xs text-slate-500">{m.email}</span>
                          </span>
                          {isMe(m) && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500">You</span>}
                        </div>
                      </td>
                      <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${roleStyles[m.role]}`}>{m.role}</span></td>
                      <td className="py-3.5 pr-3 text-ink-700">{m.dept}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{m.scope}</td>
                      <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[m.status]}`}>{m.status}</span></td>
                      <td className="py-3.5 pr-3 text-ink-700">{m.lastActive}</td>
                      <td className="py-3.5 pr-1">
                        <div className="flex items-center justify-end gap-1">
                          {m.status === "Pending Invite" ? (
                            <button onClick={() => resendInvite(m)} title="Resend invite" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Mail className="h-4 w-4" /></button>
                          ) : (
                            <button onClick={() => setViewing(m)} title="View details" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Eye className="h-4 w-4" /></button>
                          )}
                          <button onClick={() => setEditing(m)} title="Edit" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                          <button onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu(menu?.id === m.id ? null : { id: m.id, x: b.right, y: b.bottom }); }} title="More actions" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><ClipboardList className="h-4 w-4" /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {paged.length === 0 && (
                    <tr><td colSpan={8} className="py-10 text-center text-sm text-slate-400">No members match your filters.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <p className="text-sm text-slate-500">{total === 0 ? "No entries" : `Showing ${showingFrom} to ${showingTo} of ${total} entries`}</p>
              <div className="flex items-center gap-2">
                <span className="text-sm text-slate-500">Rows per page</span>
                <select value={String(perPage)} onChange={(e) => { setPerPage(Number(e.target.value)); setPage(1); }} className={`${inp} w-16`}>
                  <option value="5">5</option>
                  <option value="10">10</option>
                  <option value="20">20</option>
                </select>
                <div className="flex items-center gap-1">
                  <button onClick={() => setPage(1)} aria-label="First page" disabled={currentPage === 1} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"><ChevronsLeft className="h-4 w-4" /></button>
                  <button onClick={() => setPage(Math.max(1, currentPage - 1))} aria-label="Previous page" disabled={currentPage === 1} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
                  {pageList(currentPage, totalPages).map((n, i) =>
                    n === "…" ? (
                      <span key={`gap-${i}`} className="px-1 text-slate-400">…</span>
                    ) : (
                      <button key={n} onClick={() => setPage(n)} className={n === currentPage ? "h-9 w-9 rounded-lg bg-brand-600 text-sm font-semibold text-white" : "h-9 w-9 rounded-lg border border-slate-200 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"}>{n}</button>
                    ),
                  )}
                  <button onClick={() => setPage(Math.min(totalPages, currentPage + 1))} aria-label="Next page" disabled={currentPage === totalPages} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"><ChevRight className="h-4 w-4" /></button>
                  <button onClick={() => setPage(totalPages)} aria-label="Last page" disabled={currentPage === totalPages} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"><ChevronsRight className="h-4 w-4" /></button>
                </div>
              </div>
            </div>
          </Card>

          {/* Footer note */}
          <div className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-sm text-slate-500">
            <ShieldCheck className="h-4 w-4 text-brand-600" /> This is a school-scoped view. You are managing users and access for {activeSchool?.school_name ?? "this school"} only.
          </div>
        </div>

        {/* Right sidebar */}
        <div className="space-y-6">
          {/* No Quick Actions card: Resend Invites and Audit Log moved to the top; Change Role and Disable Access are the row's Edit and Suspend access. */}
          <Card>
            <h2 className="font-semibold text-ink-900">Role Summary</h2>
            <div className="mt-4 space-y-3">
              {roleSummary.map((r) => (
                <div key={r.label} className="flex items-center justify-between text-sm">
                  <span className="text-ink-700">{r.label}</span>
                  <span className="font-semibold tabular-nums text-ink-800">{r.value}</span>
                </div>
              ))}
              <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-sm">
                <span className="font-medium text-slate-700">Total Members</span>
                <span className="font-bold text-ink-900">{members.length}</span>
              </div>
            </div>
          </Card>

          <Card>
            <h2 className="font-semibold text-ink-900">Access Alerts</h2>
            <div className="mt-4 space-y-2.5">
              {alerts.map((a) => (
                <div key={a.label} className="flex items-center gap-3 text-xs text-ink-700">
                  <a.icon className={`h-4 w-4 shrink-0 ${a.tone}`} />
                  <span>{a.label}</span>
                </div>
              ))}
            </div>
          </Card>

          <div className="rounded-2xl border border-blue-100 bg-blue-50 p-4 text-sm">
            <p className="text-xs text-ink-700">Principal can manage school-scoped members only. Super Admin controls all schools.</p>
            <button onClick={() => setModal("access")} className="mt-2 text-xs font-semibold text-brand-600">Learn more about access hierarchy →</button>
          </div>
        </div>
      </div>

      {/* Add Member */}
      {modal === "member" && (
        <FormModal
          title="Add Member"
          submitLabel="Add Member"
          submitIcon={<Plus className="h-4 w-4" />}
          subtitle="Add a new user to this school. Departments are the school's own list (Employee > Department); for someone with a staff record it is saved there."
          error={modalError}
          onClose={() => { setModal(null); setModalError(""); }}
          onSubmit={addMember}
          fields={[
            { name: "name", label: "Full Name", required: true, placeholder: "e.g. Aarav Sharma" },
            { name: "email", label: "Email", type: "email", required: true, placeholder: "name@yourschool.edu" },
            { name: "role", label: "Role", type: "select", options: roles },
            { name: "status", label: "Status", type: "select", options: statuses },
            // Chosen from the school's departments, not typed (BUG-346).
            { name: "department", label: "Department", type: "select", options: departmentOptions(deptNames), defaultValue: NO_DEPT, full: true },
          ]}
        />
      )}

      {/* Invite User */}
      {modal === "invite" && (
        <FormModal
          title="Invite User"
          subtitle="Send an email invitation to join this school"
          submitLabel="Send Invite"
          submitIcon={<Send className="h-4 w-4" />}
          error={modalError}
          onClose={() => { setModal(null); setModalError(""); }}
          onSubmit={addInvite}
          fields={[
            { name: "name", label: "Full Name", required: true, placeholder: "e.g. Neha Gupta" },
            { name: "email", label: "Email", type: "email", required: true, placeholder: "name@yourschool.edu" },
            { name: "role", label: "Role", type: "select", options: roles },
          ]}
        />
      )}

      {/* Bulk Invite */}
      {modal === "bulk" && (
        <FormModal
          title="Bulk Invite"
          subtitle="One per line — Name, Email, Role"
          submitLabel="Send Invites"
          submitIcon={<Send className="h-4 w-4" />}
          onClose={() => setModal(null)}
          onSubmit={bulkInvite}
          fields={[{ name: "rows", label: "Members", type: "textarea", required: true, full: true, placeholder: "Neha Gupta, neha@yourschool.edu, Teacher\nAmit Rao, amit@yourschool.edu, Staff" }]}
        />
      )}

      {/* View member details */}
      {viewing && (
        <ModalShell compact title={viewing.name} subtitle={viewing.email} onClose={() => setViewing(null)}>
          <div className="space-y-5 px-6 py-5">
            <div className="grid grid-cols-2 gap-4">
              {([
                ["Role", viewing.role],
                ["Department", viewing.dept],
                ["Access Scope", viewing.scope],
                ["Status", viewing.status],
                ["Last Active", viewing.lastActive],
                ["Email", viewing.email],
              ] as [string, string][]).map(([label, value]) => (
                <div key={label}>
                  <p className="text-xs font-medium text-slate-400">{label}</p>
                  <p className="mt-0.5 text-sm font-medium text-ink-800">{value}</p>
                </div>
              ))}
            </div>
            <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
              <button onClick={() => setViewing(null)} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Close</button>
              <button onClick={() => { setEditing(viewing); setViewing(null); }} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Pencil className="h-4 w-4" /> Edit</button>
            </div>
          </div>
        </ModalShell>
      )}

      {/* Edit member */}
      {editing && (
        <FormModal
          title="Edit Member"
          subtitle={`${editing.name} · ${editing.email}`}
          submitLabel="Save Changes"
          submitIcon={<Pencil className="h-4 w-4" />}
          error={modalError}
          onClose={() => { setEditing(null); setModalError(""); }}
          onSubmit={saveEdit}
          // Role, status and department are what this saves; name, email and
          // designation belong to the person's account and staff record. A
          // department typed in before the list stays on offer as it is (BUG-346).
          fields={[
            { name: "role", label: "Role", type: "select", options: roles, defaultValue: editing.role },
            { name: "status", label: "Status", type: "select", options: editing.status === "Inactive" ? [...statuses, "Inactive"] : statuses, defaultValue: editing.status },
            {
              name: "department", label: "Department", type: "select", full: true,
              options: departmentOptions(deptNames, editing.dept),
              defaultValue: editing.dept === "—" ? NO_DEPT : deptNames.includes(editing.dept) ? editing.dept : `${editing.dept}${KEEP_SUFFIX}`,
            },
          ]}
        />
      )}

      {/* Delete confirm */}
      {confirmDelete && (
        <ConfirmModal
          title="Remove member?"
          message={<>This will remove <span className="font-semibold text-ink-800">{confirmDelete.name}</span> and revoke their access. This cannot be undone.</>}
          confirmLabel="Remove"
          tone="danger"
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => deleteMember(confirmDelete)}
        />
      )}

      {/* Audit log (Quick Action) */}
      {modal === "audit" && (
        <ModalShell title="Audit Log" subtitle="Recent access & role activity" onClose={() => setModal(null)}>
          <div className="px-6 py-2">
            <div className="divide-y divide-slate-100">
              {auditQ.isLoading && <p className="py-6 text-center text-sm text-slate-400">Loading…</p>}
              {!auditQ.isLoading && auditLog.length === 0 && (
                <p className="py-6 text-center text-sm text-slate-400">No access or role changes recorded yet.</p>
              )}
              {auditLog.map((a, i) => (
                <div key={i} className="flex items-start gap-3 py-3 text-sm">
                  <FileClock className="mt-0.5 h-4 w-4 shrink-0 text-brand-500" />
                  <div className="flex-1">
                    <p className="font-medium text-ink-800">{a.who}</p>
                    <p className="text-slate-500">{a.action}</p>
                  </div>
                  <span className="whitespace-nowrap text-xs text-slate-400">{a.when}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-6 py-4">
            <button onClick={() => setModal(null)} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Close</button>
          </div>
        </ModalShell>
      )}

      {/* Learn more about access hierarchy */}
      {modal === "access" && (
        <ModalShell compact title="Access Hierarchy" subtitle="How roles and access scopes work" onClose={() => setModal(null)}>
          <div className="space-y-4 px-6 py-5 text-sm text-ink-700">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <p><span className="font-semibold text-ink-800">Super Admin</span> controls every school on the platform, including billing and cross-school settings.</p>
            </div>
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <p><span className="font-semibold text-ink-800">Principal</span> manages members, roles, and access scope for their own school only.</p>
            </div>
            <div className="flex items-start gap-3">
              <UserCog className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <p><span className="font-semibold text-ink-800">Roles</span> (Teacher, Accountant, HR, Staff, Tutor) determine which modules a member can open.</p>
            </div>
            <div className="flex items-start gap-3">
              <Lock className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
              <p><span className="font-semibold text-ink-800">Access Scope</span> narrows a role to a specific area — e.g. Academics, Finance, or a single department.</p>
            </div>
          </div>
          <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-6 py-4">
            <button onClick={() => setModal(null)} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Got it</button>
          </div>
        </ModalShell>
      )}

      {/* Row ⋮ dropdown menu */}
      {menu && menuMember && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
          <div className="fixed z-50 w-44 rounded-xl border border-slate-100 bg-white py-1 shadow-xl" style={{ top: menu.y + 4, left: Math.max(8, menu.x - 176) }}>
            <button onClick={() => { setViewing(menuMember); setMenu(null); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">View details</button>
            <button onClick={() => { setEditing(menuMember); setMenu(null); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Edit details</button>
            {menuMember.status === "Pending Invite" && (
              <button onClick={() => resendInvite(menuMember)} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Resend invite</button>
            )}
            {/* An inactive student's sign-in follows the Students page, not this menu. */}
            {menuMember.status !== "Inactive" && (
              <button onClick={() => toggleSuspend(menuMember)} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">{menuMember.status === "Suspended" ? "Reactivate access" : "Suspend access"}</button>
            )}
            <button onClick={() => { setConfirmDelete(menuMember); setMenu(null); }} className="block w-full px-3.5 py-2 text-left text-sm font-medium text-red-600 transition hover:bg-red-50">Remove member</button>
          </div>
        </>
      )}

      {bulkOpen && (
        <BulkDeleteDialog
          count={selectedCount}
          noun={selectedCount === 1 ? "member" : "members"}
          consequence={`Each loses access to this school at once: the membership is removed and the action is recorded in the audit log. Their sign-in account and any staff, student or parent record are kept, and they can be invited again.${meInView ? " Your own membership is not included." : ""}`}
          allMatching={selection.allMatching}
          busy={bulkMut.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => bulkMut.mutate()}
        />
      )}
      <Toast message={toast} />
    </>
  );
}
