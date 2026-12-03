"use client";

/**
 * Online Class — a teacher scheduling and running their own live sessions.
 *
 * Same rows as the principal's Online Class module: one `online-class` record
 * store, so a class a teacher schedules here appears on All Scheduled Online
 * Classes without anything having to sync.
 *
 * Scoped to the signed-in teacher rather than the school. They are stamped as
 * the teacher on anything they create, and the class/section pickers offer what
 * they actually teach — a staff portal that let one teacher rewrite another's
 * timetable would be a mistake, not a feature.
 *
 * The list below is their own because the API says so: records for a teaching
 * module come back filtered to rows the caller created unless they hold
 * ERP_MANAGE. Nothing here has to filter, and nothing here could be bypassed.
 */

import { useEffect, useMemo, useState } from "react";
import Link from "@staff/link";
import { useRouter } from "@staff/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  Check, ChevronDown, Circle, Copy, ExternalLink, Loader2, Pencil, Radio, Trash2, Video,
} from "lucide-react";
import {
  ONLINE_CLASS_STATUS_BADGE, ONLINE_CLASS_STATUS_LABEL,
  api, classStatus, classWindow, fmtClassDate, fmtClassTime, linkNote, meetingLink, noticeSummary,
  type ClassStatus, type OnlineClassInput, type OnlineClassRow,
} from "@skolar/api";
import { Card, EmptyState, PageHeader, Spinner } from "@staff/components/ui";
import { ConfirmModal, ModalShell, Toast, useToast } from "@staff/components/actions";
import { useStaff } from "@staff/lib/hooks";
import { useOnlineClasses } from "@staff/lib/online-classes";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type FormState = {
  title: string;
  sessionId: string;
  classId: string;
  sectionId: string;
  date: string;
  subjectId: string;
  startTime: string;
  endTime: string;
  record: boolean;
};

const EMPTY_FORM: FormState = {
  title: "", sessionId: "", classId: "", sectionId: "", date: "",
  subjectId: "", startTime: "", endTime: "", record: false,
};

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}

function Sel({ value, onChange, options, placeholder, disabled }: {
  value: string; onChange: (v: string) => void;
  options: { id: string; name: string }[]; placeholder: string; disabled?: boolean;
}) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className={`${inp} appearance-none pr-9 disabled:cursor-not-allowed disabled:bg-slate-50 ${value ? "" : "text-slate-400"}`}
      >
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.id} value={o.id} className="text-slate-800">{o.name}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

/** `lang="en-US"` is what makes the native field read "03:30 PM" — see the
 *  principal portal's copy for why the locale default is not enough. */
function TimeField({ value, onChange, min }: { value: string; onChange: (v: string) => void; min?: string }) {
  return <input type="time" lang="en-US" value={value} min={min} onChange={(e) => onChange(e.target.value)} className={inp} />;
}

type Opt = { id: string; name: string };
type Lists = {
  sessions: Opt[];
  classes: Opt[];
  sectionsFor: (classId: string) => Opt[];
  subjectsFor: (classId: string) => Opt[];
  teacherName: string;
  loading: { sessions: boolean; classes: boolean; subjects: boolean };
};

/**
 * The form body, shared by the schedule card and the edit modal.
 *
 * Owns no state: the caller holds a FormState and passes it down, which is what
 * lets one set of fields serve both without the two drifting apart.
 */
