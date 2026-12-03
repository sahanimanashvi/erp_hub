"use client";

import Link from "@principal/link";
import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type TeachingAssignment, type TeachingGrid } from "@skolar/api";
import { AlertTriangle, ChevronDown, Loader2, Plus, UserRound, X } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "@principal/components/ui";
import { compareClasses } from "@principal/lib/class-order";

/**
 * Subjects & Teachers — who teaches which subject to which section.
 *
 * One class at a time: its sections down the side, its subjects across the top,
 * and in every cell the subject teacher (a picker that saves on change) with any
 * co-teacher or lab teacher under it. Everything that needs to know who teaches
 * what reads these assignments: the students' and parents' My Teachers, a
 * teacher's own classes, the timetable generator and the setup checklist.
 *
 * This replaced a form that stored class, section and subject NAMES in a
 * free-form record the timetable matched lower-cased — rename a class and every
 * mapping silently stopped matching. Mappings made there were imported; any that
 * named something which no longer exists are listed at the bottom.
 */

const sel =
  "w-full min-w-[150px] appearance-none rounded-lg border border-slate-200 bg-white py-1.5 pl-2.5 pr-7 text-xs text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:opacity-60";

const errText = (e: unknown, fallback: string) =>
  (e as { error?: { message?: string } })?.error?.message ?? (e instanceof Error && e.message ? e.message : fallback);

