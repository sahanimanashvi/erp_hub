"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ClassMark } from "@skolar/api";
import { CheckCheck, Save, Trash2 } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { AttendanceBadge } from "@principal/components/college/AttendanceBadge";
import { BatchSemesterPicker } from "@principal/components/college/BatchSemesterPicker";
import { btnGhost, btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, Panel, today } from "@principal/lib/ledger-ui";

const MARKS: Array<{ key: ClassMark; label: string; title: string; on: string }> = [
  { key: "present", label: "P", title: "Present", on: "bg-emerald-500 text-white ring-emerald-500" },
  { key: "absent", label: "A", title: "Absent", on: "bg-rose-500 text-white ring-rose-500" },
  { key: "duty", label: "D", title: "Duty leave (counts as present)", on: "bg-sky-500 text-white ring-sky-500" },
];

/** Class attendance: record a class held for a course, and who was there. The same day and slot again opens that class. */
export default function CollegeClassAttendancePage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [batchId, setBatchId] = useState("");
  const [sem, setSem] = useState<number | null>(null);
  const [programmeId, setProgrammeId] = useState("");
  const [courseId, setCourseId] = useState("");
  const pick = useCallback((b: string, s: number | null, batch?: { programme_id: string }) => { setBatchId(b); setSem(s); if (batch) setProgrammeId(batch.programme_id); setCourseId(""); }, []);
  const courses = useQuery({ queryKey: ["college", "courses", programmeId, sem], queryFn: () => api.collegeCourses(programmeId, sem ?? undefined), enabled: !!programmeId && !!sem });
  useEffect(() => { if (!courseId && courses.data?.length) setCourseId(courses.data[0]!.id); }, [courseId, courses.data]);

  const [day, setDay] = useState(today());
  const [slot, setSlot] = useState(1);
  const [hours, setHours] = useState(1);
  const [topic, setTopic] = useState("");
  const classes = useQuery({ queryKey: ["college", "classes", courseId, batchId], queryFn: () => api.collegeClasses(courseId, batchId), enabled: !!courseId && !!batchId });
  const existing = (classes.data ?? []).find((c) => c.held_on === day && c.slot === slot);
  const reg = useQuery({ queryKey: ["college", "register", courseId, batchId, existing?.id ?? "new"], queryFn: () => api.collegeClassRegister(courseId, batchId, existing?.id),
    enabled: !!courseId && !!batchId && !classes.isLoading });
  const [marks, setMarks] = useState<Record<string, ClassMark>>({});
  useEffect(() => {
    const d = reg.data;
    if (!d) return;
    setMarks(Object.fromEntries(d.students.map((s) => [s.registration_id, s.status ?? "present"])));
    if (d.class) { setHours(d.class.hours); setTopic(d.class.topic ?? ""); } else setTopic("");
  }, [reg.data]);
  const counts = useMemo(() => ({ present: 0, absent: 0, duty: 0, ...Object.values(marks).reduce<Record<string, number>>((m, v) => ({ ...m, [v]: (m[v] ?? 0) + 1 }), {}) }), [marks]);

  const refresh = () => qc.invalidateQueries({ queryKey: ["college"] });
  const save = useMutation({
    mutationFn: () => api.saveCollegeClass(courseId, { batch_id: batchId, held_on: day, slot, hours, topic: topic.trim() || null,
      marks: Object.entries(marks).map(([registration_id, status]) => ({ registration_id, status })) }),
    onSuccess: (r) => { refresh(); notify(`${existing ? "Updated" : "Saved"}: ${r.present + r.duty} present, ${r.absent} absent`); },
    onError: (e) => notify(errText(e, "Could not save the class")),
  });
  const [removing, setRemoving] = useState<{ id: string; label: string } | null>(null);
  const remove = useMutation({ mutationFn: (id: string) => api.deleteCollegeClass(id), onSuccess: () => { setRemoving(null); refresh(); notify("Class removed"); },
    onError: (e) => notify(errText(e, "Could not remove the class")) });
  const d = reg.data;

  return (
    <div className="w-full space-y-5">
      <Heading title="Class Attendance"
        action={<button type="button" disabled={!d?.students.length || save.isPending || !day} onClick={() => save.mutate()} className={btnPrimary}><Save className="h-4 w-4" /> {existing ? "Update class" : "Save class"}</button>} />
      <Panel>
        <div className="space-y-3">
          <div className="grid gap-3 lg:grid-cols-[2fr_1fr]">
            <BatchSemesterPicker batchId={batchId} semester={sem} onChange={pick} />
            <Field label="Course">
              <select value={courseId} onChange={(e) => setCourseId(e.target.value)} className={inp}>
                {!(courses.data ?? []).length && <option value="">No courses this semester</option>}
                {(courses.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.code} {c.title}</option>)}
              </select>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-[1fr_0.6fr_0.6fr_2fr]">
            <Field label="Date"><input type="date" value={day} max={today()} onChange={(e) => setDay(e.target.value)} className={inp} /></Field>
            <Field label="Class of the day" hint="When a course meets twice"><select value={slot} onChange={(e) => setSlot(Number(e.target.value))} className={inp}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
            <Field label="Hours"><select value={hours} onChange={(e) => setHours(Number(e.target.value))} className={inp}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}</select></Field>
            <Field label="Topic"><input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={200} placeholder="Unit 2: depreciation" className={inp} /></Field>
          </div>
        </div>
      </Panel>
      {!courseId ? null : reg.isLoading || classes.isLoading ? <Loading /> : reg.isError ? <Failed error={reg.error} /> : d && (
        <Panel title={`${d.course.code} ${d.course.title} · ${existing ? `class of ${fmtDay(day)} already recorded` : `new class on ${fmtDay(day)}`}`}
          action={d.students.length ? (
            <div className="flex items-center gap-3">
              <span className="text-sm text-slate-500">{counts.present} present · {counts.absent} absent · {counts.duty} duty</span>
              <button type="button" onClick={() => setMarks(Object.fromEntries(d.students.map((s) => [s.registration_id, "present" as ClassMark])))} className={btnGhost}><CheckCheck className="h-4 w-4" /> All present</button>
            </div>
          ) : undefined}>
          {d.students.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nobody in this batch is registered for this course. Register them in Course Registration.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500"><th className="rounded-l-xl px-3 py-3">Student</th><th className="px-3 py-3">This class</th><th className="rounded-r-xl px-3 py-3">Attendance so far</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {d.students.map((s) => (
                    <tr key={s.registration_id}>
                      <td className="px-3 py-2"><span className="font-medium text-ink-900">{s.name}</span><span className="block text-xs text-slate-400">{s.university_reg_no ?? s.admission_no}</span></td>
                      <td className="px-3 py-2">
                        <div className="flex gap-1.5" role="radiogroup" aria-label={`${s.name} attendance`}>
                          {MARKS.map((m) => (
                            <button key={m.key} type="button" role="radio" aria-checked={marks[s.registration_id] === m.key} aria-label={`${s.name} ${m.title}`} title={m.title}
                              onClick={() => setMarks({ ...marks, [s.registration_id]: m.key })}
                              className={`h-8 w-8 rounded-lg text-xs font-bold ring-1 ${marks[s.registration_id] === m.key ? m.on : "bg-white text-slate-500 ring-slate-200 hover:ring-slate-300"}`}>{m.label}</button>
                          ))}
                        </div>
                      </td>
                      <td className="px-3 py-2"><AttendanceBadge a={s.attendance} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
      {courseId && (classes.data ?? []).length > 0 && (
        <Panel title={`Classes held · ${(classes.data ?? []).reduce((n, c) => n + c.hours, 0)} hours`}>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-400"><th className="py-1.5">Date</th><th className="py-1.5">Hours</th><th className="py-1.5">Topic</th><th className="py-1.5 text-right">Present</th><th className="py-1.5 text-right">Absent</th><th className="py-1.5" /></tr></thead>
            <tbody className="divide-y divide-slate-50">
              {(classes.data ?? []).map((c) => (
                <tr key={c.id} className={c.id === existing?.id ? "bg-brand-50/40" : ""}>
                  <td className="py-1.5">{fmtDay(c.held_on)}{c.slot > 1 ? <span className="text-xs text-slate-400"> · class {c.slot}</span> : null}</td>
                  <td className="py-1.5 tabular-nums">{c.hours}</td>
                  <td className="py-1.5 text-slate-600">{c.topic ?? "—"}</td>
                  <td className="py-1.5 text-right tabular-nums">{c.present + c.duty}</td>
                  <td className="py-1.5 text-right tabular-nums">{c.absent}</td>
                  <td className="py-1.5 text-right">
                    <button type="button" onClick={() => { setDay(c.held_on); setSlot(c.slot); }} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">Open</button>
                    <button type="button" aria-label={`Remove the class of ${c.held_on}`} onClick={() => setRemoving({ id: c.id, label: `${fmtDay(c.held_on)}${c.slot > 1 ? ` (class ${c.slot})` : ""}` })} className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
      {removing && (
        <ConfirmModal title="Remove this class" tone="danger" confirmLabel="Remove" message={`The class of ${removing.label} and its attendance will be removed, and everyone's percentage recounted.`}
          onClose={() => setRemoving(null)} onConfirm={() => remove.mutate(removing.id)} />
      )}
      <Toast message={toast} />
    </div>
  );
}
