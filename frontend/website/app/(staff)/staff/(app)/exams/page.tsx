"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiFetch, fetchAllPages, schoolToday } from "@skolar/api";
import type { Exam, ExamPaperInput, ExamRecord, Page, Section } from "@skolar/api";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSelect, Pager, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import {
  BarChart3,
  BookOpen,
  CalendarDays,
  ClipboardList,
  FileText,
  Loader2,
  Plus,
  Send,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import { Card, EmptyState, ErrorState, Spinner } from "@staff/components/ui";
import { ConfirmModal, Toast, useToast } from "@staff/components/actions";
import { useSchoolHours, useStaff } from "@staff/lib/hooks";
import { useMyClasses } from "@staff/lib/my-classes";
import { bulkMessage, deleteEach } from "@staff/lib/bulk";
import { TeacherReportCards } from "./report-cards";

const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const EXAM_TYPES = [
  { value: "unit_test", label: "Unit Test" },
  { value: "mid_term", label: "Mid Term" },
  { value: "quarterly", label: "Quarterly" },
  { value: "half_yearly", label: "Half Yearly" },
  { value: "final", label: "Final" },
  { value: "pre_board", label: "Pre-Board" },
  { value: "practical", label: "Practical" },
  { value: "other", label: "Other" },
];
const TERMS = ["Term 1", "Term 2", "Term 3", "Annual"];

/** Midnight today — the cutoff for "upcoming" vs "completed". */
function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function fmtDate(d: string | null) {
  if (!d) return "No date";
  try {
    return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  } catch {
    return d;
  }
}
function fmtRange(start: string | null, end: string | null) {
  if (start && end && start !== end) return `${fmtDate(start)} – ${fmtDate(end)}`;
  return fmtDate(start ?? end);
}

/** One predicate per clickable tile, so a tile's number and the rows it reveals
 *  can never disagree: the count is this run over the exams, the filter is the
 *  same run again.
 *
 *  "Exam Types" is deliberately absent. It counts distinct *types*, not exams,
 *  so there is no set of rows it could reveal — it drives the type menu on the
 *  schedule instead, which is the filter that already existed for it. */
type Tile = "total" | "upcoming" | "completed" | "month";
const TILE_MATCHES: Record<Tile, (e: ExamRecord, today: Date) => boolean> = {
  total: () => true,
  upcoming: (e, today) => statusOfSchedule(e, today) === "Upcoming",
  completed: (e, today) => statusOfSchedule(e, today) === "Completed",
  // Against the same `today` the other tiles use, not a fresh `new Date()` —
  // two clocks a millisecond apart either side of midnight would put an exam in
  // the count but not in the list.
  month: (e, today) => {
    const d = e.start_date ? new Date(e.start_date) : null;
    return !!d && d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth();
  },
};
const TILE_LABEL: Record<Tile, string> = {
  total: "All", upcoming: "Upcoming", completed: "Completed", month: "This month",
};

type ExamStatus = "Upcoming" | "Completed" | "Unscheduled";
const statusStyles: Record<ExamStatus, string> = {
  Upcoming: "bg-emerald-50 text-emerald-700",
  Completed: "bg-slate-100 text-ink-700",
  Unscheduled: "bg-amber-50 text-amber-700",
};

/** Where a scheduled exam sits relative to today. */
function statusOfSchedule(e: ExamRecord, today: Date): ExamStatus {
  const start = e.start_date ?? e.end_date;
  if (!start) return "Unscheduled";
  const end = new Date(e.end_date ?? start);
  return end >= today ? "Upcoming" : "Completed";
}
function statusOfSheet(exam: Exam, today: Date): ExamStatus {
  if (!exam.exam_date) return "Unscheduled";
  return new Date(exam.exam_date) >= today ? "Upcoming" : "Completed";
}

const RESULT_STYLE: Record<string, { label: string; badge: string }> = {
  published: { label: "Published", badge: "bg-emerald-50 text-emerald-700" },
  draft: { label: "Draft", badge: "bg-slate-100 text-ink-700" },
  not_published: { label: "Held back", badge: "bg-amber-50 text-amber-700" },
  upcoming: { label: "Awaited", badge: "bg-blue-50 text-blue-700" },
};

/** Schedule an exam for one of the teacher's own sections. */
function ScheduleModal({
  sections, sectionLabel, onClose, onSubmit, saving,
}: {
  sections: Section[];
  sectionLabel: Record<string, string>;
  onClose: () => void;
  onSubmit: (v: { sectionId: string; name: string; exam_type: string; exam_term: string; start: string; end: string; description: string }) => void;
  saving: boolean;
}) {
  const [v, setV] = useState({
    sectionId: sections[0]?.id ?? "", name: "", exam_type: "unit_test",
    exam_term: "Term 1", start: "", end: "", description: "",
  });
  const set = (patch: Partial<typeof v>) => setV((x) => ({ ...x, ...patch }));
  // No exam starts in the past (Teacher TEST 2 BUG-010), on the school's clock.
  const today = schoolToday(useSchoolHours());

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" onClick={onClose}>
      <div className="h-full w-full overflow-y-auto bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h3 className="font-bold text-ink-900">Schedule Exam</h3>
            <p className="text-xs text-slate-500">Add its papers next. Students and parents are told when you publish the datesheet.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-700"><X className="h-5 w-5" /></button>
        </div>

        <div className="grid gap-4 p-5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Class &amp; Section <span className="text-red-500">*</span></label>
            <select value={v.sectionId} onChange={(e) => set({ sectionId: e.target.value })} className={inp}>
              {sections.length === 0 && <option value="">You have no sections assigned</option>}
              {sections.map((sec) => <option key={sec.id} value={sec.id}>{sectionLabel[sec.id] ?? sec.name}</option>)}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Name <span className="text-red-500">*</span></label>
            <input value={v.name} onChange={(e) => set({ name: e.target.value })} placeholder="e.g. Unit Test 1" className={inp} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Exam Type</label>
            <select value={v.exam_type} onChange={(e) => set({ exam_type: e.target.value })} className={inp}>
              {EXAM_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Exam Term</label>
            <select value={v.exam_term} onChange={(e) => set({ exam_term: e.target.value })} className={inp}>
              {TERMS.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Start Date <span className="text-red-500">*</span></label>
            <input type="date" value={v.start} min={today} onChange={(e) => set({ start: e.target.value })} className={inp} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">End Date <span className="text-red-500">*</span></label>
            <input type="date" value={v.end} min={v.start && v.start > today ? v.start : today} onChange={(e) => set({ end: e.target.value })} className={inp} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Description</label>
            <textarea value={v.description} onChange={(e) => set({ description: e.target.value })} placeholder="What this exam covers — students see this." className={`${inp} min-h-[90px]`} />
          </div>
          <p className="sm:col-span-2 -mt-1 text-xs text-slate-500">Add the subject-wise papers next, so the class gets a datesheet and a hall ticket.</p>
        </div>

        <div className="flex justify-end gap-3 border-t border-slate-100 px-5 py-4">
          <button onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button onClick={() => onSubmit(v)} disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-60">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} Schedule Exam
          </button>
        </div>
      </div>
    </div>
  );
}

/** The datesheet for one exam — subject, when, where and marks. */
function DatesheetDrawer({ exam, classId, onClose, notify }: { exam: ExamRecord; classId: string; onClose: () => void; notify: (m: string) => void }) {
  const qc = useQueryClient();
  const papersQ = useQuery({ queryKey: ["exam-papers", exam.id], queryFn: () => api.examPapers(exam.id) });
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });
  const [rows, setRows] = useState<ExamPaperInput[] | null>(null);
  // Why the last save was refused, kept on the sheet until the next edit. A
  // toast was the only place it went, and it faded in under three seconds
  // while the drawer stayed open - so a clash with another exam read as a
  // Save button that did nothing (TCH-063).
  const [saveError, setSaveError] = useState("");
  // A paper is sat today or later (Teacher TEST 2 BUG-010). A paper already on
  // the sheet keeps its own date, even one that has passed, so a sheet half-way
  // through can still be saved; it cannot be moved to another past day.
  const today = schoolToday(useSchoolHours());
  const savedDate = useMemo(
    () => Object.fromEntries((papersQ.data ?? []).map((p) => [p.id, p.paper_date ?? ""])) as Record<string, string>,
    [papersQ.data],
  );
  const earliestFor = (r: ExamPaperInput) => {
    const was = r.id ? savedDate[r.id] : "";
    return was && was < today ? was : today;
  };

  useEffect(() => {
    if (papersQ.data && rows === null) {
      setRows(papersQ.data.map((p) => ({
        id: p.id, subject_id: p.subject_id, subject_name: p.subject_name, paper_date: p.paper_date,
        start_time: p.start_time, end_time: p.end_time, room: p.room,
        max_marks: p.max_marks, pass_marks: p.pass_marks, position: p.position,
      })));
    }
  }, [papersQ.data, rows]);

  // The exam's class's own subjects, plus any kept school-wide. An exam that
  // can't be placed in a class offers them all rather than none.
  const subjects = (subjectsQ.data?.items ?? []).filter((s) => !s.class_id || !classId || s.class_id === classId);
  const list = rows ?? [];
  const set = (i: number, patch: Partial<ExamPaperInput>) =>
    setRows((r) => (r ?? []).map((row, j) => (j === i ? { ...row, ...patch } : row)));
  // Any change to the sheet - an edit, a paper added or removed - is a new
  // attempt, so the old refusal goes.
  useEffect(() => setSaveError(""), [rows]);

  const saveMut = useMutation({
    mutationFn: () => api.saveExamPapers(exam.id, list.map((r, i) => ({ ...r, position: i }))),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["exam-papers", exam.id] });
      qc.invalidateQueries({ queryKey: ["formal-exams"] });
      notify("Datesheet saved ✓");
      onClose();
    },
    onError: (e) => {
      const why = e instanceof Error ? e.message : "Couldn't save the datesheet";
      setSaveError(why);
      notify(why);
    },
  });

  function save() {
    setSaveError("");
    for (const r of list) {
      if (!r.subject_id && !r.subject_name.trim()) return notify("Every paper needs a subject.");
      if (r.pass_marks > r.max_marks) return notify(`${r.subject_name || "A paper"}: pass marks can't exceed max marks.`);
      if (r.paper_date && r.paper_date < today && r.paper_date !== (r.id ? savedDate[r.id] : "")) {
        const why = `${r.subject_name || "A paper"}: that date has passed. Pick today or a later date.`;
        setSaveError(why);
        return notify(why);
      }
    }
    saveMut.mutate();
  }

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/30" onClick={onClose}>
      <div className="flex h-full w-full flex-col bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 p-5">
          <div>
            <h3 className="text-lg font-bold text-ink-900">Datesheet · {exam.name}</h3>
            <p className="mt-0.5 text-sm text-slate-500">One row per subject. The exam&apos;s dates follow these papers.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {papersQ.isLoading ? (
            <p className="flex items-center gap-2 py-8 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
          ) : list.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-400">No papers yet. Add the first subject below.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="py-2 pr-3">Subject</th><th className="py-2 pr-3">Date</th><th className="py-2 pr-3">From</th>
                    <th className="py-2 pr-3">To</th><th className="py-2 pr-3">Room</th><th className="py-2 pr-3">Max</th>
                    <th className="py-2 pr-3">Pass</th><th className="py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((r, i) => (
                    <tr key={i} className="border-b border-slate-50">
                      <td className="py-2 pr-3">
                        <select
                          value={r.subject_id ?? ""}
                          onChange={(e) => {
                            const sub = subjects.find((x) => x.id === e.target.value);
                            set(i, { subject_id: e.target.value || null, subject_name: sub?.name ?? "" });
                          }}
                          className={`${inp} min-w-[150px]`}
                        >
                          <option value="">Select subject…</option>
                          {subjects.map((sub) => <option key={sub.id} value={sub.id}>{sub.name}</option>)}
                        </select>
                      </td>
                      <td className="py-2 pr-3"><input type="date" value={r.paper_date ?? ""} min={earliestFor(r)} onChange={(e) => set(i, { paper_date: e.target.value || null })} className={`${inp} w-36`} /></td>
                      <td className="py-2 pr-3"><input type="time" value={(r.start_time ?? "").slice(0, 5)} onChange={(e) => set(i, { start_time: e.target.value ? `${e.target.value}:00` : null })} className={`${inp} w-28`} /></td>
                      <td className="py-2 pr-3"><input type="time" value={(r.end_time ?? "").slice(0, 5)} onChange={(e) => set(i, { end_time: e.target.value ? `${e.target.value}:00` : null })} className={`${inp} w-28`} /></td>
                      <td className="py-2 pr-3"><input value={r.room ?? ""} onChange={(e) => set(i, { room: e.target.value || null })} placeholder="Hall A" className={`${inp} w-24`} /></td>
                      <td className="py-2 pr-3"><input type="number" min={1} value={r.max_marks} onChange={(e) => set(i, { max_marks: Number(e.target.value) })} className={`${inp} w-20`} /></td>
                      <td className="py-2 pr-3"><input type="number" min={0} value={r.pass_marks} onChange={(e) => set(i, { pass_marks: Number(e.target.value) })} className={`${inp} w-20`} /></td>
                      <td className="py-2 text-right"><button onClick={() => setRows((rr) => (rr ?? []).filter((_, j) => j !== i))} aria-label="Remove paper" className="grid h-8 w-8 place-items-center rounded-lg text-rose-500 hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <button
            onClick={() => setRows((r) => [...(r ?? []), {
              subject_id: null, subject_name: "", paper_date: exam.start_date && exam.start_date >= today ? exam.start_date : null,
              start_time: "09:00:00", end_time: "12:00:00", room: null,
              max_marks: 100, pass_marks: 33, position: (r ?? []).length,
            }])}
            className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl border border-dashed border-slate-300 px-4 text-sm font-semibold text-ink-700 hover:border-brand-400 hover:text-brand-700"
          >
            <Plus className="h-4 w-4" /> Add paper
          </button>
        </div>

        {saveError && (
          <p role="alert" className="mx-5 mb-0 mt-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
            Not saved: {saveError}
          </p>
        )}
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 p-5">
          <p className="mr-auto text-xs text-slate-400">{list.length} paper{list.length === 1 ? "" : "s"} · saved as one sheet</p>
          <button onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button onClick={save} disabled={saveMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-60">
            {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />} Save datesheet
          </button>
        </div>
      </div>
    </div>
  );
}

