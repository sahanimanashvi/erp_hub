"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "@principal/link";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type StaffHrRow, type StaffListFilter, type StaffRecord } from "@skolar/api";
import {
  Download, Eye, MoreVertical,
  Pencil, Printer, Upload, UserPlus, Users, Loader2, AlertTriangle,
  KeyRound, Copy, Check, X, Mail, UserCheck, UserX, LogIn,
} from "lucide-react";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, Pager,
  PrintIdCardsModal, SelectCheckbox, resolveIdTemplate, stashLoginAs, useBulkSelection, type IdCardData,
} from "@skolar/ui";
import { Avatar, Card, StatCard, StatsBar } from "@principal/components/ui";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { ConfirmModal, FormModal, Toast, downloadCsv, useToast } from "@principal/components/actions";
import { useAuth } from "@principal/lib/auth";
import { idCardValidTill, schoolAddressOf, staffIdCardTemplate, STAFF_ID_TEMPLATE_KEY, type SchoolGeneral } from "@principal/lib/id-cards";
import { AddTeacherForm, StaffProfileModal, toCreatePayload, type TeacherFormValue } from "./AddTeacherForm";

/** Employees per page. The roster is paged on the server, filters included. */
const PER = 25;

const roleStyles: Record<string, string> = {
  Teacher: "bg-emerald-100 text-emerald-700",
  Admin: "bg-blue-100 text-blue-700",
  Librarian: "bg-brand-100 text-brand-700",
  Accountant: "bg-amber-100 text-amber-700",
  HR: "bg-brand-100 text-brand-700",
  "Support Staff": "bg-slate-100 text-ink-700",
};
const statusStyles: Record<string, string> = {
  Active: "bg-emerald-100 text-emerald-700",
  "On Leave": "bg-amber-100 text-amber-700",
  Inactive: "bg-slate-100 text-slate-500",
};

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

/** Flatten a StaffRecord (+ profile JSONB) into the row the table renders. */
type Row = { id: string; name: string; email: string; empId: string; role: string; dept: string; responsibility: string; contact: string; joined: string; status: string; photoUrl: string | null };

function toRow(s: StaffRecord): Row {
  const p = (s.profile ?? {}) as Record<string, unknown>;
  const name = `${s.first_name} ${s.last_name ?? ""}`.trim();
  const subjects = Array.isArray(p.subjects) ? (p.subjects as string[]) : [];
  const classes = Array.isArray(p.classes) ? (p.classes as string[]) : [];
  const responsibility = subjects.length
    ? `${subjects.join(", ")}${classes.length ? ` (${classes.join(", ")})` : ""}`
    : (p.department as string) ?? s.designation;
  // The real `status` column drives Active/Inactive so the "Mark inactive/active"
  // toggle (which only writes that column) actually reflects in the list. The
  // richer "On Leave" sub-state is kept only while the record is active.
  const ds = p.displayStatus as string | undefined;
  const displayStatus = s.status === "active" ? (ds === "On Leave" ? "On Leave" : "Active") : "Inactive";
  return {
    id: s.id, name, email: s.email ?? "—", empId: s.employee_no,
    role: (p.role as string) ?? s.designation, dept: (p.department as string) ?? "—",
    responsibility, contact: s.phone ?? "—", joined: (p.joiningDate as string) ?? "—", status: displayStatus,
    photoUrl: (p.photoUrl as string) || (p.photo as string) || null,
  };
}

/** This month's attendance and payroll for one employee, from the HR summary. */
function MonthStatus({ row, loading }: { row?: StaffHrRow; loading: boolean }) {
  if (loading) return <span className="text-xs text-slate-300">…</span>;
  if (!row) return <span className="text-xs text-slate-400">—</span>;
  const pct = row.attendance_pct;
  const pay = (row.payroll_status ?? "").toLowerCase();
  const payLabel = !pay ? "Not run" : pay === "paid" ? "Paid" : pay.charAt(0).toUpperCase() + pay.slice(1);
  const payTone = pay === "paid" ? "bg-emerald-50 text-emerald-700" : pay ? "bg-amber-50 text-amber-700" : "bg-slate-100 text-slate-500";
  return (
    <div className="flex flex-col gap-1 text-xs">
      <span className={pct == null ? "text-slate-400" : pct < 75 ? "font-semibold text-rose-600" : "text-ink-700"}>
        {pct == null ? "No attendance yet" : `${Math.round(pct)}% present (${row.attendance_present}/${row.attendance_total})`}
      </span>
      <span className={`inline-flex w-fit whitespace-nowrap rounded-full px-2 py-0.5 font-medium ${payTone}`}>Payroll: {payLabel}</span>
    </div>
  );
}

/** Map a role/designation label to the membership role a login is granted. */
function mapMemberRole(r: string) {
  const s = (r || "").toLowerCase();
  if (s.includes("account")) return "accountant";
  if (s.includes("hr") || s.includes("human")) return "hr";
  if (s.includes("teacher") || s.includes("faculty") || s.includes("principal")) return "teacher";
  return "staff";
}

/** Login-credentials modal: shows the sign-in email + username and the password
 * captured when the login was provisioned. Auth stores only a hash, so a password
 * the employee has since changed can't be read back — "Generate new password"
 * issues a fresh one and shows it here, once.
 *
 * It is deliberately NOT saved on the record. It used to be, in clear text in
 * the staff profile JSON, so anyone who could open an employee's record could
 * read their password — and since auth keeps only a hash, that copy was the
 * one place it existed in the clear. A password is shown at the moment it is
 * issued and never again; the modal says so rather than leaving a blank box. */
