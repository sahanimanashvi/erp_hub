"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Layers, Plus, X, Loader2, Pencil, Trash2, Check } from "lucide-react";
import { api, ApiClientError, type SchoolClass } from "@skolar/api";
import { AcademicList, type CrudField, type CrudColumn } from "@principal/components/AcademicList";
import { classNameProblem } from "@principal/lib/name-rules";
import { classTeachersTaken } from "@principal/lib/class-teachers";

const CLASS_TYPES = ["Yearly", "Semester", "Trimester", "Quarterly"];
const DEPARTMENTS = ["Pre-Primary", "Primary", "Middle", "Secondary", "Senior Secondary"];
// `level` orders every class picker in the portal, so the sequence is a pick from
// a fixed ladder rather than a free-text number someone can typo into a gap.
const SEQUENCES = Array.from({ length: 20 }, (_, i) => String(i + 1));
// Sections live in their own table keyed by class_id, so they can only be created
// once the class exists. The form takes them as a comma-separated list and the
// create handler below fans them out into rows.
const SECTION_SPLIT = /[,\s]+/;

/**
 * Splits the form body into the class payload and the section names typed
 * alongside it. `level` arrives as a string because Class Sequence is a picker,
 * so it is cast back to the integer the API column expects.
 */
function splitBody(body: Record<string, unknown>) {
  const { sections, ...klass } = body;
  if (typeof klass.level === "string" && klass.level !== "") klass.level = Number(klass.level);
  // "A, a, B" is two sections, not three: a repeat would be refused by the server
  // after the class itself had already been saved.
  const seen = new Set<string>();
  const names = String(sections ?? "").split(SECTION_SPLIT).map((s) => s.trim()).filter((s) => {
    const k = s.toLowerCase();
    if (!s || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { klass: klass as { name: string } & Record<string, unknown>, names };
}

/** The server's reason, when it gave one. */
const reason = (e: unknown) => (e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "");

/**
 * Adds the sections one by one. The class is saved by then, so a section the
 * server refuses must not read as the whole Add having failed: the message says
 * the class was added and which sections were not, and why.
 */
async function addSections(classId: string, className: string, names: string[]) {
  const failed: string[] = [];
  for (const name of names) {
    try { await api.createSection({ class_id: classId, name }); }
    catch (e) { failed.push(`${name}${reason(e) ? ` (${reason(e)})` : ""}`); }
  }
  if (failed.length) {
    throw new Error(`${className} was saved, but section ${failed.join(", ")} could not be added. Add it from the class's Sections button.`);
  }
}

export default function Page() {
  const qc = useQueryClient();
  const [sectionsFor, setSectionsFor] = useState<SchoolClass | null>(null);

  // Sessions and sections come from their own tables — the Session picker binds
  // the class to an academic year, and Section is shown as a derived column
  // rather than stored on the class (a class has many sections).
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  // The same cache entry the list below reads, so this costs no request.
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const years = yearsQ.data?.items ?? [];
  const sections = sectionsQ.data?.items ?? [];
  const classes = classesQ.data?.items ?? [];

  // Said before anything is saved, so a refused name never leaves half a class.
  const validate = (v: Record<string, string>, editingId: string | null): string | null => {
    const name = (v.name ?? "").trim().toLowerCase();
    const was = editingId ? classes.find((c) => c.id === editingId) : undefined;
    if (!was || was.name.trim().toLowerCase() !== name) {
      const why = classNameProblem(v.name ?? "");  // BUG-259
      if (why) return why;
    }
    const year = v.academic_year_id || null;
    const clash = classes.find((c) => c.id !== editingId && c.name.trim().toLowerCase() === name && (c.academic_year_id ?? null) === year);
    if (clash) return `${year ? "This session" : "This school"} already has a class called "${clash.name}".`;
    // The server's limit for a section name.
    const bad = String(v.sections ?? "").split(SECTION_SPLIT).find((s) => s.trim().length > 16);
    if (bad) return `Section "${bad.slice(0, 16)}…" is too long (16 characters at most); use a short name such as A or B.`;
    return null;
  };

  const yearName = useMemo(() => new Map(years.map((y) => [y.id, y.name])), [years]);
  const sectionsOfClass = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const s of sections) m.set(s.class_id, [...(m.get(s.class_id) ?? []), s.name]);
    return m;
  }, [sections]);

  const FIELDS: CrudField[] = [
    { key: "academic_year_id", label: "Session", type: "select", options: years.map((y) => ({ value: y.id, label: y.is_current ? `${y.name} (current)` : y.name })) },
    { key: "name", label: "Name", required: true, placeholder: "e.g. Class 10 / Nursery" },
    { key: "department", label: "Department", type: "select", required: true, options: DEPARTMENTS.map((d) => ({ value: d, label: d })) },
    { key: "class_type", label: "Class Type", type: "select", options: CLASS_TYPES.map((t) => ({ value: t, label: t })) },
    { key: "level", label: "Class Sequence", type: "select", options: SEQUENCES.map((n) => ({ value: n, label: n })) },
    { key: "no_of_sessions", label: "No. of Session", type: "number", placeholder: "1", default: 1 },
    { key: "code", label: "Class Code", placeholder: "Enter course code" },
    { key: "sections", label: "Add Sections", placeholder: "e.g. A, B" },
    { key: "description", label: "Description", type: "textarea", placeholder: "Enter description" },
    { key: "is_enabled", label: "Enabled", type: "checkbox", default: true },
  ];

  const COLUMNS: CrudColumn<SchoolClass>[] = [
    { key: "academic_year_id", label: "Session", render: (r) => (r.academic_year_id ? yearName.get(r.academic_year_id) ?? "—" : "—") },
    { key: "name", label: "Class" },
    { key: "class_type", label: "Class Type", render: (r) => r.class_type || "—" },
    { key: "no_of_sessions", label: "No. Of Sessions", render: (r) => String(r.no_of_sessions ?? 1) },
    { key: "code", label: "Code", render: (r) => r.code || "—" },
    { key: "section", label: "Section", render: (r) => [...(sectionsOfClass.get(r.id) ?? [])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" })).join(", ") || "N/A" },
    { key: "is_enabled", label: "Status", render: (r) => (r.is_enabled === false ? "Disabled" : "Enabled") },
  ];

  return (
    <>
      <AcademicList<SchoolClass>
        qkey="classes"
        title="Class Details"
        addLabel="Add Class"
        layout="inline"
        submitLabel="Add"
        list={() => api.classes()}
        create={async (body) => {
          const { klass, names } = splitBody(body);
          const created = await api.createClass(klass);
          try {
            await addSections(created.id, created.name, names);
          } finally {
            if (names.length) qc.invalidateQueries({ queryKey: ["sections"] });
          }
          return created;
        }}
        remove={(id) => api.deleteClass(id)}
        nouns={{ one: "class", many: "classes" }}
        // The class's sections go with it (ON DELETE CASCADE), and with them the
        // sections' homework, exams, online exams, timetable and teaching
        // assignments; students are kept but lose their section. Nothing refuses it.
        deleteConsequence="Each class is deleted permanently with its sections, and with them their homework, exams, online exams, timetable and teaching assignments. Students stay on the roll but are left without a class and section. This cannot be undone."
        update={async (id, body) => {
          const { klass, names } = splitBody(body);
          const updated = await api.updateClass(id, klass);
          // On edit the Section field adds the names the class doesn't have yet.
          // Removing a section stays an explicit act in the Sections dialog — it
          // may have students enrolled in it.
          const have = new Set((sectionsOfClass.get(id) ?? []).map((n) => n.toLowerCase()));
          const fresh = names.filter((n) => !have.has(n.toLowerCase()));
          try {
            await addSections(id, updated.name, fresh);
          } finally {
            if (fresh.length) qc.invalidateQueries({ queryKey: ["sections"] });
          }
          return updated;
        }}
        validate={validate}
        fields={FIELDS}
        columns={COLUMNS}
        rowExtra={(c) => (
          <button
            onClick={() => setSectionsFor(c)}
            title="Manage sections"
            className="mr-1 inline-flex items-center gap-1 rounded-lg border border-brand-200 px-2.5 py-1 text-xs font-semibold text-brand-700 transition hover:bg-brand-50"
          >
            <Layers className="h-3.5 w-3.5" /> Sections
          </button>
        )}
      />
      {sectionsFor && <ClassSectionsModal klass={sectionsFor} onClose={() => setSectionsFor(null)} />}
    </>
  );
}

/**
 * Manage a class's sections — name, capacity and class teacher, with how many
 * students are enrolled in each against its capacity. (This absorbed the old
 * Setup → Classes & Sections screen, which edited the same tables.)
 */
function ClassSectionsModal({ klass, onClose }: { klass: SchoolClass; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [capacity, setCapacity] = useState("40");
  const [teacherId, setTeacherId] = useState("");
  const q = useQuery({ queryKey: ["sections", klass.id], queryFn: () => api.sections(klass.id) });
  const sections = useMemo(() => q.data?.items ?? [], [q.data]);
  const countsQ = useQuery({ queryKey: ["section-student-counts"], queryFn: () => api.sectionStudentCounts() });
  const counts = useMemo(() => new Map((countsQ.data ?? []).map((c) => [c.section_id, c.count])), [countsQ.data]);
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const teachers = useMemo(
    () => (staffQ.data?.items ?? []).map((s) => ({ id: s.id, name: [s.first_name, s.last_name].filter(Boolean).join(" ") })),
    [staffQ.data],
  );
  const teacherName = useMemo(() => new Map(teachers.map((t) => [t.id, t.name])), [teachers]);
  // Every section and class of the school: a teacher who is already class teacher
  // of another section is not offered (Principal BUG-004, TEST 1).
  const allSectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const taken = (sec: { id?: string; class_teacher_id?: string | null }) =>
    classTeachersTaken(allSectionsQ.data?.items ?? [], classesQ.data?.items ?? [], { ...sec, class_id: klass.id });
  const bust = () => { qc.invalidateQueries({ queryKey: ["sections", klass.id] }); qc.invalidateQueries({ queryKey: ["sections"] }); };
  const create = useMutation({
    // The class teacher goes in the create itself, so a teacher the server refuses
    // (already class teacher of another section, 409) leaves no half-made section.
    mutationFn: () => api.createSection({ class_id: klass.id, name: name.trim(), capacity: Number(capacity) || 40, class_teacher_id: teacherId || null }),
    onSuccess: () => { bust(); setName(""); setCapacity("40"); setTeacherId(""); },
  });
  const [editId, setEditId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editCap, setEditCap] = useState("40");
  const [editTeacher, setEditTeacher] = useState("");
  // A section's second class teacher (Principal BUG-004).
  const [editCoTeacher, setEditCoTeacher] = useState("");
  const update = useMutation({
    mutationFn: (id: string) => api.updateSection(id, {
      name: editName.trim(), capacity: Number(editCap) || 40,
      class_teacher_id: editTeacher || null, assistant_teacher_id: (editTeacher && editCoTeacher) || null,
    }),
    onSuccess: () => { bust(); setEditId(null); },
  });
  // Deleting asks first, and the server refuses a section that still has pupils
  // or records; its reason is shown here rather than swallowed.
  const [confirmDel, setConfirmDel] = useState<{ id: string; name: string; count: number } | null>(null);
  const del = useMutation({
    mutationFn: (id: string) => api.deleteSection(id),
    onSuccess: () => { bust(); qc.invalidateQueries({ queryKey: ["section-student-counts"] }); setConfirmDel(null); },
  });
  const delError = del.error
    ? ((del.error as { error?: { message?: string } })?.error?.message ?? (del.error as Error).message ?? "Couldn't delete the section")
    : "";
  const inp = "w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100";
  const teacherSelect = (value: string, onChange: (v: string) => void, label: string, notFree: Set<string>) => (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label} className={inp}>
      <option value="">No class teacher</option>
      {teachers.filter((t) => !notFree.has(t.id)).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
    </select>
  );
  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50" onClick={onClose}>
      <div className="h-full w-full overflow-y-auto bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">Sections · {klass.name}</h3>
          <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        <div className="px-5 py-4">
          <div className="flex items-end gap-2">
            <div className="w-20"><label className="mb-1 block text-xs font-medium text-slate-500">Section</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. A" className={inp} /></div>
            <div className="w-20"><label className="mb-1 block text-xs font-medium text-slate-500">Capacity</label><input type="number" value={capacity} onChange={(e) => setCapacity(e.target.value)} className={inp} /></div>
            <div className="min-w-0 flex-1"><label className="mb-1 block text-xs font-medium text-slate-500">Class teacher</label>{teacherSelect(teacherId, setTeacherId, "Class teacher for the new section", taken({}))}</div>
            <button onClick={() => name.trim() && create.mutate()} disabled={create.isPending || !name.trim()} title="Add section" className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 text-white transition hover:brightness-95 disabled:opacity-60">{create.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}</button>
          </div>
          {create.isError && <p className="mt-2 text-xs text-rose-600">{reason(create.error) || "Could not add the section. Please try again."}</p>}
          {update.isError && <p className="mt-2 text-xs text-rose-600">{(update.error as { error?: { message?: string } })?.error?.message ?? "Could not save the section. Please try again."}</p>}
          {del.isError && <p className="mt-2 text-xs text-rose-600">Could not delete the section — it may still have students enrolled.</p>}
          <div className="mt-4 overflow-hidden rounded-xl border border-slate-100">
            {q.isLoading ? (
              <p className="p-4 text-sm text-slate-400">Loading sections…</p>
            ) : sections.length === 0 ? (
              <p className="p-4 text-center text-sm text-slate-400">No sections yet — add the first one above.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {sections.map((sec) => {
                  const count = counts.get(sec.id) ?? 0;
                  const pct = sec.capacity ? Math.min(100, Math.round((count / sec.capacity) * 100)) : 0;
                  return (
                    <li key={sec.id} className="px-4 py-2.5 text-sm">
                      {editId === sec.id ? (
                        <div className="flex items-center gap-2">
                          <input value={editName} onChange={(e) => setEditName(e.target.value)} aria-label="Section name" className={`${inp} w-16`} />
                          <input type="number" value={editCap} onChange={(e) => setEditCap(e.target.value)} aria-label="Capacity" className={`${inp} w-20`} />
                          <div className="min-w-0 flex-1">{teacherSelect(editTeacher, (v) => { setEditTeacher(v); if (!v || v === editCoTeacher) setEditCoTeacher(""); }, `Class teacher for section ${sec.name}`, taken(sec))}</div>
                          <div className="min-w-0 flex-1">
                            <select value={editCoTeacher} onChange={(e) => setEditCoTeacher(e.target.value)} disabled={!editTeacher} aria-label={`Co-class teacher for section ${sec.name}`} className={`${inp} disabled:bg-slate-50 disabled:text-slate-400`}>
                              <option value="">{editTeacher ? "No co-class teacher" : "Class teacher first"}</option>
                              {teachers.filter((t) => t.id !== editTeacher).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </select>
                          </div>
                          <button onClick={() => editName.trim() && update.mutate(sec.id)} disabled={update.isPending} title="Save" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-emerald-600 transition hover:bg-emerald-50 disabled:opacity-50"><Check className="h-4 w-4" /></button>
                          <button onClick={() => setEditId(null)} title="Cancel" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100"><X className="h-4 w-4" /></button>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2">
                            <span className="font-medium text-ink-800">{sec.name}</span>
                            <span className="truncate text-xs text-slate-500">
                              {sec.class_teacher_id ? teacherName.get(sec.class_teacher_id) ?? "Class teacher set" : "No class teacher"}
                              {sec.class_teacher_id && sec.assistant_teacher_id ? ` & ${teacherName.get(sec.assistant_teacher_id) ?? "co-class teacher"}` : ""}
                            </span>
                            <button onClick={() => { setEditId(sec.id); setEditName(sec.name); setEditCap(String(sec.capacity)); setEditTeacher(sec.class_teacher_id ?? ""); setEditCoTeacher(sec.assistant_teacher_id ?? ""); }} title="Edit" className="ml-auto grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                            <button onClick={() => { del.reset(); setConfirmDel({ id: sec.id, name: sec.name, count }); }} disabled={del.isPending} title="Delete" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"><Trash2 className="h-4 w-4" /></button>
                          </div>
                          <div className="mt-1.5 flex items-center gap-2">
                            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                              <span className={`block h-full rounded-full ${pct >= 90 ? "bg-rose-500" : pct >= 70 ? "bg-amber-500" : "bg-emerald-500"}`} style={{ width: `${pct}%` }} />
                            </div>
                            <span className="shrink-0 text-[11px] tabular-nums text-slate-500">{count} / {sec.capacity} students</span>
                          </div>
                        </>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {confirmDel && (
              <div role="alertdialog" aria-label={`Delete section ${confirmDel.name}`} className="border-t border-rose-100 bg-rose-50/60 px-4 py-3 text-sm">
                <p className="font-semibold text-rose-700">Delete section {confirmDel.name}?</p>
                <p className="mt-1 text-slate-600">
                  {confirmDel.count > 0
                    ? `It has ${confirmDel.count} student${confirmDel.count === 1 ? "" : "s"}. Move them to another section first; a section with students can't be deleted.`
                    : "Its timetable goes with it. This can't be undone."}
                </p>
                {delError && <p className="mt-2 rounded-lg bg-white px-3 py-2 text-rose-600">{delError}</p>}
                <div className="mt-3 flex justify-end gap-2">
                  <button onClick={() => setConfirmDel(null)} className="h-9 rounded-lg border border-slate-200 bg-white px-4 font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
                  <button
                    onClick={() => del.mutate(confirmDel.id)}
                    disabled={del.isPending || confirmDel.count > 0}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-4 font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
                  >
                    {del.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete section
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
