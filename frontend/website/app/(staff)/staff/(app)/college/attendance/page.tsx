"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type ClassMark, type CourseAttendance } from "@skolar/api";
import { CheckCheck, Save, Trash2 } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@staff/components/actions";
import { CoursePicker, fieldInput, useMyCourse } from "@staff/components/college/CoursePicker";
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from "@staff/components/ui";

const MARKS: Array<{ key: ClassMark; label: string; title: string; on: string }> = [
  { key: "present", label: "P", title: "Present", on: "bg-emerald-500 text-white ring-emerald-500" },
  { key: "absent", label: "A", title: "Absent", on: "bg-rose-500 text-white ring-rose-500" },
  { key: "duty", label: "D", title: "Duty leave (counts as present)", on: "bg-sky-500 text-white ring-sky-500" },
];
const STANDING: Record<string, string> = {
  ok: "bg-emerald-50 text-emerald-700", condoned: "bg-sky-50 text-sky-700", condonable: "bg-amber-50 text-amber-700",
  detained: "bg-rose-50 text-rose-700", none: "bg-slate-100 text-slate-500", exempt: "bg-slate-100 text-slate-500",
};
const errText = (e: unknown, f: string) => (e instanceof ApiClientError ? e.error.message : f);
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const fmt = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

function Standing({ a }: { a: CourseAttendance | null }) {
  if (!a || a.percent === null) return <span className="text-xs text-slate-400">No classes yet</span>;
  return <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STANDING[a.status] ?? STANDING.none}`} title={`${a.attended} of ${a.held} hours`}>{a.percent}%</span>;
}

/** A college teacher's class attendance: one of their courses, a day, and who was there. */
export default function CollegeClassAttendancePage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const { courses, isLoading, isError, course, pick } = useMyCourse();
  const [day, setDay] = useState(todayIso());
  const [slot, setSlot] = useState(1);
  const [hours, setHours] = useState(1);
  const [topic, setTopic] = useState("");
  const cid = course?.course_id ?? "", bid = course?.batch_id ?? "";
  const classes = useQuery({ queryKey: ["college", "classes", cid, bid], queryFn: () => api.collegeClasses(cid, bid), enabled: !!course });
  const existing = (classes.data ?? []).find((c) => c.held_on === day && c.slot === slot);
  const reg = useQuery({ queryKey: ["college", "register", cid, bid, existing?.id ?? "new"], queryFn: () => api.collegeClassRegister(cid, bid, existing?.id), enabled: !!course && !classes.isLoading });
  const [marks, setMarks] = useState<Record<string, ClassMark>>({});
  useEffect(() => {
    const d = reg.data;
    if (!d) return;
    setMarks(Object.fromEntries(d.students.map((s) => [s.registration_id, s.status ?? "present"])));
    if (d.class) { setHours(d.class.hours); setTopic(d.class.topic ?? ""); } else setTopic("");
  }, [reg.data]);
  const counts = useMemo(() => Object.values(marks).reduce<Record<string, number>>((m, v) => ({ ...m, [v]: (m[v] ?? 0) + 1 }), {}), [marks]);
  const refresh = () => qc.invalidateQueries({ queryKey: ["college"] });
  const save = useMutation({
    mutationFn: () => api.saveCollegeClass(cid, { batch_id: bid, held_on: day, slot, hours, topic: topic.trim() || null,
      marks: Object.entries(marks).map(([registration_id, status]) => ({ registration_id, status })) }),
    onSuccess: (r) => { refresh(); notify(`${existing ? "Updated" : "Saved"}: ${r.present + r.duty} present, ${r.absent} absent`); },
    onError: (e) => notify(errText(e, "Could not save the class")),
  });
  const [removing, setRemoving] = useState<{ id: string; label: string } | null>(null);
  const remove = useMutation({ mutationFn: (id: string) => api.deleteCollegeClass(id), onSuccess: () => { setRemoving(null); refresh(); notify("Class removed"); },
    onError: (e) => { setRemoving(null); notify(errText(e, "Could not remove the class")); } });
  const d = reg.data;

  if (isLoading) return <Spinner />;
  if (isError) return <ErrorState message="Your courses could not be loaded." />;
  if (!courses.length) return (<div className="space-y-6"><PageHeader title="Class Attendance" /><EmptyState title="No courses assigned to you yet" hint="The principal assigns teachers to each course." /></div>);

  return (
    <div className="space-y-6">
      <PageHeader title="Class Attendance" subtitle="Record each class you take and who was there. Duty leave counts as present."
        action={<Button onClick={() => save.mutate()} disabled={!d?.students.length || save.isPending || !day}><Save className="h-4 w-4" /> {existing ? "Update class" : "Save class"}</Button>} />
      <Card>
        <div className="grid gap-3 lg:grid-cols-[2fr_1fr_0.6fr_0.6fr]">
          <CoursePicker courses={courses} course={course} pick={pick} />
          <label className="block"><span className="mb-1.5 block text-sm font-medium text-ink-700">Date</span><input type="date" value={day} max={todayIso()} onChange={(e) => setDay(e.target.value)} className={fieldInput} /></label>
          <label className="block"><span className="mb-1.5 block text-sm font-medium text-ink-700">Class of the day</span><select value={slot} onChange={(e) => setSlot(Number(e.target.value))} className={fieldInput}>{[1, 2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
          <label className="block"><span className="mb-1.5 block text-sm font-medium text-ink-700">Hours</span><select value={hours} onChange={(e) => setHours(Number(e.target.value))} className={fieldInput}>{[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        </div>
        <label className="mt-3 block"><span className="mb-1.5 block text-sm font-medium text-ink-700">Topic</span><input value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={200} placeholder="Unit 2: depreciation" className={fieldInput} /></label>
      </Card>
      {reg.isLoading || classes.isLoading ? <Spinner /> : reg.isError ? <ErrorState message={errText(reg.error, "The register could not be loaded.")} /> : d && (
        <Card>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-bold text-ink-900">{d.course.code} · {existing ? `class of ${fmt(day)} already recorded` : `new class on ${fmt(day)}`}</h2>
            {d.students.length > 0 && (
              <div className="flex items-center gap-3 text-sm text-slate-500">
                {counts.present ?? 0} present · {counts.absent ?? 0} absent · {counts.duty ?? 0} duty
                <Button variant="secondary" onClick={() => setMarks(Object.fromEntries(d.students.map((s) => [s.registration_id, "present" as ClassMark])))}><CheckCheck className="h-4 w-4" /> All present</Button>
              </div>
            )}
          </div>
          {d.students.length === 0 ? <EmptyState title="Nobody is registered for this course yet" /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] text-sm">
                <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500"><th className="rounded-l-xl px-3 py-3">Student</th><th className="px-3 py-3">This class</th><th className="rounded-r-xl px-3 py-3">So far</th></tr></thead>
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
                      <td className="px-3 py-2"><Standing a={s.attendance} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
      {(classes.data ?? []).length > 0 && (
        <Card>
          <h2 className="mb-2 text-base font-bold text-ink-900">Classes held · {(classes.data ?? []).reduce((n, c) => n + c.hours, 0)} hours</h2>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-400"><th className="py-1.5">Date</th><th className="py-1.5">Hours</th><th className="py-1.5">Topic</th><th className="py-1.5 text-right">Present</th><th className="py-1.5 text-right">Absent</th><th /></tr></thead>
            <tbody className="divide-y divide-slate-50">
              {(classes.data ?? []).map((c) => (
                <tr key={c.id} className={c.id === existing?.id ? "bg-brand-50/40" : ""}>
                  <td className="py-1.5">{fmt(c.held_on)}{c.slot > 1 ? <span className="text-xs text-slate-400"> · class {c.slot}</span> : null}</td>
                  <td className="py-1.5">{c.hours}</td>
                  <td className="py-1.5 text-slate-600">{c.topic ?? "—"}</td>
                  <td className="py-1.5 text-right">{c.present + c.duty}</td>
                  <td className="py-1.5 text-right">{c.absent}</td>
                  <td className="py-1.5 text-right">
                    <button type="button" onClick={() => { setDay(c.held_on); setSlot(c.slot); }} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">Open</button>
                    <button type="button" aria-label={`Remove the class of ${c.held_on}`} onClick={() => setRemoving({ id: c.id, label: fmt(c.held_on) })} className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {removing && <ConfirmModal title="Remove this class" message={`The class of ${removing.label} and its attendance will be removed.`} confirmLabel="Remove" tone="danger" onClose={() => setRemoving(null)} onConfirm={() => remove.mutate(removing.id)} />}
      <Toast message={toast} />
    </div>
  );
}
