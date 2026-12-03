"use client";

import { useEffect, useState } from "react";
import Link from "@principal/link";
import { useParams } from "@principal/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ArrowLeft, Printer } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { btnGhost, errText, Failed, Loading } from "@principal/lib/ledger-ui";

/**
 * A student's grade card: every semester's courses with grades and credits, SGPA, CGPA and backlogs.
 *
 * The office sees processed results before they are released, marked Provisional. Print is the transcript the
 * student holds — published results only, with SGPA and CGPA worked out from those — so a printed card never
 * carries a grade the student has not been given.
 */
export default function CollegeGradeCardPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [publishedOnly, setPublishedOnly] = useState(false);
  const [printing, setPrinting] = useState(false);
  const q = useQuery({ queryKey: ["college", "record", id, publishedOnly], queryFn: () => api.collegeStudentRecord(id, publishedOnly), enabled: !!id });
  const [nextAttempt, setNextAttempt] = useState<{ id: string; code: string } | null>(null);
  const backlog = useMutation({ mutationFn: (courseId: string) => api.registerCollegeBacklog(id, courseId),
    onSuccess: (r) => { setNextAttempt(null); notify(`Registered for attempt ${r.attempt}`); qc.invalidateQueries({ queryKey: ["college"] }); },
    onError: (e) => { setNextAttempt(null); notify(errText(e, "Could not register")); } });
  const d = q.data;
  const provisional = (d?.semesters ?? []).some((s) => s.courses.some((c) => c.result && !c.result.published));
  // Print waits for the published-only record to be on screen.
  useEffect(() => {
    if (printing && publishedOnly && q.isSuccess && !q.isFetching) {
      setPrinting(false);
      setTimeout(() => window.print(), 100);
    }
  }, [printing, publishedOnly, q.isSuccess, q.isFetching]);
  return (
    <div className="w-full space-y-4">
      <div className="flex items-center justify-between print:hidden">
        <Link href="/college/results" className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-ink-800"><ArrowLeft className="h-4 w-4" /> Results</Link>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600">
            <input type="checkbox" checked={publishedOnly} onChange={(e) => setPublishedOnly(e.target.checked)} /> Published results only
          </label>
          <button type="button" onClick={() => { setPublishedOnly(true); setPrinting(true); }} className={btnGhost}><Printer className="h-4 w-4" /> Print transcript</button>
        </div>
      </div>
      {!publishedOnly && provisional && (
        <p className="rounded-xl bg-amber-50 px-4 py-2.5 text-sm text-amber-800 print:hidden">
          Rows marked Provisional are processed but not published: the student hasn&apos;t been given them, and SGPA/CGPA here include them. The printed transcript leaves them out.
        </p>
      )}
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Grade card</p>
            <h1 className="text-2xl font-bold text-ink-900">{d.student.name}</h1>
            <p className="text-sm text-slate-500">{[d.student.programme, d.student.branch, d.student.batch, d.student.university_reg_no ? `Reg. ${d.student.university_reg_no}` : d.student.admission_no].filter(Boolean).join(" · ")}</p>
            <div className="mt-3 flex flex-wrap gap-6 text-sm">
              <span>CGPA <b className="text-lg text-ink-900">{d.cgpa?.toFixed(2) ?? "—"}</b></span>
              <span>Credits earned <b className="text-lg text-ink-900">{d.credits_earned}</b></span>
              <span>Backlogs <b className={`text-lg ${d.backlogs.length ? "text-rose-600" : "text-ink-900"}`}>{d.backlogs.length}</b></span>
            </div>
          </div>
          {d.backlogs.length > 0 && (
            <div className="rounded-2xl border border-rose-100 bg-rose-50/50 p-4 text-sm print:hidden">
              <p className="font-semibold text-rose-700">Courses still to clear</p>
              <ul className="mt-2 space-y-1">
                {d.backlogs.map((b) => (
                  <li key={b.course_id} className="flex items-center justify-between gap-3">
                    <span><b className="font-mono">{b.code}</b> {b.title} · semester {b.semester_no} · {b.attempts} attempt{b.attempts > 1 ? "s" : ""}</span>
                    <button type="button" disabled={backlog.isPending} onClick={() => setNextAttempt({ id: b.course_id, code: b.code })} className="rounded-lg bg-white px-2.5 py-1 text-xs font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50">Register next attempt</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {d.semesters.length === 0 ? <p className="rounded-2xl border border-slate-100 bg-white p-8 text-center text-sm text-slate-500">No courses yet.</p> : d.semesters.map((s) => (
            <div key={s.semester_no} className="break-inside-avoid rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
              <div className="mb-2 flex items-baseline justify-between">
                <h2 className="text-base font-bold text-ink-900">Semester {s.semester_no}</h2>
                <p className="text-sm">SGPA <b>{s.sgpa?.toFixed(2) ?? "—"}</b> · credits {s.credits_earned}/{s.credits_registered}</p>
              </div>
              <div className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm">
                <thead><tr className="text-left text-xs text-slate-400"><th className="py-1">Course</th><th className="py-1 text-right">Credits</th><th className="py-1 text-right">Internal</th><th className="py-1 text-right">External</th><th className="py-1 text-right">Total</th><th className="py-1 text-center">Grade</th><th className="py-1 text-right">Points</th></tr></thead>
                <tbody className="divide-y divide-slate-50">
                  {s.courses.map((c) => (
                    <tr key={c.registration_id}>
                      <td className="py-1.5"><b className="font-mono text-xs">{c.code}</b> {c.title}{c.attempt > 1 ? <span className="text-xs text-slate-400"> (attempt {c.attempt})</span> : ""}{c.result && !c.result.published && <span className="ml-1.5 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-700">Provisional</span>}</td>
                      <td className="py-1.5 text-right tabular-nums">{c.credits}</td>
                      <td className="py-1.5 text-right tabular-nums">{c.result?.internal ?? "—"}</td>
                      <td className="py-1.5 text-right tabular-nums">{c.result?.external ?? "—"}</td>
                      <td className="py-1.5 text-right tabular-nums">{c.result?.total ?? "—"}</td>
                      <td className={`py-1.5 text-center font-semibold ${c.result && !c.result.passed ? "text-rose-600" : "text-ink-900"}`} title={c.result?.reason ?? undefined}>{c.result?.grade ?? "—"}</td>
                      <td className="py-1.5 text-right tabular-nums">{c.result?.grade_point ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            </div>
          ))}
        </>
      )}
      {nextAttempt && (
        <ConfirmModal title="Register next attempt" confirmLabel="Register" busy={backlog.isPending}
          message={`${d?.student.name ?? "The student"} is registered for another attempt at ${nextAttempt.code}. The marks for it are entered in Marks Entry under the original batch.`}
          onClose={() => setNextAttempt(null)} onConfirm={() => backlog.mutate(nextAttempt.id)} />
      )}
      <Toast message={toast} />
    </div>
  );
}
