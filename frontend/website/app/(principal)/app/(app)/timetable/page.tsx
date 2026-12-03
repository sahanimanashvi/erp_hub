"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type Section, type StaffRecord, type Subject, type TimetableSlot } from "@skolar/api";
import {
  AlertTriangle,
  Check,
  Coffee,
  Download,
  Loader2,
  PlusCircle,
  Printer,
  Sparkles,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { TimetableGrid, type TimetableCell, type TimetableEntry } from "@skolar/ui";
import { Card, StatCard, StatsBar } from "@principal/components/ui";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { ConfirmModal, FormModal, Toast, downloadCsv, useToast } from "@principal/components/actions";
import { generateSummary } from "@principal/lib/timetable";
import { compareClasses } from "@principal/lib/class-order";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

const BACKWARDS = "The end time must be after the start time.";

/** "10:00" / "09:00" — a period that ends before it begins, or lasts no time
 *  at all. The server refuses it too; this is so the form says so at once
 *  instead of after a round trip. Either hour left blank is fine: a period may
 *  be filed by its number alone. */
const endsBeforeItStarts = (start: string, end: string) => !!start && !!end && end <= start;

const BAD_PERIOD = "Period No. must be a whole number from 1 to 15.";

/** The server's range (TimetableSlotCreate.period_no). Period 0 used to be
 *  sent as period 1 (`Number("0") || 1`) and saved without a word (TT-014). */
const badPeriod = (v: string) => {
  const n = Number(v);
  return !Number.isInteger(n) || n < 1 || n > 15;
};

// day_of_week: 0=Mon … 5=Sat (we show a 6-day week).
const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const MAPPED_MARK = " · mapped";
const NO_TEACHER = "— None —";

function fmtTime(t: string | null): string {
  if (!t) return "";
  const parts = t.split(":");
  return parts.length >= 2 ? `${parts[0]}:${parts[1]}` : t;
}

export default function TimetablePage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [modal, setModal] = useState<null | "slot" | "generate">(null);
  /*  A period opened from the grid itself.
   *
   *  `editing` is a slot already there; `placing` is an empty cell the
   *  principal clicked, carrying the day and hours to pre-fill so adding a
   *  period into Thursday's 11:00 does not mean re-typing Thursday and 11:00.
   *  The "Add Slot" button in the header still opens the same form with
   *  nothing filled in, for a period that belongs nowhere on the grid yet.  */
  const [editing, setEditing] = useState<TimetableSlot | null>(null);
  const [placing, setPlacing] = useState<TimetableCell | null>(null);
  const [slotError, setSlotError] = useState("");
  const [confirmDel, setConfirmDel] = useState<TimetableSlot | null>(null);
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");

  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  // Who is assigned to teach what in the chosen section (Subjects & Teachers).
  const assignQ = useQuery({
    queryKey: ["teaching-assignments", "section", sectionId],
    queryFn: () => api.teachingAssignments({ section_id: sectionId }),
    enabled: !!sectionId,
  });

  const classes = useMemo(() => [...(classesQ.data?.items ?? [])].sort(compareClasses), [classesQ.data]);
  const sections = useMemo(() => sectionsQ.data?.items ?? [], [sectionsQ.data]);
  const subjects = useMemo(() => subjectsQ.data?.items ?? [], [subjectsQ.data]);
  const staff = useMemo(() => staffQ.data?.items ?? [], [staffQ.data]);
  const assigned = useMemo(() => assignQ.data ?? [], [assignQ.data]);
  /** Is this teacher assigned to this subject (by name) in the chosen section? */
  const isAssigned = (staffId: string, subjectName: string) =>
    assigned.some((a) => a.staff_id === staffId && a.subject === subjectName);

  const classSections = useMemo(() => sections.filter((s) => s.class_id === classId), [sections, classId]);
  // What this class is taught: its own subjects, plus any kept school-wide.
  const classSubjects = useMemo(() => subjects.filter((s) => !s.class_id || s.class_id === classId), [subjects, classId]);

  // Default the class/section pickers to the first available once data loads.
  useEffect(() => {
    const first = classes[0];
    if (!classId && first) setClassId(first.id);
  }, [classes, classId]);
  useEffect(() => {
    if (classId) {
      const secs = sections.filter((s) => s.class_id === classId);
      setSectionId((cur) => (secs.some((s) => s.id === cur) ? cur : secs[0]?.id ?? ""));
    }
  }, [classId, sections]);

  const slotsQ = useQuery({
    queryKey: ["timetable", sectionId],
    queryFn: () => api.timetable(sectionId),
    enabled: !!sectionId,
  });
  const slots = useMemo(() => slotsQ.data?.items ?? [], [slotsQ.data]);

  const subjectName = useMemo(() => new Map(subjects.map((s) => [s.id, s.name] as const)), [subjects]);
  /*  A name for each teacher that no other teacher shares.
   *
   *  This list is how a period's teacher is chosen, and the choice comes back
   *  as the text that was picked — so two teachers with the same name are one
   *  entry as far as the form is concerned, and `staff.find` by name hands the
   *  period to whichever of them happens to sort first. This school has five
   *  people called "Yy Parity"; React was already warning about the duplicate
   *  keys in the select. Where a name is shared the employee number is added,
   *  which is what the school uses to tell them apart anyway, and where it is
   *  not the name is left alone.  */
  const staffName = useMemo(() => {
    const seen = new Map<string, number>();
    const plain = (s: StaffRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();
    for (const s of staff) seen.set(plain(s), (seen.get(plain(s)) ?? 0) + 1);
    return new Map(
      staff.map((s) => {
        const n = plain(s);
        return [s.id, (seen.get(n) ?? 0) > 1 && s.employee_no ? `${n} · ${s.employee_no}` : n] as const;
      }),
    );
  }, [staff]);

  // slot lookup by "period-day"
  const slotAt = useMemo(() => {
    const m = new Map<string, TimetableSlot>();
    for (const s of slots) m.set(`${s.period_no}-${s.day_of_week}`, s);
    return m;
  }, [slots]);

  const periods = useMemo(() => {
    const maxP = slots.reduce((mx, s) => Math.max(mx, s.period_no), 0);
    const n = Math.max(8, maxP);
    return Array.from({ length: n }, (_, i) => i + 1);
  }, [slots]);

  /*  The same weekly grid the teacher, student and parent see, from
   *  @skolar/ui — the design lived here and was copied three more ways, each
   *  drifting from the others. This one is editable: `onRemove` is what gives
   *  a cell its delete button, and no other portal passes it.  */
  const entries: TimetableEntry[] = useMemo(
    () =>
      slots.map((s) => ({
        id: s.id,
        day_of_week: s.day_of_week,
        period_no: s.period_no,
        start_time: s.start_time,
        end_time: s.end_time,
        is_break: s.is_break,
        title: s.is_break
          ? s.label ?? "Break"
          : s.subject_id
            ? subjectName.get(s.subject_id) ?? "—"
            : "—",
        subtitle: s.teacher_id ? staffName.get(s.teacher_id) ?? "" : null,
        missingSubtitle: "No teacher",
        tone: s.subject_id ?? null,
      })),
    [slots, subjectName, staffName],
  );

  const createMut = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.createTimetableSlot(body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["timetable", sectionId] });
      setModal(null);
      setPlacing(null);
      setSlotError("");
      notify("Period added ✓");
    },
    // A 409 here is a clash (teacher already booked in another section, or the
    // period already filled) — keep the form open and show it next to the fields.
    onError: (e) => { setSlotError(errMsg(e)); notify(errMsg(e)); },
  });

  const editMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      api.updateTimetableSlot(id, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["timetable", sectionId] });
      setEditing(null);
      setSlotError("");
      notify("Period updated ✓");
    },
    // A 409 is a clash — the teacher is already in another room at that hour.
    // Keep the form open and say so next to the fields.
    onError: (e) => { setSlotError(errMsg(e)); notify(errMsg(e)); },
  });

  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteTimetableSlot(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["timetable", sectionId] }); setConfirmDel(null); notify("Slot removed ✓"); },
    onError: (e) => notify(errMsg(e)),
  });

  const generateMut = useMutation({
    mutationFn: (body: Parameters<typeof api.generateTimetable>[0]) => api.generateTimetable(body),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["timetable", sectionId] });
      setModal(null);
      notify(generateSummary(r));
    },
    onError: (e) => notify(errMsg(e)),
  });

  // Teachers for the slot picker: those assigned to the chosen subject in THIS
  // section (Subjects & Teachers) come first, marked, then everyone else.
  function teacherOptions(values: Record<string, string>): string[] {
    const subject = values.subject ?? "";
    const mappedIds = new Set(staff.filter((s) => isAssigned(s.id, subject)).map((s) => s.id));
    const mapped = staff.filter((s) => mappedIds.has(s.id)).map((s) => `${staffName.get(s.id)}${MAPPED_MARK}`);
    const rest = staff.filter((s) => !mappedIds.has(s.id)).map((s) => staffName.get(s.id) ?? "");
    return [NO_TEACHER, ...mapped, ...rest];
  }

  function addSlot(v: Record<string, string>) {
    if (!sectionId) return notify("Pick a class & section first");
    const subject = classSubjects.find((s) => s.name === v.subject);
    if (!subject) return notify("Pick a subject");
    const teacherLabel = (v.teacher ?? "").replace(MAPPED_MARK, "");
    const teacher = staff.find((s) => staffName.get(s.id) === teacherLabel);
    if (badPeriod(v.period_no ?? "")) {
      setSlotError(BAD_PERIOD);
      return notify(BAD_PERIOD);
    }
    if (endsBeforeItStarts(v.start_time ?? "", v.end_time ?? "")) {
      setSlotError(BACKWARDS);
      return notify(BACKWARDS);
    }
    setSlotError("");
    createMut.mutate({
      section_id: sectionId,
      subject_id: subject.id,
      teacher_id: teacher?.id ?? null,
      day_of_week: DAYS.indexOf(v.day ?? "Monday"),
      period_no: Number(v.period_no),
      start_time: v.start_time || null,
      end_time: v.end_time || null,
    });
  }

  /** Name a slot's teacher the way the picker lists them, so the form opens on
   *  the person who is already there rather than on whoever sorts first. */
  function teacherLabelFor(slot: TimetableSlot, subject: string): string {
    if (!slot.teacher_id) return NO_TEACHER;
    const nm = staffName.get(slot.teacher_id) ?? "";
    return isAssigned(slot.teacher_id, subject) ? `${nm}${MAPPED_MARK}` : nm;
  }

  function saveEdit(v: Record<string, string>) {
    if (!editing) return;
    const subject = classSubjects.find((x) => x.name === v.subject);
    const teacherLabel = (v.teacher ?? "").replace(MAPPED_MARK, "");
    const teacher = staff.find((x) => staffName.get(x.id) === teacherLabel);
    if (badPeriod(v.period_no ?? "")) {
      setSlotError(BAD_PERIOD);
      return notify(BAD_PERIOD);
    }
    if (endsBeforeItStarts(v.start_time ?? "", v.end_time ?? "")) {
      setSlotError(BACKWARDS);
      return notify(BACKWARDS);
    }
    setSlotError("");
    editMut.mutate({
      id: editing.id,
      body: {
        ...(subject ? { subject_id: subject.id } : {}),
        // Sent even when empty: the PATCH treats an explicit null as "clear
        // it", which is the only way to take a teacher off a period.
        teacher_id: teacher?.id ?? null,
        day_of_week: DAYS.indexOf(v.day ?? "Monday"),
        period_no: Number(v.period_no),
        start_time: v.start_time || null,
        end_time: v.end_time || null,
      },
    });
  }

  /** A click on the grid: open what is there, or offer to fill what is not. */
  function onCell(cell: TimetableCell) {
    setSlotError("");
    if (cell.entry) {
      const slot = slots.find((x) => x.id === cell.entry!.id);
      // Breaks are the bell, not a lesson — editing one here would let a
      // section's lunch be turned into a period with a teacher in it.
      if (slot && !slot.is_break) setEditing(slot);
      return;
    }
    setPlacing(cell);
  }

  const selClass = classes.find((c) => c.id === classId);
  const selSection = sections.find((s) => s.id === sectionId);
  const label = selClass ? `${selClass.name}${selSection ? ` – Section ${selSection.name}` : ""}` : "";

  // The week the grid shows: the days this section is actually timetabled on
  // (a Monday-to-Friday school no longer gets an empty Saturday column), and
  // only the periods it has. Padding to eight rows and six days is kept for an
  // empty timetable, where it is the canvas the slots are added onto.
  const shownDays = slots.length ? Math.max(5, Math.max(...slots.map((s) => s.day_of_week)) + 1) : DAYS.length;
  const padRows = slots.length ? 0 : 8;

  // Printing goes through the shell's print isolation (globals.css): the page's
  // own rules positioned the grid inside the app's scrolling frame, which came
  // out as a blank sheet.
  function printTimetable() {
    document.body.classList.add("print-isolate");
    const done = () => { document.body.classList.remove("print-isolate"); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    window.print();
  }

  function exportTimetable() {
    if (!sectionId) return;
    // One row per scheduled slot, in grid order (day, then period) — the same
    // cells the grid shows, in the columns a spreadsheet can sort and filter.
    const header = ["Day", "Period", "Time", "Subject", "Teacher"];
    const csvRows: (string | number)[][] = [];
    DAYS.forEach((day, di) => {
      for (const p of periods) {
        const s = slotAt.get(`${p}-${di}`);
        if (!s) continue;
        const time = s.start_time || s.end_time ? `${fmtTime(s.start_time)}${s.end_time ? `–${fmtTime(s.end_time)}` : ""}` : "";
        csvRows.push([
          day, p, time,
          s.is_break ? (s.label ?? "Break") : (s.subject_id && subjectName.get(s.subject_id)) ?? "—",
          s.is_break ? "" : s.teacher_id ? staffName.get(s.teacher_id) ?? "" : "",
        ]);
      }
    });
    downloadCsv(`${label || "timetable"}.csv`, header, csvRows);
    notify("Timetable exported ✓");
  }

  // Teaching periods only (exclude Lunch / break rows) for counts.
  const teachingSlots = useMemo(() => slots.filter((s) => !s.is_break), [slots]);
  const distinctSubjects = new Set(teachingSlots.map((s) => s.subject_id).filter(Boolean)).size;
  const distinctTeachers = new Set(teachingSlots.filter((s) => s.teacher_id).map((s) => s.teacher_id)).size;
  const stats = [
    { label: "Periods Scheduled", value: String(teachingSlots.length), sub: label || "Select a section" },
    { label: "Subjects", value: String(distinctSubjects), sub: "In this timetable" },
    { label: "Teachers Assigned", value: String(distinctTeachers), sub: "Mapped to slots" },
    { label: "Days Covered", value: String(new Set(slots.map((s) => s.day_of_week)).size), sub: `Of a ${shownDays}-day week` },
  ];

  const noStructure = !classesQ.isLoading && classes.length === 0;
  const noSections = !!classId && classSections.length === 0;

  return (
    <>
      {/* Print: only the weekly grid (with its heading) goes to paper — no shell,
          KPIs, filters or buttons — one landscape page per section. */}
      <style>{`@media print {
        @page { size: A4 landscape; margin: 12mm; }
        body.print-isolate .print-root .tt-no-print { display: none !important; }
        body.print-isolate .print-root .overflow-x-auto { overflow: visible !important; }
        body.print-isolate .print-root table { min-width: 0 !important; width: 100% !important; page-break-inside: avoid; break-inside: avoid; }
        body.print-isolate .print-root h2 { margin-bottom: 8px !important; font-size: 16px !important; }
      }`}</style>
      {/* Header + actions */}
      <PageTitle>{"Timetable"}</PageTitle>
      {/* KPI cards, with the page's actions beside them */}
      <StatsBar
        actions={
          <>
            <button data-feedback="off" onClick={() => setModal("generate")} disabled={!sectionId} title={!sectionId ? "Pick a class & section first" : "Auto-build the weekly timetable"} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-brand-600 to-brand-600 px-4 text-sm font-semibold text-white shadow-sm transition hover:opacity-90 disabled:opacity-50"><Sparkles className="h-4 w-4" /> AI Generate</button>
            <button data-feedback="off" onClick={() => setModal("slot")} disabled={!sectionId} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 disabled:opacity-50"><PlusCircle className="h-4 w-4" /> Add Slot</button>
            <button data-feedback="off" onClick={printTimetable} disabled={!sectionId || slots.length === 0} title={slots.length === 0 ? "Nothing scheduled to print yet" : undefined} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><Printer className="h-4 w-4" /> Print</button>
            <button data-feedback="off" onClick={exportTimetable} disabled={!sectionId} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><Download className="h-4 w-4" /> Export</button>
          </>
        }
      >
        {stats.map((s) => <StatCard key={s.label} label={s.label} value={s.value} hint={s.sub} />)}
      </StatsBar>

      {/* Filter bar */}
      <Card className="mt-6 flex flex-wrap items-end gap-3">
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-500">Class</label>
          <select value={classId} onChange={(e) => setClassId(e.target.value)} className={`${inp} w-40`} disabled={classes.length === 0}>
            {classes.length === 0 && <option value="">No classes</option>}
            {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] font-medium text-slate-500">Section</label>
          <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className={`${inp} w-32`} disabled={classSections.length === 0}>
            {classSections.length === 0 && <option value="">No sections</option>}
            {classSections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}
          </select>
        </div>
        {/* The note sits where the slot picker's choices are decided, before the
            grid, not at the foot of the page under it. */}
        <p className="ml-auto max-w-md self-center rounded-xl border border-blue-100 bg-blue-50 px-3 py-2 text-xs text-ink-700">
          The slot picker offers the subjects and teachers set up under Academics (Subjects &amp; Teachers). Add them there first.
        </p>
      </Card>

      {/* Grid + sidebar */}
      {/* The grid takes the whole width. It was sharing the row with a 320px
          sidebar, which left it too narrow for six day columns: Friday and
          Saturday fell off the right edge behind a scrollbar on a 1500px
          screen. The side cards are four small tiles and four numbers — they
          read perfectly well underneath. */}
      <div className="mt-6 space-y-6">
        <div className="min-w-0 space-y-6">
          <Card className="print-root">
            <h2 className="mb-4 font-semibold text-ink-900">{label ? `${label} — Weekly Timetable` : "Weekly Timetable"}</h2>

            {noStructure ? (
              <div className="flex flex-col items-center gap-2 py-16 text-center">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Users className="h-6 w-6" /></span>
                <p className="font-semibold text-ink-800">No classes yet</p>
                <p className="max-w-sm text-sm text-slate-500">Create classes &amp; sections first (Classes &amp; Subjects), then build their timetables here.</p>
              </div>
            ) : noSections ? (
              <div className="flex flex-col items-center gap-2 py-16 text-center">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-amber-50 text-amber-600"><AlertTriangle className="h-6 w-6" /></span>
                <p className="font-semibold text-ink-800">This class has no sections</p>
                <p className="max-w-sm text-sm text-slate-500">Add a section to {selClass?.name} from Classes &amp; Subjects to schedule its periods.</p>
              </div>
            ) : slotsQ.isLoading ? (
              <div className="flex items-center justify-center gap-3 py-20 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading timetable…</div>
            ) : (
              <div>
                {/* On screen: the editable grid. Its cells are buttons (to open
                    or fill a period), and the shell's print rules hide every
                    <button> on paper, so printing this grid gave a sheet with
                    the day headings and times but every period blank
                    (Principal BUG-43). Paper gets the read-only copy below. */}
                <div className="print:hidden" data-testid="tt-screen-grid">
                  <TimetableGrid
                    entries={entries}
                    dayCount={shownDays}
                    minRows={padRows}
                    onRemove={(e) => {
                      const slot = slots.find((s) => s.id === e.id);
                      if (slot) setConfirmDel(slot);
                    }}
                    removeDisabled={delMut.isPending}
                    onCellClick={onCell}
                  />
                </div>
                {/* What prints: the same week with plain cells (no buttons) and
                    no dates, since a timetable is a pattern, not one week. */}
                <div className="hidden print:block" data-testid="tt-print-grid">
                  <TimetableGrid entries={entries} dayCount={shownDays} showDates={false} />
                </div>
                {slots.length === 0 && <p className="mt-4 text-center text-sm text-slate-400 print:hidden">No slots scheduled yet — use “Add Slot” to build the timetable.</p>}
              </div>
            )}
          </Card>
        </div>

        {/* Underneath the grid. The Quick Actions card repeated the four buttons
            at the top of the page, so it is gone. */}
        <div className="grid gap-6 lg:grid-cols-2">
          <Card>
            <h2 className="font-semibold text-ink-900">Timetable Summary</h2>
            <div className="mt-4 space-y-3 text-sm">
              <div className="flex items-center justify-between"><span className="text-ink-700">Slots scheduled</span><span className="font-semibold text-ink-800">{teachingSlots.length}</span></div>
              <div className="flex items-center justify-between"><span className="text-ink-700">Distinct subjects</span><span className="font-semibold text-ink-800">{distinctSubjects}</span></div>
              <div className="flex items-center justify-between"><span className="text-ink-700">Teachers assigned</span><span className="font-semibold text-ink-800">{distinctTeachers}</span></div>
              <div className="flex items-center justify-between"><span className="text-ink-700">Slots without teacher</span><span className={`font-semibold ${teachingSlots.filter((s) => !s.teacher_id).length ? "text-orange-500" : "text-ink-800"}`}>{teachingSlots.filter((s) => !s.teacher_id).length}</span></div>
            </div>
          </Card>
        </div>
      </div>

      {modal === "generate" && (
        <FormModal
          title="AI Generate Timetable"
          subtitle={`Auto-build the weekly schedule for ${label} from your subjects & staff. Each subject is assigned to a teacher who actually teaches it (from their subject mapping), avoiding clashes. This replaces the current timetable.`}
          submitLabel={generateMut.isPending ? "Generating…" : "Generate Timetable"}
          submitIcon={<Sparkles className="h-4 w-4" />}
          fields={[
            { name: "periods_per_day", label: "Periods per day", type: "number", defaultValue: "8" },
            { name: "days", label: "Days per week", type: "number", defaultValue: "6" },
            { name: "start_hour", label: "First period starts (hour)", type: "number", defaultValue: "8" },
            { name: "period_minutes", label: "Period length (mins)", type: "number", defaultValue: "45" },
            { name: "lunch_after", label: "Lunch after period", type: "number", defaultValue: "4" },
            { name: "lunch_minutes", label: "Lunch length (mins)", type: "number", defaultValue: "30" },
          ]}
          onClose={() => setModal(null)}
          onSubmit={(v) => {
            if (!sectionId) return notify("Pick a class & section first");
            generateMut.mutate({
              section_id: sectionId,
              periods_per_day: Number(v.periods_per_day) || 8,
              days: Number(v.days) || 6,
              start_hour: Number(v.start_hour) || 8,
              period_minutes: Number(v.period_minutes) || 45,
              lunch_after: v.lunch_after === "" ? 4 : Number(v.lunch_after),
              lunch_minutes: v.lunch_minutes === "" ? 30 : Number(v.lunch_minutes),
              overwrite: true,
            });
          }}
        />
      )}

      {modal === "slot" && (
        <FormModal
          title="Add Slot"
          subtitle={`Schedule a period for ${label}`}
          submitLabel={createMut.isPending ? "Saving…" : "Add Slot"}
          submitIcon={<PlusCircle className="h-4 w-4" />}
          fields={[
            { name: "day", label: "Day", type: "select", options: DAYS },
            { name: "period_no", label: "Period No.", type: "number", required: true, placeholder: "1" },
            { name: "subject", label: "Subject", type: "select", options: classSubjects.map((s) => s.name), full: true },
            { name: "teacher", label: "Teacher", type: "select", options: teacherOptions, full: true },
            { name: "start_time", label: "Start Time", type: "time" },
            { name: "end_time", label: "End Time", type: "time" },
          ]}
          error={slotError}
          onClose={() => { setModal(null); setSlotError(""); }}
          onSubmit={addSlot}
        />
      )}

      {/* Edit one period, opened by clicking it in the grid. Every field the
          period has, so a principal can move it to another day or hour as well
          as change who teaches it — which is what "edit day-wise and
          period-wise" asks for. */}
      {editing && (
        <FormModal
          title="Edit period"
          subtitle={`${DAYS[editing.day_of_week] ?? ""} · ${
            editing.start_time ? `${fmtTime(editing.start_time)}–${fmtTime(editing.end_time)}` : `Period ${editing.period_no}`
          } · ${label}`}
          submitLabel={editMut.isPending ? "Saving…" : "Save changes"}
          submitIcon={<Check className="h-4 w-4" />}
          fields={[
            { name: "day", label: "Day", type: "select", options: DAYS,
              defaultValue: DAYS[editing.day_of_week] ?? "Monday" },
            { name: "period_no", label: "Period No.", type: "number", required: true,
              defaultValue: String(editing.period_no) },
            { name: "subject", label: "Subject", type: "select", options: classSubjects.map((x) => x.name), full: true,
              defaultValue: editing.subject_id ? subjectName.get(editing.subject_id) ?? "" : "" },
            { name: "teacher", label: "Teacher", type: "select", options: teacherOptions, full: true,
              defaultValue: teacherLabelFor(editing, editing.subject_id ? subjectName.get(editing.subject_id) ?? "" : "") },
            { name: "start_time", label: "Start Time", type: "time", defaultValue: fmtTime(editing.start_time) },
            { name: "end_time", label: "End Time", type: "time", defaultValue: fmtTime(editing.end_time) },
          ]}
          error={slotError}
          onClose={() => { setEditing(null); setSlotError(""); }}
          onSubmit={saveEdit}
        />
      )}

      {/* An empty cell, opened the same way — the day and the hours come from
          where it was clicked, so only the subject and teacher are left to
          choose. */}
      {placing && (
        <FormModal
          title="Add period"
          subtitle={`${DAYS[placing.day_of_week] ?? ""} · ${
            placing.start_time ? `${fmtTime(placing.start_time)}–${fmtTime(placing.end_time)}` : ""
          } · ${label}`}
          submitLabel={createMut.isPending ? "Saving…" : "Add period"}
          submitIcon={<PlusCircle className="h-4 w-4" />}
          fields={[
            { name: "day", label: "Day", type: "select", options: DAYS,
              defaultValue: DAYS[placing.day_of_week] ?? "Monday" },
            { name: "period_no", label: "Period No.", type: "number", required: true,
              defaultValue: placing.period_no != null ? String(placing.period_no) : "" },
            { name: "subject", label: "Subject", type: "select", options: classSubjects.map((x) => x.name), full: true },
            { name: "teacher", label: "Teacher", type: "select", options: teacherOptions, full: true },
            { name: "start_time", label: "Start Time", type: "time", defaultValue: fmtTime(placing.start_time) },
            { name: "end_time", label: "End Time", type: "time", defaultValue: fmtTime(placing.end_time) },
          ]}
          error={slotError}
          onClose={() => { setPlacing(null); setSlotError(""); }}
          onSubmit={addSlot}
        />
      )}

      {confirmDel && (
        <ConfirmModal
          title="Remove this period?"
          tone="danger"
          confirmLabel={delMut.isPending ? "Removing…" : "Remove"}
          confirmIcon={<X className="h-4 w-4" />}
          message={<>{DAYS[confirmDel.day_of_week]} · Period {confirmDel.period_no} · <span className="font-semibold text-ink-800">{confirmDel.subject_id ? subjectName.get(confirmDel.subject_id) ?? "—" : confirmDel.label ?? "Break"}</span>{confirmDel.teacher_id ? ` (${staffName.get(confirmDel.teacher_id) ?? ""})` : ""} will be removed from {label}.</>}
          onClose={() => setConfirmDel(null)}
          onConfirm={() => delMut.mutate(confirmDel.id)}
        />
      )}

      <Toast message={toast} />
    </>
  );
}
