"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  ApiClientError,
  type ExamStatus,
  type ExamType,
  type OnlineExam,
  type StaffRecord,
} from "@skolar/api";
import {
  AlertTriangle,
  CalendarPlus,
  Download,
  FileText,
  Loader2,
  MoreVertical,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react";
import { Card, StatCard, StatsBar } from "@principal/components/ui";
import { FormModal, ModalShell, Toast, downloadCsv, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { fetchAll, useClassSubjects } from "@principal/lib/academic-lists";
import { compareClasses } from "@principal/lib/class-order";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";


const TYPE_LABEL: Record<ExamType, string> = { exam: "Exam", quiz: "Quiz" };
const typeStyles: Record<ExamType, string> = {
  exam: "bg-brand-100 text-brand-700",
  quiz: "bg-blue-100 text-blue-700",
};
const STATUS_LABEL: Record<ExamStatus, string> = {
  draft: "Draft", scheduled: "Scheduled", live: "Live", completed: "Completed", cancelled: "Cancelled",
};
const statusStyles: Record<ExamStatus, string> = {
  draft: "bg-slate-100 text-slate-500",
  scheduled: "bg-blue-100 text-blue-700",
  live: "bg-emerald-100 text-emerald-700",
  completed: "bg-green-100 text-green-700",
  cancelled: "bg-red-100 text-red-600",
};
const STATUS_COLOR: Record<ExamStatus, string> = {
  scheduled: "#3b82f6", live: "#10b981", completed: "#22c55e", draft: "#94a3b8", cancelled: "#ef4444",
};

function fmtDateTime(iso?: string | null) {
  if (!iso) return "Not scheduled";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
const staffLabel = (s: StaffRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

export default function OnlineExamsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [modal, setModal] = useState<null | { type: ExamType }>(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [viewExam, setViewExam] = useState<OnlineExam | null>(null);
  const [editExam, setEditExam] = useState<OnlineExam | null>(null);
  const [questionsExam, setQuestionsExam] = useState<OnlineExam | null>(null);
  const [resultsExam, setResultsExam] = useState<OnlineExam | null>(null);
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [subjectFilter, setSubjectFilter] = useState("");
  // Session -> Class -> Section: null follows the school's current session.
  const [yearPick, setYearPick] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [query, setQuery] = useState("");

  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });

  // Any class of the current session. This page used to work only for a class
  // named exactly "Class 10" — every other school and class saw "not found".
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const years = useMemo(() => yearsQ.data?.items ?? [], [yearsQ.data]);
  const yearId = yearPick ?? years.find((y) => y.is_current)?.id ?? "";
  const classes = useMemo(
    () => (classesQ.data?.items ?? [])
      .filter((c) => !yearId || !c.academic_year_id || c.academic_year_id === yearId)
      .sort(compareClasses),
    [classesQ.data, yearId],
  );
  const klass = classes.find((c) => c.id === classId) ?? classes[0];
  const classSections = useMemo(
    () => (sectionsQ.data?.items ?? []).filter((s) => s.class_id === klass?.id).sort((a, b) => a.name.localeCompare(b.name)),
    [sectionsQ.data, klass],
  );
  const subjects = useMemo(() => subjectsQ.data?.items ?? [], [subjectsQ.data]);
  // What this class is taught: its own subjects, plus any kept school-wide.
  const classSubjects = useMemo(() => subjects.filter((s) => !s.class_id || s.class_id === klass?.id), [subjects, klass?.id]);
  const staff = useMemo(() => staffQ.data?.items ?? [], [staffQ.data]);

  useEffect(() => {
    if (classSections.length && !classSections.some((s) => s.id === sectionId)) setSectionId(classSections[0]!.id);
    if (!classSections.length && sectionId) setSectionId("");
  }, [classSections, sectionId]);

  // Every exam of the section, not the first page of 100, so a delete of the
  // whole filtered table reaches all of them.
  const listQ = useQuery({
    queryKey: ["online-exams", sectionId],
    queryFn: () => fetchAll<OnlineExam>("/api/erp/online-exams", { section_id: sectionId }),
    enabled: !!sectionId,
  });
  const summaryQ = useQuery({
    queryKey: ["online-exams-summary", sectionId],
    queryFn: () => api.onlineExamsSummary(sectionId),
    enabled: !!sectionId,
  });
  const rows = useMemo(() => listQ.data?.items ?? [], [listQ.data]);
  const summary = summaryQ.data;
  // Who teaches each subject to this section, so picking a subject in the
  // schedule form fills in its teacher (Principal BUG-100).
  const assignQ = useQuery({
    queryKey: ["teaching-assignments", sectionId],
    queryFn: () => api.teachingAssignments({ section_id: sectionId }),
    enabled: !!sectionId,
  });

  const subjectName = useMemo(() => new Map(subjects.map((s) => [s.id, s.name] as const)), [subjects]);
  const staffName = useMemo(() => new Map(staff.map((s) => [s.id, staffLabel(s)] as const)), [staff]);
  // The section's timetable: where a school never filled in Subjects &
  // Teachers, the teacher it puts in front of a subject is that subject's
  // teacher (the same order the server uses, online_exams.subject_teacher_of).
  const slotsQ = useQuery({
    queryKey: ["timetable", sectionId],
    queryFn: () => api.timetable(sectionId),
    enabled: !!sectionId,
  });
  /**
   * The subject teacher of a subject, by its name in the form: the section's
   * primary teaching assignment, else any, else the teacher timetabled for it
   * most often (Principal BUG-100).
   *
   * Matched on every subject of that name, not the first: the list holds a
   * class's own subjects and the school-wide ones, so "Mathematics" can be two
   * rows and the assignment sit on the second. The first-only match is why the
   * re-test still found the teacher left blank.
   */
  const teacherOf = (subjectLabel: string | undefined): string | undefined => {
    if (!subjectLabel) return undefined;
    const ids = new Set(classSubjects.filter((s) => s.name === subjectLabel).map((s) => s.id));
    if (!ids.size) return undefined;
    const mine = (assignQ.data ?? []).filter((a) => ids.has(a.subject_id));
    const a = mine.find((x) => x.role === "primary") ?? mine[0];
    if (a) return staffName.get(a.staff_id) ?? a.staff_name ?? undefined;
    const count = new Map<string, number>();
    for (const sl of slotsQ.data?.items ?? []) {
      if (!sl.is_break && sl.teacher_id && sl.subject_id && ids.has(sl.subject_id)) count.set(sl.teacher_id, (count.get(sl.teacher_id) ?? 0) + 1);
    }
    const top = [...count.entries()].sort((x, y) => y[1] - x[1])[0];
    return top ? staffName.get(top[0]) : undefined;
  };
  // One choice per subject name: a class subject and a school-wide one of the
  // same name were listed twice, and either picked the same row.
  const subjectChoices = useMemo(() => [...new Set(classSubjects.map((s) => s.name))], [classSubjects]);
  /** The subject row a picked name saves as: the one this section's teacher
   *  is assigned on, else the class's own, else the school-wide one. */
  const subjectByName = (name: string | undefined) => {
    const same = classSubjects.filter((s) => s.name === name);
    const assigned = new Set((assignQ.data ?? []).map((a) => a.subject_id));
    return same.find((s) => assigned.has(s.id)) ?? same.find((s) => s.class_id === klass?.id) ?? same[0];
  };
  const sectionStudentCount = useMemo(
    () => (studentsQ.data?.items ?? []).filter((st) => st.section_id === sectionId).length,
    [studentsQ.data, sectionId],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (typeFilter !== "all" && r.exam_type !== typeFilter) return false;
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (subjectFilter && r.subject_id !== subjectFilter) return false;
      if (q && ![r.title, r.subject_id ? subjectName.get(r.subject_id) : ""].some((v) => (v ?? "").toLowerCase().includes(q))) return false;
      return true;
    });
  }, [rows, typeFilter, statusFilter, subjectFilter, query, subjectName]);
  // Subjects this class can have; a subject picked for one class is dropped on a change.
  const subjectOptions = useClassSubjects(yearId, klass?.id ?? "").options;
  useEffect(() => { setSubjectFilter(""); }, [klass?.id]);

  const selection = useBulkSelection(filtered.map((e) => e.id), [sectionId, typeFilter, statusFilter, subjectFilter, query].join("|"));
  const [bulkOpen, setBulkOpen] = useState(false);
  const bulkCount = selection.count(filtered.length);
  const bulkMut = useMutation({
    mutationFn: () => deleteEach(selection.allMatching ? filtered.map((e) => e.id) : selection.ids, api.deleteOnlineExam),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["online-exams"] });
      qc.invalidateQueries({ queryKey: ["online-exams-summary"] });
      setBulkOpen(false); selection.clear();
      notify(bulkMessage(r.done === 1 ? "assessment" : "assessments", r));
    },
    onError: (e) => { setBulkOpen(false); notify(errMsg(e)); },
  });

  const upcoming = useMemo(
    () => rows.filter((r) => r.status === "scheduled" || r.status === "live").slice(0, 5),
    [rows],
  );

  const selSection = classSections.find((s) => s.id === sectionId);
  const label = `${klass?.name ?? ""}${selSection ? ` – Section ${selSection.name}` : ""}`;

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["online-exams"] });
    qc.invalidateQueries({ queryKey: ["online-exams-summary"] });
  };
  const createMut = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.scheduleOnlineExam(body as { section_id: string; title: string }),
    onSuccess: () => { invalidate(); setModal(null); notify("Scheduled ✓"); },
    onError: (e) => notify(errMsg(e)),
  });
  const updateMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api.updateOnlineExam(id, body),
    onSuccess: (_r, v) => { invalidate(); setEditExam(null); setMenu(null); notify(typeof v.body.status === "string" ? "Status updated ✓" : "Updated ✓"); },
    onError: (e) => notify(errMsg(e)),
  });
  const deleteMut = useMutation({
    mutationFn: (id: string) => api.deleteOnlineExam(id),
    onSuccess: () => { invalidate(); setMenu(null); notify("Deleted"); },
    onError: (e) => notify(errMsg(e)),
  });
  function saveEdit(v: Record<string, string>) {
    if (!editExam) return;
    const subject = subjectByName(v.subject);
    const teacher = staff.find((s) => staffLabel(s) === v.teacher);
    updateMut.mutate({
      id: editExam.id,
      body: {
        title: v.title ?? "",
        subject_id: subject?.id ?? null,
        teacher_id: teacher?.id ?? null,
        scheduled_at: v.date ? `${v.date}T${v.time || "09:00"}:00` : null,
        duration_mins: Number(v.duration) || 60,
        total_marks: Number(v.total_marks) || 100,
        pass_marks: Number(v.pass_marks) || 35,
        num_questions: Number(v.num_questions) || 0,
        instructions: v.instructions || null,
      },
    });
  }

  const stats = [
    { label: "Total", value: summary?.total ?? 0, sub: `${summary?.exams ?? 0} exams · ${summary?.quizzes ?? 0} quizzes` },
    { label: "Scheduled", value: summary?.scheduled ?? 0, sub: "Upcoming" },
    { label: "Live Now", value: summary?.live ?? 0, sub: "In progress" },
    { label: "Completed", value: summary?.completed ?? 0, sub: "Finished" },
  ];

  const donutTotal = summary?.total ?? 0;

  function exportCsv() {
    downloadCsv(
      "online-exams",
      ["Title", "Subject", "Type", "Scheduled", "Duration (min)", "Total Marks", "Pass Marks", "Questions", "Participants", "Status"],
      filtered.map((e) => [
        e.title, (e.subject_id && subjectName.get(e.subject_id)) ?? "—", TYPE_LABEL[e.exam_type], fmtDateTime(e.scheduled_at),
        e.duration_mins, e.total_marks, e.pass_marks, e.num_questions, `${e.participants}/${e.total_students}`, STATUS_LABEL[e.status],
      ]),
    );
    notify("Exported ✓");
  }

  function schedule(examType: ExamType, v: Record<string, string>) {
    if (!sectionId) return notify("Pick a class and section first");
    const subject = subjectByName(v.subject);
    const teacher = staff.find((s) => staffLabel(s) === v.teacher);
    const scheduled_at = v.date ? `${v.date}T${v.time || "09:00"}:00` : undefined;
    createMut.mutate({
      section_id: sectionId,
      title: v.title ?? "",
      exam_type: examType,
      subject_id: subject?.id ?? null,
      teacher_id: teacher?.id ?? null,
      scheduled_at,
      duration_mins: Number(v.duration) || 60,
      total_marks: Number(v.total_marks) || 100,
      pass_marks: Number(v.pass_marks) || 35,
      num_questions: Number(v.num_questions) || 0,
      total_students: sectionStudentCount,
      instructions: v.instructions || undefined,
      status: v.date ? "scheduled" : "draft",
    });
  }

  const scheduleFields = [
    { name: "title", label: "Title", required: true, placeholder: "e.g. Mathematics Unit Test", full: true },
    // Nothing chosen to start with: the teacher is filled the moment a subject
    // is picked, from the data by then loaded, rather than guessed for the
    // first subject while the assignments were still loading.
    { name: "subject", label: "Subject", type: "select" as const, options: subjectChoices, placeholder: "Choose a subject" },
    { name: "teacher", label: "Teacher", type: "select" as const, options: staff.map(staffLabel), placeholder: "Choose a teacher", defaultValue: "", fillFrom: { field: "subject", value: (v: Record<string, string>) => teacherOf(v.subject) ?? "" } },
    { name: "date", label: "Date", type: "date" as const },
    { name: "time", label: "Start Time", type: "time" as const },
    { name: "duration", label: "Duration (mins)", type: "number" as const, defaultValue: "60" },
    { name: "total_marks", label: "Total Marks", type: "number" as const, defaultValue: "100" },
    { name: "pass_marks", label: "Pass Marks", type: "number" as const, defaultValue: "35" },
    { name: "num_questions", label: "No. of Questions", type: "number" as const, defaultValue: "20" },
    { name: "instructions", label: "Instructions", type: "textarea" as const, placeholder: "Optional instructions for students…", full: true },
  ];

  let acc = 0;
  // Only a school with no classes at all gets the empty state: a session with
  // none must still show the Session filter, or the user could not pick another.
  const noClasses = !classesQ.isLoading && (classesQ.data?.items ?? []).length === 0;

  return (
    <>
      {/* Header */}
      <PageTitle>{"Online Exam / Quiz"}</PageTitle>
      {/* KPI cards, with the page's actions beside them */}
      {/* The actions get their own row: beside the tiles they pushed the fourth
          (Completed) onto a line of its own (Principal BUG-99). */}
      <div className="mb-3 flex flex-wrap justify-end gap-2">
            <button data-feedback="off" onClick={() => setModal({ type: "exam" })} disabled={!sectionId} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"><CalendarPlus className="h-4 w-4" /> Schedule Exam</button>
            <button data-feedback="off" onClick={() => setModal({ type: "quiz" })} disabled={!sectionId} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 disabled:opacity-50"><CalendarPlus className="h-4 w-4" /> Schedule Quiz</button>
            {/* Nothing to export until the table lists something (Principal BUG-102). */}
            <button data-feedback="off" onClick={exportCsv} disabled={filtered.length === 0} title={filtered.length === 0 ? "Nothing to export yet: schedule an exam or quiz, or clear the filters" : undefined} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"><Download className="h-4 w-4" /> Export</button>
      </div>
      <StatsBar className="mb-6">
        {!noClasses && stats.map((s) => (
          <StatCard key={s.label} label={s.label} value={summaryQ.isLoading ? "…" : s.value} hint={s.sub} />
        ))}
      </StatsBar>

      {noClasses ? (
        <Card className="flex flex-col items-center gap-2 py-16 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-amber-50 text-amber-600"><AlertTriangle className="h-6 w-6" /></span>
          <p className="font-semibold text-ink-800">No classes yet</p>
          <p className="max-w-sm text-sm text-slate-500">Create classes and sections under Classes &amp; Subjects to schedule exams here.</p>
        </Card>
      ) : (
      <>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-6">
          {/* Filters */}
          <Card className="flex flex-wrap items-end gap-3">
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Session</label>
              <select className={`${inp} w-32`} value={yearId} onChange={(e) => { setYearPick(e.target.value); setClassId(""); setSectionId(""); }}>
                {years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.is_current ? " (current)" : ""}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Class</label>
              <select className={`${inp} w-36`} value={klass?.id ?? ""} onChange={(e) => { setClassId(e.target.value); setSectionId(""); }}>
                {classes.length === 0 && <option value="">No classes in this session</option>}
                {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Section</label>
              <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} className={`${inp} w-24`} disabled={classSections.length === 0}>
                {classSections.length === 0 && <option value="">—</option>}
                {classSections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Subject</label>
              <select value={subjectFilter} onChange={(e) => setSubjectFilter(e.target.value)} className={`${inp} w-36`}>
                <option value="">All Subjects</option>
                {subjectOptions.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Type</label>
              <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={`${inp} w-28`}>
                <option value="all">All Types</option>
                <option value="exam">Exam</option>
                <option value="quiz">Quiz</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-500">Status</label>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${inp} w-32`}>
                <option value="all">All Status</option>
                {(Object.keys(STATUS_LABEL) as ExamStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </select>
            </div>
            <div className="min-w-[180px] flex-1">
              <label className="mb-1 block text-[11px] font-medium text-slate-500">&nbsp;</label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by title or subject..." className={`${inp} pl-10`} />
              </div>
            </div>
            <button type="button" onClick={() => { setTypeFilter("all"); setStatusFilter("all"); setSubjectFilter(""); setQuery(""); notify("Filters cleared"); }} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><SlidersHorizontal className="h-4 w-4 text-brand-600" /> Clear Filters</button>
          </Card>

          {/* Table */}
          <Card>
            <h2 className="mb-4 text-lg font-bold text-ink-900">{label} — Exams &amp; Quizzes</h2>
            <BulkActionBar selection={selection} total={filtered.length} noun="assessments">
              <BulkDeleteButton onClick={() => setBulkOpen(true)} />
            </BulkActionBar>
            <div className="mt-3 overflow-x-auto">
              {/* Wide only when there are rows to show, and Actions stays in view at the right edge (BUG-99). */}
              <table className={`w-full text-sm ${filtered.length ? "min-w-[960px]" : ""}`}>
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="w-8 py-3 pr-2 font-medium">
                      <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every assessment shown" />
                    </th>
                    <th className="py-3 pr-3 font-medium">Title</th>
                    <th className="py-3 pr-3 font-medium">Subject</th>
                    <th className="py-3 pr-3 font-medium">Type</th>
                    <th className="py-3 pr-3 font-medium">Scheduled</th>
                    <th className="py-3 pr-3 font-medium">Duration</th>
                    <th className="py-3 pr-3 font-medium">Marks</th>
                    <th className="py-3 pr-3 font-medium">Qs</th>
                    <th className="py-3 pr-3 font-medium">Participants</th>
                    <th className="py-3 pr-3 font-medium">Status</th>
                    <th className="sticky right-0 bg-white py-3 pl-2 pr-1 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {listQ.isLoading ? (
                    <tr><td colSpan={11} className="py-12 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
                  ) : filtered.length === 0 ? (
                    <tr><td colSpan={11} className="py-12 text-center text-sm text-slate-400">{rows.length === 0 ? "No exams or quizzes yet — schedule one to get started." : "No results match your filters."}</td></tr>
                  ) : filtered.map((e: OnlineExam) => (
                    <tr key={e.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="py-3.5 pr-2"><SelectCheckbox checked={selection.isSelected(e.id)} onChange={() => selection.toggle(e.id)} label={`Select ${e.title}`} /></td>
                      <td className="py-3.5 pr-3 font-medium text-ink-800">{e.title}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{(e.subject_id && subjectName.get(e.subject_id)) ?? "—"}</td>
                      <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${typeStyles[e.exam_type]}`}>{TYPE_LABEL[e.exam_type]}</span></td>
                      <td className="py-3.5 pr-3 text-ink-700">{fmtDateTime(e.scheduled_at)}</td>
                      <td className="py-3.5 pr-3 tabular-nums text-ink-700">{e.duration_mins}m</td>
                      <td className="py-3.5 pr-3 tabular-nums text-ink-700">{e.pass_marks}/{e.total_marks}</td>
                      <td className="py-3.5 pr-3 tabular-nums text-ink-700">{e.num_questions}</td>
                      <td className="py-3.5 pr-3 tabular-nums text-ink-700">{e.participants}/{e.total_students}</td>
                      <td className="py-3.5 pr-3">
                        <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[e.status]}`}>
                          {e.status === "live" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />}
                          {STATUS_LABEL[e.status]}
                        </span>
                      </td>
                      <td className="sticky right-0 bg-white py-3.5 pl-2 pr-1 text-right"><button onClick={(ev) => { const b = ev.currentTarget.getBoundingClientRect(); setMenu(menu?.id === e.id ? null : { id: e.id, x: b.right, y: b.bottom }); }} title="Actions" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><MoreVertical className="h-4 w-4" /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 border-t border-slate-100 pt-4 text-sm text-slate-500">Showing {filtered.length} of {listQ.data?.meta.total ?? rows.length} assessments</div>
          </Card>
        </div>

        {/* Sidebar */}
        <div className="space-y-6">
          <Card>
            <h2 className="font-semibold text-ink-900">Status Breakdown</h2>
            {donutTotal === 0 ? (
              <p className="mt-4 text-sm text-slate-400">Nothing scheduled yet.</p>
            ) : (
              <div className="mt-4 flex items-center gap-4">
                <div className="relative grid h-28 w-28 shrink-0 place-items-center">
                  <svg viewBox="0 0 36 36" className="h-28 w-28 -rotate-90">
                    {(summary?.statuses ?? []).filter((d) => d.value > 0).map((d) => {
                      const pct = (d.value / donutTotal) * 100;
                      const seg = (
                        <circle key={d.status} cx="18" cy="18" r="15.9155" fill="none" stroke={STATUS_COLOR[d.status]} strokeWidth="4" pathLength={100} strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset={-acc} />
                      );
                      acc += pct;
                      return seg;
                    })}
                  </svg>
                  <div className="absolute text-center"><p className="text-base font-bold text-ink-900">{donutTotal}</p><p className="text-[10px] text-slate-400">Total</p></div>
                </div>
                <div className="flex-1 space-y-1.5">
                  {(summary?.statuses ?? []).filter((d) => d.value > 0).map((d) => (
                    <div key={d.status} className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 text-ink-700"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: STATUS_COLOR[d.status] }} /> {STATUS_LABEL[d.status]}</span>
                      <span className="font-medium text-slate-700">{d.value}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>

          <Card>
            <h2 className="font-semibold text-ink-900">Upcoming &amp; Live</h2>
            <div className="mt-4 space-y-2.5">
              {upcoming.length === 0 ? (
                <p className="text-sm text-slate-400">No upcoming exams.</p>
              ) : upcoming.map((e) => (
                <div key={e.id} className="rounded-xl border border-slate-100 p-3">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold text-ink-800">{e.title}</p>
                    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium ${statusStyles[e.status]}`}>
                      {e.status === "live" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />}{STATUS_LABEL[e.status]}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">{(e.subject_id && subjectName.get(e.subject_id)) ?? "—"} · {fmtDateTime(e.scheduled_at)}</p>
                </div>
              ))}
            </div>
          </Card>

          <div className="rounded-2xl border border-brand-100 bg-brand-50/60 p-4 text-sm">
            <p className="text-ink-700">Schedule an exam or quiz with a date &amp; time — it goes <span className="font-semibold">Scheduled → Live → Completed</span> automatically as the clock passes.</p>
          </div>
        </div>
      </div>
      </>
      )}

      {modal && (
        <FormModal
          title={`Schedule ${TYPE_LABEL[modal.type]}`}
          subtitle={`Set up an online ${modal.type} for ${label}`}
          submitLabel={createMut.isPending ? "Scheduling…" : `Schedule ${TYPE_LABEL[modal.type]}`}
          submitIcon={<CalendarPlus className="h-4 w-4" />}
          onClose={() => setModal(null)}
          onSubmit={(v) => schedule(modal.type, v)}
          fields={scheduleFields}
        />
      )}
      {menu && (() => {
        const e = rows.find((r) => r.id === menu.id);
        if (!e) return null;
        const canCancel = e.status !== "completed" && e.status !== "cancelled";
        const canComplete = e.status === "scheduled" || e.status === "live";
        const isCancelled = e.status === "cancelled";
        return (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
            <div className="fixed z-50 w-44 rounded-xl border border-slate-100 bg-white py-1 shadow-xl" style={{ top: menu.y + 4, left: Math.max(8, menu.x - 176) }}>
              <button onClick={() => { setViewExam(e); setMenu(null); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">View details</button>
              <button onClick={() => { setQuestionsExam(e); setMenu(null); }} className="block w-full px-3.5 py-2 text-left text-sm font-medium text-brand-700 transition hover:bg-brand-50">Manage questions</button>
              <button onClick={() => { setResultsExam(e); setMenu(null); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">View results</button>
              <button onClick={() => { setEditExam(e); setMenu(null); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Edit</button>
              {canComplete && <button onClick={() => updateMut.mutate({ id: e.id, body: { status: "completed" } })} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Mark completed</button>}
              {isCancelled && <button onClick={() => updateMut.mutate({ id: e.id, body: { status: "scheduled" } })} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Reactivate</button>}
              {canCancel && <button onClick={() => updateMut.mutate({ id: e.id, body: { status: "cancelled" } })} className="block w-full px-3.5 py-2 text-left text-sm text-amber-600 transition hover:bg-amber-50">Cancel</button>}
              <button onClick={() => { const id = e.id; const t = e.title; setMenu(null); if (confirm(`Delete "${t}"? This cannot be undone.`)) deleteMut.mutate(id); }} className="block w-full px-3.5 py-2 text-left text-sm text-red-600 transition hover:bg-red-50">Delete</button>
            </div>
          </>
        );
      })()}

      {viewExam && (
        <ModalShell title={viewExam.title} subtitle={`${TYPE_LABEL[viewExam.exam_type]} · ${label}`} onClose={() => setViewExam(null)}>
          <div className="space-y-4 px-6 py-5">
            <div className="flex items-center gap-2">
              <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[viewExam.status]}`}>
                {viewExam.status === "live" && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />}{STATUS_LABEL[viewExam.status]}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 text-sm">
              {[
                ["Subject", (viewExam.subject_id && subjectName.get(viewExam.subject_id)) || "—"],
                ["Teacher", (viewExam.teacher_id && staffName.get(viewExam.teacher_id)) || "—"],
                ["Scheduled", fmtDateTime(viewExam.scheduled_at)],
                ["Duration", `${viewExam.duration_mins} min`],
                ["Total Marks", String(viewExam.total_marks)],
                ["Pass Marks", String(viewExam.pass_marks)],
                ["Questions", String(viewExam.num_questions)],
                ["Participants", `${viewExam.participants}/${viewExam.total_students}`],
              ].map(([k, v]) => (
                <div key={k}>
                  <p className="text-xs font-medium text-slate-400">{k}</p>
                  <p className="mt-0.5 font-medium text-ink-800">{v}</p>
                </div>
              ))}
            </div>
            {viewExam.instructions && (
              <div>
                <p className="text-xs font-medium text-slate-400">Instructions</p>
                <p className="mt-0.5 whitespace-pre-wrap text-sm text-slate-700">{viewExam.instructions}</p>
              </div>
            )}
          </div>
        </ModalShell>
      )}

      {editExam && (
        <FormModal
          title={`Edit ${TYPE_LABEL[editExam.exam_type]}`}
          subtitle={editExam.title}
          submitLabel={updateMut.isPending ? "Saving…" : "Save changes"}
          onClose={() => setEditExam(null)}
          onSubmit={saveEdit}
          fields={[
            { name: "title", label: "Title", required: true, full: true, defaultValue: editExam.title },
            { name: "subject", label: "Subject", type: "select" as const, options: subjectChoices, defaultValue: (editExam.subject_id && subjectName.get(editExam.subject_id)) || undefined },
            { name: "teacher", label: "Teacher", type: "select" as const, options: staff.map(staffLabel), placeholder: "Choose a teacher", defaultValue: (editExam.teacher_id && staffName.get(editExam.teacher_id)) || "", fillFrom: { field: "subject", value: (v: Record<string, string>) => teacherOf(v.subject) } },
            { name: "date", label: "Date", type: "date" as const, defaultValue: editExam.scheduled_at ? editExam.scheduled_at.slice(0, 10) : undefined },
            { name: "time", label: "Start Time", type: "time" as const, defaultValue: editExam.scheduled_at ? editExam.scheduled_at.slice(11, 16) : undefined },
            { name: "duration", label: "Duration (mins)", type: "number" as const, defaultValue: String(editExam.duration_mins) },
            { name: "total_marks", label: "Total Marks", type: "number" as const, defaultValue: String(editExam.total_marks) },
            { name: "pass_marks", label: "Pass Marks", type: "number" as const, defaultValue: String(editExam.pass_marks) },
            { name: "num_questions", label: "No. of Questions", type: "number" as const, defaultValue: String(editExam.num_questions) },
            { name: "instructions", label: "Instructions", type: "textarea" as const, defaultValue: editExam.instructions ?? undefined },
          ]}
        />
      )}
      {questionsExam && (
        <QuestionsModal exam={questionsExam} onClose={() => setQuestionsExam(null)} onChanged={invalidate} />
      )}
      {resultsExam && (
        <ResultsModal exam={resultsExam} onClose={() => setResultsExam(null)} />
      )}
      {bulkOpen && (
        <BulkDeleteDialog
          count={bulkCount}
          noun={bulkCount === 1 ? "assessment" : "assessments"}
          consequence="Each exam or quiz is deleted permanently with its questions and every student's attempt and score. This cannot be undone."
          allMatching={selection.allMatching}
          busy={bulkMut.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => bulkMut.mutate()}
        />
      )}
      <Toast message={toast} />
    </>
  );
}

/* ---------- Manage Questions (MCQ authoring) ---------- */
function QuestionsModal({ exam, onClose, onChanged }: { exam: OnlineExam; onClose: () => void; onChanged: () => void }) {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const listQ = useQuery({ queryKey: ["exam-questions", exam.id], queryFn: () => api.examQuestions(exam.id) });
  const questions = listQ.data ?? [];

  const [text, setText] = useState("");
  const [options, setOptions] = useState<string[]>(["", "", "", ""]);
  const [correct, setCorrect] = useState(0);
  const [marks, setMarks] = useState("1");
  const [err, setErr] = useState("");

  const refresh = () => qc.invalidateQueries({ queryKey: ["exam-questions", exam.id] });
  const addMut = useMutation({
    mutationFn: (body: { text: string; options: string[]; correct_index: number; marks: number; position: number }) => api.addExamQuestion(exam.id, body),
    onSuccess: () => { refresh(); onChanged(); setText(""); setOptions(["", "", "", ""]); setCorrect(0); setMarks("1"); setErr(""); notify("Question added ✓"); },
    onError: (e: unknown) => setErr(errMsg(e)),
  });
  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteExamQuestion(id),
    onSuccess: () => { refresh(); onChanged(); notify("Removed"); },
    onError: (e: unknown) => notify(errMsg(e)),
  });

  function add() {
    const opts = options.map((o) => o.trim());
    if (!text.trim()) return setErr("Question text is required.");
    const filled = opts.filter(Boolean);
    if (filled.length < 2) return setErr("Add at least two non-empty options.");
    if (!opts[correct]) return setErr("The correct option cannot be blank.");
    // drop trailing blanks but keep the correct index valid
    const kept: string[] = [];
    let newCorrect = correct;
    opts.forEach((o, i) => { if (o) kept.push(o); else if (i < correct) newCorrect -= 1; });
    addMut.mutate({ text: text.trim(), options: kept, correct_index: newCorrect, marks: Number(marks) || 1, position: questions.length });
  }

  const totalMarks = questions.reduce((s, q) => s + q.marks, 0);
  return (
    <ModalShell title="Manage Questions" subtitle={`${exam.title} · ${questions.length} question${questions.length === 1 ? "" : "s"} · ${totalMarks} marks`} onClose={onClose}>
      <div className="space-y-5 px-6 py-5">
        {/* existing questions */}
        {listQ.isLoading ? (
          <p className="py-6 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></p>
        ) : questions.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-200 py-6 text-center text-sm text-slate-400">No questions yet. Add the first one below.</p>
        ) : (
          <ol className="space-y-3">
            {questions.map((q, i) => (
              <li key={q.id} className="rounded-xl border border-slate-100 p-4">
                <div className="flex items-start justify-between gap-3">
                  <p className="text-sm font-medium text-ink-800">{i + 1}. {q.text} <span className="ml-1 text-xs font-normal text-slate-400">({q.marks} mark{q.marks === 1 ? "" : "s"})</span></p>
                  <button onClick={() => { if (confirm("Remove this question?")) delMut.mutate(q.id); }} className="shrink-0 text-slate-400 transition hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                </div>
                <ul className="mt-2 space-y-1">
                  {q.options.map((o, oi) => (
                    <li key={oi} className={`flex items-center gap-2 text-sm ${oi === q.correct_index ? "font-medium text-emerald-700" : "text-ink-700"}`}>
                      <span className={`grid h-4 w-4 place-items-center rounded-full border text-[10px] ${oi === q.correct_index ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300"}`}>{oi === q.correct_index ? "✓" : String.fromCharCode(65 + oi)}</span>
                      {o}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        )}

        {/* add question */}
        <div className="rounded-xl border border-brand-100 bg-brand-50/40 p-4">
          <p className="mb-3 text-sm font-semibold text-ink-800">Add a question</p>
          <label className="mb-1 block text-xs font-medium text-slate-500">Question</label>
          <textarea value={text} onChange={(e) => { setText(e.target.value); setErr(""); }} rows={2} placeholder="e.g. What is the SI unit of force?" className={inp} />
          <label className="mb-1 mt-3 block text-xs font-medium text-slate-500">Options (select the correct one)</label>
          <div className="space-y-2">
            {options.map((o, i) => (
              <div key={i} className="flex items-center gap-2">
                <input type="radio" name="correct" checked={correct === i} onChange={() => setCorrect(i)} className="h-4 w-4 accent-emerald-600" />
                <input value={o} onChange={(e) => { const n = [...options]; n[i] = e.target.value; setOptions(n); setErr(""); }} placeholder={`Option ${String.fromCharCode(65 + i)}`} className={`${inp} flex-1`} />
                {options.length > 2 && <button onClick={() => { setOptions(options.filter((_, j) => j !== i)); if (correct >= i && correct > 0) setCorrect(correct - 1); }} className="shrink-0 text-slate-400 hover:text-red-600"><X className="h-4 w-4" /></button>}
              </div>
            ))}
          </div>
          {options.length < 6 && <button onClick={() => setOptions([...options, ""])} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700"><Plus className="h-3.5 w-3.5" /> Add option</button>}
          <div className="mt-3 flex items-end gap-3">
            <div className="w-24">
              <label className="mb-1 block text-xs font-medium text-slate-500">Marks</label>
              <input type="number" min={1} value={marks} onChange={(e) => setMarks(e.target.value)} className={inp} />
            </div>
            <button onClick={add} disabled={addMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"><Plus className="h-4 w-4" /> {addMut.isPending ? "Adding…" : "Add question"}</button>
          </div>
          {err && <p className="mt-2 text-sm font-medium text-red-600">{err}</p>}
        </div>
      </div>
      <Toast message={toast} />
    </ModalShell>
  );
}

/* ---------- View Results ---------- */
function ResultsModal({ exam, onClose }: { exam: OnlineExam; onClose: () => void }) {
  const resultsQ = useQuery({ queryKey: ["online-exam-results", exam.id], queryFn: () => api.onlineExamResults(exam.id) });
  const rows = resultsQ.data ?? [];
  const submitted = rows.filter((r) => r.status === "submitted");
  const passed = submitted.filter((r) => r.passed).length;
  return (
    <ModalShell title="Results" subtitle={`${exam.title} · pass mark ${exam.pass_marks}/${exam.total_marks}`} onClose={onClose}>
      <div className="px-6 py-5">
        {resultsQ.isLoading ? (
          <p className="py-8 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></p>
        ) : rows.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-400">No attempts yet.</p>
        ) : (
          <>
            <div className="mb-4 flex gap-3 text-sm">
              <span className="rounded-lg bg-slate-100 px-3 py-1.5 font-medium text-slate-700">{submitted.length} submitted</span>
              <span className="rounded-lg bg-emerald-50 px-3 py-1.5 font-medium text-emerald-700">{passed} passed</span>
              <span className="rounded-lg bg-red-50 px-3 py-1.5 font-medium text-red-600">{submitted.length - passed} failed</span>
            </div>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="py-2 pr-3 font-medium">Roll</th>
                  <th className="py-2 pr-3 font-medium">Student</th>
                  <th className="py-2 pr-3 font-medium">Score</th>
                  <th className="py-2 pr-3 font-medium">Status</th>
                  <th className="py-2 pr-3 font-medium">Result</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.attempt_id} className="border-b border-slate-50 last:border-0">
                    <td className="py-2.5 pr-3 tabular-nums text-slate-500">{r.roll_no ?? "—"}</td>
                    <td className="py-2.5 pr-3 font-medium text-ink-800">{r.student_name ?? "—"}</td>
                    <td className="py-2.5 pr-3 tabular-nums text-slate-700">{r.status === "submitted" ? `${r.score}/${r.max_score}` : "—"}</td>
                    <td className="py-2.5 pr-3"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${r.status === "submitted" ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"}`}>{r.status === "submitted" ? "Submitted" : "In progress"}</span></td>
                    <td className="py-2.5 pr-3">{r.status === "submitted" ? <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${r.passed ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-600"}`}>{r.passed ? "Pass" : "Fail"}</span> : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </div>
    </ModalShell>
  );
}