export default function SubjectsTeachersPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const unmatchedQ = useQuery({ queryKey: ["teaching-unmatched"], queryFn: () => api.unmatchedSubjectMappings() });

  // The current session's classes, in teaching order.
  const current = (yearsQ.data?.items ?? []).find((y) => y.is_current);
  const classes = useMemo(
    () => (classesQ.data?.items ?? [])
      .filter((c) => !current || !c.academic_year_id || c.academic_year_id === current.id)
      .sort(compareClasses),
    [classesQ.data, current],
  );
  const [classId, setClassId] = useState("");
  const activeClass = classId || classes[0]?.id || "";

  const gridQ = useQuery({
    queryKey: ["teaching-grid", activeClass],
    queryFn: () => api.teachingGrid(activeClass),
    enabled: !!activeClass,
  });
  const teachers = useMemo(
    () => (staffQ.data?.items ?? [])
      .filter((s) => s.status === "active")
      .map((s) => ({ id: s.id, name: `${s.first_name} ${s.last_name ?? ""}`.trim(), designation: s.designation }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [staffQ.data],
  );

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["teaching-grid", activeClass] });
    qc.invalidateQueries({ queryKey: ["setup-completeness"] });
  };
  const [pending, setPending] = useState<string | null>(null);
  const setCell = useMutation({
    mutationFn: (v: { section_id: string; subject_id: string; staff_id: string | null }) => api.setTeachingCell(v),
    onMutate: (v) => setPending(`${v.section_id}:${v.subject_id}`),
    onSettled: () => setPending(null),
    onSuccess: (_r, v) => { refresh(); notify(v.staff_id ? "Subject teacher saved" : "Subject teacher removed"); },
    onError: (e) => notify(errText(e, "Couldn't save the teacher")),
  });
  const addCo = useMutation({
    mutationFn: (v: { section_id: string; subject_id: string; staff_id: string; role: "co-teacher" | "lab" }) => api.addTeachingAssignment(v),
    onSuccess: () => { refresh(); notify("Teacher added"); },
    onError: (e) => notify(errText(e, "Couldn't add the teacher")),
  });
  const endOne = useMutation({
    mutationFn: (id: string) => api.endTeachingAssignment(id),
    onSuccess: () => { refresh(); notify("Teacher removed from this subject"); },
    onError: (e) => notify(errText(e, "Couldn't remove the teacher")),
  });
  const [adding, setAdding] = useState<string | null>(null);
  // A school-wide subject list offers every subject to every class; by default
  // the grid shows the ones this class takes, and the rest on request.
  const [showAll, setShowAll] = useState(false);

  const grid = gridQ.data;
  const loading = yearsQ.isLoading || classesQ.isLoading || staffQ.isLoading;

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Subjects & Teachers"
      />

      {loading ? (
        <Spinner />
      ) : classesQ.isError || staffQ.isError ? (
        <ErrorState message="Couldn't load the classes and staff." />
      ) : classes.length === 0 ? (
        <EmptyState title="No classes in this session yet" hint="Add classes and sections first, then assign teachers here." />
      ) : (
        <>
          <Card className="flex flex-wrap items-end gap-4">
            <div className="w-56">
              <label className="mb-1.5 block text-sm font-semibold text-slate-700">Class</label>
              <div className="relative">
                <select value={activeClass} onChange={(e) => { setClassId(e.target.value); setAdding(null); }} className="w-full appearance-none rounded-xl border border-slate-200 px-3.5 py-2.5 pr-9 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
                  {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              </div>
            </div>
            {grid?.school_wide_subjects && grid.subjects.some((s) => !s.taught) && (
              <label className="flex items-center gap-2 pb-2.5 text-sm text-slate-600">
                <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
                Show subjects this class doesn&apos;t take yet ({grid.subjects.filter((s) => !s.taught).length})
              </label>
            )}
            {grid && (
              <p className={`pb-2.5 text-sm ${grid.unassigned ? "text-amber-700" : "text-emerald-700"}`}>
                {grid.unassigned
                  ? `${grid.unassigned} subject${grid.unassigned === 1 ? "" : "s"} across ${grid.sections.length} section${grid.sections.length === 1 ? "" : "s"} still need${grid.unassigned === 1 ? "s" : ""} a teacher.`
                  : "Every subject of every section has a teacher."}
              </p>
            )}
          </Card>

          <Card className="p-0">
            {gridQ.isLoading ? (
              <div className="p-6"><Spinner /></div>
            ) : gridQ.isError || !grid ? (
              <div className="p-6"><ErrorState message="Couldn't load this class's subjects and teachers." /></div>
            ) : grid.sections.length === 0 ? (
              <div className="p-6"><EmptyState title={`${grid.class.name} has no sections`} hint="Add a section on Class Details first." /></div>
            ) : grid.subjects.length === 0 ? (
              <div className="p-6"><EmptyState title={`${grid.class.name} has no subjects`} hint="Add the subjects this class is taught first." /></div>
            ) : (
              <Grid
                grid={showAll ? grid : { ...grid, subjects: grid.subjects.filter((s) => s.taught) }}
                teachers={teachers}
                pending={pending}
                adding={adding}
                onAdding={setAdding}
                onSet={(section_id, subject_id, staff_id) => setCell.mutate({ section_id, subject_id, staff_id })}
                onAdd={(section_id, subject_id, staff_id, role) => { setAdding(null); addCo.mutate({ section_id, subject_id, staff_id, role }); }}
                onEnd={(id) => endOne.mutate(id)}
                busy={addCo.isPending || endOne.isPending}
              />
            )}
          </Card>
        </>
      )}

      {(unmatchedQ.data?.length ?? 0) > 0 && (
        <Card>
          <div className="flex items-start gap-3">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-amber-50 text-amber-600"><AlertTriangle className="h-5 w-5" /></span>
            <div className="min-w-0">
              <h2 className="font-semibold text-ink-900">Earlier mappings that couldn&apos;t be matched</h2>
              <p className="mt-0.5 text-sm text-slate-500">
                These were saved on the old mapping form by name. Assign these teachers in the grid above.
              </p>
              <ul className="mt-3 divide-y divide-slate-100 text-sm">
                {unmatchedQ.data!.map((u) => (
                  <li key={u.id} className="py-2">
                    <span className="font-medium text-ink-800">{u.employee ?? "Unknown teacher"}</span>
                    <span className="text-slate-500"> · {u.class_name} · {u.section ?? "All Sections"} · {u.subjects.join(", ")}</span>
                    <span className="block text-xs text-amber-700">{u.problems.join("; ")}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Card>
      )}

      <p className="text-sm text-slate-500">
        Class teachers are set on <Link href="/academics/class" className="font-semibold text-brand-600 hover:underline">Class Details</Link>.
        The <Link href="/timetable" className="font-semibold text-brand-600 hover:underline">timetable generator</Link> places each subject&apos;s teacher first.
      </p>
      <Toast message={toast} />
    </div>
  );
}

function Grid({ grid, teachers, pending, adding, onAdding, onSet, onAdd, onEnd, busy }: {
  grid: TeachingGrid;
  teachers: Array<{ id: string; name: string; designation: string | null }>;
  pending: string | null;
  adding: string | null;
  onAdding: (key: string | null) => void;
  onSet: (sectionId: string, subjectId: string, staffId: string | null) => void;
  onAdd: (sectionId: string, subjectId: string, staffId: string, role: "co-teacher" | "lab") => void;
  onEnd: (id: string) => void;
  busy: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
            <th className="sticky left-0 z-10 bg-white px-4 py-3 font-semibold">Section</th>
            {grid.subjects.map((s) => <th key={s.id} className="px-3 py-3 font-semibold">{s.name}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-50">
          {grid.sections.map((sec) => (
            <tr key={sec.id} className="align-top">
              <td className="sticky left-0 z-10 bg-white px-4 py-3">
                <p className="font-semibold text-ink-800">{grid.class.name} · {sec.name}</p>
                <p className={`mt-0.5 flex items-center gap-1 text-xs ${sec.class_teacher ? "text-slate-500" : "text-amber-700"}`}>
                  <UserRound className="h-3 w-3" /> {sec.class_teacher ?? "No class teacher"}
                </p>
              </td>
              {grid.subjects.map((sub) => {
                const key = `${sec.id}:${sub.id}`;
                const cell: TeachingAssignment[] = grid.cells[key] ?? [];
                const primary = cell.find((a) => a.role === "primary");
                const others = cell.filter((a) => a.role !== "primary");
                return (
                  <td key={sub.id} className="px-3 py-3">
                    <div className="relative">
                      <select
                        aria-label={`${sub.name} teacher for section ${sec.name}`}
                        value={primary?.staff_id ?? ""}
                        disabled={pending === key}
                        onChange={(e) => onSet(sec.id, sub.id, e.target.value || null)}
                        className={`${sel} ${primary ? "" : "border-amber-300 text-amber-700"}`}
                      >
                        <option value="">No teacher</option>
                        {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                      {pending === key
                        ? <Loader2 className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 animate-spin text-slate-400" />
                        : <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />}
                    </div>
                    {primary?.periods_per_week ? <p className="mt-1 text-[11px] text-slate-400">{primary.periods_per_week} periods a week</p> : null}
                    {others.map((o) => (
                      <p key={o.id} className="mt-1 flex items-center justify-between gap-1 text-[11px] text-slate-600">
                        <span className="truncate">{o.staff_name} <span className="text-slate-400">({o.role})</span></span>
                        <button type="button" onClick={() => onEnd(o.id)} disabled={busy} aria-label={`Remove ${o.staff_name}`} title="Remove" className="grid h-5 w-5 shrink-0 place-items-center rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600">
                          <X className="h-3 w-3" />
                        </button>
                      </p>
                    ))}
                    {primary && (adding === key ? (
                      <AddOther
                        teachers={teachers.filter((t) => !cell.some((a) => a.staff_id === t.id))}
                        onPick={(staffId, role) => onAdd(sec.id, sub.id, staffId, role)}
                        onCancel={() => onAdding(null)}
                      />
                    ) : (
                      <button type="button" onClick={() => onAdding(key)} className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-brand-600 hover:underline">
                        <Plus className="h-3 w-3" /> Co-teacher
                      </button>
                    ))}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AddOther({ teachers, onPick, onCancel }: {
  teachers: Array<{ id: string; name: string }>;
  onPick: (staffId: string, role: "co-teacher" | "lab") => void;
  onCancel: () => void;
}) {
  const [staffId, setStaffId] = useState("");
  const [role, setRole] = useState<"co-teacher" | "lab">("co-teacher");
  return (
    <div className="mt-1.5 space-y-1 rounded-lg border border-slate-100 bg-slate-50 p-1.5">
      <select aria-label="Teacher" value={staffId} onChange={(e) => setStaffId(e.target.value)} className={sel}>
        <option value="">Pick a teacher…</option>
        {teachers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <div className="flex items-center gap-1">
        <select aria-label="Role" value={role} onChange={(e) => setRole(e.target.value as "co-teacher" | "lab")} className={`${sel} min-w-0 flex-1`}>
          <option value="co-teacher">Co-teacher</option>
          <option value="lab">Lab teacher</option>
        </select>
        <button type="button" disabled={!staffId} onClick={() => onPick(staffId, role)} className="rounded-md bg-brand-600 px-2 py-1 text-[11px] font-semibold text-white disabled:opacity-50">Add</button>
        <button type="button" onClick={onCancel} className="rounded-md px-1.5 py-1 text-[11px] text-slate-500 hover:bg-white">Cancel</button>
      </div>
    </div>
  );
}
