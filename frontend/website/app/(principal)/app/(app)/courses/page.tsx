"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "@principal/navigation";
import {
  api,
  ApiClientError,
  type CourseMaterial,
  type HomeworkStatus,
  type HomeworkTask,
  type HomeworkType,
  type StaffRecord,
} from "@skolar/api";
import {
  AlertTriangle,
  Download,
  Eye,
  Loader2,
  MoreVertical,
  Paperclip,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import type { ChangeEvent, FormEvent } from "react";
import { Card, StatCard, StatsBar } from "@principal/components/ui";
import { FormModal, ModalShell, Toast, useToast, downloadCsv } from "@principal/components/actions";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { fetchAll, useClassSubjects } from "@principal/lib/academic-lists";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { todayIso } from "@principal/lib/finance-ledger";
import { compareClasses } from "@principal/lib/class-order";
import { inlineType } from "@/lib/safe-file";

// --- file helpers (base64 <-> blob) for study-material upload/download ---
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result ?? "");
      const comma = res.indexOf(","); // strip the "data:...;base64," prefix
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
function b64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: type || "application/octet-stream" });
}
/** Save a file to disk (the `download` attribute: never shown in the page). */
function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
function humanSize(n: number): string {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
const MAX_MATERIAL_BYTES = 10 * 1024 * 1024;

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

// We're focused on the Class 10 flow, so the page is scoped to Class 10.
const FOCUS_CLASS = "Class 10";

const TYPE_LABEL: Record<HomeworkType, string> = { homework: "Homework", assignment: "Assignment" };
const typeStyles: Record<HomeworkType, string> = {
  homework: "bg-brand-100 text-brand-700",
  assignment: "bg-blue-100 text-blue-700",
};
const STATUS_LABEL: Record<HomeworkStatus, string> = {
  active: "Active", due_soon: "Due Soon", overdue: "Overdue", completed: "Completed",
};
const statusStyles: Record<HomeworkStatus, string> = {
  active: "bg-emerald-100 text-emerald-700",
  due_soon: "bg-amber-100 text-amber-700",
  overdue: "bg-red-100 text-red-600",
  completed: "bg-green-100 text-green-700",
};
const STATUS_COLOR: Record<HomeworkStatus, string> = {
  active: "#10b981", due_soon: "#f59e0b", overdue: "#ef4444", completed: "#3b82f6",
};
const STATUS_TEXT: Record<HomeworkStatus, string> = {
  active: "text-emerald-600", due_soon: "text-amber-600", overdue: "text-red-500", completed: "text-blue-600",
};

function fmtDate(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
const staffLabel = (s: StaffRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

export default function CoursesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [modal, setModal] = useState<null | "material">(null);
  const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [viewTask, setViewTask] = useState<HomeworkTask | null>(null);
  const [editTask, setEditTask] = useState<HomeworkTask | null>(null);
  const [editMaterial, setEditMaterial] = useState<CourseMaterial | null>(null);
  const [session, setSession] = useState("");   // academic year id
  const router = useRouter();
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [subjectFilter, setSubjectFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [query, setQuery] = useState("");

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });

  // Sessions come from the school's academic years; the page opens on the
  // current one. A class with no academic_year_id shows under any session —
  // an unassigned class is not evidence that it belongs to a different year.
  const yearOpts = useMemo(
    () => (yearsQ.data?.items ?? []).slice().sort((a, b) => b.name.localeCompare(a.name)),
    [yearsQ.data],
  );
  useEffect(() => {
    if (session || !yearsQ.data) return;
    const current = yearsQ.data.items.find((y) => y.is_current) ?? yearsQ.data.items[0];
    if (current) setSession(current.id);
  }, [yearsQ.data, session]);

  const classOptions = useMemo(
    () => (classesQ.data?.items ?? [])
      .filter((c) => !session || !c.academic_year_id || c.academic_year_id === session)
      .slice()
      .sort(compareClasses),
    [classesQ.data, session],
  );
  // Default to Class 10 when it exists — this screen was built around it — but
  // any class can now be picked, so homework is no longer stuck on one.
  useEffect(() => {
    if (classId) return;
    const first = classOptions.find((c) => c.name === FOCUS_CLASS) ?? classOptions[0];
    if (first) setClassId(first.id);
  }, [classOptions, classId]);

  const activeClass = useMemo(() => classOptions.find((c) => c.id === classId), [classOptions, classId]);
  const classSections = useMemo(
    () => (sectionsQ.data?.items ?? [])
      .filter((s) => s.class_id === classId)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name)),
    [sectionsQ.data, classId],
  );
  const subjects = useMemo(() => subjectsQ.data?.items ?? [], [subjectsQ.data]);
  // What this class is taught: its own subjects, plus any kept school-wide.
  const classSubjects = useMemo(() => subjects.filter((s) => !s.class_id || s.class_id === classId), [subjects, classId]);
  // The same by class *name*, for the modals that choose their own class.
  const subjectsOfClassName = (name: string) => {
    const ids = new Set((classesQ.data?.items ?? []).filter((c) => c.name === name).map((c) => c.id));
    return subjects.filter((s) => !s.class_id || ids.has(s.class_id));
  };
  const staff = useMemo(() => staffQ.data?.items ?? [], [staffQ.data]);

  useEffect(() => {
    if (!sectionId && classSections[0]) setSectionId(classSections[0].id);
  }, [classSections, sectionId]);

  // Every task of the section, not the first page of 100: a delete of the
  // whole filtered table must reach all of them.
  const listQ = useQuery({
    queryKey: ["homework", "section-all", sectionId],
    queryFn: () => fetchAll<HomeworkTask>("/api/erp/homework", { section_id: sectionId }),
    enabled: !!sectionId,
  });
  const summaryQ = useQuery({
    queryKey: ["homework-summary", sectionId],
    queryFn: () => api.homeworkSummary(sectionId),
    enabled: !!sectionId,
  });
  const rows = useMemo(() => listQ.data?.items ?? [], [listQ.data]);
  const summary = summaryQ.data;

  const materialsQ = useQuery({
    queryKey: ["course-materials", sectionId],
    queryFn: () => api.courseMaterials({ sectionId }),
    enabled: !!sectionId,
  });
  const materials = useMemo(() => materialsQ.data ?? [], [materialsQ.data]);

  const subjectName = useMemo(() => new Map(subjects.map((s) => [s.id, s.name] as const)), [subjects]);
  const staffName = useMemo(() => new Map(staff.map((s) => [s.id, staffLabel(s)] as const)), [staff]);
  const sectionStudentCount = useMemo(
    () => (studentsQ.data?.items ?? []).filter((st) => st.section_id === sectionId).length,
    [studentsQ.data, sectionId],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (typeFilter !== "all" && r.task_type !== typeFilter) return false;
      if (statusFilter !== "all" && r.status !== statusFilter) return false;
      if (subjectFilter !== "all" && r.subject_id !== subjectFilter) return false;
      if (q && ![r.title, r.subject_id ? subjectName.get(r.subject_id) : "", r.teacher_id ? staffName.get(r.teacher_id) : ""].some((v) => (v ?? "").toLowerCase().includes(q))) return false;
      return true;
    });
  }, [rows, typeFilter, statusFilter, subjectFilter, query, subjectName, staffName]);

  // A subject filter set for one class means nothing in another.
  useEffect(() => { setSubjectFilter("all"); }, [classId]);
  const subjectOptions = useClassSubjects(session, classId).options;

  // Bulk delete: tasks (the filtered table) and the section's study files.
  const taskSel = useBulkSelection(filtered.map((t) => t.id), [sectionId, typeFilter, statusFilter, subjectFilter, query].join("|"));
  const materialSel = useBulkSelection(materials.map((m) => m.id), sectionId);
  const [bulkOpen, setBulkOpen] = useState<null | "tasks" | "materials">(null);
  const bulkMut = useMutation({
    mutationFn: (kind: "tasks" | "materials") => kind === "tasks"
      ? deleteEach(taskSel.allMatching ? filtered.map((t) => t.id) : taskSel.ids, api.deleteHomework)
      : deleteEach(materialSel.allMatching ? materials.map((m) => m.id) : materialSel.ids, api.deleteCourseMaterial),
    onSuccess: (r, kind) => {
      if (kind === "tasks") { invalidate(); taskSel.clear(); notify(bulkMessage(r.done === 1 ? "task" : "tasks", r)); }
      else { qc.invalidateQueries({ queryKey: ["course-materials"] }); materialSel.clear(); notify(bulkMessage(r.done === 1 ? "file" : "files", r)); }
      setBulkOpen(null);
    },
    onError: (e) => { setBulkOpen(null); notify(errMsg(e)); },
  });
  const bulkCount = bulkOpen === "tasks" ? taskSel.count(filtered.length) : materialSel.count(materials.length);

  const selSection = classSections.find((s) => s.id === sectionId);
  const label = `${activeClass?.name ?? "Class"}${selSection ? ` – Section ${selSection.name}` : ""}`;
  // The Create Homework form, opened for this page's class and section.
  const createTaskHref = (kind: "homework" | "assignment") => {
    const q = new URLSearchParams({ ...(kind === "assignment" ? { type: "assignment" } : {}), class: classId, section: sectionId });
    return `/homework/create?${q.toString()}`;
  };
  const sessionName = yearOpts.find((y) => y.id === session)?.name ?? "";

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["homework"] });
    qc.invalidateQueries({ queryKey: ["homework-summary"] });
  };
  const updateMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api.updateHomework(id, body),
    onSuccess: () => { invalidate(); setEditTask(null); notify("Task updated ✓"); },
    onError: (e) => notify(errMsg(e)),
  });
  const deleteMut = useMutation({
    mutationFn: (id: string) => api.deleteHomework(id),
    onSuccess: () => { invalidate(); setMenu(null); notify("Task deleted"); },
    onError: (e) => notify(errMsg(e)),
  });
  function saveEdit(v: Record<string, string>) {
    if (!editTask) return;
    const subject = classSubjects.find((s) => s.name === v.subject);
    const teacher = staff.find((s) => staffLabel(s) === v.teacher);
    updateMut.mutate({
      id: editTask.id,
      body: {
        title: v.title ?? "",
        subject_id: subject?.id ?? null,
        teacher_id: teacher?.id ?? null,
        due_date: v.due || null,
      },
    });
  }

  const stats = [
    { label: "Active Homework", value: summary?.active_homework ?? 0, sub: "Not yet completed", subTone: "text-emerald-600" },
    { label: "Active Assignments", value: summary?.active_assignments ?? 0, sub: "Not yet completed", subTone: "text-emerald-600" },
    { label: "Pending Submissions", value: summary?.pending_submissions ?? 0, sub: "Needs follow-up", subTone: "text-amber-600" },
    { label: "Overdue Tasks", value: summary?.overdue_tasks ?? 0, sub: "Past due date", subTone: "text-red-500" },
  ];

  const summaryRows = [
    { label: "Submitted", value: summary?.submitted ?? 0, dot: "bg-emerald-500" },
    { label: "Pending", value: summary?.pending ?? 0, dot: "bg-amber-500" },
    { label: "Late", value: summary?.late ?? 0, dot: "bg-red-500" },
    { label: "Reviewed", value: summary?.reviewed ?? 0, dot: "bg-blue-500" },
  ];
  const donutTotal = summary?.total ?? 0;

  // Export writes every task the filters show, or, from the selection toolbar,
  // just the ticked ones (Principal BUG-57: there was no way to export a chosen set).
  function exportCsv(only?: HomeworkTask[]) {
    const list = only ?? filtered;
    downloadCsv(
      only ? "homework-assignments-selected" : "homework-assignments",
      ["Title", "Subject", "Teacher", "Type", "Assigned Date", "Due Date", "Submissions", "Pending", "Status"],
      list.map((t) => [
        t.title, (t.subject_id && subjectName.get(t.subject_id)) ?? "—", (t.teacher_id && staffName.get(t.teacher_id)) ?? "—",
        TYPE_LABEL[t.task_type], fmtDate(t.assigned_date), fmtDate(t.due_date),
        `${t.submissions_count}/${t.total_students}`, Math.max(t.total_students - t.submissions_count, 0), STATUS_LABEL[t.status],
      ]),
    );
    notify(`${list.length} task${list.length === 1 ? "" : "s"} exported`);
  }

  // Classes belonging to a session, by session *name* — the form passes names
  // around, not ids. Same rule as everywhere else: a class with no
  // academic_year_id shows under any session.
  const classesOfSessionName = useMemo(() => {
    const all = (classesQ.data?.items ?? []).slice().sort(compareClasses);
    return (name: string) => {
      const yearId = yearOpts.find((y) => y.name === name)?.id;
      return all.filter((c) => !yearId || !c.academic_year_id || c.academic_year_id === yearId);
    };
  }, [classesQ.data, yearOpts]);

  // Sections of a class, by class *name*. Built from every class, not just the
  // session-filtered page list, so the modal can reach any of them.
  const sectionsOfClassName = useMemo(() => {
    const byId = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const));
    const map = new Map<string, { id: string; name: string }[]>();
    for (const s of sectionsQ.data?.items ?? []) {
      const cname = byId.get(s.class_id);
      if (!cname) continue;
      map.set(cname, [...(map.get(cname) ?? []), { id: s.id, name: s.name }]);
    }
    for (const list of map.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return map;
  }, [sectionsQ.data, classesQ.data]);

  // "Upload Material" stores the actual file (PDF / image / doc) for the section
  // in the course_materials table (base64), listed + downloadable below.
  const createMaterialMut = useMutation({
    mutationFn: (body: Parameters<typeof api.createCourseMaterial>[0]) => api.createCourseMaterial(body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["course-materials"] });
      setModal(null);
      notify("Material uploaded ✓");
    },
    onError: (e) => notify(errMsg(e)),
  });
  const deleteMaterialMut = useMutation({
    mutationFn: (id: string) => api.deleteCourseMaterial(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["course-materials"] }); notify("Material removed"); },
    onError: (e) => notify(errMsg(e)),
  });
  // View opens the file in a new tab (a PDF or image reads in the browser);
  // Edit renames it, describes it and sets whether the class sees it
  // (sheet round 9, BUG-24: the list offered only Download and Remove).
  async function viewMaterial(m: CourseMaterial) {
    const tab = window.open("", "_blank");
    try {
      const f = await api.courseMaterialFile(m.id);
      // The tab is this portal's origin, so only a PDF or a photo is opened
      // in it; anything else a teacher uploaded is saved instead, or an HTML
      // or SVG file would run in the principal's session (lib/safe-file.ts).
      const type = inlineType(f.file_type);
      if (!type) {
        tab?.close();
        saveBlob(b64ToBlob(f.file_data, "application/octet-stream"), f.file_name || m.title);
        return;
      }
      const url = URL.createObjectURL(b64ToBlob(f.file_data, type));
      if (tab) tab.location.href = url; else window.open(url, "_blank");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      tab?.close();
      notify(errMsg(e));
    }
  }
  const editMaterialMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Parameters<typeof api.updateCourseMaterial>[1] }) => api.updateCourseMaterial(id, body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["course-materials"] }); setEditMaterial(null); notify("Material updated ✓"); },
    onError: (e) => notify(errMsg(e)),
  });

  async function downloadMaterial(m: CourseMaterial) {
    try {
      const f = await api.courseMaterialFile(m.id);
      saveBlob(b64ToBlob(f.file_data, f.file_type), f.file_name || m.title);
    } catch (e) {
      notify(errMsg(e));
    }
  }
  function submitMaterial(body: Parameters<typeof api.createCourseMaterial>[0]) {
    // The modal carries its own section, so material can be shared with a class
    // other than the one on screen; fall back to the page's if it somehow lacks one.
    const target = body.section_id || sectionId;
    if (!target) return notify("Select a class section first");
    createMaterialMut.mutate({ ...body, section_id: target });
  }

  // Running offset for the donut's stacked arcs.
  let acc = 0;
  // Only a school with no classes at all gets the empty state: a session with
  // none must still show the Academic Year filter, or the user could not pick another.
  const noClasses = !classesQ.isLoading && (classesQ.data?.items ?? []).length === 0;

  return (
    <>
      {/* Header + actions */}
      {/* "Courses", as the menu names it; Homework & Assignments is the homework
          list's name now (sheet round 9, BUG-23). */}
      <PageTitle>{"Courses"}</PageTitle>
      {activeClass && (
        <p className="mb-4 text-sm text-slate-500">
          Manage homework, assignments, submissions, and deadlines for {activeClass.name}{selSection ? ` - Section ${selSection.name}` : ""}{sessionName ? ` · ${sessionName}` : ""}
        </p>
      )}
      {/* The page's actions on their own row: four of them are wider than the space
          beside the KPI cards at laptop widths, and StatsBar then squeezes the cards
          into one column underneath the buttons. */}
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        {/* Create Homework / Create Assignment open the Create Homework form - the
            whole one, with attachments, status and notification - for the class
            and section picked here (sheet round 9, BUG-22). */}
        <button data-feedback="off" onClick={() => router.push(createTaskHref("homework"))} disabled={!sectionId} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"><Plus className="h-4 w-4" /> Create Homework</button>
        <button data-feedback="off" onClick={() => router.push(createTaskHref("assignment"))} disabled={!sectionId} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 disabled:opacity-50"><Plus className="h-4 w-4" /> Create Assignment</button>
        <button data-feedback="off" onClick={() => setModal("material")} disabled={!sectionId} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 disabled:opacity-50"><Upload className="h-4 w-4" /> Upload Material</button>
        <button data-feedback="off" onClick={() => exportCsv()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Download className="h-4 w-4" /> Export</button>
      </div>
      {/* KPI cards */}
      <StatsBar className="mb-6">
        {!noClasses && stats.map((s) => (
          <StatCard key={s.label} label={s.label} value={summaryQ.isLoading ? "…" : s.value} hint={<span className={s.subTone}>{s.sub}</span>} />
        ))}
      </StatsBar>

      {noClasses ? (
        <Card className="flex flex-col items-center gap-2 py-16 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-amber-50 text-amber-600"><AlertTriangle className="h-6 w-6" /></span>
          <p className="font-semibold text-ink-800">No classes yet</p>
          <p className="max-w-sm text-sm text-slate-500">Add a class under Classes &amp; Subjects to assign homework here.</p>
        </Card>
      ) : (
      <>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        {/* Left */}
        <div className="min-w-0 space-y-6">
          {/* Filter bar */}
          <Card className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-500">Academic Year</label>
                <select
                  className={`${inp} w-44`}
                  value={session}
                  onChange={(e) => { setSession(e.target.value); setClassId(""); setSectionId(""); }}
                >
                  {yearOpts.map((y) => <option key={y.id} value={y.id}>{y.name}{y.is_current ? " (current)" : ""}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-500">Class</label>
                {/* Switching class clears the section so the page cannot end up
                    showing one class's homework under another's heading. */}
                <select
                  className={`${inp} w-32`}
                  value={classId}
                  onChange={(e) => { setClassId(e.target.value); setSectionId(""); }}
                  disabled={classOptions.length === 0}
                >
                  {classOptions.length === 0 && <option value="">No classes in this session</option>}
                  {classOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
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
                  <option value="all">All Subjects</option>
                  {subjectOptions.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-500">Type</label>
                <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className={`${inp} w-32`}>
                  <option value="all">All Types</option>
                  <option value="homework">Homework</option>
                  <option value="assignment">Assignment</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-500">Status</label>
                <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className={`${inp} w-32`}>
                  <option value="all">All Status</option>
                  {(Object.keys(STATUS_LABEL) as HomeworkStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                </select>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative min-w-[220px] flex-1">
                <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by title, teacher, or subject..." className={`${inp} pl-10`} />
              </div>
              <button type="button" onClick={() => { setSubjectFilter("all"); setTypeFilter("all"); setStatusFilter("all"); setQuery(""); notify("Filters cleared"); }} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><SlidersHorizontal className="h-4 w-4 text-brand-600" /> Clear Filters</button>
            </div>
          </Card>

          {/* Tasks table */}
          <Card>
            <h2 className="mb-4 text-lg font-bold text-ink-900">{label} Tasks Overview</h2>
            <BulkActionBar selection={taskSel} total={filtered.length} noun="tasks">
              <button type="button" data-feedback="off"
                onClick={() => exportCsv(taskSel.allMatching ? filtered : filtered.filter((t) => taskSel.ids.includes(t.id)))}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
                <Download className="h-4 w-4" /> Export selected
              </button>
              <BulkDeleteButton onClick={() => setBulkOpen("tasks")} />
            </BulkActionBar>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full min-w-[980px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="w-8 py-3 pr-2 font-medium">
                      <SelectCheckbox checked={taskSel.pageState === "all"} indeterminate={taskSel.pageState === "some"} onChange={taskSel.togglePage} label="Select every task shown" />
                    </th>
                    <th className="py-3 pr-3 font-medium">Title</th>
                    <th className="py-3 pr-3 font-medium">Subject</th>
                    <th className="py-3 pr-3 font-medium">Teacher</th>
                    <th className="py-3 pr-3 font-medium">Type</th>
                    <th className="py-3 pr-3 font-medium">Assigned Date</th>
                    <th className="py-3 pr-3 font-medium">Due Date</th>
                    <th className="py-3 pr-3 font-medium">Submissions</th>
                    <th className="py-3 pr-3 font-medium">Pending</th>
                    <th className="py-3 pr-3 font-medium">Status</th>
                    <th className="py-3 pr-1 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {listQ.isLoading ? (
                    <tr><td colSpan={11} className="py-12 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
                  ) : filtered.length === 0 ? (
                    <tr><td colSpan={11} className="py-12 text-center text-sm text-slate-400">{rows.length === 0 ? "No homework or assignments yet — create one to get started." : "No tasks match your filters."}</td></tr>
                  ) : filtered.map((t: HomeworkTask) => (
                    <tr key={t.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="py-3.5 pr-2"><SelectCheckbox checked={taskSel.isSelected(t.id)} onChange={() => taskSel.toggle(t.id)} label={`Select ${t.title}`} /></td>
                      <td className="py-3.5 pr-3 font-medium text-ink-800">{t.title}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{(t.subject_id && subjectName.get(t.subject_id)) ?? "—"}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{(t.teacher_id && staffName.get(t.teacher_id)) ?? "—"}</td>
                      <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${typeStyles[t.task_type]}`}>{TYPE_LABEL[t.task_type]}</span></td>
                      <td className="py-3.5 pr-3 text-ink-700">{fmtDate(t.assigned_date)}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{fmtDate(t.due_date)}</td>
                      <td className="py-3.5 pr-3 tabular-nums text-ink-700">{t.submissions_count}/{t.total_students}</td>
                      <td className="py-3.5 pr-3 tabular-nums text-ink-700">{Math.max(t.total_students - t.submissions_count, 0)}</td>
                      <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${statusStyles[t.status]}`}>{STATUS_LABEL[t.status]}</span></td>
                      <td className="py-3.5 pr-1 text-right"><button onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); setMenu(menu?.id === t.id ? null : { id: t.id, x: b.right, y: b.bottom }); }} title="Actions" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><MoreVertical className="h-4 w-4" /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <p className="text-sm text-slate-500">Showing {filtered.length} of {listQ.data?.meta.total ?? rows.length} tasks</p>
            </div>
          </Card>
        </div>

        {/* Right sidebar */}
        <div className="space-y-6">
          <Card>
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-ink-900">Submission Summary</h2>
            </div>
            <div className="mt-4 space-y-3">
              {summaryRows.map((s) => (
                <div key={s.label} className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2 text-ink-700"><span className={`h-2 w-2 rounded-full ${s.dot}`} /> {s.label}</span>
                  <span className="font-semibold tabular-nums text-ink-800">{s.value}</span>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <h2 className="font-semibold text-ink-900">Task Status</h2>
            {donutTotal === 0 ? (
              <p className="mt-4 text-sm text-slate-400">No tasks yet.</p>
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
                  <div className="absolute text-center">
                    <p className="text-base font-bold text-ink-900">{donutTotal}</p>
                    <p className="text-[10px] text-slate-400">Total</p>
                  </div>
                </div>
                <div className="flex-1 space-y-1.5">
                  {(summary?.statuses ?? []).map((d) => (
                    <div key={d.status} className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-2 text-ink-700"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: STATUS_COLOR[d.status] }} /> {STATUS_LABEL[d.status]}</span>
                      <span className={`font-medium ${STATUS_TEXT[d.status]}`}>{d.value} ({donutTotal ? Math.round((d.value / donutTotal) * 100) : 0}%)</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>

          <Card>
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-semibold text-ink-900">
                {materials.length > 0 && <SelectCheckbox checked={materialSel.pageState === "all"} indeterminate={materialSel.pageState === "some"} onChange={materialSel.togglePage} label="Select every file" />}
                Study Materials
              </h2>
              <button onClick={() => setModal("material")} disabled={!sectionId} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 transition hover:text-brand-700 disabled:opacity-40"><Upload className="h-3.5 w-3.5" /> Upload</button>
            </div>
            {materialSel.count(materials.length) > 0 && (
              <div className="mt-3">
                <BulkActionBar selection={materialSel} total={materials.length} noun="files">
                  <BulkDeleteButton onClick={() => setBulkOpen("materials")} />
                </BulkActionBar>
              </div>
            )}
            <div className="mt-3 space-y-2">
              {materialsQ.isLoading ? (
                <p className="py-4 text-center text-sm text-slate-400"><Loader2 className="mx-auto h-4 w-4 animate-spin" /></p>
              ) : materials.length === 0 ? (
                <p className="py-4 text-center text-sm text-slate-400">No materials uploaded yet.</p>
              ) : materials.map((m) => (
                <div key={m.id} className="flex items-center gap-2 rounded-xl border border-slate-100 px-3 py-2">
                  <SelectCheckbox checked={materialSel.isSelected(m.id)} onChange={() => materialSel.toggle(m.id)} label={`Select ${m.title}`} />
                  <Paperclip className="h-4 w-4 shrink-0 text-brand-500" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink-800" title={m.title}>{m.title}</p>
                    <p className="truncate text-[11px] text-slate-400">{m.file_name}{m.file_size ? ` · ${humanSize(m.file_size)}` : ""}</p>
                  </div>
                  <button onClick={() => void viewMaterial(m)} title="View" aria-label={`View ${m.title}`} className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-brand-600"><Eye className="h-4 w-4" /></button>
                  <button onClick={() => setEditMaterial(m)} title="Edit" aria-label={`Edit ${m.title}`} className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                  <button onClick={() => downloadMaterial(m)} title="Download" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-brand-600"><Download className="h-4 w-4" /></button>
                  <button onClick={() => { if (confirm(`Remove "${m.title}"?`)) deleteMaterialMut.mutate(m.id); }} title="Remove" className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
      </>
      )}

      {editMaterial && (
        <FormModal
          title="Edit Material"
          subtitle={editMaterial.file_name}
          submitLabel={editMaterialMut.isPending ? "Saving…" : "Save"}
          submitIcon={<Pencil className="h-4 w-4" />}
          onClose={() => setEditMaterial(null)}
          onSubmit={(v) => editMaterialMut.mutate({
            id: editMaterial.id,
            body: { title: (v.title ?? "").trim(), description: (v.description ?? "").trim() || null, visible_to_students: v.visible !== "No" },
          })}
          fields={[
            { name: "title", label: "Title", required: true, defaultValue: editMaterial.title, full: true },
            { name: "description", label: "Description", type: "textarea" as const, defaultValue: editMaterial.description ?? "", full: true },
            { name: "visible", label: "Students can see it", type: "select" as const, options: ["Yes", "No"], defaultValue: editMaterial.visible_to_students === false ? "No" : "Yes" },
          ]}
        />
      )}

      {modal === "material" && (
        <UploadMaterialModal
          sectionLabel={label}
          subjectsFor={subjectsOfClassName}
          sessions={yearOpts.map((y) => y.name)}
          classesFor={(s) => classesOfSessionName(s).map((c) => c.name)}
          sectionsFor={(c) => sectionsOfClassName.get(c) ?? []}
          defaults={{ session: sessionName, klass: activeClass?.name ?? "", section: selSection?.name ?? "" }}
          saving={createMaterialMut.isPending}
          onClose={() => setModal(null)}
          onSubmit={submitMaterial}
        />
      )}
      {menu && (() => {
        const t = rows.find((r) => r.id === menu.id);
        if (!t) return null;
        return (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
            <div className="fixed z-50 w-40 rounded-xl border border-slate-100 bg-white py-1 shadow-xl" style={{ top: menu.y + 4, left: Math.max(8, menu.x - 160) }}>
              <button onClick={() => { setViewTask(t); setMenu(null); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">View details</button>
              <button onClick={() => { setEditTask(t); setMenu(null); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Edit</button>
              <button onClick={() => { const id = t.id; setMenu(null); if (confirm(`Delete "${t.title}"?`)) deleteMut.mutate(id); }} className="block w-full px-3.5 py-2 text-left text-sm text-red-600 transition hover:bg-red-50">Delete</button>
            </div>
          </>
        );
      })()}

      {viewTask && (
        <ModalShell title={viewTask.title} subtitle={`${TYPE_LABEL[viewTask.task_type]} · ${label}`} onClose={() => setViewTask(null)}>
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 px-6 py-5 text-sm">
            {[
              ["Subject", (viewTask.subject_id && subjectName.get(viewTask.subject_id)) || "—"],
              ["Teacher", (viewTask.teacher_id && staffName.get(viewTask.teacher_id)) || "—"],
              ["Type", TYPE_LABEL[viewTask.task_type]],
              ["Status", STATUS_LABEL[viewTask.status]],
              ["Assigned Date", fmtDate(viewTask.assigned_date)],
              ["Due Date", fmtDate(viewTask.due_date)],
              ["Submissions", `${viewTask.submissions_count}/${viewTask.total_students}`],
              ["Pending", String(Math.max(viewTask.total_students - viewTask.submissions_count, 0))],
            ].map(([k, v]) => (
              <div key={k}>
                <p className="text-xs font-medium text-slate-400">{k}</p>
                <p className="mt-0.5 font-medium text-ink-800">{v}</p>
              </div>
            ))}
          </div>
        </ModalShell>
      )}

      {editTask && (
        <FormModal
          title="Edit Task"
          subtitle={editTask.title}
          submitLabel={updateMut.isPending ? "Saving…" : "Save changes"}
          onClose={() => setEditTask(null)}
          onSubmit={saveEdit}
          fields={[
            { name: "title", label: "Title", required: true, full: true, defaultValue: editTask.title },
            { name: "subject", label: "Subject", type: "select" as const, options: classSubjects.map((s) => s.name), defaultValue: (editTask.subject_id && subjectName.get(editTask.subject_id)) || undefined },
            { name: "teacher", label: "Teacher", type: "select" as const, options: staff.map(staffLabel), defaultValue: (editTask.teacher_id && staffName.get(editTask.teacher_id)) || undefined },
            { name: "due", label: "Due Date", type: "date" as const, defaultValue: editTask.due_date ?? undefined, min: editTask.assigned_date?.slice(0, 10) || undefined, minLabel: "the assigned date" },
          ]}
        />
      )}
      {bulkOpen && (
        <BulkDeleteDialog
          count={bulkCount}
          noun={bulkOpen === "tasks" ? (bulkCount === 1 ? "task" : "tasks") : (bulkCount === 1 ? "file" : "files")}
          consequence={bulkOpen === "tasks"
            ? "Each task is deleted permanently, together with every submission, grade and feedback filed against it. This cannot be undone."
            : "Each file is deleted permanently: the class can no longer open it, and the AI tutor stops using it. This cannot be undone."}
          allMatching={bulkOpen === "tasks" ? taskSel.allMatching : materialSel.allMatching}
          busy={bulkMut.isPending}
          onCancel={() => setBulkOpen(null)}
          onConfirm={() => bulkMut.mutate(bulkOpen)}
        />
      )}
      <Toast message={toast} />
    </>
  );
}

/* ---------- Upload Material (real file: PDF / image / doc) ---------- */
function UploadMaterialModal({ sectionLabel, subjectsFor, sessions, classesFor, sectionsFor, defaults, saving, onClose, onSubmit }: {
  sectionLabel: string;
  subjectsFor: (className: string) => { id: string; name: string }[];
  sessions: string[];
  classesFor: (session: string) => string[];
  sectionsFor: (className: string) => { id: string; name: string }[];
  defaults: { session: string; klass: string; section: string };
  saving: boolean;
  onClose: () => void;
  onSubmit: (body: {
    section_id: string;
    subject_id?: string | null; title: string;
    file_name: string; file_type: string; file_size: number; file_data: string;
  }) => void;
}) {
  const [title, setTitle] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [session, setSession] = useState(defaults.session);
  const [klass, setKlass] = useState(defaults.klass);
  const [section, setSection] = useState(defaults.section);
  const [file, setFile] = useState<File | null>(null);
  const [err, setErr] = useState("");
  const [encoding, setEncoding] = useState(false);

  const classChoices = classesFor(session);
  const sectionChoices = sectionsFor(klass);
  const subjectChoices = subjectsFor(klass);

  // Session -> Class -> Section. Changing one upstream re-points anything below
  // it that the new choice no longer offers.
  function pickSession(v: string) {
    setSession(v);
    const classes = classesFor(v);
    const nextClass = classes.includes(klass) ? klass : classes[0] ?? "";
    setKlass(nextClass);
    const secs = sectionsFor(nextClass);
    if (!secs.some((s) => s.name === section)) setSection(secs[0]?.name ?? "");
    if (!subjectsFor(nextClass).some((s) => s.id === subjectId)) setSubjectId("");
  }
  function pickClass(v: string) {
    setKlass(v);
    const secs = sectionsFor(v);
    if (!secs.some((s) => s.name === section)) setSection(secs[0]?.name ?? "");
    if (!subjectsFor(v).some((s) => s.id === subjectId)) setSubjectId("");
  }

  function onFile(e: ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    if (!f) return;
    if (f.size > MAX_MATERIAL_BYTES) { setErr("File is too large (max 10 MB)."); return; }
    setErr("");
    setFile(f);
    if (!title.trim()) setTitle(f.name.replace(/\.[^.]+$/, ""));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) { setErr("Choose a PDF, image or document to upload."); return; }
    const target = sectionChoices.find((s) => s.name === section)?.id;
    if (!target) { setErr("Pick a class and section to share this with."); return; }
    setEncoding(true);
    try {
      const data = await fileToBase64(file);
      onSubmit({
        section_id: target,
        subject_id: subjectId || null,
        title: title.trim() || file.name,
        file_name: file.name,
        file_type: file.type || "application/octet-stream",
        file_size: file.size,
        file_data: data,
      });
    } catch {
      setErr("Could not read the file. Try again.");
    } finally {
      setEncoding(false);
    }
  }

  const busy = saving || encoding;
  return (
    <ModalShell title="Upload Material" subtitle={`Share study material with ${sectionLabel}`} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4 px-6 py-5">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">File (PDF, image or document) <span className="text-red-500">*</span></label>
          {file ? (
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
              <Paperclip className="h-4 w-4 shrink-0 text-brand-500" />
              <span className="min-w-0 flex-1 truncate text-sm text-slate-700" title={file.name}>{file.name}</span>
              <span className="shrink-0 text-[11px] text-slate-400">{humanSize(file.size)}</span>
              <button type="button" onClick={() => setFile(null)} className="shrink-0 text-slate-400 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
            </div>
          ) : (
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 px-4 py-6 text-sm font-semibold text-brand-700 transition hover:bg-brand-50">
              <Upload className="h-4 w-4" /> Choose a file
              <input type="file" accept=".pdf,image/*,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt" hidden onChange={onFile} />
            </label>
          )}
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Session</label>
            <select value={session} onChange={(e) => pickSession(e.target.value)} className={inp}>
              {sessions.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Class <span className="text-red-500">*</span></label>
            <select value={klass} onChange={(e) => pickClass(e.target.value)} className={inp}>
              {classChoices.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Section <span className="text-red-500">*</span></label>
            <select value={section} onChange={(e) => setSection(e.target.value)} className={inp} disabled={sectionChoices.length === 0}>
              {sectionChoices.length === 0 && <option value="">—</option>}
              {sectionChoices.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
            </select>
          </div>
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">Material Title</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Chapter 5 — Notes" className={inp} />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">Subject</label>
          <select value={subjectId} onChange={(e) => setSubjectId(e.target.value)} className={inp}>
            <option value="">— Select subject —</option>
            {subjectChoices.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </div>
        {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{err}</p>}
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={busy} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            <Upload className="h-4 w-4" /> {busy ? "Uploading…" : "Upload Material"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
