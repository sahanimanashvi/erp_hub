"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type StudentRecord } from "@skolar/api";
import { ChevronDown, ClipboardCheck, Loader2, Save, Search } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { SearchSelect } from "@principal/components/SearchSelect";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const LIST_VIEW_BY = ["Name", "Roll No", "Admission No"];
type Status = "present" | "absent" | "late";
/** The filter set the roster below is actually showing — see `applied`. */
type Applied = { classId: string; sectionId: string; viewBy: string; date: string };

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.value} value={o.value} className="text-ink-800">{o.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}

const OPTIONS: { key: Status; label: string; on: string; off: string }[] = [
  { key: "present", label: "Present", on: "bg-emerald-500 text-white ring-emerald-500", off: "text-ink-700 ring-slate-200 hover:bg-emerald-50" },
  { key: "late", label: "Late", on: "bg-amber-500 text-white ring-amber-500", off: "text-ink-700 ring-slate-200 hover:bg-amber-50" },
  { key: "absent", label: "Absent", on: "bg-rose-500 text-white ring-rose-500", off: "text-ink-700 ring-slate-200 hover:bg-rose-50" },
];

const fullName = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();
function sortStudents(list: StudentRecord[], by: string): StudentRecord[] {
  const arr = [...list];
  if (by === "Roll No") arr.sort((a, b) => (a.roll_no ?? "").localeCompare(b.roll_no ?? "", undefined, { numeric: true }));
  else if (by === "Admission No") arr.sort((a, b) => (a.admission_no ?? "").localeCompare(b.admission_no ?? "", undefined, { numeric: true }));
  else arr.sort((a, b) => fullName(a).localeCompare(fullName(b)));
  return arr;
}

