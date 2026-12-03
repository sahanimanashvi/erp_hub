"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Lock, Save } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { BatchSemesterPicker } from "@principal/components/college/BatchSemesterPicker";
import { btnPrimary, errText, Failed, Field, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

/** Marks entry: one course, its registered students, a mark for each assessment component. Type AB for absent. */
export default function CollegeMarksPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [batchId, setBatchId] = useState("");
  const [sem, setSem] = useState<number | null>(null);
  const [programmeId, setProgrammeId] = useState("");
  const pick = useCallback((b: string, s: number | null, batch?: { programme_id: string }) => { setBatchId(b); setSem(s); if (batch) setProgrammeId(batch.programme_id); setCourseId(""); }, []);
  const courses = useQuery({ queryKey: ["college", "courses", programmeId, sem], queryFn: () => api.collegeCourses(programmeId, sem ?? undefined), enabled: !!programmeId && !!sem });
  const [courseId, setCourseId] = useState("");
  useEffect(() => { if (!courseId && courses.data?.length) setCourseId(courses.data[0]!.id); }, [courseId, courses.data]);
  const q = useQuery({ queryKey: ["college", "marks", courseId, batchId], queryFn: () => api.collegeMarkSheet(courseId, batchId), enabled: !!courseId && !!batchId });
  const [cells, setCells] = useState<Record<string, string>>({});
  const key = (r: string, c: string) => `${r}:${c}`;
  const initial = useMemo(() => {
    const m: Record<string, string> = {};
    for (const s of q.data?.students ?? []) for (const [cid, v] of Object.entries(s.marks)) m[key(s.registration_id, cid)] = v.absent ? "AB" : v.marks === null ? "" : String(v.marks);
    return m;
  }, [q.data]);
  useEffect(() => setCells(initial), [initial]);
  const changed = Object.keys({ ...cells, ...initial }).filter((k) => (cells[k] ?? "") !== (initial[k] ?? ""));
  const comps = q.data?.course.components ?? [];
  const bad = changed.find((k) => {
    const v = (cells[k] ?? "").trim().toUpperCase();
    if (!v || v === "AB") return false;
    const c = comps.find((x) => x.id === k.split(":")[1]);
    return Number.isNaN(Number(v)) || Number(v) < 0 || (c ? Number(v) > c.max_marks : false);
  });
  const save = useMutation({
    mutationFn: () => api.saveCollegeMarks(courseId, changed.map((k) => {
      const [registration_id, component_id] = k.split(":") as [string, string];
      const v = (cells[k] ?? "").trim().toUpperCase();
      return { registration_id, component_id, marks: v && v !== "AB" ? Number(v) : null, absent: v === "AB" };
    })),
    onSuccess: (r) => { notify(`Saved ${r.saved} marks${r.cleared ? `, cleared ${r.cleared}` : ""}`); qc.invalidateQueries({ queryKey: ["college", "marks"] }); },
    onError: (e) => notify(errText(e, "Could not save the marks")),
  });
  const d = q.data;
  return (
    <div className="w-full space-y-5">
      <Heading title="Marks Entry"
        action={<button type="button" disabled={!changed.length || !!bad || save.isPending} onClick={() => save.mutate()} className={btnPrimary}><Save className="h-4 w-4" /> Save {changed.length || ""}</button>} />
      <Panel>
        <div className="grid gap-3 lg:grid-cols-[2fr_1fr]">
          <BatchSemesterPicker batchId={batchId} semester={sem} onChange={pick} allowGraduated />
          <Field label="Course">
            <select value={courseId} onChange={(e) => setCourseId(e.target.value)} className={inp}>
              {!(courses.data ?? []).length && <option value="">No courses this semester</option>}
              {(courses.data ?? []).map((c) => <option key={c.id} value={c.id}>{c.code} {c.title}</option>)}
            </select>
          </Field>
        </div>
      </Panel>
      {!courseId ? null : q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <Panel title={`${d.course.code} ${d.course.title} · ${d.students.length} students`}>
          {d.students.some((s) => s.result_published_at) && (
            <p className="mb-3 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" />
              Results are published for the greyed-out students, so their marks are locked. To correct one, process the semester again in Results (that takes the results off release), fix the mark here, then process and publish.
            </p>
          )}
          {bad && <p className="mb-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">A mark is not a number or is above its component&apos;s maximum.</p>}
          {d.students.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nobody in this batch is registered for this course. Register them in Course Registration.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                    <th className="rounded-l-xl px-3 py-3">Student</th>
                    {comps.map((c, i) => <th key={c.id} className={`px-2 py-3 text-center ${i === comps.length - 1 ? "rounded-r-xl" : ""}`}>{c.name}<span className="block font-normal text-slate-400">{c.part} · out of {c.max_marks}</span></th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {d.students.map((s) => (
                    <tr key={s.registration_id}>
                      <td className="px-3 py-1.5"><span className="font-medium text-ink-900">{s.name}</span><span className="block text-xs text-slate-400">{s.university_reg_no ?? s.admission_no}{s.attempt > 1 ? ` · attempt ${s.attempt}` : ""}</span>
                        {s.attendance?.blocked && <span className="mt-0.5 inline-block rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700" title="Kept from the exam by the attendance rule; the result will be DT">Detained · {s.attendance.percent}% attendance</span>}</td>
                      {comps.map((c) => {
                        const k = key(s.registration_id, c.id);
                        return (
                          <td key={c.id} className="px-2 py-1.5 text-center">
                            <input value={cells[k] ?? ""} disabled={!!s.result_published_at} onChange={(e) => setCells({ ...cells, [k]: e.target.value })} aria-label={`${s.name} ${c.name}`} inputMode="decimal"
                              className={`h-9 w-20 rounded-lg border px-2 text-center tabular-nums disabled:bg-slate-50 disabled:text-slate-400 ${(cells[k] ?? "") !== (initial[k] ?? "") ? "border-amber-300 bg-amber-50" : "border-slate-200"}`} />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
      <Toast message={toast} />
    </div>
  );
}
