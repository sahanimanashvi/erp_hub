"use client";

import { useCallback, useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type AttendanceRule } from "@skolar/api";
import { FileSpreadsheet, Save, ShieldCheck } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { AttendanceBadge, STANDING } from "@principal/components/college/AttendanceBadge";
import { BatchSemesterPicker } from "@principal/components/college/BatchSemesterPicker";
import { CollegeModal } from "@principal/components/college/CollegeModal";
import { btnGhost, btnPrimary, downloadCsv, errText, Failed, Field, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

/**
 * The minimum-attendance rule and who it keeps from the exam. A shortage between the condonable floor and the
 * minimum can be condoned for a reason; below the floor the student is detained in that course.
 */
export default function CollegeEligibilityPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [batchId, setBatchId] = useState("");
  const [sem, setSem] = useState<number | null>(null);
  const pick = useCallback((b: string, s: number | null) => { setBatchId(b); setSem(s); }, []);
  const rule = useQuery({ queryKey: ["college", "attendance-rule"], queryFn: api.collegeAttendanceRule });
  const [form, setForm] = useState<AttendanceRule | null>(null);
  useEffect(() => { if (rule.data) setForm(rule.data); }, [rule.data]);
  const q = useQuery({ queryKey: ["college", "eligibility", batchId, sem], queryFn: () => api.collegeBatchAttendance(batchId, sem!), enabled: !!batchId && !!sem });
  const refresh = () => qc.invalidateQueries({ queryKey: ["college"] });
  const saveRule = useMutation({ mutationFn: () => api.saveCollegeAttendanceRule(form!), onSuccess: () => { refresh(); notify("Attendance rule saved"); },
    onError: (e) => notify(errText(e, "Could not save the rule")) });
  const [condoning, setCondoning] = useState<{ rid: string; who: string } | null>(null);
  const revoke = useMutation({ mutationFn: (rid: string) => api.revokeCollegeCondonation(rid), onSuccess: () => { refresh(); notify("Condonation withdrawn"); },
    onError: (e) => notify(errText(e, "Could not withdraw it")) });
  const d = q.data;
  const code = new Map((d?.courses ?? []).map((c) => [c.id, c.code] as const));
  const issues = (d?.students ?? []).flatMap((s) => Object.entries(s.courses).filter(([, a]) => ["condonable", "detained", "condoned"].includes(a.status))
    .map(([cid, a]) => ({ s, cid, a })));
  const ruleChanged = !!form && !!rule.data && (form.minimum !== rule.data.minimum || form.condonable_from !== rule.data.condonable_from || form.enforce !== rule.data.enforce);

  return (
    <div className="w-full space-y-5">
      <Heading title="Attendance & Eligibility" />
      <Panel title="The rule" action={<button type="button" disabled={!ruleChanged || saveRule.isPending} onClick={() => saveRule.mutate()} className={btnPrimary}><Save className="h-4 w-4" /> Save rule</button>}>
        {!form ? <Loading /> : (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Minimum attendance %" hint="UGC norm: 75"><input type="number" min={0} max={100} value={form.minimum} onChange={(e) => setForm({ ...form, minimum: Number(e.target.value) })} className={inp} /></Field>
            <Field label="Can be condoned from %" hint="Below this, the student is detained"><input type="number" min={0} max={100} value={form.condonable_from} onChange={(e) => setForm({ ...form, condonable_from: Number(e.target.value) })} className={inp} /></Field>
            <label className="flex items-center gap-2 self-end pb-3 text-sm text-ink-800"><input type="checkbox" checked={form.enforce} onChange={(e) => setForm({ ...form, enforce: e.target.checked })} /> A shortage keeps the student from the exam</label>
          </div>
        )}
      </Panel>
      <Panel><BatchSemesterPicker batchId={batchId} semester={sem} onChange={pick} /></Panel>
      {!batchId ? null : q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              ["Students", String(d.students.length)],
              ["Classes held", `${d.courses.reduce((n, c) => n + c.classes, 0)} in ${d.courses.length} course${d.courses.length === 1 ? "" : "s"}`],
              ["Kept from the exam", String(d.rule.enforce ? d.short : 0)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"><p className="text-xs font-medium text-slate-500">{k}</p><p className="mt-1 text-xl font-bold text-ink-900">{v}</p></div>
            ))}
          </div>
          {issues.length > 0 && (
            <Panel title="Shortages">
              <ul className="divide-y divide-slate-100 text-sm">
                {issues.map(({ s, cid, a }) => (
                  <li key={a.registration_id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                    <span><b className="text-ink-900">{s.name}</b> · <span className="font-mono">{code.get(cid)}</span> · {a.attended} of {a.held} hours <AttendanceBadge a={a} />
                      {a.condoned_reason && <span className="block text-xs text-slate-500">Condoned: {a.condoned_reason}</span>}
                    </span>
                    {a.status === "condonable" && <button type="button" onClick={() => setCondoning({ rid: a.registration_id, who: `${s.name}, ${code.get(cid)} at ${a.percent}%` })} className={btnGhost}><ShieldCheck className="h-4 w-4" /> Condone</button>}
                    {a.status === "condoned" && <button type="button" disabled={revoke.isPending} onClick={() => revoke.mutate(a.registration_id)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100">Withdraw</button>}
                    {a.status === "detained" && <span className="text-xs text-rose-600">Below {d.rule.condonable_from}%: cannot be condoned</span>}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          <Panel title={`${d.batch} · semester ${d.semester_no}`}
            action={d.students.length ? (
              <button type="button" className={btnGhost} onClick={() => downloadCsv(`attendance-${d.batch}-sem${d.semester_no}`, ["Student", "Reg no", ...d.courses.map((c) => c.code)],
                d.students.map((s) => [s.name, s.university_reg_no ?? s.admission_no, ...d.courses.map((c) => { const a = s.courses[c.id]; return a ? `${a.percent ?? ""}${a.percent !== null ? "% " : ""}${STANDING[a.status].label}` : ""; })]))}>
                <FileSpreadsheet className="h-4 w-4" /> Excel
              </button>
            ) : undefined}>
            {d.students.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nobody is registered for this semester.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">Student</th>
                      {d.courses.map((c, i) => <th key={c.id} className={`px-2 py-3 text-center ${i === d.courses.length - 1 ? "rounded-r-xl" : ""}`}><span className="font-mono">{c.code}</span><span className="block font-normal text-slate-400">{c.hours} h</span></th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {d.students.map((s) => (
                      <tr key={s.student_id}>
                        <td className="px-3 py-2"><span className="font-medium text-ink-900">{s.name}</span><span className="block text-xs text-slate-400">{s.university_reg_no ?? s.admission_no}</span></td>
                        {d.courses.map((c) => <td key={c.id} className="px-2 py-2 text-center"><AttendanceBadge a={s.courses[c.id]} compact /></td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}
      {condoning && <CondoneModal {...condoning} onClose={() => setCondoning(null)} onDone={(m) => { setCondoning(null); refresh(); notify(m); }} />}
      <Toast message={toast} />
    </div>
  );
}

function CondoneModal({ rid, who, onClose, onDone }: { rid: string; who: string; onClose: () => void; onDone: (m: string) => void }) {
  const [reason, setReason] = useState("");
  const [err, setErr] = useState("");
  const m = useMutation({ mutationFn: () => api.condoneCollegeShortage(rid, reason.trim()), onSuccess: () => onDone("Shortage condoned: the student may sit the exam"),
    onError: (e) => setErr(errText(e, "Could not condone")) });
  return (
    <CollegeModal compact title="Condone the shortage" sub={who} onClose={onClose}>
      <div className="mt-4 space-y-3">
        <Field label="Reason" hint="Kept with the record and in the audit log"><textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={3} placeholder="Medical leave, certificate seen" className={`${inp} h-auto py-2`} /></Field>
        {err && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="button" disabled={reason.trim().length < 3 || m.isPending} onClick={() => m.mutate()} className={btnPrimary}>Condone</button>
        </div>
      </div>
    </CollegeModal>
  );
}
