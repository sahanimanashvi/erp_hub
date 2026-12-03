"use client";

import { useCallback, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Check, CheckCheck } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { BatchSemesterPicker } from "@principal/components/college/BatchSemesterPicker";
import { btnPrimary, errText, Failed, Heading, Loading, Panel } from "@principal/lib/ledger-ui";

/** Course registration: a batch's semester courses, registered for everyone at once, and each student's electives. */
export default function CollegeRegistrationPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [batchId, setBatchId] = useState("");
  const [sem, setSem] = useState<number | null>(null);
  const pick = useCallback((b: string, s: number | null) => { setBatchId(b); setSem(s); }, []);
  const q = useQuery({ queryKey: ["college", "registrations", batchId, sem], queryFn: () => api.collegeRegistrations(batchId, sem ?? undefined), enabled: !!batchId && !!sem });
  const refresh = (m: string) => { notify(m); qc.invalidateQueries({ queryKey: ["college"] }); };
  const reg = useMutation({ mutationFn: () => api.registerCollegeSemester(batchId, sem ?? undefined),
    onSuccess: (r) => refresh(r.registrations ? `${r.registrations} registrations for ${r.students} students` : "Everyone was already registered"),
    onError: (e) => notify(errText(e, "Could not register")) });
  const choose = useMutation({ mutationFn: ({ s, c }: { s: string; c: string }) => api.chooseCollegeElective(s, c), onSuccess: () => refresh("Elective chosen"), onError: (e) => notify(errText(e, "Could not choose")) });
  const drop = useMutation({ mutationFn: (id: string) => api.dropCollegeRegistration(id), onSuccess: () => refresh("Dropped"), onError: (e) => notify(errText(e, "Could not drop")) });
  const d = q.data;
  const core = (d?.courses ?? []).filter((c) => c.kind !== "elective" && c.active);
  const groups = [...new Set((d?.courses ?? []).filter((c) => c.kind === "elective" && c.active).map((c) => c.elective_group ?? ""))];

  return (
    <div className="w-full space-y-5">
      <Heading title="Course Registration"
        action={<button type="button" disabled={!batchId || reg.isPending} onClick={() => reg.mutate()} className={btnPrimary}><CheckCheck className="h-4 w-4" /> Register core courses</button>} />
      <Panel><BatchSemesterPicker batchId={batchId} semester={sem} onChange={pick} /></Panel>
      {!batchId ? null : q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <Panel title={`${d.batch} · semester ${d.semester_no} · ${d.students.length} students`}>
          {d.courses.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">This semester has no courses yet; add them in Courses.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[800px] text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                    <th className="rounded-l-xl px-3 py-3">Student</th>
                    {core.map((c) => <th key={c.id} className="px-2 py-3 text-center font-mono">{c.code}</th>)}
                    {groups.map((g) => <th key={g} className="px-2 py-3">{g}</th>)}
                    <th className="rounded-r-xl px-2 py-3" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {d.students.map((s) => (
                    <tr key={s.student_id}>
                      <td className="px-3 py-2"><span className="font-medium text-ink-900">{s.name}</span><span className="block text-xs text-slate-400">{s.university_reg_no ?? s.admission_no}{s.branch ? ` · ${s.branch}` : ""}</span></td>
                      {core.map((c) => {
                        const r = s.registrations[c.id];
                        return <td key={c.id} className="px-2 py-2 text-center">{r?.status === "registered" ? <span className="inline-flex items-center gap-0.5 text-emerald-600" title={r.kind === "backlog" ? `Attempt ${r.attempt}` : "Registered"}><Check className="h-4 w-4" />{r.attempt > 1 ? r.attempt : ""}</span> : <span className="text-slate-300">—</span>}</td>;
                      })}
                      {groups.map((g) => {
                        const options = d.courses.filter((c) => c.kind === "elective" && c.elective_group === g && c.active);
                        const chosen = options.find((c) => s.registrations[c.id]?.status === "registered");
                        const r = chosen ? s.registrations[chosen.id]! : null;
                        return (
                          <td key={g} className="px-2 py-2">
                            {chosen ? (
                              <span className="inline-flex items-center gap-2 text-xs">
                                <b className="font-mono">{chosen.code}</b> {chosen.title}
                                {r && !r.has_marks && <button type="button" onClick={() => drop.mutate(r.id)} className="text-slate-400 hover:text-rose-600">change</button>}
                              </span>
                            ) : (
                              <select value="" onChange={(e) => e.target.value && choose.mutate({ s: s.student_id, c: e.target.value })} className="h-8 rounded-lg border border-slate-200 px-2 text-xs" aria-label={`${s.name} ${g}`}>
                                <option value="">Choose…</option>
                                {options.map((c) => <option key={c.id} value={c.id}>{c.code} {c.title}</option>)}
                              </select>
                            )}
                          </td>
                        );
                      })}
                      <td />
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
