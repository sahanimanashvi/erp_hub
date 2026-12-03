"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type StaffRecord, type StudentRecord } from "@skolar/api";
import { ChevronDown, Loader2, RefreshCcw, Save } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { SearchSelect } from "@principal/components/SearchSelect";
import { Card, PageHeader } from "@principal/components/ui";

const MODULE = "attendance-correction";
const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
type Status = "present" | "absent" | "late";
type PersonType = "student" | "staff";
const STATUSES: { value: Status; label: string }[] = [
  { value: "present", label: "Present" },
  { value: "late", label: "Late" },
  { value: "absent", label: "Absent" },
];
const BADGE: Record<string, string> = {
  present: "bg-emerald-50 text-emerald-700", late: "bg-amber-50 text-amber-700", absent: "bg-rose-50 text-rose-700",
};
const cap = (s: string) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "Not marked");
type Rec = { id: string; module: string; data: Record<string, unknown>; created_at: string | null };
const str = (v: unknown) => (v == null ? "" : String(v));

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}

/**
 * Correct a wrongly marked attendance record. The corrected value REPLACES the
 * mark (same upsert the registers use) and the correction itself — who, which
 * day, what it said, what it says now, and why — is logged to the
 * attendance-correction record store so the change stays traceable.
 */
export default function AttendanceCorrectionPage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();
  const today = new Date().toLocaleDateString("en-CA");

  const [personType, setPersonType] = useState<PersonType>("student");
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [personId, setPersonId] = useState("");
  const [date, setDate] = useState(today);
  const [to, setTo] = useState<Status | "">("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff(), enabled: personType === "staff" });
  const studentsQ = useQuery({
    queryKey: ["students-in-sections", [sectionId]],
    queryFn: () => api.studentsInSections([sectionId]),
    enabled: personType === "student" && !!sectionId,
  });
  const existingQ = useQuery({
    queryKey: ["attendance", personType, date],
    queryFn: () => api.attendanceOn(date, personType),
    enabled: !!date,
  });
  const logQ = useQuery({ queryKey: ["records", MODULE], queryFn: () => api.moduleRecords(MODULE) });

  const classes = classesQ.data?.items ?? [];
  const sections = useMemo(() => (sectionsQ.data?.items ?? []).filter((s) => s.class_id === classId), [sectionsQ.data, classId]);
  const students = useMemo(() => ((studentsQ.data ?? []) as StudentRecord[]).slice().sort((a, b) => `${a.first_name} ${a.last_name ?? ""}`.localeCompare(`${b.first_name} ${b.last_name ?? ""}`)), [studentsQ.data]);
  const staff = useMemo(() => ((staffQ.data?.items ?? []) as StaffRecord[]).slice().sort((a, b) => a.first_name.localeCompare(b.first_name)), [staffQ.data]);

  const people = useMemo(
    () => personType === "student"
      ? students.map((s) => ({ value: s.id, label: `${s.first_name} ${s.last_name ?? ""}`.trim() + (s.roll_no ? ` · Roll ${s.roll_no}` : "") }))
      : staff.map((s) => ({ value: s.id, label: `${s.first_name} ${s.last_name ?? ""}`.trim() + (s.employee_no ? ` (${s.employee_no})` : "") })),
    [personType, students, staff],
  );
  const personName = (people.find((p) => p.value === personId)?.label ?? "").split(" · ")[0]?.replace(/ \([^)]*\)$/, "") ?? "";
  const current = useMemo(() => (existingQ.data ?? []).find((r) => r.person_id === personId)?.status ?? "", [existingQ.data, personId]);
  const sectionOfStudent = students.find((s) => s.id === personId)?.section_id ?? null;

  useEffect(() => { setPersonId(""); }, [personType, sectionId]);

  const saveMut = useMutation({
    mutationFn: async () => {
      // 1. Replace the mark itself.
      await api.markAttendanceBulk([{ person_type: personType, person_id: personId, date, status: to as Status, section_id: personType === "student" ? sectionOfStudent : null }]);
      // 2. Log the correction so it stays traceable.
      return api.createModuleRecord(MODULE, {
        person: personName, person_id: personId, person_type: personType, date,
        from: cap(current), to: cap(to), reason: reason.trim(),
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["attendance"] });
      qc.invalidateQueries({ queryKey: ["attendance-range"] });
      qc.invalidateQueries({ queryKey: ["records", MODULE] });
      notify(`Corrected: ${personName} on ${date} is now ${cap(to)} ✓`);
      setTo(""); setReason("");
    },
    onError: (e) => notify(e instanceof Error && e.message ? e.message : "Couldn't save the correction"),
  });

  function submit() {
    const errs: Record<string, string> = {};
    if (!personId) errs.person = personType === "student" ? "Pick a class, section and student." : "Pick an employee.";
    if (!date) errs.date = "Pick the date to correct.";
    else if (date > today) errs.date = "Attendance can't be corrected for a future date.";
    if (!to) errs.to = "Choose the corrected status.";
    else if (to === current) errs.to = `Already marked ${cap(current)} — choose a different status.`;
    if (!reason.trim()) errs.reason = "A reason is required so the change is traceable.";
    setErrors(errs);
    if (Object.keys(errs).length) return;
    saveMut.mutate();
  }

  const log = ((logQ.data as Rec[] | undefined) ?? []).slice().sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));

  return (
    <div className="w-full space-y-6">
      <PageHeader title="Attendance Correction" />

      <Card>
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Correct a record</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Lbl req>Who</Lbl>
            <div className="relative">
              <select value={personType} onChange={(e) => { setPersonType(e.target.value as PersonType); setClassId(""); setSectionId(""); }} className={`${inp} appearance-none pr-9`}>
                <option value="student">Student</option>
                <option value="staff">Employee</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            </div>
          </div>
          {personType === "student" ? (
            <>
              <div><Lbl req>Class</Lbl><SearchSelect value={classId} onChange={(v) => { setClassId(v); setSectionId(""); }} options={classes.map((c) => ({ value: c.id, label: c.name }))} placeholder="Select class…" emptyText="No class matches" /></div>
              <div><Lbl req>Section</Lbl><SearchSelect value={sectionId} onChange={setSectionId} options={sections.map((s) => ({ value: s.id, label: s.name }))} placeholder={classId ? "Select section…" : "Pick a class first"} disabled={!classId} emptyText="No section matches" /></div>
              <div><Lbl req>Student</Lbl><SearchSelect value={personId} onChange={setPersonId} options={people} placeholder={sectionId ? (studentsQ.isLoading ? "Loading…" : "Select student…") : "Pick a section first"} disabled={!sectionId} emptyText="No student matches" /></div>
            </>
          ) : (
            <div className="lg:col-span-3"><Lbl req>Employee</Lbl><SearchSelect value={personId} onChange={setPersonId} options={people} placeholder={staffQ.isLoading ? "Loading…" : "Select employee…"} emptyText="No employee matches" /></div>
          )}
          {errors.person && <p role="alert" className="text-xs font-medium text-rose-600 sm:col-span-2 lg:col-span-4">{errors.person}</p>}

          <div>
            <Lbl req>Date</Lbl>
            <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={inp} />
            {errors.date && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">{errors.date}</p>}
          </div>
          <div>
            <Lbl>Currently marked</Lbl>
            <div className="flex h-11 items-center">
              {personId ? (
                existingQ.isFetching ? <Loader2 className="h-4 w-4 animate-spin text-slate-400" /> :
                <span data-testid="current-status" className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[current] ?? "bg-slate-100 text-slate-500"}`}>{cap(current)}</span>
              ) : <span className="text-sm text-slate-400">Pick a person</span>}
            </div>
          </div>
          <div>
            <Lbl req>Correct to</Lbl>
            <div className="relative">
              <select value={to} onChange={(e) => setTo(e.target.value as Status)} className={`${inp} appearance-none pr-9 ${to ? "" : "text-slate-400"}`}>
                <option value="">Select…</option>
                {STATUSES.map((s) => <option key={s.value} value={s.value} className="text-ink-800">{s.label}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            </div>
            {errors.to && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">{errors.to}</p>}
          </div>
          <div>
            <Lbl req>Reason</Lbl>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is this being corrected?" className={inp} />
            {errors.reason && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">{errors.reason}</p>}
          </div>
        </div>
        <div className="mt-4 flex justify-end border-t border-slate-100 pt-4">
          <button onClick={submit} disabled={saveMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save Correction
          </button>
        </div>
      </Card>

      <Card className="p-0">
        <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3">
          <RefreshCcw className="h-4 w-4 text-brand-600" />
          <h2 className="font-semibold text-ink-900">Correction log</h2>
          <span className="ml-auto text-xs text-slate-400">{log.length} correction{log.length === 1 ? "" : "s"}</span>
        </div>
        {logQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : log.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-400">No corrections logged yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-5 py-3">Person</th><th className="px-5 py-3">Date</th><th className="px-5 py-3">Was</th><th className="px-5 py-3">Corrected to</th><th className="px-5 py-3">Reason</th><th className="px-5 py-3">Logged</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {log.map((r) => (
                  <tr key={r.id}>
                    <td className="px-5 py-3 font-semibold text-ink-800">{str(r.data.person) || "—"}<span className="ml-1 text-xs font-normal text-slate-400">{str(r.data.person_type) === "staff" ? "employee" : str(r.data.person_type) || ""}</span></td>
                    <td className="px-5 py-3 text-ink-700">{str(r.data.date) || "—"}</td>
                    <td className="px-5 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[str(r.data.from).toLowerCase()] ?? "bg-slate-100 text-slate-500"}`}>{str(r.data.from) || "Not marked"}</span></td>
                    <td className="px-5 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${BADGE[str(r.data.to).toLowerCase()] ?? "bg-slate-100 text-slate-500"}`}>{str(r.data.to) || "—"}</span></td>
                    <td className="px-5 py-3 text-ink-700">{str(r.data.reason) || "—"}</td>
                    <td className="px-5 py-3 text-xs text-slate-400">{r.created_at ? new Date(r.created_at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"}</td>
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