function ClassFields({ form, set, lists }: {
  form: FormState;
  set: (patch: Partial<FormState>) => void;
  lists: Lists;
}) {
  const sections = lists.sectionsFor(form.classId);
  const subjects = lists.subjectsFor(form.classId);

  return (
    <>
      <div>
        <Lbl req>Meeting Title</Lbl>
        <input
          value={form.title}
          onChange={(e) => set({ title: e.target.value })}
          placeholder="e.g. Chapter 5 revision — Trigonometry"
          className={inp}
        />
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <Lbl req>Session</Lbl>
          <Sel value={form.sessionId} onChange={(v) => set({ sessionId: v })} options={lists.sessions}
            placeholder={lists.loading.sessions ? "Loading…" : lists.sessions.length ? "Select Session…" : "No sessions configured"} />
        </div>
        <div>
          <Lbl req>Class</Lbl>
          {/* Changing the class invalidates both: a section under the old class
              and a subject that class is not taught would otherwise stay set. */}
          <Sel value={form.classId} onChange={(v) => set({ classId: v, sectionId: "", subjectId: "" })} options={lists.classes}
            placeholder={lists.loading.classes ? "Loading…" : lists.classes.length ? "Select Class…" : "No classes configured"} />
        </div>
        <div>
          <Lbl req>Section</Lbl>
          <Sel value={form.sectionId} onChange={(v) => set({ sectionId: v })} options={sections} disabled={!form.classId}
            placeholder={!form.classId ? "Pick a class first" : sections.length ? "Select Section…" : "No sections in this class"} />
        </div>
        <div>
          <Lbl req>Date</Lbl>
          {/* A session people are meant to turn up to cannot be in the past.
              The field had no `min`, so a date over a month gone was accepted
              with no warning and then listed under "Scheduled". */}
          <input type="date" min={new Date().toISOString().slice(0, 10)} value={form.date} onChange={(e) => set({ date: e.target.value })} className={inp} />
        </div>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <Lbl req>Subject</Lbl>
          <Sel value={form.subjectId} onChange={(v) => set({ subjectId: v })} options={subjects}
            placeholder={lists.loading.subjects ? "Loading…" : subjects.length ? "Select Subject…" : "No subjects configured"} />
        </div>
        <div>
          <Lbl req>Start Time</Lbl>
          <TimeField value={form.startTime} onChange={(v) => set({ startTime: v })} />
        </div>
        <div>
          <Lbl req>End Time</Lbl>
          <TimeField value={form.endTime} onChange={(v) => set({ endTime: v })} min={form.startTime || undefined} />
        </div>
        <div>
          <Lbl>Teacher</Lbl>
          {/* Fixed, not a picker: this schedules YOUR class. */}
          <input value={lists.teacherName} readOnly className={`${inp} bg-slate-50 text-slate-500`} />
        </div>
      </div>
    </>
  );
}

