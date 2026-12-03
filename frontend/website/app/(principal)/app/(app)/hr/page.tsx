"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, fmtDayRange, type LeaveRequest, type StaffHrRow, type StaffRecord } from "@skolar/api";
import {
  BarChart3,
  CalendarCheck,
  Check,
  Download,
  IndianRupee,
  Loader2,
  MoreVertical,
  Search,
  SlidersHorizontal,
  Upload,
  UserPlus,
  X,
} from "lucide-react";
import { useRouter } from "@principal/navigation";
import { Avatar, Card, StatCard, StatsBar } from "@principal/components/ui";
import { ConfirmModal, ModalShell, Toast, downloadCsv, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { AddTeacherForm, StaffProfileModal, toCreatePayload } from "../staff/AddTeacherForm";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

// The same rule the server's /staff/summary counts by, so this tile and the
// Employee Search tiles cannot disagree. A principal is an administrator here,
// not a teacher (HR-036).
const TEACHING = /teacher|faculty|hod/i;

const inr = (n: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(n);

const payrollBadge: Record<string, string> = {
  paid: "bg-emerald-100 text-emerald-700",
  pending: "bg-amber-100 text-amber-700",
};

type Row = { id: string; name: string; empId: string; dept: string; role: string; phone: string; email: string };

function toRow(s: StaffRecord): Row {
  const p = (s.profile ?? {}) as Record<string, unknown>;
  return {
    id: s.id,
    name: `${s.first_name} ${s.last_name ?? ""}`.trim(),
    empId: s.employee_no,
    dept: (p.department as string) || "—",
    role: (p.role as string) || s.designation,
    phone: s.phone || "—",
    email: s.email || "—",
  };
}

export default function HrPage() {
  const qc = useQueryClient();
  const router = useRouter();
  const [modal, setModal] = useState<null | "payroll" | "leave">(null);
  const [toast, notify] = useToast();
  const [query, setQuery] = useState("");
  const [dept, setDept] = useState("all");
  const [role, setRole] = useState("all");

  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staff = useMemo(() => staffQ.data?.items ?? [], [staffQ.data]);
  const rows = useMemo(() => staff.map(toRow), [staff]);

  // Per-staff attendance %, leave balance, payroll status & net pay for the current month.
  const hrQ = useQuery({ queryKey: ["hr-summary"], queryFn: () => api.hrSummary() });
  const hr = hrQ.data;
  const hrByStaff = useMemo(() => {
    const m = new Map<string, StaffHrRow>();
    (hr?.rows ?? []).forEach((r) => m.set(r.staff_id, r));
    return m;
  }, [hr]);

  const total = rows.length;
  const teaching = useMemo(() => staff.filter((s) => TEACHING.test((s.profile?.role as string) || s.designation)).length, [staff]);
  const departments = useMemo(() => [...new Set(rows.map((r) => r.dept).filter((d) => d !== "—"))].sort(), [rows]);
  const roles = useMemo(() => [...new Set(rows.map((r) => r.role).filter(Boolean))].sort(), [rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (q && ![r.name, r.email, r.phone, r.empId, r.dept].some((v) => v.toLowerCase().includes(q))) return false;
      if (dept !== "all" && r.dept !== dept) return false;
      if (role !== "all" && r.role !== role) return false;
      return true;
    });
  }, [rows, query, dept, role]);

  const invalidate = () => qc.invalidateQueries({ queryKey: ["staff"] });

  // Row ⋮ actions: view profile / edit details (reuses the staff module's modals).
  const [viewing, setViewing] = useState<StaffRecord | null>(null);
  const [editing, setEditing] = useState<StaffRecord | null>(null);
  const [rowMenu, setRowMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const staffById = (id: string) => staff.find((s) => s.id === id) ?? null;
  const updateStaffMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api.updateStaff(id, body),
    onSuccess: () => { invalidate(); setEditing(null); notify("Staff updated ✓"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Update failed"),
  });

  const refreshHr = () => qc.invalidateQueries({ queryKey: ["hr-summary"] });

  // Pending leave requests — loaded when the Approve Leave modal opens.
  const leaveQ = useQuery({
    queryKey: ["leave", "pending"],
    queryFn: () => api.leaveRequests("pending"),
    enabled: modal === "leave",
  });
  const staffName = useMemo(() => {
    const m = new Map<string, string>();
    staff.forEach((s) => m.set(s.id, `${s.first_name} ${s.last_name ?? ""}`.trim()));
    return m;
  }, [staff]);

  const payrollMut = useMutation({
    mutationFn: () => api.runPayroll(),
    onSuccess: (run) => {
      refreshHr();
      setModal(null);
      notify(`Payroll run for ${run.month} — ${run.staff_count} staff, ${inr(run.total_net)} ✓`);
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Payroll run failed"),
  });

  const decideMut = useMutation({
    mutationFn: ({ id, status }: { id: string; status: "approved" | "rejected" }) => api.decideLeave(id, status),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ["leave", "pending"] });
      refreshHr();
      notify(v.status === "approved" ? "Leave approved ✓" : "Leave rejected");
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn’t update leave"),
  });

  function exportCsv() {
    downloadCsv(
      "employees",
      ["Name", "Employee ID", "Department", "Role", "Phone", "Email"],
      filtered.map((e) => [e.name, e.empId, e.dept, e.role, e.phone, e.email]),
    );
    notify("Employees exported ✓");
  }

  const stats = [
    { label: "Total Employees", value: staffQ.isLoading ? "…" : String(total), sub: "On roll" },
    { label: "Teaching Staff", value: staffQ.isLoading ? "…" : String(teaching), sub: "Teachers" },
    {
      label: "Payroll This Month",
      value: hrQ.isLoading ? "…" : hr?.payroll_total != null ? inr(hr.payroll_total) : "—",
      sub: hr?.payroll_total != null ? `${hr.month} · ${hr.payroll_status ?? "run"}` : "Not run yet",
    },
    {
      label: "Pending Leave Requests",
      value: hrQ.isLoading ? "…" : String(hr?.pending_leave ?? 0),
      sub: hr?.pending_leave ? "Awaiting approval" : "All clear",
    },
  ];

  return (
    <>
      {/* Named as the menu names it (sheet round 9, BUG-08): "HR" under Employee. */}
      <PageTitle>{"HR Overview"}</PageTitle>
      {/* KPI cards, with the page's actions beside them */}
      <StatsBar
        actions={
          <>
            {/* Add Employee opens the Add Employee form itself - department, designation,
                a 10-digit phone, a checked email and the required marks - not a
                five-box pop-up that took any text (sheet round 9, BUG-04 to 07, BUG-17).
                Run Payroll is on the Payroll Summary card, so it is not repeated here (BUG-14). */}
            <button data-feedback="off" onClick={() => router.push("/staff/add")} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">
              <UserPlus className="h-4 w-4" /> Add Staff
            </button>
            {/* Upload Employee lives here now, not as its own menu item (BUG-18). */}
            <button data-feedback="off" onClick={() => router.push("/staff/upload")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
              <Download className="h-4 w-4" /> Upload Employees
            </button>
            <button data-feedback="off" onClick={exportCsv} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
              <Upload className="h-4 w-4" /> Export
            </button>
            {/* The staff attendance report: every employee over a date range (HR-142). */}
            <button data-feedback="off" onClick={() => router.push("/attendance/employee-view-all")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
              <BarChart3 className="h-4 w-4" /> Attendance Report
            </button>
          </>
        }
      >
        {stats.map((s) => (
          <StatCard key={s.label} label={s.label} value={s.value} hint={s.sub} />
        ))}
      </StatsBar>

      {/* Main + sidebar */}
      {/* The staff table takes the page's full width (BUG-15: beside a 320px
          column most of it was hidden behind a sideways scroll); the payroll and
          leave cards sit under it, side by side. */}
      <div className="mt-6 space-y-6">
        {/* Left: filters + table */}
        <div className="min-w-0 space-y-6">
          <Card className="flex flex-wrap items-end gap-3">
            <div className="min-w-[200px] flex-1">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search staff by name, phone, email, employee ID..." className={`${inp} pl-10`} />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Department</label>
              <select value={dept} onChange={(e) => setDept(e.target.value)} className={`${inp} w-40`}>
                <option value="all">All Departments</option>
                {departments.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Role</label>
              <select value={role} onChange={(e) => setRole(e.target.value)} className={`${inp} w-32`}>
                <option value="all">All Roles</option>
                {roles.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>
            <button type="button" onClick={() => { setQuery(""); setDept("all"); setRole("all"); notify("Filters cleared"); }} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
              <SlidersHorizontal className="h-4 w-4 text-brand-600" /> Clear Filters
            </button>
          </Card>

          <Card>
            {/* Seven columns that fit the card - the employee ID under the name, the
                department under the role, net pay under the payroll status - and
                the list scrolls inside the card under a fixed header, rather than
                ten columns behind a sideways scroll and a page as long as the
                staff list (sheet round 9, BUG-15). */}
            <div className="max-h-[70vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-white">
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="py-3 pr-3 text-left font-medium">Staff Name</th>
                    <th className="py-3 pr-3 text-left font-medium">Role / Department</th>
                    <th className="py-3 pr-3 text-left font-medium">Contact</th>
                    <th className="py-3 pr-3 text-left font-medium">Attendance</th>
                    <th className="py-3 pr-3 text-left font-medium">Leave Balance</th>
                    <th className="py-3 pr-3 text-left font-medium">Payroll</th>
                    <th className="py-3 pr-1 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {staffQ.isLoading ? (
                    <tr><td colSpan={7} className="py-10 text-center text-sm text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
                  ) : filtered.length === 0 ? (
                    <tr><td colSpan={7} className="py-10 text-center text-sm text-slate-400">No staff found.</td></tr>
                  ) : filtered.map((e) => {
                    const h = hrByStaff.get(e.id);
                    return (
                    <tr key={e.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="min-w-[11rem] whitespace-normal py-3.5 pr-3">
                        <div className="flex items-center gap-3">
                          <Avatar name={e.name} seed={e.email} className="h-9 w-9 shrink-0" />
                          <div className="min-w-0">
                            <p className="font-medium text-ink-800">{e.name}</p>
                            <p className="font-mono text-xs text-slate-500">{e.empId}</p>
                          </div>
                        </div>
                      </td>
                      <td className="min-w-[10rem] whitespace-normal py-3.5 pr-3">
                        <p className="text-ink-700">{e.role}</p>
                        <p className="text-xs text-slate-400">{e.dept}</p>
                      </td>
                      <td className="max-w-[13rem] py-3.5 pr-3">
                        <p className="tabular-nums text-slate-700">{e.phone}</p>
                        <p className="truncate text-xs text-slate-400" title={e.email}>{e.email}</p>
                      </td>
                      {/* Attendance — % present this month */}
                      <td className="py-3.5 pr-3">
                        {h && h.attendance_pct != null ? (
                          <div>
                            <p className="font-medium tabular-nums text-slate-700">{h.attendance_pct}%</p>
                            <p className="text-xs text-slate-400">{h.attendance_present}/{h.attendance_total} days</p>
                          </div>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      {/* Leave balance — remaining / annual allotment */}
                      <td className="py-3.5 pr-3">
                        {h ? (
                          <span className="tabular-nums text-slate-700">
                            {h.leave_balance}
                            <span className="text-xs text-slate-400"> / {h.leave_allotment} days</span>
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      {/* Payroll status, and the net pay under it */}
                      <td className="py-3.5 pr-3">
                        {h?.payroll_status ? (
                          <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${payrollBadge[h.payroll_status] ?? "bg-slate-100 text-slate-500"}`}>
                            {h.payroll_status}
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                        {h?.net_pay != null && <p className="mt-0.5 text-xs tabular-nums text-slate-600">{inr(h.net_pay)}</p>}
                      </td>
                      <td className="py-3.5 pr-1 text-right">
                        <button onClick={(ev) => { const b = ev.currentTarget.getBoundingClientRect(); setRowMenu(rowMenu?.id === e.id ? null : { id: e.id, x: b.right, y: b.bottom }); }} title="More actions" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><MoreVertical className="h-4 w-4" /></button>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <p className="text-sm text-slate-500">Showing {filtered.length} of {total} employees</p>
              <p className="text-xs text-slate-400">
                {hr ? `Attendance & payroll for ${hr.month}. Mark staff attendance and run payroll to update.` : "Loading HR summary…"}
              </p>
            </div>
          </Card>
        </div>

        {/* Payroll and leave */}
        <div className="grid gap-6 md:grid-cols-2">
          {/* No Quick Actions card: Attendance Report moved to the top; Add Employee,
              Approve Leave (Review leave requests) and Generate Payslips (Run
              Payroll) repeated buttons already on the page. */}
          <Card>
            <h2 className="font-semibold text-ink-900">Payroll Summary</h2>
            {hr?.payroll_total != null ? (
              <div className="mt-4 space-y-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-sm text-slate-500">Net for {hr.month}</span>
                  <span className="text-lg font-bold text-ink-900">{inr(hr.payroll_total)}</span>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-slate-500">Status</span>
                  <span className="font-medium capitalize text-slate-700">{hr.payroll_status}</span>
                </div>
                <button onClick={() => setModal("payroll")} className="mt-2 w-full rounded-xl border border-brand-200 bg-white py-2 text-sm font-semibold text-brand-700 transition hover:bg-brand-50">
                  Re-run payroll
                </button>
              </div>
            ) : (
              <div className="grid place-items-center gap-3 py-8 text-center text-sm text-slate-400">
                No payroll has been run for this month yet.
                <button onClick={() => setModal("payroll")} className="rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 py-2 text-sm font-semibold text-white transition hover:brightness-95">
                  Run Payroll
                </button>
              </div>
            )}
          </Card>

          <Card>
            <h2 className="font-semibold text-ink-900">Leave Overview</h2>
            <div className="mt-4 space-y-3">
              <div className="flex items-baseline justify-between">
                <span className="text-sm text-slate-500">Pending requests</span>
                <span className="text-lg font-bold text-ink-900">{hr?.pending_leave ?? 0}</span>
              </div>
              <button onClick={() => setModal("leave")} className="w-full rounded-xl border border-slate-200 bg-white py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
                Review leave requests
              </button>
            </div>
          </Card>

          <div className="rounded-2xl border border-blue-100 bg-blue-50 p-4 text-sm md:col-span-2">
            <p className="text-ink-700">Keep employee profiles and departments updated so records stay accurate.</p>
          </div>
        </div>
      </div>

      {modal === "payroll" && (
        <ConfirmModal
          title="Run Payroll"
          message={
            <div className="space-y-2">
              <p>Generate payslips for all active staff for <span className="font-semibold">{hr?.month ?? "this month"}</span>.</p>
              <p className="text-xs text-slate-500">
                Net pay is computed from each staff member&apos;s basic salary
                (+{Math.round(0.4 * 100)}% allowances − {Math.round(0.12 * 100)}% deductions).
                Re-running replaces this month&apos;s payslips.
              </p>
            </div>
          }
          confirmLabel={payrollMut.isPending ? "Running…" : "Run Payroll"}
          confirmIcon={<IndianRupee className="h-4 w-4" />}
          onClose={() => setModal(null)}
          onConfirm={() => { if (!payrollMut.isPending) payrollMut.mutate(); }}
        />
      )}

      {modal === "leave" && (
        <LeaveReviewModal
          loading={leaveQ.isLoading}
          requests={leaveQ.data ?? []}
          staffName={staffName}
          deciding={decideMut.isPending}
          onDecide={(id, status) => decideMut.mutate({ id, status })}
          onClose={() => setModal(null)}
        />
      )}

      {rowMenu && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setRowMenu(null)} />
          <div className="fixed z-50 w-40 rounded-xl border border-slate-100 bg-white py-1 shadow-xl" style={{ top: rowMenu.y + 4, left: Math.max(8, rowMenu.x - 160) }}>
            <button onClick={() => { const s = staffById(rowMenu.id); setRowMenu(null); if (s) setViewing(s); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">View profile</button>
            <button onClick={() => { const s = staffById(rowMenu.id); setRowMenu(null); if (s) setEditing(s); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Edit details</button>
          </div>
        </>
      )}
      {viewing && (
        <StaffProfileModal staff={viewing} onClose={() => setViewing(null)} onEdit={() => { setEditing(viewing); setViewing(null); }} />
      )}
      {editing && (
        <AddTeacherForm editStaff={editing} saving={updateStaffMut.isPending} serverError={updateStaffMut.error} onClose={() => setEditing(null)} onSubmit={(v) => updateStaffMut.mutate({ id: editing.id, body: toCreatePayload(v) })} />
      )}

      <Toast message={toast} />
    </>
  );
}

/* ---------------- Leave review modal ---------------- */

function LeaveReviewModal({
  loading,
  requests,
  staffName,
  deciding,
  onDecide,
  onClose,
}: {
  loading: boolean;
  requests: LeaveRequest[];
  staffName: Map<string, string>;
  deciding: boolean;
  onDecide: (id: string, status: "approved" | "rejected") => void;
  onClose: () => void;
}) {
  return (
    <ModalShell title="Pending Leave Requests" subtitle="Approve or reject staff leave applications" onClose={onClose}>
      <div className="px-6 py-5">
        {loading ? (
          <div className="flex items-center justify-center gap-3 py-12 text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading…
          </div>
        ) : requests.length === 0 ? (
          <div className="grid place-items-center gap-2 py-12 text-center text-sm text-slate-400">
            <CalendarCheck className="h-8 w-8 text-slate-300" />
            No pending leave requests.
          </div>
        ) : (
          <ul className="space-y-3">
            {requests.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 p-4">
                <div className="min-w-0">
                  <p className="font-medium text-ink-800">{staffName.get(r.staff_id) ?? "Staff member"}</p>
                  <p className="text-xs text-slate-500">
                    <span className="capitalize">{r.leave_type}</span> · {fmtDayRange(r.from_date, r.to_date)} · {r.days} day{r.days === 1 ? "" : "s"}
                  </p>
                  {r.reason && <p className="mt-1 text-xs text-slate-400">{r.reason}</p>}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    disabled={deciding}
                    onClick={() => onDecide(r.id, "rejected")}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    <X className="h-4 w-4" /> Reject
                  </button>
                  <button
                    disabled={deciding}
                    onClick={() => onDecide(r.id, "approved")}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-emerald-600 px-3 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50"
                  >
                    <Check className="h-4 w-4" /> Approve
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </ModalShell>
  );
}