export default function StudentAttendancePage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [viewBy, setViewBy] = useState("Name");
  // Attendance records what happened: the picker stops at today and a later
  // date is refused here and by the API.
  const today = new Date().toLocaleDateString("en-CA");
  const [date, setDate] = useState(today);
  const [status, setStatus] = useState<Record<string, Status>>({});
  const futureDate = !!date && date > today;
  // The roster is loaded by the Search button, not by every keystroke in the
  // filter bar: picking a class then a section would otherwise render — and
  // pre-fill — a whole-class roster on the way to the section you wanted.
  const [applied, setApplied] = useState<Applied | null>(null);

  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const existingQ = useQuery({
    queryKey: ["attendance", "student", applied?.date],
    queryFn: () => api.attendanceOn(applied!.date, "student"),
    enabled: !!applied?.date,
  });

  const classes = classesQ.data?.items ?? [];
  const allSections = useMemo(() => sectionsQ.data?.items ?? [], [sectionsQ.data]);
  const sectionsOf = useMemo(
    () => (cid: string) => (cid ? allSections.filter((s) => s.class_id === cid) : []),
    [allSections],
  );
  const sectionsForClass = useMemo(() => sectionsOf(classId), [sectionsOf, classId]);

  // Fetch only the sections being marked. api.students() caps at 100 (the API's
  // MAX_LIMIT), so pulling the whole school and filtering here showed nothing at
  // all for any class past the first 100 students.
  const appliedSectionIdList = useMemo(() => {
    if (!applied?.classId) return [];
    return applied.sectionId ? [applied.sectionId] : sectionsOf(applied.classId).map((s) => s.id);
  }, [applied, sectionsOf]);
  const studentsQ = useQuery({
    queryKey: ["students-in-sections", appliedSectionIdList],
    queryFn: () => api.studentsInSections(appliedSectionIdList),
    enabled: appliedSectionIdList.length > 0,
  });

  // On the roll only: a pupil marked inactive (a leaver) was listed and
  // pre-set to Present, so saving the register recorded leavers as in school
  // (STU-136).
  const students = useMemo(
    () => ((studentsQ.data ?? []) as StudentRecord[]).filter((s) => (s.status ?? "").toLowerCase() !== "inactive"),
    [studentsQ.data],
  );
  const roster = useMemo(() => {
    if (!applied?.classId) return [];
    return sortStudents(students, applied.viewBy);
  }, [students, applied]);

  // Pre-fill each student's toggle from what's already marked for this date.
  useEffect(() => {
    const map: Record<string, Status> = {};
    (existingQ.data ?? []).forEach((r) => { map[r.person_id] = r.status; });
    setStatus(map);
  }, [existingQ.data]);

  const statusOf = (id: string): Status => status[id] ?? "present";
  const setOne = (id: string, v: Status) => setStatus((p) => ({ ...p, [id]: v }));
  const markAll = (v: Status) => setStatus((p) => ({ ...p, ...Object.fromEntries(roster.map((s) => [s.id, v] as const)) }));

  const counts = useMemo(() => {
    const c = { present: 0, late: 0, absent: 0 };
    roster.forEach((s) => { c[statusOf(s.id)] += 1; });
    return c;
  }, [roster, status]);

  const markMut = useMutation({
    // Saves against the date the roster was loaded for, not the filter bar's —
    // otherwise changing the date without pressing Search would write the marks
    // for the visible list onto a different day.
    mutationFn: () => api.markAttendanceBulk(roster.map((s) => ({ person_type: "student" as const, person_id: s.id, date: applied!.date, status: statusOf(s.id), section_id: s.section_id ?? null }))),
    onSuccess: () => { notify(`Attendance saved for ${roster.length} student${roster.length === 1 ? "" : "s"} ✓`); qc.invalidateQueries({ queryKey: ["attendance", "student", applied?.date] }); },
    onError: (e) => notify(e instanceof Error && e.message ? e.message : "Couldn't save — please try again."),
  });
  const appliedFuture = !!applied && applied.date > today;
  function save() {
    if (appliedFuture) return notify("Attendance can't be marked for a future date.");
    markMut.mutate();
  }

  // Header names describe what the table is showing, so they read from
  // `applied` rather than from whatever the filter bar currently holds.
  const className = classes.find((c) => c.id === applied?.classId)?.name ?? "";
  const sectionName = sectionsOf(applied?.classId ?? "").find((s) => s.id === applied?.sectionId)?.name ?? "";
  const dirty =
    !!applied &&
    (applied.classId !== classId || applied.sectionId !== sectionId ||
     applied.viewBy !== viewBy || applied.date !== date);
  const loading = studentsQ.isLoading || existingQ.isFetching;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Mark Attendance"}</PageTitle>

      {/* Filters */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Add Student Attendance</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Lbl>Class</Lbl>
            <SearchSelect
              value={classId}
              onChange={(v) => { setClassId(v); setSectionId(""); }}
              options={classes.map((c) => ({ value: c.id, label: c.name }))}
              placeholder="Select class…"
              emptyText="No class matches"
            />
          </div>
          <div>
            <Lbl>Section</Lbl>
            <SearchSelect
              value={sectionId}
              onChange={setSectionId}
              options={sectionsForClass.map((s) => ({ value: s.id, label: s.name }))}
              placeholder={classId ? "All sections" : "Pick a class first"}
              disabled={!classId}
              emptyText="No section matches"
            />
          </div>
          <div><Lbl>List View By</Lbl><Sel value={viewBy} onChange={setViewBy} options={LIST_VIEW_BY.map((v) => ({ value: v, label: v }))} placeholder="Select…" /></div>
          <div>
            <Lbl>Date</Lbl>
            <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} aria-invalid={futureDate} className={`${inp} ${futureDate ? "border-rose-400 focus:border-rose-500 focus:ring-rose-100" : ""}`} />
            {futureDate && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">Attendance can&apos;t be marked for a future date — pick today or earlier.</p>}
          </div>
        </div>
        <div className="mt-4 flex items-center gap-3 border-t border-slate-100 pt-4">
          <button
            type="button"
            onClick={() => { if (futureDate) return notify("Attendance can't be marked for a future date."); setApplied({ classId, sectionId, viewBy, date }); }}
            disabled={!classId || futureDate}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
          >
            <Search className="h-4 w-4" /> Search
          </button>
          {!classId && <span className="text-sm text-slate-400">Pick a class to search.</span>}
          {classId && dirty && <span className="text-sm text-amber-600">Filters changed — press Search to update the list.</span>}
        </div>
      </section>

      {/* Marking */}
      {applied?.classId && (
        <section className="rounded-2xl border border-slate-100 bg-white shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4 sm:p-5">
            <div>
              <h2 className="flex items-center gap-2 text-base font-bold text-ink-900"><ClipboardCheck className="h-4 w-4 text-brand-600" /> Mark Attendance <span className="font-normal text-slate-400">· {className}{sectionName ? ` · ${sectionName}` : ""}</span></h2>
              <div className="mt-1 flex items-center gap-2 text-xs">
                <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">Present {counts.present}</span>
                <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-medium text-amber-700">Late {counts.late}</span>
                <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-medium text-rose-700">Absent {counts.absent}</span>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => markAll("present")} disabled={!roster.length} className="inline-flex h-9 items-center rounded-lg border border-emerald-200 bg-emerald-50 px-4 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50">Mark all present</button>
              <button onClick={save} disabled={!roster.length || markMut.isPending || appliedFuture} title={appliedFuture ? "Attendance can't be marked for a future date" : undefined} className="inline-flex h-9 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">{markMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save Attendance</button>
            </div>
          </div>

          {loading ? (
            <p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading students…</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-3">#</th><th className="px-4 py-3">Student</th><th className="px-4 py-3">Roll No</th><th className="px-4 py-3">Admission No</th><th className="px-4 py-3 text-right">Attendance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {roster.length === 0 ? (
                    <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">No students found for this class/section.</td></tr>
                  ) : roster.map((s, i) => (
                    <tr key={s.id} className="hover:bg-slate-50/60">
                      <td className="px-4 py-3 text-slate-500">{i + 1}</td>
                      <td className="px-4 py-3 font-medium text-ink-800">{fullName(s)}</td>
                      <td className="px-4 py-3 text-ink-700">{s.roll_no ?? "—"}</td>
                      <td className="px-4 py-3 text-ink-700">{s.admission_no ?? "—"}</td>
                      <td className="px-4 py-3">
                        <div className="flex justify-end gap-1.5">
                          {OPTIONS.map((o) => {
                            const active = statusOf(s.id) === o.key;
                            return <button key={o.key} type="button" onClick={() => setOne(s.id, o.key)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ring-1 transition ${active ? o.on : o.off}`}>{o.label}</button>;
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
      )}

      <Toast message={toast} />
    </div>
  );
}
