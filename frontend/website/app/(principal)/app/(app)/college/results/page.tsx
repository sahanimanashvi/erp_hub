"use client";

import { useCallback, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Calculator, FileSpreadsheet, Send } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { BatchSemesterPicker } from "@principal/components/college/BatchSemesterPicker";
import { btnGhost, btnPrimary, downloadCsv, errText, Failed, Heading, Loading, Panel } from "@principal/lib/ledger-ui";

/**
 * Results: work out a batch's semester from the marks (grades on the 10-point scale, SGPA, CGPA, backlogs), check them,
 * and publish them to students and parents. Processing again after a correction takes them back until republished.
 */
export default function CollegeResultsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [batchId, setBatchId] = useState("");
  const [sem, setSem] = useState<number | null>(null);
  const pick = useCallback((b: string, s: number | null) => { setBatchId(b); setSem(s); }, []);
  const q = useQuery({ queryKey: ["college", "results", batchId, sem], queryFn: () => api.collegeBatchResults(batchId, sem!), enabled: !!batchId && !!sem });
  const [missing, setMissing] = useState<Array<{ course: string; student_id: string; missing: string[] }>>([]);
  const refresh = () => qc.invalidateQueries({ queryKey: ["college", "results"] });
  const process = useMutation({ mutationFn: () => api.processCollegeResults(batchId, sem!), onSuccess: (r) => {
    setMissing(r.missing_marks); refresh();
    notify(`${r.processed} results worked out${r.failed ? `, ${r.failed} not passed` : ""}${r.missing_marks.length ? `; ${r.missing_marks.length} still missing marks` : ""}`);
  }, onError: (e) => notify(errText(e, "Could not process")) });
  const [confirmPublish, setConfirmPublish] = useState(false);
  const publish = useMutation({ mutationFn: () => api.publishCollegeResults(batchId, sem!),
    onSuccess: (r) => { setConfirmPublish(false); refresh(); notify(`${r.published} results published to students and parents`); },
    onError: (e) => { setConfirmPublish(false); notify(errText(e, "Could not publish")); } });
  const d = q.data;
  const codes = [...new Set((d?.students ?? []).flatMap((s) => s.courses.map((c) => c.code)))];
  const names = new Map((d?.students ?? []).map((s) => [s.student_id, s.name] as const));
  const unpublished = d ? d.processed - d.published : 0;

  return (
    <div className="w-full space-y-5">
      <Heading title="Results"
        action={
          <div className="flex gap-2">
            <button type="button" disabled={!batchId || process.isPending} onClick={() => process.mutate()} className={btnGhost}><Calculator className="h-4 w-4" /> Process</button>
            <button type="button" disabled={!unpublished || publish.isPending} onClick={() => setConfirmPublish(true)} className={btnPrimary}><Send className="h-4 w-4" /> Publish {unpublished || ""}</button>
          </div>
        } />
      <Panel><BatchSemesterPicker batchId={batchId} semester={sem} onChange={pick} allowGraduated /></Panel>
      {missing.length > 0 && (
        <Panel title={`Still missing marks${missing.length > 30 ? ` (first 30 of ${missing.length})` : ""}`}
          action={<button type="button" className={btnGhost} onClick={() => downloadCsv("missing-marks", ["Student", "Course", "Missing"], missing.map((m) => [names.get(m.student_id) ?? m.student_id, m.course, m.missing.join("; ")]))}><FileSpreadsheet className="h-4 w-4" /> Excel</button>}>
          <ul className="space-y-1 text-sm">
            {missing.slice(0, 30).map((m, i) => <li key={i}><b>{names.get(m.student_id) ?? "A student"}</b> · {m.course}: {m.missing.join(", ")}</li>)}
          </ul>
        </Panel>
      )}
      {!batchId ? null : q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              ["Students", String(d.students.length)],
              ["Average SGPA", d.average_sgpa?.toFixed(2) ?? "—"],
              ["All courses passed", `${d.all_clear} of ${d.students.length}`],
              ["Published", `${d.published} of ${d.processed} results`],
            ].map(([k, v]) => (
              <div key={k} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"><p className="text-xs font-medium text-slate-500">{k}</p><p className="mt-1 text-xl font-bold text-ink-900">{v}</p></div>
            ))}
          </div>
          <Panel title={`${d.batch} · semester ${d.semester_no}`}
            action={d.students.length ? (
              <button type="button" className={btnGhost} onClick={() => downloadCsv(`results-${d.batch}-sem${d.semester_no}`, ["Student", "Reg no", ...codes, "SGPA", "CGPA", "Credits earned", "Backlogs"],
                d.students.map((s) => [s.name, s.university_reg_no ?? s.admission_no, ...codes.map((c) => s.courses.filter((x) => x.code === c).at(-1)?.result?.grade ?? ""), s.sgpa, s.cgpa, s.credits_earned, s.backlogs.map((b) => b.code).join(" ")]))}>
                <FileSpreadsheet className="h-4 w-4" /> Excel
              </button>
            ) : undefined}>
            {d.students.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nobody is registered for this semester.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[820px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">Student</th>
                      {codes.map((c) => <th key={c} className="px-2 py-3 text-center font-mono">{c}</th>)}
                      <th className="px-2 py-3 text-right">SGPA</th><th className="px-2 py-3 text-right">CGPA</th><th className="px-2 py-3 text-right">Credits</th><th className="rounded-r-xl px-3 py-3">Backlogs</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.students.map((s) => (
                      <tr key={s.student_id}>
                        <td className="px-3 py-2"><Link href={`/college/students/${s.student_id}`} className="font-medium text-ink-900 hover:text-brand-700 hover:underline">{s.name}</Link><span className="block text-xs text-slate-400">{s.university_reg_no ?? s.admission_no}</span></td>
                        {codes.map((c) => {
                          const r = s.courses.filter((x) => x.code === c).at(-1)?.result;
                          return <td key={c} className={`px-2 py-2 text-center font-semibold ${!r ? "text-slate-300" : r.passed ? "text-ink-900" : "text-rose-600"}`} title={r?.reason ?? (r ? `${r.total} (${r.percent}%)` : "No result yet")}>{r?.grade ?? "—"}</td>;
                        })}
                        <td className="px-2 py-2 text-right font-semibold tabular-nums">{s.sgpa?.toFixed(2) ?? "—"}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{s.cgpa?.toFixed(2) ?? "—"}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{s.credits_earned}/{s.credits_registered}</td>
                        <td className="px-3 py-2 text-xs text-rose-600">{s.backlogs.map((b) => b.code).join(", ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}
      {confirmPublish && d && (
        <ConfirmModal title="Publish results?" confirmLabel={`Publish ${unpublished}`} busy={publish.isPending}
          message={`${unpublished} result${unpublished === 1 ? "" : "s"} of ${d.batch}, semester ${d.semester_no}, go out now. Every student concerned and their parents are notified, and the marks behind them are locked.`}
          onClose={() => setConfirmPublish(false)} onConfirm={() => publish.mutate()} />
      )}
      <Toast message={toast} />
    </div>
  );
}
