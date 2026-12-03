"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError } from "@skolar/api";
import { Lock, Save } from "lucide-react";
import { Toast, useToast } from "@staff/components/actions";
import { CoursePicker, useMyCourse } from "@staff/components/college/CoursePicker";
import { Button, Card, EmptyState, ErrorState, PageHeader, Spinner } from "@staff/components/ui";

const errText = (e: unknown, f: string) => (e instanceof ApiClientError ? e.error.message : f);

/** A college teacher's marks entry: each component of one of their courses, for the batch they teach it to. AB = absent. */
export default function CollegeMarksEntryPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const { courses, isLoading, isError, course, pick } = useMyCourse();
  const cid = course?.course_id ?? "", bid = course?.batch_id ?? "";
  const q = useQuery({ queryKey: ["college", "marks", cid, bid], queryFn: () => api.collegeMarkSheet(cid, bid), enabled: !!course });
  const key = (r: string, c: string) => `${r}:${c}`;
  const initial = useMemo(() => {
    const m: Record<string, string> = {};
    for (const s of q.data?.students ?? []) for (const [c, v] of Object.entries(s.marks)) m[key(s.registration_id, c)] = v.absent ? "AB" : v.marks === null ? "" : String(v.marks);
    return m;
  }, [q.data]);
  const [cells, setCells] = useState<Record<string, string>>({});
  useEffect(() => setCells(initial), [initial]);
  const comps = q.data?.course.components ?? [];
  const changed = Object.keys({ ...cells, ...initial }).filter((k) => (cells[k] ?? "") !== (initial[k] ?? ""));
  const bad = changed.some((k) => {
    const v = (cells[k] ?? "").trim().toUpperCase();
    if (!v || v === "AB") return false;
    const c = comps.find((x) => x.id === k.split(":")[1]);
    return Number.isNaN(Number(v)) || Number(v) < 0 || (c ? Number(v) > c.max_marks : false);
  });
  const save = useMutation({
    mutationFn: () => api.saveCollegeMarks(cid, changed.map((k) => {
      const [registration_id, component_id] = k.split(":") as [string, string];
      const v = (cells[k] ?? "").trim().toUpperCase();
      return { registration_id, component_id, marks: v && v !== "AB" ? Number(v) : null, absent: v === "AB" };
    })),
    onSuccess: (r) => { notify(`Saved ${r.saved} marks${r.cleared ? `, cleared ${r.cleared}` : ""}`); qc.invalidateQueries({ queryKey: ["college", "marks"] }); },
    onError: (e) => notify(errText(e, "Could not save the marks")),
  });
  const d = q.data;

  if (isLoading) return <Spinner />;
  if (isError) return <ErrorState message="Your courses could not be loaded." />;
  if (!courses.length) return (<div className="space-y-6"><PageHeader title="Marks Entry" /><EmptyState title="No courses assigned to you yet" hint="The principal assigns teachers to each course." /></div>);

  return (
    <div className="space-y-6">
      <PageHeader title="Marks Entry" subtitle="Enter each assessment's marks. AB marks a student absent; a blank leaves it to be entered. The college processes and publishes results."
        action={<Button onClick={() => save.mutate()} disabled={!changed.length || bad || save.isPending}><Save className="h-4 w-4" /> Save {changed.length || ""}</Button>} />
      <Card><CoursePicker courses={courses} course={course} pick={pick} /></Card>
      {q.isLoading ? <Spinner /> : q.isError ? <ErrorState message={errText(q.error, "The mark sheet could not be loaded.")} /> : d && (
        <Card>
          <h2 className="mb-3 text-base font-bold text-ink-900">{d.course.code} {d.course.title} · {d.students.length} students</h2>
          {(d?.students ?? []).some((s) => s.result_published_at) && (
            <p className="mb-3 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" />
              Results are published for the greyed-out students, so their marks are locked. Ask the college office to reopen them for a correction.
            </p>
          )}
          {bad && <p className="mb-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">A mark is not a number or is above its maximum.</p>}
          {d.students.length === 0 ? <EmptyState title="Nobody is registered for this course yet" /> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Student</th>
                  {comps.map((c, i) => <th key={c.id} className={`px-2 py-3 text-center ${i === comps.length - 1 ? "rounded-r-xl" : ""}`}>{c.name}<span className="block font-normal text-slate-400">{c.part} · out of {c.max_marks}</span></th>)}
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {d.students.map((s) => (
                    <tr key={s.registration_id}>
                      <td className="px-3 py-1.5"><span className="font-medium text-ink-900">{s.name}</span><span className="block text-xs text-slate-400">{s.university_reg_no ?? s.admission_no}{s.attempt > 1 ? ` · attempt ${s.attempt}` : ""}</span>
                        {s.attendance?.blocked && <span className="mt-0.5 inline-block rounded-full bg-rose-50 px-2 py-0.5 text-xs font-semibold text-rose-700">Detained · {s.attendance.percent}% attendance</span>}</td>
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
        </Card>
      )}
      <Toast message={toast} />
    </div>
  );
}
