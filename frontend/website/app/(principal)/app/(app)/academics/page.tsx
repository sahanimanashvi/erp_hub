"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type SchoolClass, type Section, type StaffRecord, type Subject } from "@skolar/api";
import {
  AlertTriangle,
  Download,
  Layers,
  Loader2,
  Pencil,
  Trash2,
  Plus,
  X,
  Search,
} from "lucide-react";
import Link from "@principal/link";
import { Card, StatCard, StatsBar } from "@principal/components/ui";
import { ConfirmModal, FormModal, Toast, downloadCsv, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { compareClasses } from "@principal/lib/class-order";
import { classTeachersTaken } from "@principal/lib/class-teachers";

/** Per-class panel: each section's class teacher and co-class teacher (editable) and enrolled count.
 *  A section takes two class teachers (Principal BUG-004): the class teacher and
 *  a co-class teacher beside them, who also keeps the section's daily register. */
function ClassSectionsPanel({ klass, sections, allSections, allClasses, staff, counts, onClose, onSaved }: {
  klass: SchoolClass;
  sections: Section[];
  /** Every section and class of the school, to leave out a teacher who is
   *  already class teacher of another section (Principal BUG-004, TEST 1). */
  allSections: Section[];
  allClasses: SchoolClass[];
  staff: StaffRecord[];
  counts: Map<string, number>;
  onClose: () => void;
  onSaved: (msg: string) => void;
}) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const [teacherId, setTeacherId] = useState("");
  const [coTeacherId, setCoTeacherId] = useState("");
  const [error, setError] = useState("");
  const name = (t: StaffRecord) => `${t.first_name} ${t.last_name ?? ""}`.trim();
  const teacherName = (id: string | null) => (id ? staff.find((t) => t.id === id) : undefined);
  const saveMut = useMutation({
    mutationFn: ({ id, class_teacher_id, assistant_teacher_id }: { id: string; class_teacher_id: string | null; assistant_teacher_id: string | null }) =>
      api.updateSection(id, { class_teacher_id, assistant_teacher_id }),
    onSuccess: (sec) => {
      qc.invalidateQueries({ queryKey: ["sections"] });
      setEditing(null);
      const t = teacherName(sec.class_teacher_id);
      const co = teacherName(sec.assistant_teacher_id ?? null);
      onSaved(t
        ? `${name(t)}${co ? ` and ${name(co)} are now class teachers` : " is now class teacher"} of ${klass.name} – ${sec.name} ✓`
        : `Class teacher cleared for ${klass.name} – ${sec.name} ✓`);
    },
    onError: (e) => setError(errMsg(e)),
  });
  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50" role="dialog" aria-modal="true" aria-label={`Sections of ${klass.name}`} onClick={onClose}>
      <div className="h-full w-full overflow-y-auto bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h3 className="text-base font-bold text-ink-900">Sections · {klass.name}</h3>
            <p className="text-xs text-slate-500">Assign each section its class teacher, and a co-class teacher if two teachers share it. Both keep its register. A teacher is class teacher of one section only, so one who already has a section is not listed.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        <div className="px-5 py-4">
          {sections.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-400">This class has no sections yet — add one with “Add Section”.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="py-2 pr-3 font-medium">Section</th>
                  <th className="py-2 pr-3 font-medium">Class Teacher</th>
                  <th className="py-2 pr-3 font-medium">Co-class Teacher</th>
                  <th className="py-2 pr-3 font-medium">Students</th>
                  <th className="py-2 pr-3 font-medium">Capacity</th>
                  <th className="py-2 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {[...sections].sort((a, b) => byName(a.name, b.name)).map((sec) => {
                  const t = teacherName(sec.class_teacher_id);
                  const co = teacherName(sec.assistant_teacher_id ?? null);
                  const isEditing = editing === sec.id;
                  // One section per class teacher: a teacher who already has another is not offered.
                  const taken = isEditing ? classTeachersTaken(allSections, allClasses, sec) : new Set<string>();
                  return (
                    <tr key={sec.id} data-section-id={sec.id} className="border-b border-slate-50 last:border-0">
                      <td className="py-3 pr-3 font-semibold text-ink-800">Section {sec.name}</td>
                      <td className="py-3 pr-3 text-ink-700">
                        {isEditing ? (
                          <select value={teacherId} onChange={(e) => { setTeacherId(e.target.value); if (!e.target.value || e.target.value === coTeacherId) setCoTeacherId(""); setError(""); }} aria-label={`Class teacher for section ${sec.name}`} className={`${ctl} w-full min-w-[10rem]`}>
                            <option value="">— None —</option>
                            {staff.filter((s) => !taken.has(s.id)).map((s) => <option key={s.id} value={s.id}>{name(s)}</option>)}
                          </select>
                        ) : (
                          <span data-testid="class-teacher" className={t ? "" : "text-slate-400"}>{t ? name(t) : "Not assigned"}</span>
                        )}
                      </td>
                      <td className="py-3 pr-3 text-ink-700">
                        {isEditing ? (
                          // A second teacher, never the class teacher again, and only once there is one.
                          <select value={coTeacherId} onChange={(e) => { setCoTeacherId(e.target.value); setError(""); }} disabled={!teacherId} aria-label={`Co-class teacher for section ${sec.name}`} className={`${ctl} w-full min-w-[10rem] disabled:bg-slate-50 disabled:text-slate-400`}>
                            <option value="">{teacherId ? "— None —" : "Pick the class teacher first"}</option>
                            {staff.filter((s) => s.id !== teacherId).map((s) => <option key={s.id} value={s.id}>{name(s)}</option>)}
                          </select>
                        ) : (
                          <span data-testid="co-class-teacher" className={co ? "" : "text-slate-400"}>{co ? name(co) : "—"}</span>
                        )}
                      </td>
                      <td className="py-3 pr-3 tabular-nums text-ink-700" data-testid="student-count">{counts.get(sec.id) ?? 0}</td>
                      <td className="py-3 pr-3 tabular-nums text-slate-500">{sec.capacity}</td>
                      <td className="py-3 text-right">
                        {isEditing ? (
                          <span className="inline-flex gap-1">
                            <button onClick={() => saveMut.mutate({ id: sec.id, class_teacher_id: teacherId || null, assistant_teacher_id: (teacherId && coTeacherId) || null })} disabled={saveMut.isPending} className="inline-flex h-8 items-center rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3 text-xs font-semibold text-white disabled:opacity-60">{saveMut.isPending ? "Saving…" : "Save"}</button>
                            <button onClick={() => setEditing(null)} className="inline-flex h-8 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-600">Cancel</button>
                          </span>
                        ) : (
                          <button onClick={() => { setEditing(sec.id); setTeacherId(sec.class_teacher_id ?? ""); setCoTeacherId(sec.assistant_teacher_id ?? ""); setError(""); }} title="Assign class teacher" aria-label={`Assign class teacher for section ${sec.name}`} className="inline-flex h-8 items-center gap-1 rounded-lg border border-brand-200 px-2.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-50"><Pencil className="h-3.5 w-3.5" /> Assign</button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {error && <p className="mt-3 text-sm font-medium text-red-600" role="alert">{error}</p>}
        </div>
      </div>
    </div>
  );
}

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
// The compact controls in a card's header (Session, Sort, Search) and the
// drawer's class-teacher picker. They used `${inp} h-9 w-auto py-1`, but
// Tailwind emits w-full after w-auto and py-2.5 after py-1, so `inp` won both:
// each select took the whole row and wrapped under the heading, and 20px of
// padding inside a 36px box left 16px for 20px-high text, which was cut off
// (Principal TEST 2 BUG-017). No width or vertical padding here to fight with.
const ctl =
  "h-9 rounded-xl border border-slate-200 bg-white px-3 text-sm leading-5 text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

/** Derive a numeric grade level from a class name for ordering + banding. */
function levelOf(name: string, fallback: number): number {
  const m = name.match(/\d+/);
  return m ? Number(m[0]) : fallback;
}

/** The backend constrains class level to 0..20. */
const clampLevel = (n: number): number => Math.max(0, Math.min(20, Math.round(n) || 0));

/** "A" < "B" < "C", and "Section 2" < "Section 10". */
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

type ClassSort = "sequence" | "name" | "students" | "sections";
const CLASS_SORTS: { value: ClassSort; label: string }[] = [
  { value: "sequence", label: "Class order" },
  { value: "name", label: "Name (A–Z)" },
  { value: "students", label: "Most students" },
  { value: "sections", label: "Most sections" },
];

export default function AcademicsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [modal, setModal] = useState<null | "section" | "subject" | "import">(null);
  const [classSearch, setClassSearch] = useState("");
  const [sectionsFor, setSectionsFor] = useState<SchoolClass | null>(null);
  const [subjSearch, setSubjSearch] = useState("");
  // Classes belong to a session; the list shows one session's (the active one
  // to begin with). A class made before classes had a session shows under every one.
  const [yearPick, setYearPick] = useState<string | null>(null);
  const [classSort, setClassSort] = useState<ClassSort>("sequence");

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const years = useMemo(() => yearsQ.data?.items ?? [], [yearsQ.data]);
  const yearId = yearPick ?? years.find((y) => y.is_current)?.id ?? "";
  const yearName = years.find((y) => y.id === yearId)?.name ?? "";
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });
  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const countsQ = useQuery({ queryKey: ["section-student-counts"], queryFn: () => api.sectionStudentCounts() });

  const allClasses = useMemo(() => classesQ.data?.items ?? [], [classesQ.data]);
  const classes = useMemo(
    () => (yearId ? allClasses.filter((c) => !c.academic_year_id || c.academic_year_id === yearId) : allClasses),
    [allClasses, yearId],
  );
  const classIds = useMemo(() => new Set(classes.map((c) => c.id)), [classes]);
  const sections = useMemo(() => (sectionsQ.data?.items ?? []).filter((s) => classIds.has(s.class_id)), [sectionsQ.data, classIds]);
  const subjects = useMemo(() => subjectsQ.data?.items ?? [], [subjectsQ.data]);
  const students = useMemo(() => studentsQ.data?.items ?? [], [studentsQ.data]);
  const staff = useMemo(() => staffQ.data?.items ?? [], [staffQ.data]);

  const staffName = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of staff) m.set(s.id, `${s.first_name} ${s.last_name ?? ""}`.trim());
    return m;
  }, [staff]);

  // Students per section, for class rollups — the server count is exact; the
  // loaded page (100 max) only stands in until it arrives.
  const studentsBySection = useMemo(() => {
    const m = new Map<string, number>();
    if (countsQ.data) {
      for (const r of countsQ.data) m.set(r.section_id, r.count);
      return m;
    }
    for (const st of students) if (st.section_id) m.set(st.section_id, (m.get(st.section_id) ?? 0) + 1);
    return m;
  }, [students, countsQ.data]);

  const invalidate = (keys: string[]) => keys.forEach((k) => qc.invalidateQueries({ queryKey: [k] }));

  // ---- Derived class rows ----
  type ClassRow = { id: string; name: string; level: number; sections: string; sectionCount: number; teacher: string; students: number; status: string };
  const classRows: ClassRow[] = useMemo(() => {
    return [...classes]
      .map((c) => {
        const secs = sections.filter((s) => s.class_id === c.id).sort((a, b) => byName(a.name, b.name));
        // Both class teachers of a section, "A: Asha Rao & Vikram Shah" (Principal BUG-004).
        const teacherNames = secs.filter((s) => s.class_teacher_id).map((s) => {
          const co = s.assistant_teacher_id ? staffName.get(s.assistant_teacher_id) : undefined;
          return `${s.name}: ${staffName.get(s.class_teacher_id!) ?? "—"}${co ? ` & ${co}` : ""}`;
        });
        const studentCount = secs.reduce((n, s) => n + (studentsBySection.get(s.id) ?? 0), 0);
        const lvl = levelOf(c.name, c.level);
        return {
          id: c.id,
          name: c.name,
          level: c.level,
          sections: secs.length ? secs.map((s) => s.name).join(", ") : "—",
          sectionCount: secs.length,
          teacher: teacherNames.length ? teacherNames.join(" · ") : "—",
          students: studentCount,
          status: c.is_enabled === false ? "Disabled" : lvl >= 10 && lvl <= 12 ? "Board Class" : "Active",
        };
      })
      // Class 9, Class 10 … by the name's grade, not the stored level alone: a
      // class renamed to "Class 13" kept level 9 and sat between 9 and 10 (Principal BUG-018).
      .sort(compareClasses);
  }, [classes, sections, studentsBySection, staffName]);

  const filteredClasses = useMemo(() => {
    const s = classSearch.trim().toLowerCase();
    const rows = classRows.filter((c) => c.name.toLowerCase().includes(s));
    if (classSort === "name") return [...rows].sort((a, b) => byName(a.name, b.name));
    if (classSort === "students") return [...rows].sort((a, b) => b.students - a.students || compareClasses(a, b));
    if (classSort === "sections") return [...rows].sort((a, b) => b.sectionCount - a.sectionCount || compareClasses(a, b));
    return rows;
  }, [classRows, classSearch, classSort]);
  const filteredSubjects = subjects.filter(
    (s) => s.name.toLowerCase().includes(subjSearch.trim().toLowerCase()) || s.code.toLowerCase().includes(subjSearch.trim().toLowerCase()),
  );

  const assignedTeachers = sections.filter((s) => s.class_teacher_id).length;
  const stats = [
    { label: "Total Classes", value: String(classes.length), sub: "Academic structure" },
    { label: "Total Sections", value: String(sections.length), sub: "Across all classes" },
    { label: "Total Subjects", value: String(subjects.length), sub: "Taught subjects" },
    { label: "Assigned Class Teachers", value: String(assignedTeachers), sub: sections.length ? `${Math.round((assignedTeachers / sections.length) * 100)}% sections` : "—" },
  ];

  // ---- Structure summary bands (from real class levels) ----
  const bands = useMemo(() => {
    const count = (lo: number, hi: number) => classRows.filter((c) => { const l = levelOf(c.name, c.level); return l >= lo && l <= hi; }).length;
    return [
      { label: "Primary (I–V)", value: count(1, 5), dot: "bg-brand-500" },
      { label: "Middle (VI–VIII)", value: count(6, 8), dot: "bg-blue-500" },
      { label: "Secondary (IX–X)", value: count(9, 10), dot: "bg-amber-500" },
      { label: "Senior Secondary (XI–XII)", value: count(11, 12), dot: "bg-emerald-500" },
    ];
  }, [classRows]);

  // Add Class lives on its own screen (Academics > Add Class), the one form that
  // asks for the class's session, department and sequence. This page used to
  // keep a second, shorter Add Class that filed every class under no session.

  const createSectionMut = useMutation({
    mutationFn: async (v: Record<string, string>) => {
      const cls = classes.find((c) => c.name === v.class);
      if (!cls) throw new Error("Pick a class first");
      return api.createSection({ class_id: cls.id, name: (v.name ?? "").trim(), capacity: Number(v.capacity) || undefined });
    },
    onSuccess: () => { invalidate(["sections"]); setModal(null); notify("Section added ✓"); },
    onError: (e) => notify(errMsg(e)),
  });

  const createSubjectMut = useMutation({
    mutationFn: (v: Record<string, string>) =>
      api.createSubject({ name: (v.name ?? "").trim(), code: ((v.code || (v.name ?? "").slice(0, 3)).toUpperCase()).trim() }),
    onSuccess: () => { invalidate(["subjects"]); setModal(null); notify("Subject added ✓"); },
    onError: (e) => notify(errMsg(e)),
  });

  // A subject row's own actions. The row carried a "⋮" button that opened nothing.
  const [editSubject, setEditSubject] = useState<{ id: string; name: string; code: string } | null>(null);
  const [delSubject, setDelSubject] = useState<{ id: string; name: string } | null>(null);
  const updateSubjectMut = useMutation({
    mutationFn: (v: { id: string; name: string; code: string }) =>
      api.updateSubject(v.id, { name: v.name.trim(), code: v.code.trim().toUpperCase() }),
    onSuccess: () => { invalidate(["subjects"]); setEditSubject(null); notify("Subject updated ✓"); },
    onError: (e) => notify(errMsg(e)),
  });
  const deleteSubjectMut = useMutation({
    mutationFn: (id: string) => api.deleteSubject(id),
    onSuccess: () => { invalidate(["subjects"]); setDelSubject(null); notify("Subject removed ✓"); },
    onError: (e) => notify(errMsg(e)),
  });

  const importClassesMut = useMutation({
    mutationFn: async (rows: string) => {
      if (!yearId) throw new Error("Pick the session the classes belong to (above the class list) first.");
      const lines = rows.split("\n").map((l) => l.trim()).filter(Boolean);
      let n = 0;
      for (const line of lines) {
        const [name = "", sectionsCsv = ""] = line.split(",").map((c) => c.trim());
        if (!name) continue;
        // Into the session the list is showing, like every class added on Add Class.
        const cls = await api.createClass({ name, level: clampLevel(levelOf(name, classes.length + n + 1)), academic_year_id: yearId || null });
        for (const sec of sectionsCsv.split(/[\s/]+/).map((s) => s.trim()).filter(Boolean)) {
          await api.createSection({ class_id: cls.id, name: sec });
        }
        n++;
      }
      return n;
    },
    onSuccess: (n) => { invalidate(["classes", "sections"]); setModal(null); notify(`${n} class${n === 1 ? "" : "es"} imported ✓`); },
    onError: (e) => notify(errMsg(e)),
  });

  function exportCsv() {
    downloadCsv("classes", ["Class", "Sections", "Class Teacher", "Students", "Status"],
      classRows.map((c) => [c.name, c.sections, c.teacher, c.students, c.status]));
    notify("Classes exported ✓");
  }

  const loading = classesQ.isLoading || sectionsQ.isLoading || subjectsQ.isLoading;
  const isError = classesQ.isError || sectionsQ.isError || subjectsQ.isError;

  return (
    <>
      {/* Header + actions */}
      <PageTitle>{"Classes & Subjects"}</PageTitle>
      {/* KPI cards, with the page's actions beside them */}
      <StatsBar
        className="mb-6"
        actions={
          <>
            <Link href="/academics/class" className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> Add Class</Link>
            <button data-feedback="off" onClick={() => setModal("section")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><Plus className="h-4 w-4" /> Add Section</button>
            <button data-feedback="off" onClick={() => setModal("subject")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><Plus className="h-4 w-4" /> Add Subject</button>
            <button data-feedback="off" onClick={() => setModal("import")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Plus className="h-4 w-4" /> Import</button>
            <button data-feedback="off" onClick={exportCsv} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Download className="h-4 w-4" /> Export</button>
          </>
        }
      >
        {!isError && stats.map((s) => (
          <StatCard key={s.label} label={s.label} value={loading ? "—" : s.value} hint={s.sub} />
        ))}
      </StatsBar>

      {isError ? (
        <Card className="flex flex-col items-center gap-3 py-16 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-rose-500"><AlertTriangle className="h-6 w-6" /></span>
          <p className="font-semibold text-ink-800">Couldn’t load academic structure</p>
          <p className="max-w-sm text-sm text-slate-500">{errMsg(classesQ.error ?? sectionsQ.error ?? subjectsQ.error)}</p>
          <button data-feedback="off" onClick={() => { classesQ.refetch(); sectionsQ.refetch(); subjectsQ.refetch(); }} className="mt-1 inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">Retry</button>
        </Card>
      ) : (
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        {/* Left */}
        <div className="min-w-0 space-y-6">
          {/* Two tables */}
          <div className="grid gap-6 2xl:grid-cols-2">
            {/* Classes & Sections */}
            <Card className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-semibold text-ink-900">Classes &amp; Sections{yearName && <span className="font-normal text-slate-400"> · {yearName}</span>}</h2>
                <div className="flex flex-wrap items-center gap-2">
                  <select value={yearId} onChange={(e) => setYearPick(e.target.value)} aria-label="Session" className={`${ctl} w-auto max-w-full`}>
                    <option value="">All sessions</option>
                    {years.map((y) => <option key={y.id} value={y.id}>{y.name}{y.is_current ? " (current)" : ""}</option>)}
                  </select>
                  <select value={classSort} onChange={(e) => setClassSort(e.target.value as ClassSort)} aria-label="Sort classes" className={`${ctl} w-auto max-w-full`}>
                    {CLASS_SORTS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input value={classSearch} onChange={(e) => setClassSearch(e.target.value)} placeholder="Search class..." className={`${ctl} w-40 pl-9`} />
                  </div>
                </div>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[520px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                      <th className="py-3 pr-3 font-medium">Class</th>
                      <th className="py-3 pr-3 font-medium">Sections</th>
                      <th className="py-3 pr-3 font-medium">Class Teacher</th>
                      <th className="py-3 pr-3 font-medium">Students</th>
                      <th className="py-3 pr-3 font-medium">Status</th>
                      <th className="py-3 pr-1 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading ? (
                      <tr><td colSpan={6} className="py-10 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
                    ) : filteredClasses.length === 0 ? (
                      <tr><td colSpan={6} className="py-10 text-center text-sm text-slate-400">{classes.length === 0 ? "No classes yet — add your first class." : "No classes match your search."}</td></tr>
                    ) : filteredClasses.map((c) => (
                      <tr key={c.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                        <td className="py-3.5 pr-3 font-semibold text-ink-800">{c.name}</td>
                        <td className="py-3.5 pr-3 text-ink-700">{c.sections}</td>
                        <td className="py-3.5 pr-3 text-ink-700">{c.teacher}</td>
                        <td className="py-3.5 pr-3 tabular-nums text-ink-700">{c.students}</td>
                        <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${c.status === "Board Class" ? "bg-amber-100 text-amber-700" : c.status === "Disabled" ? "bg-slate-100 text-slate-500" : "bg-emerald-100 text-emerald-700"}`}>{c.status}</span></td>
                        <td className="py-3.5 pr-1 text-right">
                          <button onClick={() => setSectionsFor(classes.find((k) => k.id === c.id) ?? null)} title="Sections & class teachers" aria-label={`Sections of ${c.name}`} className="inline-flex h-8 items-center gap-1 rounded-lg border border-brand-200 px-2.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-50"><Layers className="h-3.5 w-3.5" /> Sections</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 border-t border-slate-100 pt-4 text-sm text-slate-500">Showing {filteredClasses.length} of {classes.length} classes</div>
            </Card>

            {/* Subjects */}
            <Card className="min-w-0">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-semibold text-ink-900">Subjects</h2>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input value={subjSearch} onChange={(e) => setSubjSearch(e.target.value)} placeholder="Search subject..." className={`${ctl} w-40 pl-9`} />
                </div>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[360px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                      <th className="py-3 pr-3 font-medium">Subject</th>
                      <th className="py-3 pr-3 font-medium">Code</th>
                      <th className="py-3 pr-1 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading ? (
                      <tr><td colSpan={3} className="py-10 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
                    ) : filteredSubjects.length === 0 ? (
                      <tr><td colSpan={3} className="py-10 text-center text-sm text-slate-400">{subjects.length === 0 ? "No subjects yet — add your first subject." : "No subjects match your search."}</td></tr>
                    ) : filteredSubjects.map((s) => (
                      <tr key={s.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                        <td className="py-3.5 pr-3 font-semibold text-ink-800">{s.name}</td>
                        <td className="py-3.5 pr-3 font-mono text-xs text-slate-500">{s.code}</td>
                        <td className="py-3.5 pr-1 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <button type="button" onClick={() => setEditSubject({ id: s.id, name: s.name, code: s.code ?? "" })} title="Edit subject" aria-label={`Edit ${s.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><Pencil className="h-4 w-4" /></button>
                            <button type="button" onClick={() => setDelSubject({ id: s.id, name: s.name })} title="Remove subject" aria-label={`Remove ${s.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 transition hover:bg-red-50 hover:text-red-600"><Trash2 className="h-4 w-4" /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 border-t border-slate-100 pt-4 text-sm text-slate-500">Showing {filteredSubjects.length} of {subjects.length} subjects</div>
            </Card>
          </div>
        </div>

        {/* Right sidebar */}
        <div className="space-y-6">
          {/* The Quick Actions card repeated the buttons at the top of the page. */}
          <Card>
            <h2 className="font-semibold text-ink-900">Academic Structure Summary</h2>
            <div className="mt-4 space-y-3">
              {bands.map((s) => (
                <div key={s.label} className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2 text-ink-700"><span className={`h-2 w-2 rounded-full ${s.dot}`} /> {s.label}</span>
                  <span className="font-semibold tabular-nums text-ink-800">{s.value}</span>
                </div>
              ))}
            </div>
          </Card>

          <div className="rounded-2xl border border-brand-100 bg-brand-50/60 p-4 text-sm">
            <p className="text-ink-700">Keep class-teacher and subject mappings updated for timetable, attendance, and exam setup. Use a class row's “Sections” button to assign class teachers and see enrolment per section.</p>
          </div>
        </div>
      </div>
      )}

      {modal === "section" && (
        <FormModal
          title="Add Section"
          subtitle="Add a section to an existing class"
          submitLabel={createSectionMut.isPending ? "Saving…" : "Add Section"}
          submitIcon={<Plus className="h-4 w-4" />}
          fields={[
            { name: "class", label: "Class", type: "select", required: true, options: [...classes].sort(compareClasses).map((c) => c.name) },
            { name: "name", label: "Section Name", required: true, placeholder: "e.g. A" },
            { name: "capacity", label: "Capacity", type: "number", placeholder: "40" },
          ]}
          onClose={() => setModal(null)}
          onSubmit={(v) => createSectionMut.mutate(v)}
        />
      )}

      {modal === "subject" && (
        <FormModal
          title="Add Subject"
          subtitle="Create a new subject"
          submitLabel={createSubjectMut.isPending ? "Saving…" : "Add Subject"}
          submitIcon={<Plus className="h-4 w-4" />}
          fields={[
            { name: "name", label: "Subject Name", required: true, placeholder: "e.g. Physics" },
            { name: "code", label: "Code", placeholder: "e.g. PHY" },
          ]}
          onClose={() => setModal(null)}
          onSubmit={(v) => createSubjectMut.mutate(v)}
        />
      )}

      {editSubject && (
        <FormModal
          title="Edit Subject"
          subtitle={editSubject.name}
          submitLabel={updateSubjectMut.isPending ? "Saving…" : "Save"}
          fields={[
            { name: "name", label: "Subject Name", required: true, defaultValue: editSubject.name },
            { name: "code", label: "Code", defaultValue: editSubject.code },
          ]}
          onClose={() => setEditSubject(null)}
          onSubmit={(v) => {
            if (!(v.name ?? "").trim()) return notify("A subject needs a name");
            updateSubjectMut.mutate({ id: editSubject.id, name: v.name ?? "", code: v.code || editSubject.code });
          }}
        />
      )}
      {delSubject && (
        <ConfirmModal
          title="Remove subject"
          message={<>Remove <span className="font-semibold text-ink-800">{delSubject.name}</span>? A subject that already has exams, marks or timetable periods cannot be removed.</>}
          confirmLabel={deleteSubjectMut.isPending ? "Removing…" : "Remove"}
          onClose={() => setDelSubject(null)}
          onConfirm={() => deleteSubjectMut.mutate(delSubject.id)}
        />
      )}

      {modal === "import" && (
        <FormModal
          title="Import Classes"
          subtitle={`One class per line — Name, Sections (space or slash separated). They are added to ${yearName || "the session picked above the class list"}.`}
          submitLabel={importClassesMut.isPending ? "Importing…" : "Import"}
          submitIcon={<Plus className="h-4 w-4" />}
          fields={[{ name: "rows", label: "Rows", type: "textarea", required: true, placeholder: "Grade 3, A B C\nGrade 4, A B" }]}
          onClose={() => setModal(null)}
          onSubmit={(v) => importClassesMut.mutate(v.rows ?? "")}
        />
      )}

      {sectionsFor && (
        <ClassSectionsPanel
          klass={sectionsFor}
          sections={sections.filter((s) => s.class_id === sectionsFor.id)}
          allSections={sectionsQ.data?.items ?? []}
          allClasses={allClasses}
          staff={staff}
          counts={studentsBySection}
          onClose={() => setSectionsFor(null)}
          onSaved={notify}
        />
      )}

      <Toast message={toast} />
    </>
  );
}
