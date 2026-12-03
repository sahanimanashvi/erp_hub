"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { CalendarDays, Loader2, Plus, Trash2, X } from "lucide-react";
import type { ExamPaperInput, ExamRecord } from "@skolar/api";
import { Card, PageHeader } from "@principal/components/ui";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSelect, Pager, SelectCheckbox, useBulkSelection,
} from "@skolar/ui";
import { FormModal, Toast, useToast } from "@principal/components/actions";
import { TERMS } from "@principal/lib/report-cards";
import { useAcademicCascade } from "@principal/lib/filters";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { examDeleteConsequence, fetchAll, useSectionIndex } from "@principal/lib/academic-lists";
import { laterOf, sessionDateProblem } from "@principal/lib/exam-session";

const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const EXAM_TYPE_LABEL: Record<string, string> = {
  unit_test: "Unit Test", mid_term: "Mid Term", quarterly: "Quarterly", half_yearly: "Half Yearly",
  final: "Final", pre_board: "Pre-Board", practical: "Practical", other: "Other",
};
const TYPE_TO_ENUM: Record<string, string> = Object.fromEntries(Object.entries(EXAM_TYPE_LABEL).map(([k, v]) => [v, k]));

function fmtDate(d?: string | null) {
  if (!d) return "—";
  const x = new Date(d);
  return Number.isNaN(x.getTime()) ? "—" : x.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}


/** The datesheet editor: one row per subject sat, with when, where and marks.
 *
 *  Before this the exam was a single row with a free-text "subject scope" — no
 *  per-paper date, time, room or maximum — which is why hall tickets, sitting
 *  plans and per-subject marks all had nothing to render.
 */