export default function TeacherOnlineClassPage() {
  const [toast, notify] = useToast();
  const staffQ = useStaff();
  const teacherId = staffQ.data?.id ?? null;
  const teacherName = staffQ.data
    ? `${staffQ.data.first_name} ${staffQ.data.last_name ?? ""}`.trim()
    : "";

  const store = useOnlineClasses();
  const router = useRouter();
  const cfgQ = useQuery({ queryKey: ["classroom-config"], queryFn: () => api.classroomConfig() });
  const live = !!cfgQ.data?.live;
  const [recordNow, setRecordNow] = useState(false);
  const [goingLive, setGoingLive] = useState<string | null>(null);

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });
  const ttQ = useQuery({
    queryKey: ["my-timetable", teacherId],
    queryFn: () => api.timetableByTeacher(teacherId!),
    enabled: !!teacherId,
  });

  // The sections this teacher actually stands in front of: anything on their
  // timetable, plus any section they are the class teacher of. A teacher with
  // neither yet falls back to the whole school rather than being locked out of
  // the screen — the same rule Assignments uses.
  const mySections = useMemo(() => {
    const all = sectionsQ.data?.items ?? [];
    const ids = new Set<string>();
    (ttQ.data?.items ?? []).forEach((s) => { if (s.section_id) ids.add(s.section_id); });
    all.forEach((s) => { if (teacherId && (s.class_teacher_id === teacherId || s.assistant_teacher_id === teacherId)) ids.add(s.id); });
    return ids.size ? all.filter((s) => ids.has(s.id)) : all;
  }, [sectionsQ.data, ttQ.data, teacherId]);

  const classById = useMemo(
    () => new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name])),
    [classesQ.data],
  );
  const myClasses = useMemo(() => {
    // First-seen order of the sections, which /sections returns in class
    // teaching order (Nursery, LKG, UKG, Class 1 … 12). A text sort put
    // Class 10 before Class 2 (Teacher BUG-005).
    const ids = [...new Set(mySections.map((s) => s.class_id))];
    return ids.map((id) => ({ id, name: classById.get(id) ?? "Class" }));
  }, [mySections, classById]);

  // Today's periods on this teacher's timetable (0 = Monday), in order — each
  // one a class they can start live right now.
  const today = (now.getDay() + 6) % 7;
  const sectionName = useMemo(() => {
    const m = new Map<string, string>();
    (sectionsQ.data?.items ?? []).forEach((s) => m.set(s.id, `${classById.get(s.class_id) ?? "Class"} ${s.name}`));
    return m;
  }, [sectionsQ.data, classById]);
  const subjectName = useMemo(
    () => new Map((subjectsQ.data?.items ?? []).map((s) => [s.id, s.name])),
    [subjectsQ.data],
  );
  const todays = useMemo(
    () => (ttQ.data?.items ?? [])
      .filter((s) => s.day_of_week === today && !s.is_break && s.section_id)
      .sort((a, b) => a.period_no - b.period_no),
    [ttQ.data, today],
  );

  async function goLive(slotId: string) {
    setGoingLive(slotId);
    try {
      const row = await api.goLive({ timetable_slot_id: slotId, record: recordNow });
      router.push(`/online-class/live/${row.id}`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't start the class");
      setGoingLive(null);
    }
  }

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const set = (patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch }));

  const lists: Lists = useMemo(() => ({
    sessions: (yearsQ.data?.items ?? []).map((y) => ({ id: y.id, name: y.name })),
    classes: myClasses,
    sectionsFor: (classId: string) => mySections
      .filter((s) => s.class_id === classId)
      .map((s) => ({ id: s.id, name: `Section ${s.name}` })),
    // A subject counts for a class when it is filed under it, or under no class
    // at all (school-wide) — a school that never scoped its subjects stores them
    // with class_id NULL, and filtering those out empties the field.
    subjectsFor: (classId: string) => [...new Map(
      (subjectsQ.data?.items ?? [])
        .filter((s) => !s.class_id || !classId || s.class_id === classId)
        .map((s) => [s.name, { id: s.id, name: s.name }]),
    ).values()].sort((a, b) => a.name.localeCompare(b.name)),
    teacherName,
    loading: {
      sessions: yearsQ.isLoading,
      classes: sectionsQ.isLoading || ttQ.isLoading,
      subjects: subjectsQ.isLoading,
    },
  }), [yearsQ.data, yearsQ.isLoading, myClasses, mySections, subjectsQ.data,
       subjectsQ.isLoading, sectionsQ.isLoading, ttQ.isLoading, teacherName]);

  // Most imminent first: ongoing, then upcoming, then the most recently held.
  // Already only this teacher's rows — see the note at the top of the file.
  const allRows = useMemo(() => {
    const rank: Record<ClassStatus, number> = { ongoing: 0, scheduled: 1, completed: 2 };
    return store.rows
      .map((r) => ({ row: r, status: classStatus(r, now), at: classWindow(r)?.start?.getTime() ?? 0 }))
      .sort((a, b) => {
        if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
        return a.status === "completed" ? b.at - a.at : a.at - b.at;
      });
  }, [store.rows, now]);
  // One page for online classes (Teacher BUG-003): All Scheduled Online Classes
  // repeated this list without its actions, so its filters and search live here.
  const [statusFilter, setStatusFilter] = useState<ClassStatus | "all">("all");
  const [classSearch, setClassSearch] = useState("");
  const counts = useMemo(() => {
    const c: Record<ClassStatus, number> = { scheduled: 0, ongoing: 0, completed: 0 };
    allRows.forEach((o) => { c[o.status]++; });
    return c;
  }, [allRows]);
  const myRows = useMemo(() => {
    const q = classSearch.trim().toLowerCase();
    return allRows.filter(({ row: r, status }) => (statusFilter === "all" || status === statusFilter)
      && (!q || [r.title, r.class_name, r.section_name, r.subject_name].some((v) => (v ?? "").toLowerCase().includes(q))));
  }, [allRows, statusFilter, classSearch]);

  const [editRow, setEditRow] = useState<OnlineClassRow | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  function toData(f: FormState): OnlineClassInput | null {
    if (!teacherId) { notify("Your login isn't linked to a staff record yet."); return null; }
    if (!f.title.trim()) { notify("Meeting title is required"); return null; }
    if (!f.sessionId) { notify("Session is required"); return null; }
    if (!f.classId) { notify("Class is required"); return null; }
    if (!f.sectionId) { notify("Section is required"); return null; }
    if (!f.date) { notify("Date is required"); return null; }
    if (!f.subjectId) { notify("Subject is required"); return null; }
    if (!f.startTime) { notify("Start time is required"); return null; }
    if (!f.endTime) { notify("End time is required"); return null; }
    if (f.endTime <= f.startTime) { notify("End time must be after the start time"); return null; }

    const name = (list: Opt[], id: string) => list.find((o) => o.id === id)?.name ?? "";
    return {
      title: f.title.trim(),
      academic_year_id: f.sessionId, session_name: name(lists.sessions, f.sessionId),
      class_id: f.classId, class_name: classById.get(f.classId) ?? "",
      section_id: f.sectionId, section_name: name(lists.sectionsFor(f.classId), f.sectionId),
      class_date: f.date,
      // Always this teacher: the staff portal schedules your own classes.
      teacher_id: teacherId, teacher_name: teacherName,
      subject_id: f.subjectId, subject_name: name(lists.subjectsFor(f.classId), f.subjectId),
      start_time: f.startTime, end_time: f.endTime,
      record: f.record,
    };
  }

  async function submit() {
    const data = toData(form);
    if (!data || store.saving) return;
    try {
      await store.create(data);
      notify("Online class scheduled ✓");
      setForm(EMPTY_FORM);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save the online class");
    }
  }

  async function saveEdit(next: FormState) {
    const data = toData(next);
    if (!data || !editRow || store.saving) return;
    try {
      await store.update({ id: editRow.id, body: data });
      notify("Online class updated ✓");
      setEditRow(null);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't update the online class");
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const { id, title } = pendingDelete;
    setPendingDelete(null);
    try {
      await store.remove(id);
      if (editRow?.id === id) setEditRow(null);
      notify(`${title || "Online class"} deleted ✓`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't delete the online class");
    }
  }

  async function copyLink(rowId: string, url: string) {
    if (!url) return notify("This class has no meeting link");
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(rowId);
      setTimeout(() => setCopiedId((c) => (c === rowId ? null : c)), 1600);
    } catch {
      notify("Couldn't copy — select the link and copy it manually");
    }
  }

  if (staffQ.isLoading) {
    return (
      <>
        <PageHeader title="Online Class" subtitle="Schedule and run your own live sessions." />
        <Spinner />
      </>
    );
  }

  if (!teacherId) {
    return (
      <>
        <PageHeader title="Online Class" subtitle="Schedule and run your own live sessions." />
        <EmptyState
          title="No staff record linked to this login"
          hint="Ask the school office to link your account, then your classes will appear here."
        />
      </>
    );
  }

  return (
    <>
      {/* The subtitle read "Only you and the school office can see them", which
          is not what happens: the section's students see the session on their
          Live Classes page with a working Join button — which is the point of
          scheduling one. A teacher reading the old line could have booked
          something on the assumption the class could not see it, so the promise
          was the defect rather than the visibility. */}
      <PageHeader
        title="Online Class"
        subtitle="Schedule your own live sessions. The class you pick can see and join them."
      />

      {live && (
        <Card className="mb-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h2 className="text-base font-bold text-slate-900">Teach now</h2>
              <p className="text-sm text-slate-500">
                Start a live class for one of today&apos;s periods. The class and their parents are told it is live, in the app and on WhatsApp.
              </p>
            </div>
            {cfgQ.data?.recording && (
              <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
                <input type="checkbox" checked={recordNow} onChange={(e) => setRecordNow(e.target.checked)} />
                Record it
              </label>
            )}
          </div>
          {ttQ.isLoading ? (
            <Spinner />
          ) : todays.length === 0 ? (
            <p className="text-sm text-slate-500">No periods on your timetable today. Schedule a class below instead.</p>
          ) : (
            <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {todays.map((s) => (
                <li key={s.id} className="flex items-center gap-3 rounded-xl border border-slate-100 p-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-slate-50 text-sm font-bold text-slate-600">P{s.period_no}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-slate-900">{(s.subject_id && subjectName.get(s.subject_id)) || s.label || "Period"}</p>
                    <p className="truncate text-xs text-slate-500">
                      {sectionName.get(s.section_id!) ?? "Class"}
                      {s.start_time ? ` · ${fmtClassTime(s.start_time)}${s.end_time ? ` – ${fmtClassTime(s.end_time)}` : ""}` : ""}
                    </p>
                  </div>
                  <button
                    onClick={() => goLive(s.id)}
                    disabled={!!goingLive}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white transition hover:bg-rose-700 disabled:opacity-60"
                  >
                    {goingLive === s.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Circle className="h-3 w-3 fill-current" />}
                    Go live
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      <Card>
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-slate-900">Schedule an Online Class</h2>

        <ClassFields form={form} set={set} lists={lists} />

        <div className="mt-5 flex flex-wrap items-center justify-end gap-4 border-t border-slate-100 pt-5">
          {live && (
            <p className="mr-auto text-sm text-slate-500">
              Runs in the live classroom. The class and their parents are told now, {cfgQ.data?.reminder_minutes ? `${cfgQ.data.reminder_minutes} minutes before, ` : ""}and when it starts.
            </p>
          )}
          {cfgQ.data?.recording && (
            <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
              <input type="checkbox" checked={form.record} onChange={(e) => set({ record: e.target.checked })} />
              Record this class
            </label>
          )}
          <button
            onClick={submit}
            disabled={store.saving}
            className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {store.saving ? "Saving\u2026" : "Schedule"}
          </button>
        </div>
      </Card>

      <div className="mt-6">
        <Card>
          <div id="classes" className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-slate-900">My Online Classes</h2>
            <div className="flex flex-wrap items-center gap-2">
              {([["all", "All", allRows.length], ["ongoing", "Ongoing", counts.ongoing], ["scheduled", "Scheduled", counts.scheduled], ["completed", "Completed", counts.completed]] as const).map(([k, label, n]) => (
                <button key={k} type="button" onClick={() => setStatusFilter(k)} className={`rounded-full px-3 py-1 text-xs font-semibold transition ${statusFilter === k ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"}`}>{label} · {n}</button>
              ))}
              <input value={classSearch} onChange={(e) => setClassSearch(e.target.value)} placeholder="Search classes" aria-label="Search classes" className="h-8 w-40 rounded-lg border border-slate-200 px-3 text-xs outline-none focus:border-brand-500" />
            </div>
          </div>

          {store.isLoading ? (
            <Spinner />
          ) : allRows.length === 0 ? (
            <EmptyState title="Nothing scheduled yet" hint="Classes you schedule above will appear here." />
          ) : myRows.length === 0 ? (
            <EmptyState title="No class matches" hint="Try another filter or search." />
          ) : (
            <ul className="space-y-3">
              {myRows.map(({ row: r, status }) => {
                const url = meetingLink(r);
                const room = r.platform === "classroom";
                const notice = noticeSummary(r.notices?.[r.notices.length - 1]);
                return (
                  <li key={r.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-slate-100 p-4 transition hover:bg-slate-50/60">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">
                      <Video className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                        {r.title || "Online class"}
                        {room && r.status && r.status !== "scheduled" ? (
                          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.status === "live" ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-600"}`}>
                            {r.status === "live" && <Radio className="h-3 w-3" />}
                            {r.status === "live" ? "Live" : r.status === "ended" ? "Ended" : "Cancelled"}
                          </span>
                        ) : (
                          <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${ONLINE_CLASS_STATUS_BADGE[status]}`}>
                            {status === "ongoing" && <Radio className="h-3 w-3" />}
                            {ONLINE_CLASS_STATUS_LABEL[status]}
                          </span>
                        )}
                        {room && r.record && (
                          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                            {r.recording_status === "ready" ? "Recorded" : r.recording_status === "failed" ? "Recording failed" : "Will be recorded"}
                          </span>
                        )}
                      </p>
                      <p className="mt-0.5 text-sm text-slate-500">
                        {[r.class_name, r.section_name, r.subject_name].filter(Boolean).join(" · ")}
                        {" — "}
                        {fmtClassDate(r.class_date)}, {fmtClassTime(r.start_time)} – {fmtClassTime(r.end_time)}
                      </p>
                      {notice && <p className="mt-1 text-xs text-slate-400">{notice}</p>}
                    </div>
                    {room ? (
                      <Link
                        href={`/online-class/live/${r.id}`}
                        className={`inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold text-white transition ${r.status === "live" ? "bg-rose-600 hover:bg-rose-700" : "bg-brand-600 hover:bg-brand-700"}`}
                      >
                        <Video className="h-3.5 w-3.5" />
                        {r.status === "live" ? "Open class" : r.status === "ended" ? (r.recording_status === "ready" ? "Recording" : "Details") : r.status === "cancelled" ? "Details" : "Start"}
                      </Link>
                    ) : (
                    <div className="flex items-center gap-2">
                      <a
                        href={url} target="_blank" rel="noreferrer" title={`${url} — ${linkNote(r)}`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-3 text-xs font-semibold text-white transition hover:bg-brand-700"
                      >
                        <ExternalLink className="h-3.5 w-3.5" /> Join
                      </a>
                      <button
                        onClick={() => copyLink(r.id, url)}
                        title={`Copy ${url}`}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                      >
                        {copiedId === r.id
                          ? <><Check className="h-3.5 w-3.5 text-emerald-600" /> Copied</>
                          : <><Copy className="h-3.5 w-3.5" /> Copy link</>}
                      </button>
                    </div>
                    )}
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => setEditRow(r)}
                        title="Edit" aria-label={`Edit ${r.title || "this online class"}`}
                        className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-600"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => setPendingDelete({ id: r.id, title: r.title ?? "" })}
                        title="Delete" aria-label={`Delete ${r.title || "this online class"}`}
                        className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>

      {editRow && (
        <EditModal
          row={editRow}
          lists={lists}
          saving={store.saving}
          onClose={() => setEditRow(null)}
          onSave={saveEdit}
        />
      )}

      {pendingDelete && (
        <ConfirmModal
          title="Delete online class"
          message={`Delete "${pendingDelete.title || "this online class"}"? It is removed for the whole school.`}
          confirmLabel="Delete"
          tone="danger"
          onClose={() => setPendingDelete(null)}
          onConfirm={confirmDelete}
        />
      )}

      <Toast message={toast} />
    </>
  );
}

/* ---------------- Edit modal ---------------- */

function EditModal({ row, lists, saving, onClose, onSave }: {
  row: OnlineClassRow;
  lists: Lists;
  saving: boolean;
  onClose: () => void;
  onSave: (next: FormState) => void;
}) {
  // Seeded once from the row and edited locally, so closing the modal leaves the
  // stored class untouched. Local state is also what makes the class → section
  // cascade behave: the modal opens with the two already consistent.
  const [form, setForm] = useState<FormState>({
    title: row.title ?? "",
    sessionId: row.academic_year_id ?? "",
    classId: row.class_id ?? "",
    sectionId: row.section_id ?? "",
    date: row.class_date ?? "",
    subjectId: row.subject_id ?? "",
    // Times arrive as HH:MM:SS from the API; <input type="time"> wants HH:MM.
    startTime: (row.start_time ?? "").slice(0, 5),
    endTime: (row.end_time ?? "").slice(0, 5),
    record: !!row.record,
  });
  const set = (patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch }));

  return (
    <ModalShell title="Edit Online Class" subtitle={row.title || undefined} onClose={onClose}>
      <div className="px-6 py-5">
        <ClassFields form={form} set={set} lists={lists} />

        <div className="mt-5 flex items-center justify-end gap-3 border-t border-slate-100 pt-5">
          <button
            onClick={onClose}
            className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            onClick={() => onSave(form)}
            disabled={saving}
            className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-6 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving ? "Saving\u2026" : "Update"}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
