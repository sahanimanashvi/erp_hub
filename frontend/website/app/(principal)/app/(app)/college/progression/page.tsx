"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ProgressionRule, type ProgressionStatus } from "@skolar/api";
import { Save, UserX } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { btnGhost, btnPrimary, errText, Failed, Field, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

const STATUS: Record<ProgressionStatus, { label: string; tone: string }> = {
  clear: { label: "All clear", tone: "bg-emerald-50 text-emerald-700" },
  atkt: { label: "ATKT", tone: "bg-amber-50 text-amber-700" },
  over_limit: { label: "Over the limit", tone: "bg-rose-50 text-rose-700" },
  detained: { label: "Detained", tone: "bg-slate-200 text-slate-700" },
};

/**
 * ATKT: who may move into the next year carrying failed courses. Students over the college's limit are detained
 * (they leave the batch's billing and registration) until reinstated.
 */
export default function ProgressionPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const batches = useQuery({ queryKey: ["college", "batches", "", false], queryFn: () => api.collegeBatches() });
  const [batchId, setBatchId] = useState("");
  useEffect(() => { if (!batchId && batches.data?.length) setBatchId(batches.data[0]!.id); }, [batchId, batches.data]);
  const rule = useQuery({ queryKey: ["college", "progression-rule"], queryFn: api.progressionRule });
  const [form, setForm] = useState<ProgressionRule | null>(null);
  useEffect(() => { if (rule.data) setForm(rule.data); }, [rule.data]);
  const q = useQuery({ queryKey: ["college", "progression", batchId], queryFn: () => api.batchProgression(batchId), enabled: !!batchId });
  const refresh = () => qc.invalidateQueries({ queryKey: ["college"] });
  const saveRule = useMutation({ mutationFn: () => api.saveProgressionRule(form!), onSuccess: () => { refresh(); notify("ATKT rule saved"); }, onError: (e) => notify(errText(e, "Could not save")) });
  const [confirming, setConfirming] = useState(false);
  const apply = useMutation({ mutationFn: () => api.applyProgression(batchId),
    onSuccess: (r) => { setConfirming(false); refresh(); notify(`${r.detained} detained: ${r.students.join(", ")}`); },
    onError: (e) => { setConfirming(false); notify(errText(e, "Could not apply the rule")); } });
  const [reinstating, setReinstating] = useState<{ id: string; name: string } | null>(null);
  const reinstate = useMutation({ mutationFn: (sid: string) => api.reinstateCollegeStudent(sid), onSuccess: () => { setReinstating(null); refresh(); notify("Reinstated: studying with the batch again"); },
    onError: (e) => { setReinstating(null); notify(errText(e, "Could not reinstate")); } });
  const d = q.data;
  const ruleChanged = !!form && !!rule.data && (form.max_backlogs !== rule.data.max_backlogs || form.check !== rule.data.check);

  return (
    <div className="w-full space-y-5">
      <Heading title="Progression (ATKT)"
        action={<button type="button" disabled={!d?.counts.over_limit || !!d?.unpublished || apply.isPending} title={d?.unpublished ? "Publish the batch's results first" : undefined} onClick={() => setConfirming(true)} className={btnPrimary}><UserX className="h-4 w-4" /> Detain {d?.counts.over_limit || ""} over the limit</button>} />
      <Panel title="The rule" action={<button type="button" disabled={!ruleChanged || saveRule.isPending} onClick={() => saveRule.mutate()} className={btnGhost}><Save className="h-4 w-4" /> Save rule</button>}>
        {rule.isError ? <Failed error={rule.error} /> : !form ? <Loading /> : (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Most backlogs a student may carry" hint="0: every course must be cleared to move on"><input type="number" min={0} max={40} value={form.max_backlogs} onChange={(e) => setForm({ ...form, max_backlogs: Number(e.target.value) })} className={inp} /></Field>
            <Field label="Checked">
              <select value={form.check} onChange={(e) => setForm({ ...form, check: e.target.value as ProgressionRule["check"] })} className={inp}>
                <option value="year">When moving into a new year</option>
                <option value="semester">At every semester</option>
              </select>
            </Field>
          </div>
        )}
      </Panel>
      <Panel>
        <Field label="Batch">
          <select value={batchId} onChange={(e) => setBatchId(e.target.value)} className={inp}>
            {!(batches.data ?? []).length && <option value="">{batches.isLoading ? "Loading…" : "No batches yet"}</option>}
            {(batches.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name} · {b.programme} · semester {b.current_semester}</option>)}
          </select>
        </Field>
      </Panel>
      {!batchId ? null : q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            {(Object.keys(STATUS) as ProgressionStatus[]).map((k) => (
              <div key={k} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"><p className="text-xs font-medium text-slate-500">{STATUS[k].label}</p><p className="mt-1 text-xl font-bold text-ink-900">{d.counts[k]}</p></div>
            ))}
          </div>
          {d.unpublished > 0 && (
            <p className="rounded-xl bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
              {d.unpublished} processed result{d.unpublished === 1 ? " is" : "s are"} not published yet. Standing counts published results only (what students and parents see),
              so publish them in Results before detaining anyone.
            </p>
          )}
          {!d.applies_now && <p className="rounded-xl bg-slate-50 px-4 py-2.5 text-sm text-slate-600">{d.batch} is in semester {d.current_semester}; the rule is checked when it moves into its next year (after semester {d.current_semester + 1}). The standing below is how things are now.</p>}
          <Panel title={`${d.batch} · up to ${d.rule.max_backlogs} backlog${d.rule.max_backlogs === 1 ? "" : "s"}`}>
            {d.students.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nobody is studying in this batch.</p> : (
              <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-sm">
                <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500"><th className="rounded-l-xl px-3 py-3">Student</th><th className="px-3 py-3">Standing</th><th className="px-3 py-3 text-right">CGPA</th><th className="px-3 py-3">Courses to clear</th><th className="rounded-r-xl px-3 py-3" /></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {d.students.map((s) => (
                    <tr key={s.student_id}>
                      <td className="px-3 py-2"><span className="font-medium text-ink-900">{s.name}</span><span className="block text-xs text-slate-400">{s.university_reg_no ?? s.admission_no}</span></td>
                      <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS[s.status].tone}`}>{STATUS[s.status].label}</span></td>
                      <td className="px-3 py-2 text-right tabular-nums">{s.cgpa?.toFixed(2) ?? "—"}</td>
                      <td className="px-3 py-2 text-xs text-slate-600">{s.backlogs.map((b) => `${b.code} (sem ${b.semester_no})`).join(", ") || "—"}</td>
                      <td className="px-3 py-2 text-right">{s.status === "detained" && <button type="button" disabled={reinstate.isPending} onClick={() => setReinstating({ id: s.student_id, name: s.name })} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">Reinstate</button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table></div>
            )}
            <p className="mt-3 text-xs text-slate-500">A detained student can be moved to a junior batch in Batches &amp; Semesters to repeat the year, or reinstated here once enough backlogs are cleared.</p>
          </Panel>
        </>
      )}
      {confirming && d && (
        <ConfirmModal title="Detain students over the limit" confirmLabel={`Detain ${d.counts.over_limit}`} tone="danger"
          message={`${d.students.filter((s) => s.status === "over_limit").map((s) => s.name).join(", ")} ${d.counts.over_limit === 1 ? "has" : "have"} more than ${d.rule.max_backlogs} backlog${d.rule.max_backlogs === 1 ? "" : "s"}. They will be detained and told so, with their parents.`}
          busy={apply.isPending} onClose={() => setConfirming(false)} onConfirm={() => apply.mutate()} />
      )}
      {reinstating && (
        <ConfirmModal title="Reinstate student" confirmLabel="Reinstate" busy={reinstate.isPending}
          message={`${reinstating.name} goes back to studying with the batch. They and their parents are told so.`}
          onClose={() => setReinstating(null)} onConfirm={() => reinstate.mutate(reinstating.id)} />
      )}
      <Toast message={toast} />
    </div>
  );
}
