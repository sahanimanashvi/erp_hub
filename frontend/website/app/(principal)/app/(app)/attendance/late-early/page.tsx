"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type StaffRecord } from "@skolar/api";
import { ChevronDown, Clock, Loader2, Save } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { SearchSelect } from "@principal/components/SearchSelect";
import { FilterBar, FilterSelect } from "@skolar/ui";
import { Card, PageHeader } from "@principal/components/ui";
import { useDeptDesignation } from "@principal/lib/people-filters";
import { LATE_EARLY_MODULE, lateOutcome, thresholdsFor } from "@principal/lib/attendance-rules";

// The same store Employee Attendance's Late button writes to.
const MODULE = LATE_EARLY_MODULE;
const SETTINGS_MODULE = "attendance-settings";
const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const TYPES = ["Late In", "Early Out"] as const;
type Kind = (typeof TYPES)[number];
type Rec = { id: string; module: string; data: Record<string, unknown>; created_at: string | null };
const str = (v: unknown) => (v == null ? "" : String(v));
const BADGE: Record<string, string> = { present: "bg-emerald-50 text-emerald-700", late: "bg-amber-50 text-amber-700", absent: "bg-rose-50 text-rose-700" };
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "—");
const fullName = (s: StaffRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

// The employees' late and early-out rules (Attendance > Attendance Rules), with
// their time and action, are read by lib/attendance-rules.

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}

/**
 * Late arrivals and early departures for employees. Each entry is logged with
 * its time, and a late arrival past the school's late threshold (Attendance →
 * Settings) also marks that day's attendance as Late, so it shows on the
 * employee's record rather than living only in this list.
 */