function CredentialsModal({ staff, onClose, onNotify }: { staff: StaffRecord; onClose: () => void; onNotify: (m: string) => void }) {
  const qc = useQueryClient();
  const p = (staff.profile ?? {}) as Record<string, unknown>;
  const name = `${staff.first_name} ${staff.last_name ?? ""}`.trim();
  const loginEmail = (p.loginEmail as string) || staff.email || "";
  const username = (p.username as string) || loginEmail || "—";
  // Only a password issued in this session is showable. Nothing is read back
  // from the record, because nothing is kept there any more.
  const [issued, setIssued] = useState("");
  const password = issued;
  const [reveal, setReveal] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const copy = async (label: string, value: string) => {
    if (!value) return;
    try { await navigator.clipboard.writeText(value); setCopied(label); onNotify(`${label} copied ✓`); setTimeout(() => setCopied(null), 1500); } catch { onNotify("Couldn't copy"); }
  };
  // Issue a new password and reveal it straight away. The record keeps who
  // signs in, not what with; and this is also where an old stored password is
  // scrubbed off a record that still carries one.
  const issueMut = useMutation({
    mutationFn: async () => {
      const res = await api.setMemberPassword({
        email: loginEmail, full_name: name, role: mapMemberRole((p.role as string) || staff.designation || ""),
      });
      const { initialPassword: _dropped, ...rest } = p;
      await api.updateStaff(staff.id, {
        profile: { ...rest, loginEmail, username },
      });
      return res;
    },
    onSuccess: (res) => {
      setIssued(res.password);
      setReveal(true);
      qc.invalidateQueries({ queryKey: ["staff"] });
      onNotify(res.created_login
        ? `Login created for ${loginEmail} — password shown below ✓`
        : res.emailed ? `New password issued and emailed to ${loginEmail} ✓` : "New password issued ✓");
    },
    onError: (e) => onNotify(e instanceof Error ? e.message : "Couldn't issue a new password"),
  });
  const resetMut = useMutation({
    mutationFn: () => api.forgotPassword(loginEmail),
    onSuccess: (r) => onNotify((r as { message?: string } | null)?.message || `Password reset email sent to ${loginEmail} ✓`),
    onError: (e) => onNotify(e instanceof Error ? e.message : "Couldn't send reset email"),
  });

  const Field = ({ label, value, mono, secret }: { label: string; value: string; mono?: boolean; secret?: boolean }) => (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <div className="flex items-center gap-2">
        <code className={`flex-1 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-ink-800 ${mono ? "font-mono" : ""}`}>
          {secret && !reveal ? "•".repeat(Math.max(8, value.length || 8)) : (value || "—")}
        </code>
        {secret && value && (
          <button onClick={() => setReveal((v) => !v)} title={reveal ? "Hide" : "Show"} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50">
            {reveal ? <Eye className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />}
          </button>
        )}
        <button onClick={() => copy(label, value)} disabled={!value} title="Copy" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-40">
          {copied === label ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h3 className="flex items-center gap-2 text-base font-bold text-ink-900"><KeyRound className="h-4 w-4 text-brand-600" /> Login Details</h3>
          <button onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-4 p-6">
          <p className="text-sm text-slate-500">{name}{staff.designation ? ` · ${staff.designation}` : ""}</p>
          <Field label="User Name / Login" value={username} mono />
          <Field label="Login Email" value={loginEmail} mono />
          {password ? (
            <Field label="Password" value={password} mono secret />
          ) : (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Password</p>
              <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">No password on record — this login predates the Add Staff form. Generate one below to set and show it.</p>
            </div>
          )}
          {password && (
            issued ? (
              <p className="rounded-lg bg-emerald-50 px-3 py-2 text-xs text-emerald-800">Just issued — this <b>is</b> the employee&apos;s current password. Hand it over; they can change it from Settings → Security.</p>
            ) : (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">This is the password set when the login was created. If the employee has changed it since, generate a new one below.</p>
            )
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
            <button
              onClick={() => copy("Credentials", `Login: ${loginEmail}\nUsername: ${username}${password ? `\nPassword: ${password}` : ""}`)}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            ><Copy className="h-4 w-4" /> Copy all</button>
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => resetMut.mutate()} disabled={!loginEmail || resetMut.isPending}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              ><Mail className="h-4 w-4" /> {resetMut.isPending ? "Sending…" : "Send reset email"}</button>
              <button
                onClick={() => issueMut.mutate()} disabled={!loginEmail || issueMut.isPending}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
              ><KeyRound className="h-4 w-4" /> {issueMut.isPending ? "Generating…" : "Generate new password"}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Map the rich Add Teacher form into the createStaff payload (core columns + profile). */

/** Filter options; a picked value stays listed even once no employee has it any
 * more (after a delete), so the select never shows "All" while still filtering by it. */
const withPicked = (list: string[], picked: string) =>
  (picked && !list.includes(picked) ? [picked, ...list] : list).map((v) => ({ value: v, label: v }));

export default function StaffPage() {
  const qc = useQueryClient();
  const { activeSchool } = useAuth();
  // Logins, passwords, roles and "Log in as" are the principal's (tenancy checks
  // the role). An employee here through an office module manages the records only.
  const isHead = activeSchool?.role === "principal" || activeSchool?.role === "superadmin";
  const [toast, notify] = useToast();
  const [modal, setModal] = useState<null | "add" | "import">(null);
  // Filters, all applied by the server: Department narrows Designation, and a
  // change to any of them goes back to the first page.
  const [query, setQueryRaw] = useState("");
  const [dept, setDeptRaw] = useState("");
  const [desig, setDesigRaw] = useState("");
  const [category, setCategoryRaw] = useState("");
  const [statusFilter, setStatusRaw] = useState("");
  const [offset, setOffset] = useState(0);
  const setQuery = (v: string) => { setQueryRaw(v); setOffset(0); };
  const setDept = (v: string) => { setDeptRaw(v); setDesigRaw(""); setOffset(0); };
  const setDesig = (v: string) => { setDesigRaw(v); setOffset(0); };
  const setCategory = (v: string) => { setCategoryRaw(v); setOffset(0); };
  const setStatusFilter = (v: string) => { setStatusRaw(v); setOffset(0); };
  const clearFilters = () => { setQueryRaw(""); setDeptRaw(""); setDesigRaw(""); setCategoryRaw(""); setStatusRaw(""); setOffset(0); };
  const activeFilters = [query, dept, desig, category, statusFilter].filter(Boolean).length;
  const filter: StaffListFilter = useMemo(() => ({
    q: query || undefined, department: dept || undefined, designation: desig || undefined,
    category: category || undefined, status: statusFilter || undefined,
  }), [query, dept, desig, category, statusFilter]);
  const filterKey = [query, dept, desig, category, statusFilter].join("|");
  // The roster's order, applied by the server across every page.
  const [sort, setSortRaw] = useState("name");
  const setSort = (v: string) => { setSortRaw(v || "name"); setOffset(0); };
  // What ID cards print: the ticked employees, or every one matching the filters.
  const [printCards, setPrintCards] = useState<StaffRecord[] | null>(null);
  const [preparing, setPreparing] = useState<null | "print" | "export">(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  // Which row's contact was just copied — the icon flips to a tick for a moment
  // so the click is acknowledged where it happened, not only in the toast.
  const [copiedRow, setCopiedRow] = useState<string | null>(null);
  async function copyContact(r: Row) {
    const value = [r.email, r.contact].filter((v) => v && v !== "—").join(" · ");
    if (!value) { notify("Nothing to copy — this employee has no email or phone."); return; }
    try {
      await navigator.clipboard.writeText(value);
      setCopiedRow(r.id);
      notify(`Contact copied ✓ — ${value}`);
      setTimeout(() => setCopiedRow((c) => (c === r.id ? null : c)), 1500);
    } catch {
      notify("Couldn't copy — your browser blocked clipboard access.");
    }
  }

  const facetsQ = useQuery({ queryKey: ["staff", "facets"], queryFn: () => api.staffFacets() });
  const summaryQ = useQuery({ queryKey: ["staff", "summary"], queryFn: () => api.staffSummary() });
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["staff", "list", filter, sort, offset],
    queryFn: () => api.staffFiltered({ ...filter, sort, limit: PER, offset }),
    placeholderData: keepPreviousData,
  });
  // This month's attendance and payroll for each employee, at a glance on the row.
  const hrQ = useQuery({ queryKey: ["hr-summary"], queryFn: () => api.hrSummary() });
  const hrByStaff = useMemo(() => new Map((hrQ.data?.rows ?? []).map((r) => [r.staff_id, r] as const)), [hrQ.data]);
  const rows = useMemo(() => (data?.items ?? []).map(toRow), [data]);
  const total = data?.meta.total ?? 0;
  // A delete can empty the last page: step back to the last one that has rows.
  useEffect(() => {
    if (data && data.items.length === 0 && offset > 0) setOffset(Math.max(0, Math.ceil(total / PER) - 1) * PER);
  }, [data, offset, total]);

  // Every record seen on any page, so a selection spanning pages can still be
  // printed without fetching each one again.
  const seen = useRef(new Map<string, StaffRecord>());
  useEffect(() => { (data?.items ?? []).forEach((s) => seen.current.set(s.id, s)); }, [data]);
  const selection = useBulkSelection(rows.map((r) => r.id), filterKey);
  const selectedCount = selection.count(total);
  // What the ticked employees are, so the bar offers only what applies to them:
  // "Mark active" when some are inactive, "Mark inactive" when some are active.
  // For "all matching" the Status filter says it, or both are offered.
  const selectedStatus = useMemo(() => {
    if (selection.allMatching) {
      return { active: statusFilter !== "inactive", inactive: statusFilter !== "active" };
    }
    const recs = selection.ids.map((id) => seen.current.get(id)).filter((s): s is StaffRecord => !!s);
    return { active: recs.some((s) => s.status === "active"), inactive: recs.some((s) => s.status !== "active") };
    // seen is a ref filled from `data`, so `data` stands in for it here.
  }, [selection.allMatching, selection.ids.join(","), statusFilter, data]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Every employee matching the filters, across all pages (the API caps a page at 100). */
  async function fetchAllMatching(): Promise<StaffRecord[]> {
    const out: StaffRecord[] = [];
    for (let off = 0; ; off += 100) {
      const p = await api.staffFiltered({ ...filter, limit: 100, offset: off });
      out.push(...p.items);
      if (!p.meta.has_next || p.items.length === 0) return out;
    }
  }

  const departmentOptions = useMemo(
    () => withPicked((facetsQ.data?.departments ?? []).map((d) => d.name), dept),
    [facetsQ.data, dept],
  );
  // Designations of the department picked, or every designation when none is.
  const designationOptions = useMemo(() => {
    const list = dept
      ? facetsQ.data?.departments.find((d) => d.name === dept)?.designations ?? []
      : facetsQ.data?.designations ?? [];
    return withPicked(list, desig);
  }, [facetsQ.data, dept, desig]);
  const categoryOptions = useMemo(
    () => withPicked(facetsQ.data?.categories ?? [], category),
    [facetsQ.data, category],
  );
  const templateQ = useQuery({ queryKey: ["setting", STAFF_ID_TEMPLATE_KEY], queryFn: staffIdCardTemplate });

  // Saved ID-card template + card data for the print flow.
  const idTemplate = useMemo(() => resolveIdTemplate((templateQ.data?.value ?? null) as Parameters<typeof resolveIdTemplate>[0]), [templateQ.data]);
  const schoolName = activeSchool?.school_name ?? "Your School";
  // The school's own profile and session, as the student cards already use. Staff
  // cards used to invent a website (www.<slug>.edu.in), an e-mail address, the
  // address "School campus address" and a validity two years out.
  const generalQ = useQuery({ queryKey: ["setting", "general"], queryFn: () => api.getSetting<SchoolGeneral>("general") });
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const website = (generalQ.data?.value?.website ?? "").trim();
  const schoolAddress = schoolAddressOf(generalQ.data?.value);
  const sessionValidTill = idCardValidTill(yearsQ.data?.items);
  function staffCardData(s: StaffRecord): IdCardData {
    const p = (s.profile ?? {}) as Record<string, unknown>;
    const validTill = (p.validTill as string) || sessionValidTill;
    const name = `${s.first_name} ${s.last_name ?? ""}`.trim();
    return {
      role: "staff",
      brand: "Skolar Bot",
      schoolName,
      tagline: "",
      name,
      photoUrl: (p.photoUrl as string) || null,
      values: {
        classDesig: (p.role as string) || s.designation,
        idNo: s.employee_no,
        blood: (p.bloodGroup as string) || "—",
        address: (p.address as string) || "—",
        phone: s.phone || "—",
        validTill,
      },
      schoolAddress,
      // The card prints who to call: the contact the office recorded, never the
      // employee's own phone or an invented relation.
      emergency: { name: (p.emergencyName as string) || "Emergency contact", relation: (p.emergencyRelation as string) || "", phone: (p.emergencyContact as string) || "—" },
      email: s.email || "",
      website,
      validTill,
      backRows: [
        { label: "Join Date", value: (p.joiningDate as string) || "—" },
        { label: "Department", value: (p.department as string) || s.designation },
        { label: "Employee ID", value: s.employee_no },
      ],
    };
  }
  // Print the selection: the ticked rows (from any page seen), or every employee
  // matching the filters when "all matching" is on.
  async function openPrint() {
    if (!selection.allMatching) {
      setPrintCards(selection.ids.map((id) => seen.current.get(id)).filter((s): s is StaffRecord => !!s));
      return;
    }
    setPreparing("print");
    try { setPrintCards(await fetchAllMatching()); }
    catch (e) { notify(errMsg(e)); }
    finally { setPreparing(null); }
  }

  const invalidate = () => qc.invalidateQueries({ queryKey: ["staff"] });

  // Bulk delete: the ticked ids, or every employee matching the same filter the
  // list is showing. The server never erases the signed-in person's own record.
  const bulkMut = useMutation({
    mutationFn: () => selection.allMatching
      ? api.bulkDeleteStaff({ all_matching: true, filter })
      : api.bulkDeleteStaff({ ids: selection.ids }),
    onSuccess: (r) => {
      invalidate(); setBulkOpen(false); selection.clear();
      notify(`${r.affected} employee${r.affected === 1 ? "" : "s"} deleted${r.skipped ? ` · ${r.skipped} not deleted (your own record, or already gone)` : ""}`);
    },
    onError: (e) => { setBulkOpen(false); notify(errMsg(e)); },
  });

  // Map the form's role label to a membership role for the login we provision.
  const mapRole = mapMemberRole;
  const createMut = useMutation({
    mutationFn: async ({ v, draft }: { v: TeacherFormValue; draft: boolean }) => {
      const asked = !draft && v.enableLogin && !!v.email?.trim();
      const wantsLogin = asked && isHead;
      // Credential-uniqueness gate FIRST: if this email already has a login in the
      // school, provisionMemberLogin throws (409 "already exists") BEFORE any staff
      // record is created — so a duplicate is rejected outright, not silently added.
      let login: { user_id: string; emailed: boolean; temp_password: string | null } | null = null;
      if (wantsLogin) {
        login = await api.provisionMemberLogin({ email: v.email.trim(), full_name: v.fullName, role: mapRole(v.role) });
      }
      const payload = toCreatePayload(v, draft);
      // Keep the login on the staff profile so "Login Details" can show it later, and
      // link the staff record to the login user so the Staff portal can resolve the
      // employee's designation for module gating.
      const body = login
        ? { ...payload, user_id: login.user_id, profile: { ...payload.profile, loginEmail: v.email.trim(), username: v.email.trim() } }
        : payload;
      await api.createStaff(body);
      if (asked && !isHead) return { kind: "nologin" as const };
      if (!login) return { kind: "plain" as const };
      return { kind: "login" as const, email: v.email.trim(), emailed: login.emailed, tempPw: login.temp_password };
    },
    onSuccess: (res) => {
      invalidate(); setModal(null);
      if (res.kind === "login") notify(
        !res.tempPw ? `Teacher added — ${res.email} already had a login; they sign in with their existing password`
          : res.emailed ? `Teacher added — credentials emailed to ${res.email} ✓`
          : `Teacher added — login created (temp password: ${res.tempPw})`);
      else if (res.kind === "nologin") notify("Teacher added. Only the principal can create their login.");
      else notify("Teacher added ✓");
    },
    onError: (e) => notify(errMsg(e)),
  });

  // Row actions: view/edit (pre-filled form) and a ⋮ menu with a status toggle.
  const [editing, setEditing] = useState<StaffRecord | null>(null);

  // Open the edit form on the FULL record, not the list row.
  //
  // The list no longer carries profile.documents (they were base64 files — 215 KB
  // across 100 staff). Seeding the form from a list row would therefore show an
  // employee as having no documents and then save that emptiness back over the
  // ones they had. Fetching the record first costs one request and makes the
  // form's view of the profile the same as the database's.
  const openEdit = async (id: string) => {
    try {
      setEditing(await api.staffOne(id));
    } catch {
      // Offline or the record just went away: fall back to the row we have
      // rather than refusing to open, but keep whatever documents it knows of.
      const row = rawById(id);
      if (row) setEditing(row);
    }
  };
  const [viewing, setViewing] = useState<StaffRecord | null>(null);
  const [printOne, setPrintOne] = useState<StaffRecord | null>(null);
  const [creds, setCreds] = useState<StaffRecord | null>(null);
  // "Log in as": open the teacher portal in a new tab, signed in as this person.
  // Principal only; the server enforces the same and logs every opening.
  const [loginAs, setLoginAs] = useState<StaffRecord | null>(null);
  const [opening, setOpening] = useState(false);
  const canLoginAs = isHead;
  async function openAs(staff: StaffRecord) {
    // The tab is opened inside the click, before the request: a window opened
    // after an await is a popup, and browsers block those.
    const tab = window.open("", "_blank");
    setOpening(true);
    try {
      const s = await api.impersonateStaff({ staff_id: staff.id });
      // Same origin: the session waits in storage under a one-time key and
      // only that key goes in the URL, never the token itself.
      const url = `/staff/dashboard${stashLoginAs({
        token: s.access_token, refresh: "", user: s.user, school: s.school,
        impersonator: s.impersonator_email ?? "the principal",
      })}`;
      if (tab) tab.location.href = url;
      else window.location.href = url;
      setLoginAs(null);
      notify(`Opened ${staff.first_name}'s portal in a new tab`);
    } catch (e) {
      tab?.close();
      setLoginAs(null);
      notify(e instanceof ApiClientError ? e.message : "Couldn't open that portal. Please try again.");
      // No login behind this record yet: open Login details, where Generate
      // new password creates one. Then Log in as works.
      if (e instanceof ApiClientError && e.status === 404 && /no login yet/i.test(e.message)) setCreds(staff);
    } finally {
      setOpening(false);
    }
  }
  const [menu, setMenu] = useState<{ id: string; active: boolean; x: number; top?: number; bottom?: number } | null>(null);
  const rawById = (id: string) => (data?.items ?? []).find((s) => s.id === id) ?? null;
  const updateMut = useMutation({
    mutationFn: async ({ id, body }: { id: string; body: Record<string, unknown> }) => {
      // A changed email moves the employee's login to it (Principal TEST 2
      // BUG-045), so it can't be one another employee already has. The server
      // checks every login, not only this list.
      const wanted = String(body.email ?? "").trim().toLowerCase();
      const clash = wanted ? (data?.items ?? []).find((s) => s.id !== id && (s.email ?? "").trim().toLowerCase() === wanted) : undefined;
      if (clash) throw new Error(`${wanted} already belongs to ${`${clash.first_name} ${clash.last_name ?? ""}`.trim()}. Use a different email.`);
      const before = String((rawById(id)?.profile as Record<string, unknown> | undefined)?.loginEmail ?? "").toLowerCase();
      const res = await api.updateStaff(id, body);
      // Keep the login's permission role in step with the newly-assigned role/designation
      // so access actually follows the change. No-op if the employee has no login.
      const prof = (body.profile ?? {}) as Record<string, unknown>;
      const email = (body.email as string) || (prof.loginEmail as string) || "";
      const roleLabel = (prof.role as string) || (body.designation as string) || "";
      if (email && roleLabel) {
        try { await api.updateMemberRole({ email, role: mapRole(roleLabel) }); } catch { /* no login yet — ignore */ }
      }
      const after = String((res.profile as Record<string, unknown> | undefined)?.loginEmail ?? "").toLowerCase();
      // A record that had no login email yet (its login made outside Add
      // Employee) gets one when the server moves the login (round 6).
      return { moved: !!after && after !== before ? after : "" };
    },
    onSuccess: (r) => { invalidate(); setEditing(null); notify(r.moved ? `Staff updated — they now sign in with ${r.moved}` : "Staff updated — role synced ✓"); },
    onError: (e) => notify(errMsg(e)),
  });
  const [confirmDelete, setConfirmDelete] = useState<StaffRecord | null>(null);
  const deleteMut = useMutation({
    mutationFn: (id: string) => api.deleteStaff(id),
    onSuccess: () => { invalidate(); setConfirmDelete(null); notify("Employee deleted ✓"); },
    onError: (e) => notify(e instanceof ApiClientError ? e.error.message : "Could not delete the employee. Please try again."),
  });
  const statusMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: string }) => api.updateStaff(id, { status }),
    onSuccess: (_r, v) => { invalidate(); setMenu(null); notify(v.status === "active" ? "Marked active ✓" : "Marked inactive ✓"); },
    onError: (e) => notify(errMsg(e)),
  });
  // The selection marked active or inactive in one go, from the bulk toolbar.
  // Only the employees not already in that state are written, and the bar says
  // how far it has got (BUG-38): a long selection used to sit silent.
  const [bulkProgress, setBulkProgress] = useState<{ done: number; of: number } | null>(null);
  const [confirmInactive, setConfirmInactive] = useState(false);
  const bulkStatusMut = useMutation({
    mutationFn: async (status: "active" | "inactive") => {
      const recs = selection.allMatching ? await fetchAllMatching() : selection.ids.map((id) => seen.current.get(id)).filter((s): s is StaffRecord => !!s);
      const todo = recs.filter((s) => s.status !== status).map((s) => s.id);
      const already = recs.length - todo.length;
      let done = 0;
      const failed: string[] = [];
      setBulkProgress({ done: 0, of: todo.length });
      for (const id of todo) {
        try { await api.updateStaff(id, { status }); done++; }
        catch (e) { failed.push(errMsg(e)); }
        setBulkProgress({ done: done + failed.length, of: todo.length });
      }
      return { status, done, already, failed: failed.length };
    },
    onSuccess: (r) => {
      invalidate(); selection.clear(); setConfirmInactive(false);
      notify(`${r.done} employee${r.done === 1 ? "" : "s"} marked ${r.status}${r.already ? ` · ${r.already} already ${r.status}` : ""}${r.failed ? ` · ${r.failed} could not be changed` : ""}`);
    },
    onError: (e) => { setConfirmInactive(false); notify(errMsg(e)); },
    onSettled: () => setBulkProgress(null),
  });
  const bulkBusy = bulkStatusMut.isPending || bulkMut.isPending || preparing !== null;
  // Esc clears the selection, as in any list with a selection toolbar.
  const clearSelection = useRef(selection.clear);
  clearSelection.current = selection.clear;
  useEffect(() => {
    if (selectedCount === 0) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || bulkBusy) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest("[role=dialog]") || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return;
      clearSelection.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedCount, bulkBusy]);

  const importMut = useMutation({
    mutationFn: async (lines: string[]) => {
      let n = 0;
      for (const line of lines) {
        const [name = "", email = "", role = "Teacher", dept = "", responsibility = "", contact = ""] = line.split(",").map((c) => c.trim());
        if (!name) continue;
        const [first, ...rest] = name.split(/\s+/);
        await api.createStaff({
          employee_no: `IMP-${Date.now()}-${n}`, first_name: first, last_name: rest.join(" ") || null,
          email: email || null, phone: contact || null, designation: role || "Teacher", status: "active",
          profile: { role, department: dept, responsibility, displayStatus: "Active" },
        });
        n++;
      }
      return n;
    },
    onSuccess: (n) => { invalidate(); setModal(null); notify(`${n} staff imported ✓`); },
    onError: (e) => notify(errMsg(e)),
  });

  // Headcounts for the whole school, from the server (the list itself is one
  // page of one filter, so it cannot be counted here). The server counts the
  // same Role this table shows — profile role, designation where there is none
  // — so the tiles and the rows below them can no longer disagree, and the
  // role split counts the ACTIVE staff, as the KPI row says it does.
  const sum = summaryQ.data;
  const stats = [
    { label: "Total Staff", value: sum ? String(sum.total) : "—", sub: "On the roster" },
    { label: "Teachers", value: sum ? String(sum.teaching) : "—", sub: sum && sum.total ? `${Math.round((sum.teaching / sum.total) * 100)}% of total` : "—" },
    { label: "Non-Teaching Staff", value: sum ? String(sum.active - sum.teaching) : "—", sub: "Support & Ops" },
    { label: "Administrators", value: sum ? String(sum.admins) : "—", sub: "Role Admin" },
    { label: "Active", value: sum ? String(sum.active) : "—", sub: "Currently active" },
    { label: "Inactive", value: sum ? String(sum.total - sum.active) : "—", sub: "Kept on record" },
  ];

  // Export everything matching the filters, not just the page on screen; from
  // the selection toolbar, just the ticked employees (every matching one when
  // "all matching" is on).
  async function exportCsv(onlySelected = false) {
    setPreparing("export");
    try {
      const recs = onlySelected && !selection.allMatching
        ? selection.ids.map((id) => seen.current.get(id)).filter((s): s is StaffRecord => !!s)
        : await fetchAllMatching();
      const all = recs.map(toRow);
      downloadCsv(onlySelected ? "staff-selected" : "staff", ["Name", "Email", "Employee ID", "Role", "Department", "Responsibility", "Contact", "Join Date", "Status"],
        all.map((s) => [s.name, s.email, s.empId, s.role, s.dept, s.responsibility, s.contact, s.joined, s.status]));
      notify(`${all.length} staff exported ✓`);
    } catch (e) {
      notify(errMsg(e));
    } finally {
      setPreparing(null);
    }
  }

  return (
    <>
      <PageTitle>{"All Staff"}</PageTitle>
      {/* Print ID Cards acts on the ticked employees, so it lives in the bulk
          toolbar with the other actions on a selection, not up here disabled. */}
      <StatsBar>
        {stats.map((s) => <StatCard key={s.label} label={s.label} value={s.value} hint={s.sub} />)}
      </StatsBar>

      <Card className="mt-6">
        <FilterBar active={activeFilters} onClear={clearFilters}>
          <FilterSearch value={query} onChange={setQuery} placeholder="Name, employee ID, email, designation, department, phone" />
          <FilterSelect label="Department" value={dept} onChange={setDept} options={departmentOptions} loading={facetsQ.isLoading} />
          <FilterSelect label="Designation" value={desig} onChange={setDesig} options={designationOptions} loading={facetsQ.isLoading} />
          <FilterSelect label="Category" value={category} onChange={setCategory} options={categoryOptions} loading={facetsQ.isLoading} />
          <FilterSelect label="Status" value={statusFilter} onChange={setStatusFilter} options={[{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }]} />
          <FilterSelect label="Sort by" value={sort === "name" ? "" : sort} onChange={setSort} allLabel="Name (A–Z)" options={[
            { value: "-name", label: "Name (Z–A)" },
            { value: "-joined", label: "Newest joiners" },
            { value: "joined", label: "Longest serving" },
            { value: "employee_no", label: "Employee ID" },
            { value: "department", label: "Department" },
          ]} />
        </FilterBar>
      </Card>

      <Card className="mt-6">
        {/* Everything that acts on a selection sits in one toolbar that appears
            with the selection (BUG-38). It used to sit above the table, where a
            row ticked lower down the page put it out of sight; it now floats at
            the foot of the screen, wherever the list is scrolled. */}
        <p className="mb-4 text-xs text-slate-400" data-testid="bulk-hint">
          {selectedCount > 0
            ? `${selectedCount} selected. The actions are in the bar at the bottom of the screen; Esc clears the selection.`
            : "Tick employees to print their ID cards, export them, mark them active or inactive, or delete them together."}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-500">{isLoading ? "Loading…" : total === 0 ? "No staff members" : `Showing ${offset + 1}–${Math.min(offset + PER, total)} of ${total} staff members`}</p>
          <div className="flex items-center gap-2">
            <button data-feedback="off" onClick={() => void exportCsv()} disabled={preparing === "export" || total === 0} className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">{preparing === "export" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Export</button>
          </div>
        </div>

        {isError ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <span className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-rose-500"><AlertTriangle className="h-6 w-6" /></span>
            <p className="font-semibold text-ink-800">Couldn’t load staff</p>
            <p className="max-w-sm text-sm text-slate-500">{errMsg(error)}</p>
            <button data-feedback="off" onClick={() => refetch()} className="mt-1 inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">Retry</button>
          </div>
        ) : isLoading ? (
          <div className="flex items-center justify-center gap-3 py-20 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading staff…</div>
        ) : total === 0 && activeFilters === 0 ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center">
            <span className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Users className="h-6 w-6" /></span>
            <h2 className="text-lg font-bold text-ink-900">No staff yet</h2>
            <p className="max-w-sm text-sm text-slate-500">Add your first teacher or staff member to get started.</p>
            <Link href="/staff/add" className="mt-1 inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><UserPlus className="h-4 w-4" /> Add Staff</Link>
          </div>
        ) : (
          <>
          {/* The list fits the page and scrolls inside it under a fixed header (sheet
              round 9, BUG-16): the employee ID sits under the name and the
              department under the role, and long responsibilities wrap. */}
          <div className="mt-4 max-h-[70vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-white">
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="py-3 pl-1 pr-3"><SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every employee on this page" /></th>
                  <th className="py-3 pr-3 text-left font-medium">Staff Member</th><th className="py-3 pr-3 text-left font-medium">Role / Department</th><th className="py-3 pr-3 text-left font-medium" title="Subjects / Responsibility">Responsibility</th><th className="py-3 pr-3 text-left font-medium">Contact</th><th className="py-3 pr-3 text-left font-medium">Status / Joined</th><th className="py-3 pr-3 text-left font-medium" title={hrQ.data ? `Attendance and payroll for ${hrQ.data.month}` : undefined}>This Month</th><th className="py-3 pr-1 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <tr key={s.id} aria-selected={selection.isSelected(s.id)} className={`border-b border-slate-50 last:border-0 ${selection.isSelected(s.id) ? "bg-brand-50/60 hover:bg-brand-50" : "hover:bg-slate-50/60"}`}>
                    <td className="py-3.5 pl-1 pr-3"><SelectCheckbox checked={selection.isSelected(s.id)} onChange={() => selection.toggle(s.id)} label={`Select ${s.name}`} /></td>
                    <td className="min-w-[10rem] whitespace-normal py-3.5 pr-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={s.name} photoUrl={s.photoUrl} className="h-9 w-9 shrink-0" />
                        <div className="min-w-0">
                          <button type="button" onClick={() => { const r = rawById(s.id); if (r) setViewing(r); }} className="text-left font-medium text-ink-800 transition hover:text-brand-600 hover:underline">{s.name}</button>
                          <p className="font-mono text-xs text-slate-500">{s.empId}</p>
                        </div>
                      </div>
                    </td>
                    <td className="min-w-[8.5rem] whitespace-normal py-3.5 pr-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${roleStyles[s.role] ?? roleStyles.Teacher}`}>{s.role}</span>
                      <p className="mt-0.5 text-xs text-slate-500">{s.dept}</p>
                    </td>
                    <td className="min-w-[7rem] whitespace-normal py-3.5 pr-3 text-ink-700">{s.responsibility}</td>
                    <td className="py-3.5 pr-3 text-ink-700">
                      <div className="flex items-center gap-1.5">
                        <span className="tabular-nums">{s.contact}</span>
                        <button
                          type="button"
                          data-feedback="off"
                          data-testid={`copy-contact-${s.id}`}
                          onClick={() => void copyContact(s)}
                          title={`Copy ${[s.email, s.contact].filter((v) => v && v !== "—").join(" · ")}`}
                          aria-label={`Copy contact details for ${s.name}`}
                          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"
                        >
                          {copiedRow === s.id ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    </td>
                    <td className="py-3.5 pr-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[s.status] ?? statusStyles.Inactive}`}>{s.status}</span>
                      <p className="mt-0.5 text-xs text-slate-500">{s.joined}</p>
                    </td>
                    <td className="min-w-[7.5rem] whitespace-normal py-3.5 pr-3"><MonthStatus row={hrByStaff.get(s.id)} loading={hrQ.isLoading} /></td>
                    <td className="py-3.5 pr-1">
                      <div className="flex items-center justify-end gap-1">
                        {/* View profile (also the name) and Login details are in the More menu. */}
                        {canLoginAs && (() => {
                          const r = rawById(s.id);
                          const can = !!r && s.status === "Active";
                          return (
                            <button
                              onClick={() => { if (r && can) setLoginAs(r); }}
                              disabled={!can}
                              title={can ? `Log in as ${s.name}` : "Inactive staff can't be opened"}
                              aria-label={`Log in as ${s.name}`}
                              data-testid="login-as"
                              className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-accent-50 hover:text-accent-600 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-slate-400"
                            ><LogIn className="h-4 w-4" /></button>
                          );
                        })()}
                        <button onClick={() => { void openEdit(s.id); }} title="Edit" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                        <button onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); if (menu?.id === s.id) { setMenu(null); return; } const up = b.bottom + 236 > window.innerHeight; setMenu({ id: s.id, active: s.status === "Active", x: b.right, ...(up ? { bottom: window.innerHeight - b.top + 4 } : { top: b.bottom + 4 }) }); }} title="More actions" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><MoreVertical className="h-4 w-4" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={8} className="py-8 text-center text-sm text-slate-400">No staff match your filters.</td></tr>}
              </tbody>
            </table>
          </div>
          <Pager offset={offset} limit={PER} total={total} onOffset={setOffset} />
          </>
        )}
        {/* Room under the pager for the floating toolbar, so it never covers it. */}
        {selectedCount > 0 && <div className="h-20" aria-hidden="true" />}
      </Card>

      {selectedCount > 0 && (
        <div className="pointer-events-none fixed bottom-4 left-[var(--nav-w,0px)] right-0 z-40 flex justify-center px-4" data-testid="bulk-toolbar">
          <div className="pointer-events-auto w-full max-w-5xl rounded-2xl bg-white shadow-2xl ring-1 ring-brand-100">
            <BulkActionBar selection={selection} total={total} noun="employees">
              {bulkProgress && (
                <span className="inline-flex h-9 items-center gap-1.5 text-sm font-semibold text-brand-700" role="status">
                  <Loader2 className="h-4 w-4 animate-spin" /> Updating {bulkProgress.done} of {bulkProgress.of}…
                </span>
              )}
              <button type="button" data-feedback="off" onClick={() => void openPrint()} disabled={bulkBusy} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-brand-200 bg-white px-3 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 disabled:opacity-50">
                {preparing === "print" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />} Print ID Cards
              </button>
              <button type="button" data-feedback="off" onClick={() => void exportCsv(true)} disabled={bulkBusy} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
                {preparing === "export" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Export selected
              </button>
              {selectedStatus.inactive && (
                <button type="button" onClick={() => bulkStatusMut.mutate("active")} disabled={bulkBusy} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
                  <UserCheck className="h-4 w-4" /> Mark active
                </button>
              )}
              {selectedStatus.active && (
                <button type="button" onClick={() => setConfirmInactive(true)} disabled={bulkBusy} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
                  <UserX className="h-4 w-4" /> Mark inactive
                </button>
              )}
              <BulkDeleteButton onClick={() => setBulkOpen(true)} />
            </BulkActionBar>
          </div>
        </div>
      )}

      {confirmInactive && (
        <ConfirmModal
          title="Mark inactive"
          message={`Mark ${selectedCount} selected employee${selectedCount === 1 ? "" : "s"} inactive? They stay on record and can be marked active again; inactive employees are left out of the payroll run.`}
          confirmLabel={bulkStatusMut.isPending ? "Working…" : "Mark inactive"}
          busy={bulkStatusMut.isPending}
          onClose={() => { if (!bulkStatusMut.isPending) setConfirmInactive(false); }}
          onConfirm={() => bulkStatusMut.mutate("inactive")}
        />
      )}

      {modal === "add" && (
        <AddTeacherForm saving={createMut.isPending} serverError={createMut.error} onClose={() => setModal(null)} onSubmit={(v, draft) => createMut.mutate({ v, draft })} />
      )}
      {viewing && (
        <StaffProfileModal staff={viewing} onClose={() => setViewing(null)} onEdit={() => { void openEdit(viewing.id); setViewing(null); }} onPrint={() => { setPrintOne(viewing); setViewing(null); }} />
      )}
      {loginAs && (
        <ConfirmModal
          title={`Log in as ${loginAs.first_name} ${loginAs.last_name ?? ""}`.trim()}
          message={
            <span className="block space-y-2">
              <span className="block">The teacher portal opens in a new tab, signed in as {loginAs.first_name}. You stay signed in here.</span>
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
      {creds && (
        <CredentialsModal staff={creds} onClose={() => setCreds(null)} onNotify={notify} />
      )}
      {editing && (
        <AddTeacherForm editStaff={editing} saving={updateMut.isPending} serverError={updateMut.error} onClose={() => setEditing(null)} onSubmit={(v) => updateMut.mutate({ id: editing.id, body: toCreatePayload(v) })} />
      )}
      {menu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
          <div className="fixed z-50 w-40 rounded-xl border border-slate-100 bg-white py-1 shadow-xl" style={{ ...(menu.bottom != null ? { bottom: menu.bottom } : { top: menu.top }), left: Math.max(8, menu.x - 160) }}>
            <button onClick={() => { const r = rawById(menu.id); setMenu(null); if (r) setViewing(r); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">View profile</button>
            {isHead && <button onClick={() => { const r = rawById(menu.id); setMenu(null); if (r) setCreds(r); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Login details</button>}
            <button onClick={() => { const id = menu.id; setMenu(null); void openEdit(id); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Edit details</button>
            <button onClick={() => statusMut.mutate({ id: menu.id, status: menu.active ? "inactive" : "active" })} disabled={statusMut.isPending} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">{menu.active ? "Mark inactive" : "Mark active"}</button>
            <button onClick={() => { const r = rawById(menu.id); setMenu(null); if (r) setConfirmDelete(r); }} className="block w-full px-3.5 py-2 text-left text-sm text-red-600 transition hover:bg-red-50">Delete employee</button>
          </div>
        </>
      )}

      {modal === "import" && (
        <FormModal
          title="Import Staff"
          subtitle="One member per line — Name, Email, Role, Department, Responsibility, Contact"
          submitLabel="Import"
          submitIcon={<Upload className="h-4 w-4" />}
          fields={[{ name: "rows", label: "Rows", type: "textarea", required: true, placeholder: "Ravi Kapoor, ravi@yourschool.edu, Teacher, Science, Chemistry (11, 12), 9876500000" }]}
          onClose={() => setModal(null)}
          onSubmit={(v) => importMut.mutate((v.rows ?? "").split("\n").map((l) => l.trim()).filter(Boolean))}
        />
      )}

      {printCards && (
        <PrintIdCardsModal
          template={idTemplate}
          cards={printCards.map(staffCardData)}
          onClose={() => setPrintCards(null)}
          hasTemplate={!!templateQ.data?.value && Object.keys(templateQ.data.value).length > 0}
        />
      )}

      {printOne && (
        <PrintIdCardsModal
          template={idTemplate}
          cards={[staffCardData(printOne)]}
          onClose={() => setPrintOne(null)}
          hasTemplate={!!templateQ.data?.value && Object.keys(templateQ.data.value).length > 0}
        />
      )}

      {confirmDelete && (
        <ConfirmModal
          title="Delete employee"
          message={`Delete ${`${confirmDelete.first_name ?? ""} ${confirmDelete.last_name ?? ""}`.trim()}? This erases the employee, their login and their leave, payslips and loans. Sections, timetable and homework they were on are kept, with the teacher unassigned. This cannot be undone — to keep the record, use “Mark inactive” instead.`}
          confirmLabel={deleteMut.isPending ? "Working…" : "Delete"}
          tone="danger"
          onClose={() => setConfirmDelete(null)}
          onConfirm={() => deleteMut.mutate(confirmDelete.id)}
        />
      )}

      {bulkOpen && (
        <BulkDeleteDialog
          count={selectedCount}
          noun={selectedCount === 1 ? "employee" : "employees"}
          consequence="Each is erased for good: the employee record, their login, and their attendance, leave requests, payslips and loans. Sections, timetable slots and homework they were on are kept, with them unassigned. This cannot be undone; to keep someone's record, mark them inactive instead. Your own record is never deleted."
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

// Read-only teacher/staff profile — opened by the row "View" (eye) button.
