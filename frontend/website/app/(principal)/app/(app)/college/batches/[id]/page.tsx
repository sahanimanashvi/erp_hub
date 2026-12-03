"use client";

import { useState } from "react";
import Link from "@principal/link";
import { useParams } from "@principal/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ArrowLeft, ChevronRight, Plus } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { CollegeModal } from "@principal/components/college/CollegeModal";
import { btnGhost, btnPrimary, errText, Failed, fmtDay, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

/** One batch: its semesters (dates and which is running), and its students. */

const SEM_STYLE = { current: "border-brand-500 bg-brand-50/60", completed: "border-slate-100 bg-slate-50 text-slate-500", upcoming: "border-slate-100 bg-white" } as const;

export default function CollegeBatchPage() {
  const { id } = useParams<{ id: string }>();
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useQuery({ queryKey: ["college", "batch", id], queryFn: () => api.collegeBatch(id), enabled: !!id });
  const progs = useQuery({ queryKey: ["college", "programmes"], queryFn: api.collegeProgrammes });
  const [advancing, setAdvancing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [dates, setDates] = useState<Record<string, { start_date: string; end_date: string }>>({});
  const refresh = (m: string) => { notify(m); qc.invalidateQueries({ queryKey: ["college"] }); };
  const advance = useMutation({ mutationFn: () => api.advanceCollegeBatch(id, q.data?.current_semester), onSuccess: (r) => { setAdvancing(false); refresh(r.message); }, onError: (e) => { setAdvancing(false); notify(errText(e, "Could not move on")); } });
  const saveDates = useMutation({
    mutationFn: (semId: string) => api.saveCollegeSemester(semId, dates[semId]!),
    onSuccess: (_r, semId) => { setDates((d) => { const n = { ...d }; delete n[semId]; return n; }); refresh("Semester dates saved"); },
    onError: (e) => notify(errText(e, "Could not save the dates")),
  });
  const patch = useMutation({
    mutationFn: ({ sid, body }: { sid: string; body: Parameters<typeof api.updateCollegeStudent>[1] }) => api.updateCollegeStudent(sid, body),
    onSuccess: () => refresh("Saved"),
    onError: (e) => notify(errText(e, "Could not save")),
  });
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const remove = useMutation({ mutationFn: (sid: string) => api.removeFromCollegeBatch(sid),
    onSuccess: () => { setRemoving(null); refresh("Taken out of the batch"); },
    onError: (e) => { setRemoving(null); notify(errText(e, "Could not remove")); } });
  const b = q.data;
  const branches = (progs.data ?? []).find((p) => p.id === b?.programme_id)?.branches ?? [];
  const last = b && b.current_semester >= b.total_semesters;
  const back = (
    <Link href="/college/batches" aria-label="Back to batches" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-ink-800"><ArrowLeft className="h-4 w-4" /></Link>
  );

  return (
    <div className="w-full space-y-5">
      {q.isLoading ? <Loading /> : q.isError ? <>{back}<Failed error={q.error} /></> : b && (
        <>
          <Heading title={b.name}
            action={b.status === "active" ? (
              <button type="button" onClick={() => setAdvancing(true)} className={btnPrimary}>
                <ChevronRight className="h-4 w-4" /> {last ? "Mark graduated" : `Move to semester ${b.current_semester + 1}`}
              </button>
            ) : undefined} />
          <Panel title="Semesters" back={back}>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {b.semesters.map((s) => {
                const d = dates[s.id] ?? { start_date: s.start_date ?? "", end_date: s.end_date ?? "" };
                const dirty = !!dates[s.id];
                return (
                  <div key={s.id} className={`rounded-xl border-2 p-3 ${SEM_STYLE[s.status]}`}>
                    <p className="flex items-center justify-between text-sm font-bold text-ink-900">
                      Semester {s.number} <span className="text-[11px] font-semibold uppercase text-slate-500">{s.term} · {s.status}</span>
                    </p>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                      <input type="date" aria-label={`Semester ${s.number} start`} value={d.start_date} onChange={(e) => setDates({ ...dates, [s.id]: { ...d, start_date: e.target.value } })} className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs" />
                      <input type="date" aria-label={`Semester ${s.number} end`} value={d.end_date} onChange={(e) => setDates({ ...dates, [s.id]: { ...d, end_date: e.target.value } })} className="h-9 rounded-lg border border-slate-200 bg-white px-2 text-xs" />
                    </div>
                    {dirty ? (
                      <button type="button" disabled={saveDates.isPending || !d.start_date || !d.end_date} onClick={() => saveDates.mutate(s.id)} className="mt-2 text-xs font-semibold text-brand-700 hover:underline">Save dates</button>
                    ) : (
                      <p className="mt-2 text-[11px] text-slate-400">{fmtDay(s.start_date)} – {fmtDay(s.end_date)}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </Panel>
          <Panel title={`Students (${b.students.length})`} action={b.status === "active" ? <button type="button" onClick={() => setAdding(true)} className={btnGhost}><Plus className="h-4 w-4" /> Add students</button> : undefined}>
            {b.students.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">No students in this batch yet.</p> : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">Student</th><th className="px-3 py-3">University reg. no.</th><th className="px-3 py-3">Branch</th>
                      <th className="px-3 py-3">Status</th><th className="rounded-r-xl px-3 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {b.students.map((s) => (
                      <tr key={s.student_id}>
                        <td className="px-3 py-2"><Link href={`/students/${s.student_id}`} className="font-medium text-ink-900 hover:underline">{s.name}</Link><span className="block text-xs text-slate-400">{s.admission_no} · <Link href={`/college/students/${s.student_id}`} className="font-semibold text-brand-700 hover:underline">Grade card</Link></span></td>
                        <td className="px-3 py-2">
                          <input defaultValue={s.university_reg_no ?? ""} maxLength={40} aria-label={`${s.name} registration number`}
                            onBlur={(e) => { const v = e.target.value.trim(); if (v !== (s.university_reg_no ?? "")) patch.mutate({ sid: s.student_id, body: { university_reg_no: v || null } }); }}
                            className="h-9 w-44 rounded-lg border border-slate-200 px-2 font-mono text-xs" />
                        </td>
                        <td className="px-3 py-2">
                          {branches.length ? (
                            <select value={s.branch_id ?? ""} aria-label={`${s.name} branch`} onChange={(e) => patch.mutate({ sid: s.student_id, body: { branch_id: e.target.value || null } })} className="h-9 rounded-lg border border-slate-200 px-2 text-xs">
                              <option value="">—</option>
                              {branches.map((br) => <option key={br.id} value={br.id}>{br.code}</option>)}
                            </select>
                          ) : <span className="text-xs text-slate-400">—</span>}
                        </td>
                        <td className="px-3 py-2">
                          <select value={s.status} aria-label={`${s.name} status`} disabled={s.status === "graduated"} onChange={(e) => patch.mutate({ sid: s.student_id, body: { status: e.target.value as "studying" | "left" | "detained" } })} className="h-9 rounded-lg border border-slate-200 px-2 text-xs capitalize">
                            {(s.status === "graduated" ? ["graduated"] : ["studying", "detained", "left"]).map((x) => <option key={x} value={x}>{x}</option>)}
                          </select>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button type="button" onClick={() => setRemoving({ id: s.student_id, name: s.name })} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100">Remove</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      )}
      {advancing && b && (
        <ConfirmModal
          title={last ? "Mark the batch graduated" : `Move to semester ${b.current_semester + 1}`}
          message={last ? `Semester ${b.current_semester} is the last. ${b.name} and its studying students will be marked graduated.` : `Semester ${b.current_semester} will be marked completed and semester ${b.current_semester + 1} will become the current one for ${b.name}.`}
          confirmLabel={last ? "Mark graduated" : "Move on"}
          onClose={() => setAdvancing(false)}
          onConfirm={() => advance.mutate()}
          busy={advance.isPending}
        />
      )}
      {adding && b && <AddStudents batchId={b.id} branches={branches} onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); refresh(m); }} />}
      {removing && (
        <ConfirmModal title="Take out of the batch?" confirmLabel="Remove" tone="danger" busy={remove.isPending}
          message={`${removing.name} leaves ${b?.name ?? "this batch"} and goes back to the unassigned list; their university registration number and branch are cleared. Course registrations, marks and results stay on record.`}
          onClose={() => setRemoving(null)} onConfirm={() => remove.mutate(removing.id)} />
      )}
      <Toast message={toast} />
    </div>
  );
}

function AddStudents({ batchId, branches, onClose, onDone }: { batchId: string; branches: Array<{ id: string; code: string; name: string }>; onClose: () => void; onDone: (m: string) => void }) {
  const [term, setTerm] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [branch, setBranch] = useState("");
  const [err, setErr] = useState("");
  const q = useQuery({ queryKey: ["college", "unassigned", term], queryFn: () => api.collegeUnassignedStudents(term.trim() || undefined) });
  const save = useMutation({
    mutationFn: () => api.assignToCollegeBatch(batchId, { student_ids: [...picked], branch_id: branch || null }),
    onSuccess: (r) => onDone(`${r.assigned} students added`),
    onError: (e) => setErr(errText(e, "Could not add them")),
  });
  const list = q.data ?? [];
  const all = list.length > 0 && list.every((s) => picked.has(s.id));
  return (
    <CollegeModal title="Add students to the batch" sub="Students who are not in any batch yet." onClose={onClose}>
      <div className="mt-4 flex flex-wrap gap-2">
        <input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search by name or admission no." className={`${inp} flex-1`} />
        {branches.length > 0 && (
          <select value={branch} onChange={(e) => setBranch(e.target.value)} className={`${inp} w-48`} aria-label="Branch">
            <option value="">No branch</option>
            {branches.map((b) => <option key={b.id} value={b.id}>{b.code} · {b.name}</option>)}
          </select>
        )}
      </div>
      <div className="mt-3 max-h-80 overflow-y-auto rounded-xl border border-slate-100">
        {q.isLoading ? <p className="p-4 text-sm text-slate-400">Loading…</p> : list.length === 0 ? <p className="p-4 text-sm text-slate-500">Nobody left to add.</p> : (
          <>
            <label className="flex items-center gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-600">
              <input type="checkbox" checked={all} onChange={() => setPicked(all ? new Set() : new Set(list.map((s) => s.id)))} /> All {list.length} shown
            </label>
            {list.map((s) => (
              <label key={s.id} className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-slate-50">
                <input type="checkbox" checked={picked.has(s.id)} onChange={() => setPicked((p) => { const n = new Set(p); if (n.has(s.id)) n.delete(s.id); else n.add(s.id); return n; })} />
                <span className="font-medium text-ink-900">{s.name}</span> <span className="text-xs text-slate-400">{s.admission_no}</span>
              </label>
            ))}
          </>
        )}
      </div>
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={save.isPending || picked.size === 0} onClick={() => save.mutate()} className={btnPrimary}>Add {picked.size || ""} students</button>
      </div>
    </CollegeModal>
  );
}
