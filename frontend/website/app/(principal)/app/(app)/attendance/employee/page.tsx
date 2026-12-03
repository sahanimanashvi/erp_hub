"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckCheck, ChevronDown, Loader2, Save } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type StaffRecord } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { LATE_EARLY_MODULE, lateInEntry, lateOutcome, thresholdsFor, type RuleRec } from "@principal/lib/attendance-rules";

type Status = "present" | "absent" | "late";
const OPTIONS: { key: Status; label: string; on: string; off: string }[] = [
  { key: "present", label: "Present", on: "bg-emerald-500 text-white ring-emerald-500", off: "text-ink-700 ring-slate-200 hover:bg-emerald-50" },
  { key: "late", label: "Late", on: "bg-amber-500 text-white ring-amber-500", off: "text-ink-700 ring-slate-200 hover:bg-amber-50" },
  { key: "absent", label: "Absent", on: "bg-rose-500 text-white ring-rose-500", off: "text-ink-700 ring-slate-200 hover:bg-rose-50" },
];

const inp =
  "rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const fullName = (s: StaffRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();
const dept = (s: StaffRecord) => (s.profile?.department as string) || "—";
const fmtDate = (d: string) => (d ? new Date(d + "T00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");

export default function EmployeeAttendancePage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();
  const [employee, setEmployee] = useState(""); // "" = All Employee
  // Local calendar date (en-CA formats as YYYY-MM-DD). Attendance is a record of
  // what happened, so the picker stops at today and a later date cannot be saved.
  const today = new Date().toLocaleDateString("en-CA");
  const [date, setDate] = useState(today);
  const [statuses, setStatuses] = useState<Record<string, Status>>({});
  const futureDate = !!date && date > today;

  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const staff = useMemo(() => staffQ.data?.items ?? [], [staffQ.data]);
  const existingQ = useQuery({ queryKey: ["attendance", "staff", date], queryFn: () => api.attendanceOn(date, "staff"), enabled: !!date });

  const rows = useMemo(() => (employee ? staff.filter((s) => s.id === employee) : staff), [staff, employee]);

  // Pre-fill each row's toggle from what's already marked for this date.
  useEffect(() => {
    const map: Record<string, Status> = {};
    (existingQ.data ?? []).forEach((r) => { map[r.person_id] = r.status; });
    setStatuses(map);
  }, [existingQ.data]);

  const stat = (id: string): Status => statuses[id] ?? "present";
  const setStat = (id: string, s: Status) => setStatuses((p) => ({ ...p, [id]: s }));
  const markAll = (s: Status) => setStatuses((p) => ({ ...p, ...Object.fromEntries(rows.map((r) => [r.id, s])) }));

  const counts = useMemo(() => {
    const c = { present: 0, late: 0, absent: 0 };
    rows.forEach((r) => { c[stat(r.id)] += 1; });
    return c;
  }, [rows, statuses]);

  // Late is one record, whichever screen marks it (Principal BUG-78): the Late
  // button asks the arrival time and reason, the Attendance Rule decides the
  // mark, and Save writes the same late-in entry Late / Early Management writes.
  const settingsQ = useQuery({ queryKey: ["records", "attendance-settings"], queryFn: () => api.moduleRecords("attendance-settings") });
  const thresholds = useMemo(() => thresholdsFor(settingsQ.data as RuleRec[] | undefined, "employees"), [settingsQ.data]);
  const [lateFor, setLateFor] = useState<StaffRecord | null>(null);
  const [lateTime, setLateTime] = useState("");
  const [lateReason, setLateReason] = useState("");
  const [pendingLate, setPendingLate] = useState<Record<string, { time: string; reason: string; mark: string }>>({});
  useEffect(() => { setPendingLate({}); }, [date]);
  const lateNote = lateTime ? lateOutcome(lateTime, thresholds) : null;
  function confirmLate() {
    if (!lateFor || !lateTime || !lateNote) return;
    setStat(lateFor.id, lateNote.mark);
    setPendingLate((p) => ({ ...p, [lateFor.id]: { time: lateTime, reason: lateReason, mark: lateNote.mark } }));
    setLateFor(null);
  }
  function pick(s: StaffRecord, k: Status) {
    if (k === "late") { setLateFor(s); setLateTime(pendingLate[s.id]?.time ?? ""); setLateReason(pendingLate[s.id]?.reason ?? ""); return; }
    setPendingLate((p) => { const n = { ...p }; delete n[s.id]; return n; });
    setStat(s.id, k);
  }

  const saveMut = useMutation({
    mutationFn: async () => {
      await api.markAttendanceBulk(rows.map((r) => ({ person_type: "staff" as const, person_id: r.id, date, status: stat(r.id) })));
      for (const [id, e] of Object.entries(pendingLate)) {
        const s = staff.find((x) => x.id === id);
        if (!s) continue;
        await api.createModuleRecord(LATE_EARLY_MODULE, lateInEntry({
          person: fullName(s), person_id: id, employee_no: s.employee_no ?? "", date, time: e.time, reason: e.reason, mark: e.mark, threshold: thresholds.late,
        }));
      }
    },
    onSuccess: () => {
      notify(`Attendance updated for ${rows.length} employee${rows.length === 1 ? "" : "s"} ✓`);
      setPendingLate({});
      qc.invalidateQueries({ queryKey: ["attendance", "staff", date] });
      qc.invalidateQueries({ queryKey: ["records", LATE_EARLY_MODULE] });
    },
    onError: (e) => notify(e instanceof Error && e.message ? e.message : "Couldn't update — please try again."),
  });
  function save() {
    if (futureDate) return notify("Attendance can't be marked for a future date.");
    saveMut.mutate();
  }

  const loading = staffQ.isLoading || existingQ.isFetching;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Staff Attendance"}</PageTitle>

      {/* Filters */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Add Employee Attendance</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-500">Employee</label>
            <div className="relative">
              <select value={employee} onChange={(e) => setEmployee(e.target.value)} className={`${inp} w-full appearance-none pr-9`}>
                <option value="">All Employees</option>
                {staff.map((s) => <option key={s.id} value={s.id}>{fullName(s)}{s.employee_no ? ` (${s.employee_no})` : ""}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-500">Date</label>
            <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} aria-invalid={futureDate} className={`${inp} ${futureDate ? "border-rose-400 focus:border-rose-500 focus:ring-rose-100" : ""}`} />
            {futureDate && <p role="alert" className="text-xs font-medium text-rose-600">Attendance can&apos;t be marked for a future date — pick today or earlier.</p>}
          </div>
          <div className="flex items-end">
            <button type="button" onClick={() => markAll("present")} disabled={!rows.length} className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50">
              <CheckCheck className="h-4 w-4" /> Mark all present
            </button>
          </div>
        </div>
      </section>

      {/* Status table */}
      <section className="rounded-2xl border border-slate-100 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4 sm:p-5">
          <div>
            <h2 className="text-base font-bold text-ink-900">Employee Attendance Status for {fmtDate(date)}</h2>
            <div className="mt-1 flex items-center gap-2 text-xs">
              {/* A late employee came to work: they count as present, and the late
                  figure says how many of those were late (Principal BUG-73). */}
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">Present {counts.present + counts.late}</span>
              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-medium text-amber-700">of whom late {counts.late}</span>
              <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-medium text-rose-700">Absent {counts.absent}</span>
            </div>
          </div>
          <button type="button" onClick={save} disabled={saveMut.isPending || !rows.length || futureDate} title={futureDate ? "Attendance can't be marked for a future date" : undefined} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Update Attendance
          </button>
        </div>
        {loading ? (
          <p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading employees…</p>
        ) : rows.length === 0 ? (
          <p className="py-14 text-center text-sm text-slate-500">No employees found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3">Employee Name</th>
                  <th className="px-4 py-3">Designation</th>
                  <th className="px-4 py-3">Department</th>
                  <th className="px-4 py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {rows.map((s) => (
                  <tr key={s.id}>
                    <td className="px-4 py-3">
                      <p className="font-medium text-ink-800">{fullName(s)}</p>
                      {s.employee_no && <p className="text-xs text-slate-400">{s.employee_no}</p>}
                    </td>
                    <td className="px-4 py-3 text-ink-700">{s.designation || "—"}</td>
                    <td className="px-4 py-3 text-ink-700">{dept(s)}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1.5">
                        {OPTIONS.map((o) => {
                          const active = stat(s.id) === o.key;
                          return (
                            <button key={o.key} type="button" onClick={() => pick(s, o.key)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ring-1 transition ${active ? o.on : o.off}`}>{o.label}{o.key === "late" && pendingLate[s.id] ? ` ${pendingLate[s.id]!.time}` : ""}</button>
                          );
                        })}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {lateFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label={`Late arrival for ${fullName(lateFor)}`} onClick={() => setLateFor(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-ink-900">Late arrival · {fullName(lateFor)}</h3>
            <p className="mt-0.5 text-xs text-slate-500">Logged on Late Arrivals & Early Leaves too, under the late rule ({thresholds.late}).</p>
            <label className="mt-4 block text-xs font-semibold text-slate-500">Arrived at <span className="text-rose-500">*</span>
              <input type="time" value={lateTime} onChange={(e) => setLateTime(e.target.value)} className={`${inp} mt-1 w-full`} autoFocus />
            </label>
            <label className="mt-3 block text-xs font-semibold text-slate-500">Reason
              <input value={lateReason} onChange={(e) => setLateReason(e.target.value)} placeholder="e.g. traffic, medical" maxLength={200} className={`${inp} mt-1 w-full`} />
            </label>
            {lateNote && <p className={`mt-3 rounded-xl px-3 py-2 text-xs ${lateNote.mark === "late" ? "bg-amber-50 text-amber-800" : lateNote.mark === "absent" ? "bg-rose-50 text-rose-800" : "bg-slate-50 text-ink-700"}`}>{lateNote.note}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setLateFor(null)} className="h-10 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="button" onClick={confirmLate} disabled={!lateTime} className="h-10 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white disabled:opacity-50">Set</button>
            </div>
          </div>
        </div>
      )}
      <Toast message={toast} />
    </div>
  );
}