export default function ExamsPage() {
  const today = useMemo(() => startOfToday(), []);
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const staffQ = useStaff();
  const teacherId = staffQ.data?.id ?? null;

  // The school's exam calendar — what the principal schedules. This page used to
  // read /api/lms/exams (the mark sheets a teacher creates from the gradebook),
  // so an exam scheduled by the office never appeared for the staff who have to
  // conduct it.
  // Every exam, not the first 100 — the API pages at 100.
  const schedQ = useQuery({
    queryKey: ["formal-exams", "all"],
    queryFn: () => fetchAllPages((limit, offset) => apiFetch<Page<ExamRecord>>(`/api/erp/exams?limit=${limit}&offset=${offset}`)),
  });
  const sheetsQ = useQuery({ queryKey: ["exams"], queryFn: () => api.exams() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });

  const className = useMemo(
    () => Object.fromEntries((classesQ.data?.items ?? []).map((c) => [c.id, c.name])),
    [classesQ.data],
  );
  const sectionLabel = useMemo(
    () => Object.fromEntries((sectionsQ.data?.items ?? []).map((s) => [s.id, `${className[s.class_id] ?? "Class"} ${s.name}`.trim()])),
    [sectionsQ.data, className],
  );
  const subjectName = useMemo(
    () => Object.fromEntries((subjectsQ.data?.items ?? []).map((s) => [s.id, s.name])),
    [subjectsQ.data],
  );

  // The sections this teacher teaches (assignment or timetable) or is class-teacher
  // of — the API's own rule (lib/my-classes). Falls back to all when nothing is assigned yet.
  const my = useMyClasses();
  const mySectionIds = my.sectionIds;

  const mySections = useMemo(
    () => (sectionsQ.data?.items ?? []).filter((sec) => mySectionIds.has(sec.id)),
    [sectionsQ.data, mySectionIds],
  );

  const scheduled = useMemo(() => {
    const all = schedQ.data?.items ?? [];
    if (!mySectionIds.size) return all;
    const myClassIds = new Set(
      (sectionsQ.data?.items ?? []).filter((s) => mySectionIds.has(s.id)).map((s) => s.class_id),
    );
    // A class-year exam carries no section: it applies to every section of its
    // class, so match on the class instead.
    return all.filter((e) => (e.section_id ? mySectionIds.has(e.section_id) : !!e.class_id && myClassIds.has(e.class_id)));
  }, [schedQ.data, mySectionIds, sectionsQ.data]);

  const sheets = sheetsQ.data?.items ?? [];

  const kpiValues = useMemo(() => {
    const count = (t: Tile) => scheduled.filter((e) => TILE_MATCHES[t](e, today)).length;
    return {
      total: count("total"), upcoming: count("upcoming"),
      completed: count("completed"), thisMonth: count("month"),
      // Distinct types, not a count of exams — which is why this one filters
      // through the type menu below rather than through `tile`.
      types: new Set(scheduled.map((e) => e.exam_type).filter(Boolean)).size,
    };
  }, [scheduled, today]);

  const kpis: Array<{ key: Tile; label: string; value: number; note: string; icon: ReactNode; tile: string; ring: string }> = [
    { key: "total", label: "Total Exams", value: kpiValues.total, note: "Scheduled for your classes", icon: <FileText className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600", ring: "ring-brand-400" },
    { key: "upcoming", label: "Upcoming Exams", value: kpiValues.upcoming, note: "Still ahead", icon: <CalendarDays className="h-6 w-6" />, tile: "bg-blue-50 text-blue-600", ring: "ring-blue-400" },
    { key: "completed", label: "Completed Exams", value: kpiValues.completed, note: "Already held", icon: <ClipboardList className="h-6 w-6" />, tile: "bg-amber-50 text-amber-600", ring: "ring-amber-400" },
    { key: "month", label: "This Month", value: kpiValues.thisMonth, note: "Exams this month", icon: <TrendingUp className="h-6 w-6" />, tile: "bg-teal-50 text-teal-600", ring: "ring-teal-400" },
  ];

  const [scheduling, setScheduling] = useState(false);
  const [sheetFor, setSheetFor] = useState<ExamRecord | null>(null);
  const [delId, setDelId] = useState<string | null>(null);

  const invalidate = () => qc.invalidateQueries({ queryKey: ["formal-exams"] });
  const createMut = useMutation({
    mutationFn: (v: { sectionId: string; name: string; exam_type: string; exam_term: string; start: string; end: string; description: string }) =>
      api.createFormalExam({
        section_id: v.sectionId,
        name: v.name.trim(),
        exam_type: v.exam_type,
        exam_term: v.exam_term,
        description: v.description,
        coordinator_id: teacherId ?? undefined,
        start_date: v.start || undefined,
        end_date: v.end || undefined,
      }),
    onSuccess: (e) => {
      invalidate();
      setScheduling(false);
      notify("Exam scheduled — add its papers, then publish the datesheet to tell the class");
      // Straight into the datesheet: an exam without papers has no hall ticket
      // and nothing to mark.
      setSheetFor(e);
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't schedule the exam"),
  });
  // Families are told about an exam when its datesheet is published, not when
  // it is created — so the teacher needs the publish, which this page lacked.
  const [publishFor, setPublishFor] = useState<ExamRecord | null>(null);
  const publishMut = useMutation({
    mutationFn: (id: string) => api.publishExamSchedule(id),
    onSuccess: () => { invalidate(); setPublishFor(null); notify("Datesheet published — the class and their parents have been notified"); },
    onError: (e) => notify((e as { error?: { message?: string } })?.error?.message ?? (e instanceof Error ? e.message : "Couldn't publish the datesheet")),
  });
  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteFormalExam(id),
    onSuccess: () => { invalidate(); setDelId(null); notify("Exam removed"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't remove"),
  });

  function schedule(v: { sectionId: string; name: string; exam_type: string; exam_term: string; start: string; end: string; description: string }) {
    if (!v.sectionId) return notify("Pick a class & section.");
    if (!v.name.trim()) return notify("Enter a name.");
    if (!v.start || !v.end) return notify("Pick the start and end dates.");
    if (v.end < v.start) return notify("The end date can't be before the start date.");
    createMut.mutate(v);
  }

  const [fType, setFType] = useState("");
  const [fTerm, setFTerm] = useState("");
  const [fClass, setFClass] = useState("");
  const [fSection, setFSection] = useState("");
  const [tile, setTile] = useState<Tile>("total");
  const typeRef = useRef<HTMLDivElement>(null);

  // Class and Section offer the teacher's own only.
  const classOptions = my.classes.map((c) => ({ value: c.id, label: c.name }));
  const sectionOptions = my.sectionsOf(fClass).map((o) => ({ value: o.sectionId, label: o.sectionName }));
  const pickClass = (v: string) => { setFClass(v); setFSection(""); };
  const sectionClass = useMemo(() => new Map((sectionsQ.data?.items ?? []).map((s) => [s.id, s.class_id])), [sectionsQ.data]);
  /** An exam set for a whole class-year (no section) belongs to every section of that class. */
  const examClass = (e: ExamRecord) => (e.section_id ? sectionClass.get(e.section_id) : e.class_id) ?? null;

  /** Clicking the tile that is already on clears it. */
  const pickTile = (t: Tile) => setTile((cur) => (cur === t && t !== "total" ? "total" : t));

  /** The Exam Types tile: clear the type if one is set, otherwise open the menu
   *  that lists them. It counts types rather than exams, so it has no rows of
   *  its own to show. */
  const pickTypes = () => {
    if (fType) return setFType("");
    typeRef.current?.querySelector("select")?.focus();
  };
  /*  Labelled, not raw. The filter listed the stored enum — "unit_test" — where
   *  the Schedule Exam form beside it offers "Unit Test" for the same value.
   *  EXAM_TYPES already holds the mapping; the filter just never used it. */
  const typeLabel = (v: string) => EXAM_TYPES.find((t) => t.value === v)?.label ?? v.replace(/_/g, " ");
  // Type and Term list the values present among exams passing the other filters.
  const matchesPlace = (e: ExamRecord) =>
    (!fClass || examClass(e) === fClass) &&
    (!fSection || e.section_id === fSection || (!e.section_id && examClass(e) === fClass));
  const typeOptions = useMemo(
    () => Array.from(new Set(scheduled.filter((e) => matchesPlace(e) && (!fTerm || e.exam_term === fTerm)).map((e) => e.exam_type).filter(Boolean)))
      .map((v) => ({ value: v, label: typeLabel(v) })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scheduled, fClass, fSection, fTerm, sectionClass],
  );
  const termOptions = useMemo(
    () => Array.from(new Set(scheduled.filter((e) => matchesPlace(e) && (!fType || e.exam_type === fType)).map((e) => e.exam_term ?? "").filter(Boolean)))
      .sort().map((v) => ({ value: v, label: v })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [scheduled, fClass, fSection, fType, sectionClass],
  );

  // Upcoming first (soonest → latest), then held (most recent → oldest), undated last.
  const rows = useMemo(() => {
    const filtered = scheduled.filter(
      (e) => (!fType || e.exam_type === fType) && (!fTerm || e.exam_term === fTerm) && matchesPlace(e) && TILE_MATCHES[tile](e, today),
    );
    const rank = (e: ExamRecord) => (statusOfSchedule(e, today) === "Upcoming" ? 0 : e.start_date ? 1 : 2);
    return [...filtered].sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      const ta = a.start_date ? new Date(a.start_date).getTime() : 0;
      const tb = b.start_date ? new Date(b.start_date).getTime() : 0;
      return ra === 0 ? ta - tb : tb - ta;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduled, fType, fTerm, fClass, fSection, sectionClass, tile, today]);

  // Paged on screen. Only exams this teacher coordinates can be deleted, so only
  // those can be ticked, and "all matching" means all of those.
  const PER = 25;
  const filterKey = [fType, fTerm, fClass, fSection, tile].join("|");
  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(0), [filterKey]);
  const visible = rows.slice(offset, offset + PER);
  const ownRows = rows.filter((e) => !!teacherId && e.coordinator_id === teacherId);
  const selection = useBulkSelection(visible.filter((e) => !!teacherId && e.coordinator_id === teacherId).map((e) => e.id), filterKey);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  async function runBulkDelete() {
    const ids = selection.allMatching ? ownRows.map((e) => e.id) : selection.ids;
    setBulkBusy(true);
    const r = await deleteEach(ids, (id) => api.deleteFormalExam(id));
    setBulkBusy(false); setBulkOpen(false); selection.clear();
    invalidate();
    notify(bulkMessage(r.done === 1 ? "exam" : "exams", r));
  }
  const activeFilters = [fType, fTerm, fClass, fSection].filter(Boolean).length + (tile !== "total" ? 1 : 0);
  const clearFilters = () => { setFType(""); setFTerm(""); pickClass(""); setTile("total"); };

  const isLoading = schedQ.isLoading || staffQ.isLoading || sectionsQ.isLoading;

  return (
    <>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">Exams &amp; Report Cards</h1>
          <p className="mt-1 text-sm text-slate-500">The exam schedule for your classes — yours and the school&apos;s, sorted by date.</p>
        </div>
        <button
          onClick={() => setScheduling(true)}
          disabled={mySections.length === 0}
          title={mySections.length === 0 ? "You have no sections assigned yet" : undefined}
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" /> Schedule Exam
        </button>
      </div>

      {schedQ.isError ? (
        <ErrorState message="Couldn't load exams. Please try again." />
      ) : isLoading ? (
        <Spinner />
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            {kpis.map((k) => (
              <button key={k.label} type="button" onClick={() => pickTile(k.key)} aria-pressed={tile === k.key} className="text-left">
                <Card className={`flex items-center gap-4 transition hover:shadow-md ${tile === k.key ? `ring-2 ${k.ring}` : ""}`}>
                  <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${k.tile}`}>{k.icon}</span>
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-500">{k.label}</p>
                    <p className="text-2xl font-bold text-ink-900">{k.value}</p>
                    <p className="truncate text-xs text-slate-400">{k.note}</p>
                  </div>
                </Card>
              </button>
            ))}
            {/* Kept beside the other four but wired to the type menu, since it
                counts types rather than exams. */}
            <button
              type="button"
              onClick={pickTypes}
              aria-pressed={!!fType}
              title={fType ? `Showing ${typeLabel(fType)} — click to clear` : "Filter by exam type"}
              className="text-left"
            >
              <Card className={`flex items-center gap-4 transition hover:shadow-md ${fType ? "ring-2 ring-emerald-400" : ""}`}>
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-600"><BarChart3 className="h-6 w-6" /></span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">Exam Types</p>
                  <p className="text-2xl font-bold text-ink-900">{kpiValues.types}</p>
                  <p className="truncate text-xs text-slate-400">{fType ? typeLabel(fType) : "Distinct types"}</p>
                </div>
              </Card>
            </button>
          </div>

          {/* Exam Schedule — the office's calendar */}
          <Card className="mt-6 p-0">
            <div className="space-y-3 p-5 pb-3">
              <div className="flex items-center gap-2"><CalendarDays className="h-5 w-5 text-brand-600" /><h2 className="font-semibold text-ink-900">Exam Schedule</h2></div>
              <FilterBar active={activeFilters} onClear={clearFilters}>
                <FilterSelect label="Class" value={fClass} onChange={pickClass} options={classOptions} loading={my.isLoading} />
                <FilterSelect label="Section" value={fSection} onChange={setFSection} options={sectionOptions} dependsOn={{ label: "Class", value: fClass }} />
                <FilterSelect label="Term" value={fTerm} onChange={setFTerm} options={termOptions} />
                <div ref={typeRef} className="contents">
                  <FilterSelect label="Type" value={fType} onChange={setFType} options={typeOptions} />
                </div>
                {tile !== "total" && (
                  <button
                    onClick={() => setTile("total")}
                    className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-brand-50 px-3 text-xs font-semibold text-brand-700 transition hover:bg-brand-100"
                  >
                    {TILE_LABEL[tile]} <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </FilterBar>
              <BulkActionBar selection={selection} total={ownRows.length} noun="exams">
                <BulkDeleteButton onClick={() => setBulkOpen(true)} />
              </BulkActionBar>
            </div>
            {scheduled.length === 0 ? (
              <EmptyState title="No exams scheduled yet" hint="Exams the school schedules for your classes will appear here." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead>
                    <tr className="border-y border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <th className="w-10 py-2.5 pl-5">
                        {visible.some((e) => !!teacherId && e.coordinator_id === teacherId) && (
                          <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every exam of yours on this page" />
                        )}
                      </th>
                      <th className="py-2.5 pr-4">Exam</th>
                      <th className="py-2.5 pr-4">Type</th>
                      <th className="py-2.5 pr-4">Class</th>
                      <th className="py-2.5 pr-4">Subjects</th>
                      <th className="py-2.5 pr-4">Dates</th>
                      <th className="py-2.5 pr-4">Results</th>
                      <th className="py-2.5 pr-4">Status</th>
                      <th className="py-2.5 pr-5 text-right">Datesheet</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 && (
                      <tr><td colSpan={9} className="py-8 text-center text-sm text-slate-400">No exams match this filter.</td></tr>
                    )}
                    {visible.map((e) => {
                      const status = statusOfSchedule(e, today);
                      const res = RESULT_STYLE[e.result_status] ?? RESULT_STYLE.upcoming!;
                      return (
                        <tr key={e.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/50">
                          <td className="py-3.5 pl-5">
                            {!!teacherId && e.coordinator_id === teacherId && (
                              <SelectCheckbox checked={selection.isSelected(e.id)} onChange={() => selection.toggle(e.id)} label={`Select ${e.name}`} />
                            )}
                          </td>
                          <td className="py-3.5 pr-4">
                            <div className="flex items-center gap-2.5">
                              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-100 text-brand-600"><BookOpen className="h-4 w-4" /></span>
                              <span className="font-semibold text-ink-800">{e.name}</span>
                            </div>
                          </td>
                          <td className="py-3.5 pr-4 capitalize text-ink-700">{(e.exam_type || "—").replace(/_/g, " ")}</td>
                          <td className="py-3.5 pr-4 text-ink-700">{e.section_id ? sectionLabel[e.section_id] ?? "—" : "All sections"}</td>
                          <td className="py-3.5 pr-4 text-ink-700">{e.subject_scope || "—"}</td>
                          <td className="py-3.5 pr-4 text-ink-700">{fmtRange(e.start_date, e.end_date)}</td>
                          <td className="py-3.5 pr-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${res.badge}`}>{res.label}</span></td>
                          <td className="py-3.5 pr-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusStyles[status]}`}>{status}</span></td>
                          <td className="py-3.5 pr-5">
                            <div className="flex items-center justify-end gap-1.5">
                              <button onClick={() => setSheetFor(e)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 transition hover:bg-brand-50 hover:text-brand-700">
                                <CalendarDays className="h-3.5 w-3.5" />
                                {e.paper_count ? `${e.paper_count} paper${e.paper_count === 1 ? "" : "s"}` : "Add papers"}
                              </button>
                              {e.schedule_published_at ? (
                                <span className="inline-flex h-8 items-center rounded-lg bg-emerald-50 px-3 text-xs font-semibold text-emerald-700">Published</span>
                              ) : (
                                <button
                                  onClick={() => setPublishFor(e)}
                                  disabled={!e.paper_count}
                                  title={e.paper_count ? "Release the dates to students and parents" : "Add the papers first"}
                                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-200 px-3 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-40"
                                >
                                  <Send className="h-3.5 w-3.5" /> Publish
                                </button>
                              )}
                              {e.coordinator_id === teacherId && (
                                <button onClick={() => setDelId(e.id)} title="Remove" className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-rose-500 transition hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /></button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                <Pager offset={offset} limit={PER} total={rows.length} onOffset={setOffset} />
              </div>
            )}
          </Card>

          {/* The teacher's own mark sheets, which is what this page used to show. */}
          <Card className="mt-6 p-0">
            <div className="flex items-center gap-2 p-5 pb-3">
              <ClipboardList className="h-5 w-5 text-brand-600" />
              <h2 className="font-semibold text-ink-900">My Mark Sheets</h2>
              <span className="text-xs text-slate-400">— created from the Gradebook</span>
            </div>
            {sheets.length === 0 ? (
              <EmptyState title="No mark sheets yet" hint="Saving marks in the Gradebook creates one here." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="border-y border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <th className="py-2.5 pl-5">Sheet</th>
                      <th className="py-2.5 pr-4">Subject</th>
                      <th className="py-2.5 pr-4">Date</th>
                      <th className="py-2.5 pr-4">Max Marks</th>
                      <th className="py-2.5 pr-5">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sheets.map((e) => {
                      const status = statusOfSheet(e, today);
                      return (
                        <tr key={e.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/50">
                          <td className="py-3.5 pl-5 font-medium text-ink-800">{e.title}</td>
                          <td className="py-3.5 pr-4 text-ink-700">{e.subject_id ? subjectName[e.subject_id] ?? "—" : "—"}</td>
                          <td className="py-3.5 pr-4 text-ink-700">{fmtDate(e.exam_date)}</td>
                          <td className="py-3.5 pr-4 text-ink-700">{e.max_marks}</td>
                          <td className="py-3.5 pr-5"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${statusStyles[status]}`}>{status}</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <TeacherReportCards sections={my.options} />
        </>
      )}

      {scheduling && (
        <ScheduleModal
          sections={mySections}
          sectionLabel={sectionLabel}
          saving={createMut.isPending}
          onClose={() => setScheduling(false)}
          onSubmit={schedule}
        />
      )}
      {sheetFor && <DatesheetDrawer exam={sheetFor} classId={examClass(sheetFor) ?? ""} onClose={() => setSheetFor(null)} notify={notify} />}
      {delId && (
        <ConfirmModal
          title="Remove exam?"
          message="This removes the exam for the whole class, along with its datesheet and any marks recorded against it."
          confirmLabel="Remove"
          tone="danger"
          onClose={() => setDelId(null)}
          onConfirm={() => delMut.mutate(delId)}
          busy={delMut.isPending}
        />
      )}
      {publishFor && (
        <ConfirmModal
          title="Publish the datesheet?"
          message={`Release the dates of "${publishFor.name}" to the students and parents of ${publishFor.section_id ? sectionLabel[publishFor.section_id] ?? "the section" : "the class"}. They are notified now.`}
          confirmLabel="Publish and notify"
          onClose={() => setPublishFor(null)}
          onConfirm={() => publishMut.mutate(publishFor.id)}
          busy={publishMut.isPending}
        />
      )}
      {bulkOpen && (
        <BulkDeleteDialog
          count={selection.count(ownRows.length)}
          noun={selection.count(ownRows.length) === 1 ? "exam" : "exams"}
          consequence="Only exams you coordinate are included. Each is removed for its class together with its datesheet (every paper, date and room). This cannot be undone."
          allMatching={selection.allMatching}
          busy={bulkBusy}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => void runBulkDelete()}
        />
      )}
      <Toast message={toast} />
    </>
  );
}