export default function LateEarlyPage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();
  const today = new Date().toLocaleDateString("en-CA");

  const [personId, setPersonId] = useState("");
  const [date, setDate] = useState(today);
  const [kind, setKind] = useState<Kind | "">("");
  const [time, setTime] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const settingsQ = useQuery({ queryKey: ["records", SETTINGS_MODULE], queryFn: () => api.moduleRecords(SETTINGS_MODULE) });
  const logQ = useQuery({ queryKey: ["records", MODULE], queryFn: () => api.moduleRecords(MODULE) });
  const existingQ = useQuery({ queryKey: ["attendance", "staff", date], queryFn: () => api.attendanceOn(date, "staff"), enabled: !!date });

  const staff = useMemo(() => ((staffQ.data?.items ?? []) as StaffRecord[]).slice().sort((a, b) => fullName(a).localeCompare(fullName(b))), [staffQ.data]);
  const people = useMemo(() => staff.map((s) => ({ value: s.id, label: fullName(s) + (s.employee_no ? ` (${s.employee_no})` : "") })), [staff]);
  const person = staff.find((s) => s.id === personId);
  const thresholds = useMemo(() => thresholdsFor(settingsQ.data as Rec[] | undefined, "employees"), [settingsQ.data]);
  const current = useMemo(() => (existingQ.data ?? []).find((r) => r.person_id === personId)?.status ?? "", [existingQ.data, personId]);

  // What saving will do to the day's mark — shown before the click, not after.
  const outcome = useMemo(() => {
    if (!kind || !time) return null;
    // The rule's action: Mark Late, or Block attendance (the day counts as Absent).
    if (kind === "Late In") return lateOutcome(time, thresholds);
    return { mark: (current || "present") as "present" | "late" | "absent", note: time < thresholds.early ? `Leaving at ${time}, before ${thresholds.early}, is logged as an early departure.` : `${time} is not before the early-out threshold ${thresholds.early}; logged for the record.` };
  }, [kind, time, thresholds, current]);

  const saveMut = useMutation({
    mutationFn: async () => {
      const mark = outcome?.mark ?? "present";
      // The day's attendance record carries the outcome…
      await api.markAttendanceBulk([{ person_type: "staff", person_id: personId, date, status: mark }]);
      // …and the entry itself, with its time, is logged.
      return api.createModuleRecord(MODULE, {
        person: person ? fullName(person) : personId, person_id: personId, employee_no: person?.employee_no ?? "",
        date, type: kind, time, reason: reason.trim(), marked: cap(mark),
        threshold: kind === "Late In" ? thresholds.late : thresholds.early,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["records", MODULE] });
      qc.invalidateQueries({ queryKey: ["attendance"] });
      qc.invalidateQueries({ queryKey: ["attendance-range"] });
      notify(`${kind} recorded for ${person ? fullName(person) : "employee"} at ${time} ✓`);
      setKind(""); setTime(""); setReason("");
    },
    onError: (e) => notify(e instanceof Error && e.message ? e.message : "Couldn't save the entry"),
  });

  function submit() {
    const errs: Record<string, string> = {};
    if (!personId) errs.person = "Pick an employee.";
    if (!date) errs.date = "Pick the date."; else if (date > today) errs.date = "Can't record for a future date.";
    if (!kind) errs.kind = "Choose Late In or Early Out.";
    if (!time) errs.time = "Enter the time.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    saveMut.mutate();
  }

  // Department -> Designation on the entries, by the employee each is for.
  const roles = useDeptDesignation();
  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s] as const)), [staff]);
  const allEntries = (logQ.data as Rec[] | undefined) ?? [];
  const log = allEntries.filter((r) => !roles.active || roles.passes(staffById.get(str(r.data.person_id)))).sort((a, b) => `${str(b.data.date)}${str(b.data.time)}`.localeCompare(`${str(a.data.date)}${str(a.data.time)}`));

  return (
    <div className="w-full space-y-6">
      <PageHeader title="Late Arrivals & Early Leaves" />

      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">Add Entry</h2>
          <p className="text-xs text-slate-500" data-testid="thresholds">
            Late after <b className="text-ink-800">{thresholds.late}</b> ({thresholds.lateAction === "Block attendance" ? "attendance blocked" : "marked Late"}) · Early out before <b className="text-ink-800">{thresholds.early}</b>
            <span className="text-slate-400"> — from Attendance Rules{thresholds.lateRule ? "" : " (default; add a rule to change it)"}</span>
          </p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="lg:col-span-2">
            <Lbl req>Employee</Lbl>
            <SearchSelect value={personId} onChange={setPersonId} options={people} placeholder={staffQ.isLoading ? "Loading…" : "Select employee…"} emptyText="No employee matches" />
            {errors.person && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">{errors.person}</p>}
          </div>
          <div>
            <Lbl req>Date</Lbl>
            <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={inp} />
            {errors.date && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">{errors.date}</p>}
          </div>
          <div>
            <Lbl req>Type</Lbl>
            <div className="relative">
              <select value={kind} onChange={(e) => setKind(e.target.value as Kind)} className={`${inp} appearance-none pr-9 ${kind ? "" : "text-slate-400"}`}>
                <option value="">Select…</option>
                {TYPES.map((t) => <option key={t} value={t} className="text-ink-800">{t}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            </div>
            {errors.kind && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">{errors.kind}</p>}
          </div>
          <div>
            <Lbl req>Time</Lbl>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={inp} />
            {errors.time && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">{errors.time}</p>}
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <Lbl>Reason</Lbl>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. traffic, medical" className={inp} />
          </div>
          <div className="sm:col-span-2 lg:col-span-2">
            <Lbl>Currently marked</Lbl>
            <div className="flex h-11 items-center gap-2">
              {personId ? <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[current] ?? "bg-slate-100 text-slate-500"}`}>{current ? cap(current) : "Not marked"}</span> : <span className="text-sm text-slate-400">Pick an employee</span>}
            </div>
          </div>
        </div>
        {outcome && <p data-testid="outcome" className={`mt-3 rounded-xl px-3.5 py-2.5 text-sm ${outcome.mark === "late" ? "bg-amber-50 text-amber-800" : outcome.mark === "absent" ? "bg-rose-50 text-rose-800" : "bg-slate-50 text-ink-700"}`}>{outcome.note}</p>}
        <div className="mt-4 flex justify-end border-t border-slate-100 pt-4">
          <button onClick={submit} disabled={saveMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save Entry
          </button>
        </div>
      </Card>

      <Card className="p-0">
        <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3">
          <Clock className="h-4 w-4 text-brand-600" />
          <h2 className="font-semibold text-ink-900">Entries</h2>
          <span className="ml-auto text-xs text-slate-400">{log.length} entr{log.length === 1 ? "y" : "ies"}</span>
        </div>
        {allEntries.length > 0 && (
          <FilterBar active={roles.active} onClear={roles.reset} className="border-b border-slate-100 px-5 py-3">
            <FilterSelect label="Department" value={roles.dept} onChange={roles.setDept} options={roles.deptOptions} loading={roles.loading} />
            <FilterSelect label="Designation" value={roles.desig} onChange={roles.setDesig} options={roles.desigOptions} loading={roles.loading} />
          </FilterBar>
        )}
        {logQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : log.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-400">{allEntries.length ? "No entries match these filters." : "No late / early entries yet."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-5 py-3">Employee</th><th className="px-5 py-3">Date</th><th className="px-5 py-3">Type</th><th className="px-5 py-3">Time</th><th className="px-5 py-3">Reason</th><th className="px-5 py-3">Day marked</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {log.map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3 font-semibold text-ink-800">{str(r.data.person) || "—"}{str(r.data.employee_no) && <span className="ml-1 text-xs font-normal text-slate-400">{str(r.data.employee_no)}</span>}</td>
                    <td className="px-5 py-3 text-ink-700">{str(r.data.date) || "—"}</td>
                    <td className="px-5 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${str(r.data.type) === "Late In" ? "bg-amber-50 text-amber-700" : "bg-sky-50 text-sky-700"}`}>{str(r.data.type) || "—"}</span></td>
                    <td className="px-5 py-3 tabular-nums text-ink-700">{str(r.data.time) || "—"}</td>
                    <td className="px-5 py-3 text-ink-700">{str(r.data.reason) || "—"}</td>
                    <td className="px-5 py-3">{str(r.data.marked) ? <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[str(r.data.marked).toLowerCase()] ?? "bg-slate-100 text-slate-500"}`}>{str(r.data.marked)}</span> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Toast message={toast} />
    </div>
  );
}