function DatesheetDrawer({ exam, classId, onClose, notify }: { exam: ExamRecord; classId: string; onClose: () => void; notify: (m: string) => void }) {
  const qc = useQueryClient();
  const papersQ = useQuery({ queryKey: ["exam-papers", exam.id], queryFn: () => api.examPapers(exam.id) });
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });
  // The session the exam is filed under (its own, else its class's): every
  // paper is sat inside it (Principal TEST 2 BUG-044).
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sessionId = exam.academic_year_id ?? (classesQ.data?.items ?? []).find((c) => c.id === classId)?.academic_year_id ?? null;
  const session = (yearsQ.data?.items ?? []).find((y) => y.id === sessionId) ?? null;
  const [rows, setRows] = useState<ExamPaperInput[] | null>(null);
  // Why the sheet can't be saved as it stands. Kept on screen (not only in the
  // 2.6 s toast) until the next edit, so the office can see which row to fix.
  const [error, setError] = useState<string | null>(null);

  // Seed the editor once the saved sheet arrives.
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
  // One entry per subject name: a class-level "Science" and a school-wide one
  // both matched, so GK and Science appeared twice (Principal BUG-80). The
  // class's own row wins over the school-wide one.
  const subjects = (subjectsQ.data?.items ?? [])
    .filter((s) => !s.class_id || !classId || s.class_id === classId)
    .sort((a, b) => Number(!a.class_id) - Number(!b.class_id))
    .filter((s, i, all) => all.findIndex((x) => x.name.trim().toLowerCase() === s.name.trim().toLowerCase()) === i)
    .sort((a, b) => a.name.localeCompare(b.name));
  const todayIso = new Date().toLocaleDateString("en-CA");
  // The date each saved paper had when the sheet opened: only a new or moved
  // date is held to "a school day still to come", as the server does.
  const savedDate = new Map((papersQ.data ?? []).map((p) => [p.id, p.paper_date ?? null] as const));
  const list = rows ?? [];
  // Each subject is sat once, and only the class's own (Principal TEST 2
  // BUG-044: the sheet took the same subject twice, and so more papers than
  // the class has subjects). The server refuses the same.
  const subjectKey = (name: string) => name.trim().replace(/\s+/g, " ").toLowerCase();
  const takenElsewhere = (i: number) => new Set(list.filter((_, j) => j !== i).map((r) => subjectKey(r.subject_name)).filter(Boolean));
  const full = list.length >= subjects.length;

  function set(i: number, patch: Partial<ExamPaperInput>) {
    setError(null);
    setRows((r) => (r ?? []).map((row, j) => (j === i ? { ...row, ...patch } : row)));
  }
  function addRow() {
    if (full) return;
    setRows((r) => [...(r ?? []), {
      subject_id: null, subject_name: "", paper_date: exam.start_date ?? null,
      start_time: "09:00:00", end_time: "12:00:00", room: null,
      max_marks: 100, pass_marks: 33, position: (r ?? []).length,
    }]);
  }

  const saveMut = useMutation({
    mutationFn: () => api.saveExamPapers(exam.id, list.map((r, i) => ({ ...r, position: i }))),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["exam-papers", exam.id] });
      qc.invalidateQueries({ queryKey: ["exams"] });
      notify("Datesheet saved ✓");
      onClose();
    },
    onError: (e) => {
      const m = e instanceof Error ? e.message : "Couldn't save the datesheet";
      setError(m); notify(m);
    },
  });

  /** Same rules the server enforces, so the office hears about a bad row
   *  before the round trip: end after start, and no two papers this class
   *  would have to sit at once. Clashes with OTHER exams are the server's. */
  function validate(): string | null {
    const offered = new Set(subjects.map((x) => subjectKey(x.name)));
    const seen = new Set<string>();
    for (const r of list) {
      const key = subjectKey(r.subject_name);
      if (!key) continue;
      if (seen.has(key)) return `${r.subject_name} is on the datesheet twice. Each subject is sat once in an exam.`;
      seen.add(key);
      const unchanged = !!r.id && (papersQ.data ?? []).some((p) => p.id === r.id && subjectKey(p.subject_name) === key);
      if (classId && !unchanged && !offered.has(key)) return `${r.subject_name} is not a subject of this class.`;
    }
    if (classId && list.length > subjects.length) return `This class has ${subjects.length} subject${subjects.length === 1 ? "" : "s"}, so the datesheet can't carry ${list.length} papers.`;
    for (const r of list) {
      const name = r.subject_name || "A paper";
      if (!r.subject_id && !r.subject_name.trim()) return "Every paper needs a subject.";
      if (r.pass_marks > r.max_marks) return `${name}: pass marks can't exceed max marks.`;
      if (r.start_time && r.end_time && r.end_time <= r.start_time) return `${name}: the end time must be after the start time.`;
      const moved = r.paper_date && (!r.id || savedDate.get(r.id) !== r.paper_date);
      if (moved && r.paper_date! < todayIso) return `${name}: ${r.paper_date} has passed. Pick today or a later date.`;
      if (moved && new Date(`${r.paper_date}T00:00:00`).getDay() === 0) return `${name}: ${r.paper_date} is a Sunday. Pick a school day.`;
      const outside = moved ? sessionDateProblem(session, [[name, r.paper_date]]) : null;
      if (outside) return outside;
    }
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) {
        const a = list[i]!, b = list[j]!;
        if (!a.paper_date || a.paper_date !== b.paper_date) continue;
        if (!a.start_time || !a.end_time || !b.start_time || !b.end_time) continue;
        if (a.start_time < b.end_time && b.start_time < a.end_time) {
          return `${a.subject_name || "A paper"} and ${b.subject_name || "another paper"} clash on ${a.paper_date} (${a.start_time.slice(0, 5)}–${a.end_time.slice(0, 5)} vs ${b.start_time.slice(0, 5)}–${b.end_time.slice(0, 5)}) — the same class can't sit both.`;
        }
      }
    }
    return null;
  }

  function save() {
    const problem = validate();
    if (problem) { setError(problem); notify(problem); return; }
    setError(null);
    saveMut.mutate();
  }

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/30" onClick={onClose}>
      <div className="flex h-full w-full flex-col bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 p-5">
          <div>
            <h3 className="text-lg font-bold text-ink-900">Datesheet · {exam.name}</h3>
            <p className="mt-0.5 text-sm text-slate-500">
              One row per subject. The exam&apos;s dates follow these papers{session?.start_date && session.end_date ? `, inside the ${session.name} session (${fmtDate(session.start_date)} to ${fmtDate(session.end_date)})` : ""}.
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          {error && <p role="alert" className="mb-4 rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm font-medium text-rose-700">{error}</p>}
          {papersQ.isLoading ? (
            <p className="flex items-center gap-2 py-8 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
          ) : list.length === 0 ? (
            <p className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-sm text-slate-400">
              No papers yet. Add the first subject below.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="py-2 pr-3">Subject</th>
                    <th className="py-2 pr-3">Date</th>
                    <th className="py-2 pr-3">From</th>
                    <th className="py-2 pr-3">To</th>
                    <th className="py-2 pr-3">Room</th>
                    <th className="py-2 pr-3">Max</th>
                    <th className="py-2 pr-3">Pass</th>
                    <th className="py-2"></th>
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
                          {subjects
                            .filter((sub) => sub.id === r.subject_id || !takenElsewhere(i).has(subjectKey(sub.name)))
                            .map((sub) => <option key={sub.id} value={sub.id}>{sub.name}</option>)}
                        </select>
                      </td>
                      <td className="py-2 pr-3"><input type="date" value={r.paper_date ?? ""} min={r.id && savedDate.get(r.id) && savedDate.get(r.id)! < todayIso ? undefined : laterOf(todayIso, session?.start_date)} max={session?.end_date ?? undefined} onChange={(e) => set(i, { paper_date: e.target.value || null })} className={`${inp} w-36`} /></td>
                      <td className="py-2 pr-3"><input type="time" value={(r.start_time ?? "").slice(0, 5)} onChange={(e) => set(i, { start_time: e.target.value ? `${e.target.value}:00` : null })} className={`${inp} w-28`} /></td>
                      <td className="py-2 pr-3"><input type="time" value={(r.end_time ?? "").slice(0, 5)} onChange={(e) => set(i, { end_time: e.target.value ? `${e.target.value}:00` : null })} className={`${inp} w-28`} /></td>
                      <td className="py-2 pr-3"><input value={r.room ?? ""} onChange={(e) => set(i, { room: e.target.value || null })} placeholder="Hall A" className={`${inp} w-24`} /></td>
                      <td className="py-2 pr-3"><input type="number" min={1} value={r.max_marks} onChange={(e) => set(i, { max_marks: Number(e.target.value) })} className={`${inp} w-20`} /></td>
                      <td className="py-2 pr-3"><input type="number" min={0} value={r.pass_marks} onChange={(e) => set(i, { pass_marks: Number(e.target.value) })} className={`${inp} w-20`} /></td>
                      <td className="py-2 text-right">
                        <button onClick={() => setRows((rr) => (rr ?? []).filter((_, j) => j !== i))} aria-label="Remove paper" className="grid h-8 w-8 place-items-center rounded-lg text-rose-500 transition hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button onClick={addRow} disabled={full || subjectsQ.isLoading} className="inline-flex h-10 items-center gap-2 rounded-xl border border-dashed border-slate-300 px-4 text-sm font-semibold text-ink-700 transition hover:border-brand-400 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-50">
              <Plus className="h-4 w-4" /> Add paper
            </button>
            {!subjectsQ.isLoading && full && (
              <span className="text-xs text-slate-500" data-testid="datesheet-full">
                {subjects.length ? `Every subject of this class (${subjects.length}) has a paper.` : "This class has no subjects yet. Add them under Academics first."}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-slate-100 p-5">
          <p className="mr-auto text-xs text-slate-400">{list.length} paper{list.length === 1 ? "" : "s"} · saved as one sheet</p>
          <button onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button onClick={save} disabled={saveMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarDays className="h-4 w-4" />} Save datesheet
          </button>
        </div>
      </div>
    </div>
  );
}

/** Every stored type, including the three Manage Exam writes, so a filter can reach them all. */
const ALL_TYPE_LABEL: Record<string, string> = { ...EXAM_TYPE_LABEL, test: "Test", internal: "Internal", term_final: "Term Final" };
const TYPE_OPTIONS = Object.entries(ALL_TYPE_LABEL).map(([value, label]) => ({ value, label }));
const TERM_OPTIONS = TERMS.map((t) => ({ value: t, label: t }));
const PER = 25;

export default function ManageExamSchedulePage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  // Session -> Class -> Section, then Type and Term. With a section picked the
  // server answers (and includes the class-wide exams that section sits);
  // without one, the session's exams are matched to the class here, since an
  // exam set per section carries its section rather than its class.
  const cascade = useAcademicCascade();
  const sectionIx = useSectionIndex();
  const { classId, sectionId } = cascade;
  const [examType, setExamType] = useState("");
  const [term, setTerm] = useState("");
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState(false);
  const [sheetFor, setSheetFor] = useState<ExamRecord | null>(null);

  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classSections = useMemo(
    () => cascade.sectionOptions.map((o) => ({ id: o.value, name: o.label })),
    [cascade.sectionOptions],
  );

  const examsQ = useQuery({
    queryKey: ["exams", "schedule", cascade.yearId, sectionId, examType, term],
    queryFn: () => fetchAll<ExamRecord>("/api/erp/exams", {
      academic_year_id: cascade.yearId || undefined,
      section_id: sectionId || undefined,
      exam_type: examType || undefined,
      exam_term: term || undefined,
    }),
  });
  const exams = useMemo(() => {
    const all = examsQ.data?.items ?? [];
    if (!classId || sectionId) return all;
    return all.filter((e) => e.class_id === classId || (!!e.section_id && sectionIx.index.get(e.section_id)?.classId === classId));
  }, [examsQ.data, classId, sectionId, sectionIx.index]);

  const filterKey = [cascade.yearId, classId, sectionId, examType, term].join("|");
  useEffect(() => setOffset(0), [filterKey]);
  const pageRows = exams.slice(offset, offset + PER);
  const selection = useBulkSelection(pageRows.map((e) => e.id), filterKey);
  const [deleting, setDeleting] = useState<null | { ids: string[]; allMatching: boolean }>(null);
  const deleteRows = useMemo(() => {
    const ids = new Set(deleting?.ids ?? []);
    return exams.filter((e) => ids.has(e.id));
  }, [deleting, exams]);

  const selClass = cascade.classOptions.find((c) => c.value === classId);
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const selYear = (yearsQ.data?.items ?? []).find((y) => y.id === cascade.yearId) ?? null;
  const todayIso = new Date().toLocaleDateString("en-CA");
  const startMin = laterOf(todayIso, selYear?.start_date);
  const selSection = classSections.find((s) => s.id === sectionId);

  const invalidate = () => { qc.invalidateQueries({ queryKey: ["exams"] }); qc.invalidateQueries({ queryKey: ["exams-summary"] }); };
  const createMut = useMutation({
    mutationFn: async ({ base, secs }: { base: Record<string, unknown>; secs: { id: string }[] }) => {
      if (!secs.length) throw new Error("This class has no sections yet — add one first.");
      const roster = studentsQ.data?.items ?? [];
      for (const sec of secs) {
        await api.createFormalExam({
          ...(base as { name: string }),
          section_id: sec.id,
          total_students: roster.filter((st) => st.section_id === sec.id).length,
        });
      }
      return secs.length;
    },
    onSuccess: (n) => { invalidate(); setOpen(false); notify(`Exam scheduled for ${n} section${n === 1 ? "" : "s"} ✓`); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't schedule the exam"),
  });
  const delMut = useMutation({
    mutationFn: (ids: string[]) => deleteEach(ids, api.deleteFormalExam),
    onSuccess: (r) => { invalidate(); setDeleting(null); selection.clear(); notify(bulkMessage(r.done === 1 ? "exam" : "exams", r)); },
    onError: (e) => { setDeleting(null); notify(e instanceof Error ? e.message : "Couldn't remove"); },
  });

  const active = cascade.active + [examType, term].filter(Boolean).length;
  function clearFilters() { cascade.reset(); setExamType(""); setTerm(""); }
  const classLabel = (e: ExamRecord) => {
    if (e.section_id) return sectionIx.label(e.section_id) || "—";
    const c = e.class_id ? sectionIx.classById.get(e.class_id) : undefined;
    return c ? `${c.name} (all sections)` : "—";
  };

  return (
    <div className="w-full space-y-6">
      <PageHeader title="Date Sheet" />

      <Card className="space-y-4">
        <FilterBar active={active} onClear={clearFilters}>
          <FilterSelect label="Session" value={cascade.yearId} onChange={cascade.setYearId} options={cascade.yearOptions} allLabel="All sessions" loading={cascade.loading.years} />
          <FilterSelect label="Class" value={classId} onChange={cascade.setClassId} options={cascade.classOptions} allLabel="All classes" loading={cascade.loading.classes} />
          <FilterSelect label="Section" value={sectionId} onChange={cascade.setSectionId} options={cascade.sectionOptions} allLabel="All sections" dependsOn={{ label: "Class", value: classId }} loading={cascade.loading.sections} />
          <FilterSelect label="Exam type" value={examType} onChange={setExamType} options={TYPE_OPTIONS} allLabel="All types" />
          <FilterSelect label="Term" value={term} onChange={setTerm} options={TERM_OPTIONS} allLabel="All terms" />
          <div className="flex w-full items-end gap-3 sm:ml-auto sm:w-auto">
            {!classId && <span className="pb-2.5 text-xs text-slate-400">Pick a class to schedule an exam</span>}
            <button onClick={() => setOpen(true)} disabled={!classId} className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"><Plus className="h-4 w-4" /> Schedule Exam</button>
          </div>
        </FilterBar>
      </Card>

      <Card className="p-0">
        <div className="space-y-3 border-b border-slate-100 px-5 py-3">
          <h2 className="font-semibold text-ink-900">
            {selClass ? `${selClass.label}${selSection ? ` · Section ${selSection.name}` : ""}` : "Scheduled exams"}
            <span className="ml-2 font-normal text-slate-400">· {exams.length}</span>
          </h2>
          <BulkActionBar selection={selection} total={exams.length} noun="exams">
            <BulkDeleteButton onClick={() => setDeleting({ ids: selection.allMatching ? exams.map((e) => e.id) : selection.ids, allMatching: selection.allMatching })} />
          </BulkActionBar>
        </div>
        {examsQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 px-5 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : examsQ.isError ? (
          <p className="px-5 py-12 text-center text-sm text-rose-600">Couldn&apos;t load the exams. <button onClick={() => examsQ.refetch()} className="font-semibold underline">Try again</button></p>
        ) : exams.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-slate-400">{active ? "No exams match these filters." : "No exams scheduled yet — pick a class and click “Schedule Exam” to add one."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="w-10 px-5 py-3">
                    <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every exam on this page" />
                  </th>
                  <th className="px-5 py-3 font-semibold">Exam</th>
                  <th className="px-5 py-3 font-semibold">Class</th>
                  <th className="px-5 py-3 font-semibold">Type</th>
                  <th className="px-5 py-3 font-semibold">Term</th>
                  <th className="px-5 py-3 font-semibold">Start</th>
                  <th className="px-5 py-3 font-semibold">End</th>
                  <th className="px-5 py-3 font-semibold">Datesheet</th>
                  <th className="px-5 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageRows.map((e) => (
                  <tr key={e.id} className="hover:bg-slate-50/50">
                    <td className="px-5 py-3"><SelectCheckbox checked={selection.isSelected(e.id)} onChange={() => selection.toggle(e.id)} label={`Select ${e.name}`} /></td>
                    <td className="px-5 py-3 font-semibold text-ink-800">{e.name}</td>
                    <td className="px-5 py-3 text-ink-700">{classLabel(e)}</td>
                    <td className="px-5 py-3 text-ink-700">{ALL_TYPE_LABEL[e.exam_type] ?? e.exam_type}</td>
                    <td className="px-5 py-3 text-ink-700">{e.exam_term || "—"}</td>
                    <td className="px-5 py-3 text-ink-700">{fmtDate(e.start_date)}</td>
                    <td className="px-5 py-3 text-ink-700">{fmtDate(e.end_date)}</td>
                    <td className="px-5 py-3">
                      <button onClick={() => setSheetFor(e)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 transition hover:bg-brand-50 hover:text-brand-700">
                        <CalendarDays className="h-3.5 w-3.5" />
                        {e.paper_count ? `${e.paper_count} paper${e.paper_count === 1 ? "" : "s"}` : "Add papers"}
                      </button>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button onClick={() => setDeleting({ ids: [e.id], allMatching: false })} disabled={delMut.isPending} title="Remove" aria-label={`Delete ${e.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager offset={offset} limit={PER} total={exams.length} onOffset={setOffset} />
      </Card>

      {open && (
        <FormModal
          title="Schedule Exam"
          subtitle={`${selClass?.label ?? "Class"}${selSection ? ` · Section ${selSection.name}` : ""}${cascade.labels.year ? ` · ${cascade.labels.year}` : ""}`}
          submitLabel={createMut.isPending ? "Scheduling…" : "Schedule Exam"}
          submitIcon={<Plus className="h-4 w-4" />}
          onClose={() => setOpen(false)}
          onSubmit={(v) => {
            const base = {
              name: v.name ?? "",
              exam_type: TYPE_TO_ENUM[v.exam_type ?? ""] ?? "unit_test",
              // A term's report card is built from that term's exams.
              exam_term: v.exam_term ?? "",
              subject_scope: v.scope || "All Subjects",
              start_date: v.start_date || undefined,
              end_date: v.end_date || undefined,
              // The session picked above, so the exam lists under it.
              academic_year_id: cascade.yearId || undefined,
            };
            const one = (v.apply_to ?? "").toLowerCase().includes("this section");
            const secs = one && sectionId ? classSections.filter((s) => s.id === sectionId) : classSections;
            if (!secs.length) return notify(`Add a section to ${selClass?.label ?? "this class"} first.`);
            createMut.mutate({ base, secs });
          }}
          fields={[
            { name: "name", label: "Exam Name", required: true, placeholder: "e.g. Unit Test 1", full: true },
            { name: "apply_to", label: "Apply To", type: "select", options: [`All sections of ${selClass?.label ?? "the class"}`, ...(selSection ? [`This section only (${selSection.name})`] : [])] },
            { name: "exam_type", label: "Exam Type", type: "select", options: Object.values(EXAM_TYPE_LABEL) },
            { name: "exam_term", label: "Exam Term", type: "select", required: true, options: TERMS },
            { name: "scope", label: "Subject Scope", placeholder: "e.g. All Subjects", defaultValue: "All Subjects" },
            // Inside the session picked above (Principal TEST 2 BUG-044); the form checks the bounds on Submit.
            { name: "start_date", label: "Start Date", type: "date", min: startMin, max: selYear?.end_date ?? undefined, minLabel: startMin === todayIso ? "today" : `the ${selYear?.name} session starts`, maxLabel: `the ${selYear?.name} session ends` },
            { name: "end_date", label: "End Date", type: "date", min: (v) => v.start_date || startMin, max: selYear?.end_date ?? undefined, maxLabel: `the ${selYear?.name} session ends` },
          ]}
        />
      )}
      {deleting && (
        <BulkDeleteDialog
          count={deleting.ids.length}
          noun={deleting.ids.length === 1 ? "exam" : "exams"}
          consequence={examDeleteConsequence(deleteRows)}
          allMatching={deleting.allMatching}
          busy={delMut.isPending}
          onCancel={() => setDeleting(null)}
          onConfirm={() => delMut.mutate(deleting.ids)}
        />
      )}
      {sheetFor && <DatesheetDrawer exam={sheetFor} classId={sheetFor.class_id ?? (sheetFor.section_id ? sectionIx.index.get(sheetFor.section_id)?.classId : undefined) ?? ""} onClose={() => setSheetFor(null)} notify={notify} />}
      <Toast message={toast} />
    </div>
  );
}
