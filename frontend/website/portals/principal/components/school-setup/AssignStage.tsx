"use client";

/**
 * Assign — a class teacher for every section, and a teacher for every subject
 * of every class, on one screen.
 *
 * Class teachers are written to the section, as Class Management writes them.
 * A subject teacher picked for a class becomes the subject teacher (a teaching
 * assignment) of that subject in every section of the class that has none yet
 * — the same assignments Subjects & Teachers edits section by section, and
 * that My Teachers, teacher scope and the timetable read. A subject every
 * section of which already has a teacher is shown, not offered again.
 */

import Link from "@principal/link";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Subject } from "@skolar/api";
import { classTeachersTaken } from "@principal/lib/class-teachers";
import { Block, Notice, Select, StageFooter, errText, staffName, useClassesAndSections, useRefresh, useSessions, useStaffList } from "./kit";


export function AssignStage({ goTo }: { goTo: (key: "classes" | "subjects") => void }) {
  const { current } = useSessions();
  const { classes: allClasses, sections } = useClassesAndSections();
  const classes = allClasses.filter((c) => !current || !c.academic_year_id || c.academic_year_id === current.id);
  const { staff } = useStaffList();
  const refresh = useRefresh();
  const sq = useQuery({ queryKey: ["subjects", current?.id ?? "", "setup"], queryFn: () => api.subjects({ academic_year_id: current!.id }), enabled: !!current });
  const subjects: Subject[] = sq.data?.items ?? [];
  const aq = useQuery({ queryKey: ["teaching-assignments", "all"], queryFn: () => api.teachingAssignments() });
  // `${section_id}:${subject_id}` -> the subject teacher's name
  const primaryOf = new Map(
    (aq.data ?? []).filter((a) => a.role === "primary").map((a) => [`${a.section_id}:${a.subject_id}`, a.staff_name ?? ""] as const),
  );

  const [teacherOf, setTeacherOf] = useState<Record<string, string>>({}); // section id → staff id
  const [picks, setPicks] = useState<Record<string, string>>({}); // `${classId}|${subject}` → staff id
  const [error, setError] = useState<string | null>(null);

  if (!classes.length) return <Notice>Add the classes first. <button type="button" onClick={() => goTo("classes")} className="font-semibold text-brand-700 underline">Go to Classes</button>.</Notice>;
  if (!staff.length) return <Notice>Add your staff first, on the <Link href="/staff" className="font-semibold text-brand-700 underline">Staff page</Link>, then come back to assign them.</Notice>;

  const staffOptions = staff.map((s) => ({ value: s.id, label: staffName(s) }));
  /** The subject's teachers across the class's sections, when every section has one. */
  const assignedTeacher = (classId: string, subjectId: string) => {
    const secs = sections.filter((x) => x.class_id === classId);
    const names = secs.map((x) => primaryOf.get(`${x.id}:${subjectId}`));
    return secs.length && names.every(Boolean) ? [...new Set(names)].join(", ") : null;
  };

  const sectionChanges = sections.filter((s) => teacherOf[s.id] !== undefined && (teacherOf[s.id] || null) !== (s.class_teacher_id ?? null));
  const newPicks = Object.entries(picks).filter(([, v]) => v);
  const dirty = sectionChanges.length > 0 || newPicks.length > 0;

  const save = async (): Promise<boolean> => {
    setError(null);
    try {
      // A teacher moved from one section to another is freed first: the section
      // giving them up saves before the one taking them, or the server refuses
      // a second section for them (409, Principal BUG-004, TEST 1).
      const held = new Set(sectionChanges.flatMap((s) => (s.class_teacher_id ? [s.class_teacher_id] : [])));
      const takesHeld = (id: string) => { const t = teacherOf[id]; return t && held.has(t) ? 1 : 0; };
      const ordered = [...sectionChanges].sort((a, b) => takesHeld(a.id) - takesHeld(b.id));
      for (const s of ordered) await api.updateSection(s.id, { class_teacher_id: teacherOf[s.id] || null });

      // The pick becomes the subject teacher in each section of the class
      // that has none for it yet; a section already assigned keeps its teacher.
      for (const [k, staffId] of newPicks) {
        const [classId, subjectId] = k.split("|") as [string, string];
        for (const sec of sections.filter((x) => x.class_id === classId)) {
          if (primaryOf.has(`${sec.id}:${subjectId}`)) continue;
          await api.setTeachingCell({ section_id: sec.id, subject_id: subjectId, staff_id: staffId });
        }
      }
      setTeacherOf({});
      setPicks({});
      refresh(["sections"], ["teaching-assignments", "all"]);
      return true;
    } catch (e) {
      refresh(["sections"], ["teaching-assignments", "all"]);
      return fail(errText(e));
    }
  };
  function fail(msg: string) {
    setError(msg);
    return false;
  }

  return (
    <div className="space-y-5">
      {error && <Notice tone="error">{error}</Notice>}

      <Block title="Class teachers">
        <div className="grid gap-x-6 gap-y-2 md:grid-cols-2 2xl:grid-cols-3">
          {classes.flatMap((c) =>
            sections
              .filter((s) => s.class_id === c.id)
              .map((s) => {
                // One section per class teacher: a teacher already picked for another is not offered.
                const taken = classTeachersTaken(sections, allClasses, s, teacherOf);
                return (
                  <div key={s.id} className="flex items-center gap-3">
                    <span className="w-32 shrink-0 text-sm font-semibold text-ink-900">{c.name} {s.name}</span>
                    <Select
                      value={teacherOf[s.id] ?? s.class_teacher_id ?? ""}
                      onChange={(v) => setTeacherOf({ ...teacherOf, [s.id]: v })}
                      options={staffOptions.filter((o) => !taken.has(o.value))}
                      placeholder="Choose a teacher"
                    />
                  </div>
                );
              }),
          )}
        </div>
      </Block>

      <Block title="Subject teachers">
        {!subjects.length ? (
          <Notice>No subjects yet. <button type="button" onClick={() => goTo("subjects")} className="font-semibold text-brand-700 underline">Add subjects first</button>.</Notice>
        ) : !classes.some((c) => subjects.some((s) => s.class_id === c.id)) ? (
          <Notice>
            This school keeps one subject list for every class, so subject teachers are set section by section on{" "}
            <Link href="/academics/subject-mapping" className="font-semibold text-brand-700 underline">Subjects &amp; Teachers</Link>.
          </Notice>
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {classes.map((c) => {
              const list = subjects.filter((s) => s.class_id === c.id);
              if (!list.length) return null;
              return (
                <div key={c.id} className="rounded-xl border border-slate-200 p-4">
                  <p className="mb-3 text-sm font-bold text-ink-900">{c.name}</p>
                  <div className="space-y-2">
                    {list.map((s) => {
                      const mapped = assignedTeacher(c.id, s.id);
                      const k = `${c.id}|${s.id}`;
                      return (
                        <div key={s.id} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] items-center gap-3">
                          <span className="truncate text-sm text-slate-700">{s.name}</span>
                          {mapped ? (
                            <span className="truncate rounded-lg bg-brand-50 px-3 py-2 text-sm font-medium text-brand-700">{mapped}</span>
                          ) : (
                            <Select value={picks[k] ?? ""} onChange={(v) => setPicks({ ...picks, [k]: v })} options={staffOptions} placeholder="Choose a teacher" />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Block>

      <StageFooter onSave={save} dirty={dirty} />
    </div>
  );
}
