"use client";

/**
 * Schedule Online Class — the create screen for the Online Class module.
 *
 * Backed by `/api/erp/online-classes`. Scheduling a class books a Zoom meeting
 * server-side and stores the join URL it returns — the browser never holds a
 * Zoom credential and never invents a link.
 *
 * Each row keeps BOTH the ids it was picked with and the labels shown at the
 * time. The ids are the real relationships; the labels are what the list
 * renders, so a teacher who later leaves or a subject that is renamed doesn't
 * turn a past schedule into a row of dashes.
 *
 * Creating happens in the form on the page; editing opens the same fields in a
 * modal. `ClassFields` is that shared body, so the two cannot drift apart.
 */

import { useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import {
  api, fetchAllPages,
  type OnlineClassInput, type OnlineClassRow,
} from "@skolar/api";
import { ConfirmModal, ModalShell, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { SearchSelect } from "@principal/components/SearchSelect";
import { useOnlineClasses } from "@principal/lib/online-classes";
import { OnlineClassesList } from "@principal/components/OnlineClassesList";
import { useAuth } from "@principal/lib/auth";
import { compareClasses } from "@principal/lib/class-order";

/** Every box on the form: white, a slate-200 border, slate-800 text and a
 *  slate-400 placeholder (the Teacher picker is given the same, see below). */
const inp =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** A date or time box beside the selects: the same 42px height (the native
 *  field drew 44px) and its calendar / clock icon grey like their chevrons -
 *  it was black, the one dark icon on the form (sheet round 11, BUG-28). */
const pickerInp = "h-[42px] [&::-webkit-calendar-picker-indicator]:cursor-pointer [&::-webkit-calendar-picker-indicator]:opacity-40";

/** Everything the form collects, before it is turned into a stored row. */
type FormState = {
  title: string;
  sessionId: string;
  classId: string;
  sectionId: string;
  date: string;
  teacherId: string;
  subjectId: string;
  startTime: string;
  endTime: string;
};

/** Today as YYYY-MM-DD in the school's own timezone — the floor for a class
 *  date. toISOString() would be UTC and reads as yesterday for most of India's
 *  evening. */
function todayISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The clock now as HH:MM, to compare with <input type="time"> values. */
function nowHHMM(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** The server's limit (OnlineClassBase.title). */
const TITLE_MAX = 256;
const PASSED = "That time has already passed — pick a later slot.";

const EMPTY_FORM: FormState = {
  title: "", sessionId: "", classId: "", sectionId: "", date: "",
  teacherId: "", subjectId: "", startTime: "", endTime: "",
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
        // Disabled (Section before a class is picked) it keeps the white box
        // and grey placeholder of the others: it was the one grey box on the
        // form (sheet round 12, BUG-28). The placeholder says why it waits.
        className={`${inp} appearance-none pr-9 disabled:cursor-not-allowed disabled:opacity-100 ${value ? "" : "text-slate-400"}`}
      >
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.id} value={o.id} className="text-slate-800">{o.name}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

/**
 * One native time field, rendered in 12-hour form.
 *
 * `<input type="time">` picks its display format from the browser's language,
 * which here gives a 24h spinner with no meridiem. `lang="en-US"` switches it to
 * "03:30 PM" while staying one field you can type into or step with the arrow
 * keys. The value is 24h "HH:MM" either way.
 *
 * Firefox reads the OS locale and ignores `lang`; on a 24h system it keeps
 * showing 24h. The stored time is identical, so that is a display difference.
 */
function TimeField({ value, onChange, min }: { value: string; onChange: (v: string) => void; min?: string }) {
  return (
    <input type="time" lang="en-US" value={value} min={min}
      onChange={(e) => onChange(e.target.value)} className={`${inp} ${pickerInp} ${value ? "" : "text-slate-400"}`} />
  );
}

type Opt = { id: string; name: string };
type Lists = {
  sessions: Opt[];
  classes: Opt[];
  sectionsFor: (classId: string) => Opt[];
  subjectsFor: (classId: string) => Opt[];
  teachers: { value: string; label: string }[];
  loading: { sessions: boolean; classes: boolean; subjects: boolean; teachers: boolean };
  subjectsFailed: boolean;
};

/**
 * The form body, shared by the create card and the edit modal.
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
        <p className="mt-1 text-xs text-slate-400">What students see in their list and in the reminder.</p>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <Lbl req>Session</Lbl>
          <Sel
            value={form.sessionId} onChange={(v) => set({ sessionId: v })} options={lists.sessions}
            placeholder={lists.loading.sessions ? "Loading…" : lists.sessions.length ? "Select Session…" : "No sessions configured"}
          />
        </div>
        <div>
          <Lbl req>Class</Lbl>
          {/* Changing the class invalidates both: a section under the old class
              and a subject that class is not taught would otherwise stay set. */}
          <Sel
            value={form.classId} onChange={(v) => set({ classId: v, sectionId: "", subjectId: "" })} options={lists.classes}
            placeholder={lists.loading.classes ? "Loading…" : lists.classes.length ? "Select Class…" : "No classes configured"}
          />
        </div>
        <div>
          <Lbl req>Section</Lbl>
          <Sel
            value={form.sectionId} onChange={(v) => set({ sectionId: v })} options={sections} disabled={!form.classId}
            placeholder={!form.classId ? "Select a class first" : sections.length ? "Select Section…" : "No sections in this class"}
          />
        </div>
        <div>
          <Lbl req>Date</Lbl>
          {/* A class cannot be held before today, so the picker does not offer it.
              The API refuses a past date too — this only saves the round trip. */}
          {/* Empty, it reads grey like the selects beside it (sheet round 9, BUG-28). */}
          <input type="date" min={todayISO()} value={form.date} onChange={(e) => set({ date: e.target.value })} className={`${inp} ${pickerInp} ${form.date ? "" : "text-slate-400"}`} />
        </div>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <Lbl req>Teacher Name</Lbl>
          <SearchSelect
            value={form.teacherId}
            onChange={(v) => set({ teacherId: v })}
            options={lists.teachers}
            placeholder={lists.loading.teachers ? "Loading…" : "Search teacher by name or ID…"}
            emptyText="No employee matches"
            // The picked name in the selects' slate-800, not ink navy, and no
            // clear X - no other box has one and the field is required (BUG-28).
            valueClassName="text-slate-800"
            clearable={false}
          />
        </div>
        <div>
          <Lbl req>Subject Name</Lbl>
          <Sel
            value={form.subjectId} onChange={(v) => set({ subjectId: v })} options={subjects}
            placeholder={
              lists.loading.subjects ? "Loading…"
                : lists.subjectsFailed ? "Couldn't load subjects"
                : subjects.length ? "Select Subject…" : "No subjects configured"
            }
          />
        </div>
        <div>
          <Lbl req>Start Time</Lbl>
          <TimeField value={form.startTime} onChange={(v) => set({ startTime: v })} />
        </div>
        <div>
          <Lbl req>End Time</Lbl>
          <TimeField value={form.endTime} onChange={(v) => set({ endTime: v })} min={form.startTime || undefined} />
        </div>
      </div>

    </>
  );
}

