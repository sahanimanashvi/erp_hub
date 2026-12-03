"use client";

import { useMemo, useState } from "react";
import { CalendarCheck, CheckCheck, Info, Loader2, Save, UserRound } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import Link from "@staff/link";
import { Card } from "@staff/components/ui";
import { Toast, useToast } from "@staff/components/actions";
import { useStaff } from "@staff/lib/hooks";

type Status = "present" | "late" | "absent";
const OPTIONS: { key: Status; label: string; on: string; off: string }[] = [
  { key: "present", label: "Present", on: "bg-emerald-500 text-white ring-emerald-500", off: "text-ink-700 ring-slate-200 hover:bg-emerald-50" },
  { key: "late", label: "Late", on: "bg-amber-500 text-white ring-amber-500", off: "text-ink-700 ring-slate-200 hover:bg-amber-50" },
  { key: "absent", label: "Absent", on: "bg-rose-500 text-white ring-rose-500", off: "text-ink-700 ring-slate-200 hover:bg-rose-50" },
];

const inp = "rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

export default function AttendancePage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [pickedId, setPickedId] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [statuses, setStatuses] = useState<Record<string, Status>>({});

  const clsQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const secQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const classes = clsQ.data?.items ?? [];
  const sections = secQ.data?.items ?? [];

  /*  The daily register is the CLASS TEACHER's (Teacher TEST 2 BUG-003).
   *
   *  This picker used to offer every section the teacher taught a period in as
   *  well, and a teacher with neither fell back to every section in the school,
   *  so a Class 3 class teacher could take Class 10's morning register. Now it
   *  offers only the sections they are class teacher of, which is also what
   *  POST /attendance/bulk accepts from a teacher. The periods they teach are
   *  marked on the Period tab.  */
  const staffQ = useStaff();
  const teacherId = staffQ.data?.id ?? null;
  const mySections = useMemo(
    // The co-class teacher keeps the register too (Principal BUG-004).
    () => (teacherId ? sections.filter((s) => s.class_teacher_id === teacherId || s.assistant_teacher_id === teacherId) : []),
    [sections, teacherId],
  );
  // With one class of their own there is nothing to choose: its register opens
  // straight away (Teacher TEST 2 BUG-019). The picker is only for two or more.
  const onlySection = mySections.length === 1 ? mySections[0]! : null;
  const sectionId = onlySection ? onlySection.id : pickedId;
  const setupLoading = staffQ.isLoading || secQ.isLoading || clsQ.isLoading;

  // One combined "Class · Section" picker keeps marking to a single choice.
  const classById = useMemo(() => new Map(classes.map((c) => [c.id, c.name])), [classes]);
  const sectionOptions = useMemo(
    () =>
      // In the order /sections returns them: class teaching order (Nursery, LKG,
      // UKG, Class 1 … 12), then section. A text sort put Class 10 before Class 2 (Teacher BUG-005).
      mySections
        .map((s) => ({ id: s.id, label: `${classById.get(s.class_id) ?? "Class"} · ${s.name}` })),
    [mySections, classById],
  );
  const selectedSection = sections.find((s) => s.id === sectionId);
  const className = classById.get(selectedSection?.class_id ?? "") ?? "";
  const sectionName = selectedSection?.name ?? "";

  const studentsQ = useQuery({ queryKey: ["students", sectionId], queryFn: () => api.students(sectionId), enabled: !!sectionId });
  // In roll order, the way the register is called: the list came back in the
  // server's order, so a teacher calling roll 1, 2, 3 had to hunt for each
  // name (STU-153). A pupil without a roll number yet goes last, by name.
  const students = useMemo(() => [...(studentsQ.data?.items ?? [])].sort((a, b) => {
    const ra = (a.roll_no ?? "").trim(), rb = (b.roll_no ?? "").trim();
    if (!ra !== !rb) return ra ? -1 : 1;
    return ra.localeCompare(rb, undefined, { numeric: true })
      || `${a.first_name} ${a.last_name ?? ""}`.localeCompare(`${b.first_name} ${b.last_name ?? ""}`);
  }), [studentsQ.data]);

  /*  What is ALREADY on the register for this class and date.
   *
   *  The screen never asked. Selecting a section fired only GET /students, so a
   *  day marked 8 present + 2 absent re-opened showing all ten present — and
   *  because the save is an upsert and every unmarked pupil defaults to
   *  Present, simply re-opening yesterday's register and pressing Save wiped
   *  both genuine absences. That is data loss, not a missing convenience, so
   *  the saved marks are loaded before the teacher can touch anything.  */
  const savedQ = useQuery({
    queryKey: ["attendance-on", sectionId, date],
    queryFn: () => api.attendanceOn(date, "student", sectionId),
    enabled: !!sectionId,
  });

  const saved = useMemo(() => {
    const m: Record<string, Status> = {};
    for (const r of savedQ.data ?? []) m[r.person_id] = r.status;
    return m;
  }, [savedQ.data]);
  const alreadyMarked = Object.keys(saved).length;

  /*  Three layers, most recent first: what the teacher just clicked, what is
   *  stored, then Present as the default for a fresh register. `statuses` holds
   *  only the edits, so changing the date or the class drops them and the
   *  stored marks show through again.  */
  const stat = (id: string): Status => statuses[id] ?? saved[id] ?? "present";
  const setStat = (id: string, s: Status) => setStatuses((p) => ({ ...p, [id]: s }));
  const markAll = (s: Status) => setStatuses(Object.fromEntries(students.map((st) => [st.id, s])));

  //  A register records what happened, so it cannot run ahead of today. The
  //  input had no `max`: 25 December was accepted with no warning and Save
  //  stayed enabled.
  const today = new Date().toISOString().slice(0, 10);
  const loadingRegister = studentsQ.isLoading || savedQ.isLoading;

  // Counted from what the buttons show (edits, then stored marks), every render: a memo keyed on the edits
  // alone kept the pre-save counts once a save cleared the edits and the stored marks reloaded.
  const counts = { present: 0, late: 0, absent: 0 };
  students.forEach((st) => { counts[stat(st.id)] += 1; });

  const saveMut = useMutation({
    mutationFn: () => api.markAttendanceBulk(students.map((st) => ({ person_type: "student" as const, person_id: st.id, date, status: stat(st.id), section_id: sectionId }))),
    onSuccess: async () => {
      // Reload the stored marks before dropping the edits, so the register never shows stale ones in between.
      await qc.invalidateQueries({ queryKey: ["attendance-on", sectionId, date] });
      setStatuses({});
      notify(`Attendance saved for ${students.length} student${students.length === 1 ? "" : "s"}`);
    },
    onError: (err) => notify(err instanceof Error && err.message ? err.message : "Couldn't save attendance — please try again."),
  });

  if (setupLoading) {
    return <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading your class…</p></Card>;
  }
  if (staffQ.isError || secQ.isError) {
    return (
      <Card>
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <p className="text-sm font-semibold text-rose-600">Couldn&apos;t load your classes.</p>
          <button type="button" onClick={() => { staffQ.refetch(); secQ.refetch(); }} className="h-10 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Retry</button>
        </div>
      </Card>
    );
  }
  if (!teacherId) {
    return <Card><p className="py-14 text-center text-sm text-slate-500">Your login isn&apos;t linked to a staff record yet, so there is no class register to show.</p></Card>;
  }
  if (mySections.length === 0) {
    // Not a class teacher: no school-wide fallback. Say why, and point at the
    // register they do keep (their periods) and at the records of their classes.
    return (
      <Card>
        <div className="flex flex-col items-center gap-3 py-12 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><UserRound className="h-6 w-6" /></span>
          <p className="text-sm font-semibold text-ink-800">You&apos;re not a class teacher of any section</p>
          <p className="max-w-md text-sm text-slate-500">
            The daily register is marked by each section&apos;s class teacher. To mark who is in the periods you teach, use Period attendance.
            If you should be a class teacher, ask the school office to set it on the section.
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            <Link href="/attendance/periods" className="inline-flex h-10 items-center rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white transition hover:bg-brand-700">Mark period attendance</Link>
            <Link href="/attendance/records" className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">See attendance records</Link>
          </div>
        </div>
      </Card>
    );
  }

  return (
    <>
      <p className="mb-4 text-sm text-slate-500">
        {onlySection ? "Your class's register: pick the date, mark each student, then save." : "Pick one of your classes and the date, mark each student, then save."}
      </p>

      {/* Picker */}
      <Card className="mb-6">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-500">{onlySection ? "Your class" : "Class & Section"}</label>
            {onlySection ? (
              <p className="rounded-xl border border-slate-100 bg-slate-50 px-3.5 py-2.5 text-sm font-semibold text-ink-800">{sectionOptions[0]?.label}</p>
            ) : (
              <select value={sectionId} onChange={(e) => { setPickedId(e.target.value); setStatuses({}); }} className={inp}>
                <option value="">Select class &amp; section…</option>
                {sectionOptions.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
              </select>
            )}
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-semibold text-slate-500">Date</label>
            <input type="date" max={today} value={date} onChange={(e) => { setDate(e.target.value); setStatuses({}); }} className={inp} />
          </div>
          <div className="flex items-end">
            <button type="button" onClick={() => markAll("present")} disabled={!students.length} className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 text-sm font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50">
              <CheckCheck className="h-4 w-4" /> Mark all present
            </button>
          </div>
        </div>
      </Card>

      {/* Register */}
      {!sectionId ? (
        <Card><p className="flex items-center justify-center gap-2 py-14 text-sm text-slate-400"><CalendarCheck className="h-5 w-5" /> Select a class &amp; section to load its students.</p></Card>
      ) : loadingRegister ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading the register…</p></Card>
      ) : studentsQ.isError || savedQ.isError ? (
        // No register, so no Save: if the marks already on file couldn't be read,
        // every pupil would show Present and saving would overwrite real absences.
        <Card>
          <div className="flex flex-col items-center gap-3 py-12 text-center">
            <p className="text-sm font-semibold text-rose-600">Couldn&apos;t load this register.</p>
            <p className="max-w-md text-sm text-slate-500">
              {studentsQ.isError ? "The class list didn't load." : "The marks already saved for this date didn't load."} Nothing has been changed. Try again before marking.
            </p>
            <button type="button" onClick={() => { studentsQ.refetch(); savedQ.refetch(); }} className="h-10 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Retry</button>
          </div>
        </Card>
      ) : students.length === 0 ? (
        <Card><p className="py-14 text-center text-sm text-slate-500">No students found in {className} {sectionName}. Add students to this section from the principal portal.</p></Card>
      ) : (
        <Card className="p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4">
            <p className="text-sm font-semibold text-ink-800">{className} {sectionName} · {students.length} students</p>
            <div className="flex items-center gap-2 text-xs">
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-700">Present {counts.present}</span>
              <span className="rounded-full bg-amber-50 px-2.5 py-0.5 font-medium text-amber-700">Late {counts.late}</span>
              <span className="rounded-full bg-rose-50 px-2.5 py-0.5 font-medium text-rose-700">Absent {counts.absent}</span>
            </div>
          </div>
          <ul className="divide-y divide-slate-50">
            {students.map((st) => {
              const name = `${st.first_name} ${st.last_name ?? ""}`.trim();
              return (
                <li key={st.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink-800">{name}</p>
                    <p className="text-xs text-slate-400">{st.roll_no ? `Roll ${st.roll_no}` : st.admission_no}</p>
                  </div>
                  <div className="inline-flex gap-1.5">
                    {OPTIONS.map((o) => {
                      const active = stat(st.id) === o.key;
                      return (
                        <button key={o.key} type="button" onClick={() => setStat(st.id, o.key)} className={`rounded-lg px-3 py-1.5 text-xs font-semibold ring-1 transition ${active ? o.on : o.off}`}>{o.label}</button>
                      );
                    })}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex flex-col-reverse items-center gap-3 border-t border-slate-100 p-4 sm:flex-row sm:justify-between">
            <p className="flex items-center gap-1.5 text-xs text-slate-400"><Info className="h-3.5 w-3.5" /> {alreadyMarked > 0 ? `This register was already marked — showing the ${alreadyMarked} saved mark${alreadyMarked === 1 ? "" : "s"}. Saving replaces them.` : "One record per student per date — re-saving updates it."}</p>
            <button type="button" onClick={() => saveMut.mutate()} disabled={saveMut.isPending} className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60 sm:w-auto">
              {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save Attendance
            </button>
          </div>
        </Card>
      )}
      <Toast message={toast} />
    </>
  );
}
