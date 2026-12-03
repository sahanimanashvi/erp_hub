"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type CollegeCourse, type CollegeCourseInput, type CourseKind } from "@skolar/api";
import { Plus, Trash2 } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { CollegeModal } from "@principal/components/college/CollegeModal";
import { btnGhost, btnPrimary, errText, Failed, Field, Heading, inp, Loading, Panel, Select } from "@principal/lib/ledger-ui";

/**
 * Courses: what each programme teaches in each semester, with credits, how it is assessed (the internal and external
 * parts and their components) and what is needed to pass.
 */

const KIND_LABEL: Record<CourseKind, string> = { core: "Core", elective: "Elective", lab: "Lab", project: "Project", audit: "Audit (no credit in GPA)" };

export default function CollegeCoursesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const progs = useQuery({ queryKey: ["college", "programmes"], queryFn: api.collegeProgrammes });
  const [programme, setProgramme] = useState("");
  const [sem, setSem] = useState(1);
  useEffect(() => { if (!programme && progs.data?.length) setProgramme(progs.data[0]!.id); }, [programme, progs.data]);
  const p = (progs.data ?? []).find((x) => x.id === programme);
  const q = useQuery({ queryKey: ["college", "courses", programme, sem], queryFn: () => api.collegeCourses(programme, sem), enabled: !!programme });
  const [editing, setEditing] = useState<CollegeCourse | "new" | null>(null);
  const [assessing, setAssessing] = useState<CollegeCourse | null>(null);
  const [staffing, setStaffing] = useState<CollegeCourse | null>(null);
  const done = (m: string) => { notify(m); qc.invalidateQueries({ queryKey: ["college"] }); };
  const courses = q.data ?? [];
  const credits = courses.filter((c) => c.kind !== "elective" && c.kind !== "audit").reduce((t, c) => t + c.credits, 0);
  const groups = [...new Set(courses.filter((c) => c.kind === "elective").map((c) => c.elective_group))];

  return (
    <div className="w-full space-y-5">
      <Heading title="Courses"
        action={<button type="button" disabled={!p} onClick={() => setEditing("new")} className={btnPrimary}><Plus className="h-4 w-4" /> Add course</button>} />
      <div className="flex flex-wrap items-center gap-3">
        <Select value={programme} onChange={(v) => { setProgramme(v); setSem(1); }} className="w-80">
          {!(progs.data ?? []).length && <option value="">Add a programme first</option>}
          {(progs.data ?? []).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </Select>
        {p && (
          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: p.total_semesters }, (_, i) => i + 1).map((n) => (
              <button key={n} type="button" aria-pressed={sem === n} onClick={() => setSem(n)} className={`h-9 rounded-lg border px-3 text-sm font-medium ${sem === n ? "border-brand-500 bg-brand-50/50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}>
                Sem {n}
              </button>
            ))}
          </div>
        )}
      </div>
      <Panel title={p ? `${p.name} · semester ${sem}${courses.length ? ` · ${credits} core credits${groups.length ? ` + ${groups.length} elective group${groups.length > 1 ? "s" : ""}` : ""}` : ""}` : "Courses"}>
        {!programme ? <p className="py-8 text-center text-sm text-slate-500">Add a programme first, in Programmes & Branches.</p> : q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : courses.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">No courses in this semester yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Course</th><th className="px-3 py-3">Type</th><th className="px-3 py-3 text-right">Credits</th>
                  <th className="px-3 py-3">L-T-P</th><th className="px-3 py-3">Assessment</th><th className="px-3 py-3">To pass</th><th className="rounded-r-xl px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {courses.map((c) => (
                  <tr key={c.id} className={c.active ? "" : "opacity-60"}>
                    <td className="px-3 py-2.5"><span className="font-mono text-xs font-semibold text-ink-900">{c.code}</span> <span className="font-medium text-ink-900">{c.title}</span>
                      {c.branch && <span className="block text-xs text-slate-400">Branch {c.branch}</span>}</td>
                    <td className="px-3 py-2.5">{KIND_LABEL[c.kind]}{c.elective_group && <span className="block text-xs text-slate-400">{c.elective_group}</span>}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{c.credits}</td>
                    <td className="px-3 py-2.5 tabular-nums">{c.lecture_hours}-{c.tutorial_hours}-{c.practical_hours}</td>
                    <td className="px-3 py-2.5 text-xs text-slate-600">
                      {c.components.map((x) => <span key={x.id} className="mr-1 inline-block rounded bg-slate-100 px-1.5 py-0.5">{x.name} {x.weightage}</span>)}
                    </td>
                    <td className="px-3 py-2.5 text-xs text-slate-600">Int {c.internal_pass}/{c.internal_max} · Ext {c.external_pass}/{c.external_max} · {c.total_pass_pct}%</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      <button type="button" onClick={() => setStaffing(c)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">Teachers</button>
                      <button type="button" onClick={() => setAssessing(c)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">Assessment</button>
                      <button type="button" onClick={() => setEditing(c)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100">Edit</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {editing && p && <CourseForm c={editing === "new" ? null : editing} programmeId={p.id} semester={sem} totalSems={p.total_semesters} branches={p.branches}
        onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); done(m); }} />}
      {staffing && <TeachersForm c={staffing} onClose={() => setStaffing(null)} onDone={(m) => { setStaffing(null); done(m); }} />}
      {assessing && <AssessmentForm c={assessing} onClose={() => setAssessing(null)} onDone={(m) => { setAssessing(null); done(m); }} />}
      <Toast message={toast} />
    </div>
  );
}

function CourseForm({ c, programmeId, semester, totalSems, branches, onClose, onDone }: {
  c: CollegeCourse | null; programmeId: string; semester: number; totalSems: number; branches: Array<{ id: string; code: string; name: string }>; onClose: () => void; onDone: (m: string) => void;
}) {
  const depts = useQuery({ queryKey: ["college", "departments"], queryFn: api.collegeDepartments });
  const [f, setF] = useState<CollegeCourseInput>(c ? { ...c } : {
    programme_id: programmeId, semester_no: semester, code: "", title: "", kind: "core", elective_group: null, branch_id: null, department_id: null, credits: 4,
    lecture_hours: 3, tutorial_hours: 1, practical_hours: 0, internal_max: 40, external_max: 60, internal_pass: 0, external_pass: 24, total_pass_pct: 40, active: true,
  });
  const [err, setErr] = useState("");
  const save = useMutation({ mutationFn: () => api.saveCollegeCourse({ ...f, code: f.code.trim(), title: f.title.trim(), elective_group: f.elective_group?.trim() || null }, c?.id),
    onSuccess: () => onDone(`${f.code.toUpperCase()} ${c ? "saved" : "added"}`), onError: (e) => setErr(errText(e, "Could not save")) });
  const num = (k: keyof CollegeCourseInput) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: Number(e.target.value) });
  return (
    <CollegeModal title={c ? `${c.code} ${c.title}` : `Add a course to semester ${semester}`} onClose={onClose}>
      <div className="mt-4 grid gap-3 sm:grid-cols-4">
        <Field label="Code"><input value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} maxLength={20} placeholder="CS101" className={inp} /></Field>
        <div className="sm:col-span-3"><Field label="Title"><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} placeholder="Programming in C" className={inp} /></Field></div>
        <Field label="Type">
          <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as CourseKind })} className={inp}>{(Object.keys(KIND_LABEL) as CourseKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}</select>
        </Field>
        {f.kind === "elective" && <Field label="Elective group" hint="One course per group"><input value={f.elective_group ?? ""} onChange={(e) => setF({ ...f, elective_group: e.target.value })} maxLength={60} placeholder="Open Elective I" className={inp} /></Field>}
        <Field label="Semester"><select value={f.semester_no} onChange={(e) => setF({ ...f, semester_no: Number(e.target.value) })} className={inp}>{Array.from({ length: totalSems }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
        <Field label="Credits"><input type="number" step="0.5" min={0} max={40} value={f.credits} onChange={num("credits")} className={inp} /></Field>
        <Field label="Branch"><select value={f.branch_id ?? ""} onChange={(e) => setF({ ...f, branch_id: e.target.value || null })} className={inp}><option value="">All branches</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}</select></Field>
        <Field label="Department"><select value={f.department_id ?? ""} onChange={(e) => setF({ ...f, department_id: e.target.value || null })} className={inp}><option value="">—</option>{(depts.data ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <Field label="Lecture hrs / week"><input type="number" min={0} value={f.lecture_hours} onChange={num("lecture_hours")} className={inp} /></Field>
        <Field label="Tutorial"><input type="number" min={0} value={f.tutorial_hours} onChange={num("tutorial_hours")} className={inp} /></Field>
        <Field label="Practical"><input type="number" min={0} value={f.practical_hours} onChange={num("practical_hours")} className={inp} /></Field>
        <Field label="Internal max"><input type="number" min={0} value={f.internal_max} onChange={num("internal_max")} className={inp} /></Field>
        <Field label="External max"><input type="number" min={0} value={f.external_max} onChange={num("external_max")} className={inp} /></Field>
        <Field label="Internal pass mark"><input type="number" min={0} value={f.internal_pass} onChange={num("internal_pass")} className={inp} /></Field>
        <Field label="External pass mark"><input type="number" min={0} value={f.external_pass} onChange={num("external_pass")} className={inp} /></Field>
        <Field label="Total pass %"><input type="number" min={0} max={100} value={f.total_pass_pct} onChange={num("total_pass_pct")} className={inp} /></Field>
        <label className="flex items-center gap-2 self-end pb-3 text-sm text-ink-800"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Offered</label>
      </div>
      {!c && <p className="mt-3 text-xs text-slate-500">It starts with one internal and one end-semester component; split them on Assessment (tests, assignments, practicals).</p>}
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={save.isPending || !f.code.trim() || f.title.trim().length < 2} onClick={() => save.mutate()} className={btnPrimary}>Save</button>
      </div>
    </CollegeModal>
  );
}

type Row = { id?: string; name: string; part: "internal" | "external"; max_marks: string; weightage: string };

function AssessmentForm({ c, onClose, onDone }: { c: CollegeCourse; onClose: () => void; onDone: (m: string) => void }) {
  const [rows, setRows] = useState<Row[]>(c.components.map((x) => ({ id: x.id, name: x.name, part: x.part, max_marks: String(x.max_marks), weightage: String(x.weightage) })));
  const [err, setErr] = useState("");
  const sum = (part: string) => rows.filter((r) => r.part === part).reduce((t, r) => t + (Number(r.weightage) || 0), 0);
  const save = useMutation({
    mutationFn: () => api.saveCourseComponents(c.id, rows.map((r) => ({ id: r.id, name: r.name.trim(), part: r.part, max_marks: Number(r.max_marks), weightage: Number(r.weightage) }))),
    onSuccess: () => onDone(`${c.code} assessment saved`), onError: (e) => setErr(errText(e, "Could not save")),
  });
  const set = (i: number, k: keyof Row, v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <CollegeModal title={`${c.code}: how it is assessed`} sub={`Internal ${c.internal_max} + external ${c.external_max}. Each component's marks are scaled to what it is worth.`} onClose={onClose}>
      <table className="mt-4 w-full text-sm">
        <thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Component</th><th className="py-1">Part</th><th className="py-1">Marked out of</th><th className="py-1">Worth</th><th /></tr></thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td className="py-1 pr-2"><input value={r.name} onChange={(e) => set(i, "name", e.target.value)} maxLength={80} className={inp} aria-label="Component name" /></td>
              <td className="py-1 pr-2"><select value={r.part} onChange={(e) => set(i, "part", e.target.value)} className={inp} aria-label="Part"><option value="internal">Internal</option><option value="external">External</option></select></td>
              <td className="py-1 pr-2"><input type="number" min={1} value={r.max_marks} onChange={(e) => set(i, "max_marks", e.target.value)} className={inp} aria-label="Out of" /></td>
              <td className="py-1 pr-2"><input type="number" min={0} value={r.weightage} onChange={(e) => set(i, "weightage", e.target.value)} className={inp} aria-label="Worth" /></td>
              <td className="py-1"><button type="button" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label="Remove" className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <button type="button" onClick={() => setRows([...rows, { name: "", part: "internal", max_marks: "10", weightage: "0" }])} className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline"><Plus className="h-3.5 w-3.5" /> Component</button>
      <p className={`mt-3 text-xs ${sum("internal") === c.internal_max && sum("external") === c.external_max ? "text-emerald-700" : "text-amber-700"}`}>
        Internal worth {sum("internal")} of {c.internal_max} · external worth {sum("external")} of {c.external_max}
      </p>
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={save.isPending || rows.some((r) => !r.name.trim())} onClick={() => save.mutate()} className={btnPrimary}>Save</button>
      </div>
    </CollegeModal>
  );
}

/** Who teaches the course to each running batch. A teacher records attendance and marks only for what is assigned here. */
function TeachersForm({ c, onClose, onDone }: { c: CollegeCourse; onClose: () => void; onDone: (m: string) => void }) {
  const q = useQuery({ queryKey: ["college", "course-teachers", c.id], queryFn: () => api.collegeCourseTeachers(c.id) });
  const staff = useQuery({ queryKey: ["staff"], queryFn: api.staff });
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  useEffect(() => { if (q.data) setPicked(Object.fromEntries(q.data.map((b) => [b.batch_id, b.teachers.map((t) => t.id)]))); }, [q.data]);
  const [err, setErr] = useState("");
  const changed = (q.data ?? []).filter((b) => [...(picked[b.batch_id] ?? [])].sort().join() !== b.teachers.map((t) => t.id).sort().join());
  const save = useMutation({
    mutationFn: async () => { for (const b of changed) await api.setCollegeCourseTeachers(c.id, b.batch_id, picked[b.batch_id] ?? []); },
    onSuccess: () => onDone(`${c.code}: teachers saved`), onError: (e) => setErr(errText(e, "Could not save")),
  });
  const active = (staff.data?.items ?? []).filter((s) => s.status === "active");
  return (
    <CollegeModal title={`Teachers · ${c.code} ${c.title}`} sub="They record class attendance and marks for this course in the staff portal." onClose={onClose}>
      <div className="mt-4 space-y-4">
        {q.isLoading || staff.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : (q.data ?? []).length === 0 ? (
          <p className="text-sm text-slate-500">This programme has no running batch yet. Open one in Batches &amp; Semesters.</p>
        ) : (q.data ?? []).map((b) => (
          <div key={b.batch_id}>
            <p className="mb-1.5 text-sm font-semibold text-ink-900">{b.batch} <span className="font-normal text-slate-400">· now in semester {b.current_semester}</span></p>
            <div className="flex flex-wrap gap-2">
              {active.map((s) => {
                const on = (picked[b.batch_id] ?? []).includes(s.id);
                return (
                  <button key={s.id} type="button" aria-pressed={on} onClick={() => setPicked({ ...picked, [b.batch_id]: on ? (picked[b.batch_id] ?? []).filter((x) => x !== s.id) : [...(picked[b.batch_id] ?? []), s.id] })}
                    className={`rounded-full border px-3 py-1 text-xs font-medium ${on ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}>
                    {s.first_name} {s.last_name ?? ""}{s.designation && s.designation !== "Teacher" ? <span className="text-slate-400"> · {s.designation}</span> : null}
                  </button>
                );
              })}
              {active.length === 0 && <p className="text-xs text-slate-500">No active staff yet.</p>}
            </div>
          </div>
        ))}
        {err && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="button" disabled={!changed.length || save.isPending} onClick={() => save.mutate()} className={btnPrimary}>Save</button>
        </div>
      </div>
    </CollegeModal>
  );
}