export default function ScheduleOnlineClassPage() {
  const [toast, notify] = useToast();
  const store = useOnlineClasses();
  const rows = store.rows;

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const set = (patch: Partial<FormState>) => setForm((f) => ({ ...f, ...patch }));
  const [editRow, setEditRow] = useState<OnlineClassRow | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  // Whose login is still an active member here: a teacher removed or suspended
  // keeps an "active" staff record but cannot sign in to host (OC-007).
  const schoolId = useAuth().activeSchool?.school_id ?? "";
  const membersQ = useQuery({
    queryKey: ["rbac-members-all", schoolId],
    queryFn: () => fetchAllPages((l, o) => api.rbacMembers(schoolId, l, o)),
    enabled: !!schoolId,
  });
  // Read the whole catalogue and narrow here rather than asking the API for
  // `class_id=<id>`. A school that has never scoped its subjects stores them
  // with class_id NULL — they belong to every class — and a server-side filter
  // drops exactly those, leaving the field empty with subjects plainly on file.
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });

  const activeLogins = useMemo(
    () => new Set((membersQ.data?.items ?? []).filter((m) => m.status === "active").map((m) => m.user_id)),
    [membersQ.data],
  );
  const lists: Lists = useMemo(() => ({
    sessions: (yearsQ.data?.items ?? []).map((y) => ({ id: y.id, name: y.is_current ? `${y.name} (current)` : y.name })),
    classes: [...(classesQ.data?.items ?? [])]
      .sort(compareClasses)
      .map((c) => ({ id: c.id, name: c.name })),
    sectionsFor: (classId: string) => (sectionsQ.data?.items ?? [])
      .filter((s) => s.class_id === classId)
      .map((s) => ({ id: s.id, name: `Section ${s.name}` })),
    // A subject counts for a class when it is filed under it, or under no class
    // at all (school-wide). The catalogue also carries one row per class a
    // subject is taught in, so dedupe by name and keep the first id.
    subjectsFor: (classId: string) => [...new Map(
      (subjectsQ.data?.items ?? [])
        .filter((s) => !s.class_id || !classId || s.class_id === classId)
        .map((s) => [s.name, { id: s.id, name: s.name }]),
    ).values()].sort((a, b) => a.name.localeCompare(b.name)),
    // Type-to-search rather than a native select: a full staff list runs to
    // hundreds of names, and the employee no. is searchable alongside the name.
    teachers: (staffQ.data?.items ?? [])
      .filter((s) => s.status === "active")
      // A staff member with no login is listed as before; one whose login is no
      // longer an active member here is not. Until the members load, nobody is held back.
      .filter((s) => !s.user_id || !membersQ.data || activeLogins.has(s.user_id))
      .map((s) => {
        const name = `${s.first_name} ${s.last_name ?? ""}`.trim();
        return { value: s.id, label: s.employee_no ? `${name} (${s.employee_no})` : name };
      }),
    loading: {
      sessions: yearsQ.isLoading, classes: classesQ.isLoading,
      subjects: subjectsQ.isLoading, teachers: staffQ.isLoading,
    },
    subjectsFailed: subjectsQ.isError,
  }), [yearsQ.data, yearsQ.isLoading, classesQ.data, classesQ.isLoading, sectionsQ.data,
       subjectsQ.data, subjectsQ.isLoading, subjectsQ.isError, staffQ.data, staffQ.isLoading,
       membersQ.data, activeLogins]);

  /** Validate, and turn a FormState into the row to store. Null = a message went out. */
  function toData(f: FormState): OnlineClassInput | null {
    if (!f.title.trim()) { notify("Meeting title is required"); return null; }
    // The server refuses it too, but in its own words ("title: String should have…", OC-012).
    if (f.title.trim().length > TITLE_MAX) { notify(`Meeting title can be at most ${TITLE_MAX} characters`); return null; }
    if (!f.sessionId) { notify("Session is required"); return null; }
    if (!f.classId) { notify("Class is required"); return null; }
    if (!f.sectionId) { notify("Section is required"); return null; }
    if (!f.date) { notify("Date is required"); return null; }
    // A class scheduled into the past was accepted, booked a meeting room and
    // filed itself as already completed — a lesson nobody could attend.
    if (f.date < todayISO()) { notify("The class date is in the past — pick today or a later date"); return null; }
    if (!f.teacherId) { notify("Teacher name is required"); return null; }
    if (!f.subjectId) { notify("Subject name is required"); return null; }
    if (!f.startTime) { notify("Start time is required"); return null; }
    if (!f.endTime) { notify("End time is required"); return null; }
    // Same-day class, so a plain string compare is the whole check: both values
    // are zero-padded 24h from <input type="time">.
    if (f.endTime <= f.startTime) { notify("End time must be after the start time"); return null; }
    // Today with an end already gone (OC-014). On the END, as the server checks,
    // so a class already under way can still be edited.
    if (f.date === todayISO() && f.endTime <= nowHHMM()) { notify(PASSED); return null; }

    const name = (list: Opt[], id: string) => list.find((o) => o.id === id)?.name ?? "";
    return {
      title: f.title.trim(),
      academic_year_id: f.sessionId, session_name: name(lists.sessions, f.sessionId),
      class_id: f.classId, class_name: name(lists.classes, f.classId),
      section_id: f.sectionId, section_name: name(lists.sectionsFor(f.classId), f.sectionId),
      class_date: f.date,
      teacher_id: f.teacherId, teacher_name: lists.teachers.find((t) => t.value === f.teacherId)?.label ?? "",
      subject_id: f.subjectId, subject_name: name(lists.subjectsFor(f.classId), f.subjectId),
      start_time: f.startTime, end_time: f.endTime,
    };
  }

  // Set at once on the first click. store.saving only changes on the next
  // render, so a quick double-click sent two creates before it did (OC-018).
  const busy = useRef(false);

  async function submit() {
    const data = toData(form);
    if (!data || store.saving || busy.current) return;
    busy.current = true;
    try {
      await store.create(data);
      notify("Online class scheduled ✓");
      // The session and class usually stay put while a principal enters several
      // classes in a row, so only the per-class fields are cleared.
      setForm((f) => ({ ...EMPTY_FORM, sessionId: f.sessionId, classId: f.classId }));
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't schedule the online class");
    } finally {
      busy.current = false;
    }
  }

  async function saveEdit(next: FormState) {
    const data = toData(next);
    if (!data || !editRow || store.saving || busy.current) return;
    busy.current = true;
    try {
      await store.update({ id: editRow.id, body: data });
      notify("Online class updated ✓");
      setEditRow(null);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't update the online class");
    } finally {
      busy.current = false;
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const { id, title: gone } = pendingDelete;
    setPendingDelete(null);
    try {
      await store.remove(id);
      if (editRow?.id === id) setEditRow(null);
      notify(`${gone || "Online class"} deleted ✓`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't delete the online class");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Schedule Online Class"}</PageTitle>

      {/* Create */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-slate-900">Create Online Class</h2>

        <ClassFields form={form} set={set} lists={lists} />

        <div className="mt-5 flex items-center justify-end border-t border-slate-100 pt-5">
          <button
            onClick={submit}
            disabled={store.saving}
            className="inline-flex h-11 items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-8 text-sm font-semibold text-white transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {store.saving ? "Saving…" : "Submit"}
          </button>
        </div>
      </section>

      {/* Every online class, with its status, the filters and Edit / Delete:
          what All Scheduled Online Classes showed is here now (BUG-29). */}
      <OnlineClassesList
        notify={notify}
        onEdit={setEditRow}
        onDelete={(r) => setPendingDelete({ id: r.id, title: r.title ?? "" })}
      />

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
          message={<>Delete <strong>{pendingDelete.title || "this online class"}</strong>? The schedule is removed for everyone.</>}
          confirmLabel="Delete"
          tone="danger"
          onClose={() => setPendingDelete(null)}
          onConfirm={confirmDelete}
        />
      )}

      <Toast message={toast} />
    </div>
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
    teacherId: row.teacher_id ?? "",
    subjectId: row.subject_id ?? "",
    startTime: row.start_time ?? "",
    endTime: row.end_time ?? "",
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
            className="inline-flex h-11 items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {saving ? "Saving…" : "Update"}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
