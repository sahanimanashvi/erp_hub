"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type SupplementaryCandidate } from "@skolar/api";
import { CalendarPlus, Trash2, UserPlus } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { CollegeModal } from "@principal/components/college/CollegeModal";
import { btnGhost, btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

/**
 * Supplementary exams: a re-exam sitting for each course students have failed. Scheduling one registers every
 * student with it outstanding for their next attempt, internal marks carried over; their end-semester marks are then
 * entered in Marks Entry and processed with the batch's results.
 */
export default function SupplementaryPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const cands = useQuery({ queryKey: ["college", "supp-candidates"], queryFn: api.supplementaryCandidates });
  const exams = useQuery({ queryKey: ["college", "supp-exams"], queryFn: api.supplementaryExams });
  const [scheduling, setScheduling] = useState<SupplementaryCandidate | null>(null);
  const [removing, setRemoving] = useState<{ id: string; label: string } | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["college"] });
  const more = useMutation({ mutationFn: (id: string) => api.registerSupplementary(id), onSuccess: (r) => { refresh(); notify(r.registered ? `${r.registered} more registered` : "Nobody new to register"); },
    onError: (e) => notify(errText(e, "Could not register")) });
  const remove = useMutation({ mutationFn: (id: string) => api.removeSupplementary(id), onSuccess: () => { setRemoving(null); refresh(); notify("Sitting removed"); },
    onError: (e) => { setRemoving(null); notify(errText(e, "Could not remove it")); } });
  const outstanding = (cands.data ?? []).filter((c) => c.outstanding > 0);
  const sessions = [...new Set((exams.data ?? []).map((e) => e.session))];

  return (
    <div className="w-full space-y-5">
      <Heading title="Supplementary Exams" />
      <Panel title="Courses with students to re-examine">
        {cands.isLoading ? <Loading /> : cands.isError ? <Failed error={cands.error} /> : outstanding.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">No failed course is waiting for a sitting.</p>
        ) : (
          <table className="w-full text-sm">
            <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500"><th className="rounded-l-xl px-3 py-3">Course</th><th className="px-3 py-3">Programme</th><th className="px-3 py-3 text-right">Waiting</th><th className="px-3 py-3 text-right">Registered</th><th className="rounded-r-xl px-3 py-3" /></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {outstanding.map((c) => (
                <tr key={c.course_id}>
                  <td className="px-3 py-2"><b className="font-mono text-xs">{c.code}</b> {c.title} <span className="text-xs text-slate-400">· semester {c.semester_no}</span></td>
                  <td className="px-3 py-2 text-slate-600">{c.programme}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums text-rose-600">{c.outstanding}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{c.registered}</td>
                  <td className="px-3 py-2 text-right"><button type="button" onClick={() => setScheduling(c)} className={btnGhost}><CalendarPlus className="h-4 w-4" /> Schedule</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      {exams.isLoading ? <Loading /> : exams.isError ? <Failed error={exams.error} /> : sessions.map((sess) => (
        <Panel key={sess} title={sess}>
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-slate-400"><th className="py-1.5">Date</th><th className="py-1.5">Time</th><th className="py-1.5">Course</th><th className="py-1.5">Venue</th><th className="py-1.5 text-right">Students</th><th /></tr></thead>
            <tbody className="divide-y divide-slate-50">
              {(exams.data ?? []).filter((e) => e.session === sess).map((e) => (
                <tr key={e.id}>
                  <td className="py-2">{fmtDay(e.exam_date)}</td>
                  <td className="py-2 tabular-nums">{e.start_time ? `${e.start_time}${e.end_time ? `–${e.end_time}` : ""}` : "—"}</td>
                  <td className="py-2"><b className="font-mono text-xs">{e.code}</b> {e.title} <span className="text-xs text-slate-400">· {e.programme}</span></td>
                  <td className="py-2 text-slate-600">{e.venue ?? "—"}</td>
                  <td className="py-2 text-right tabular-nums">{e.registered ?? 0}</td>
                  <td className="py-2 text-right">
                    <button type="button" disabled={more.isPending} onClick={() => more.mutate(e.id)} title="Register students who failed it since" className="rounded-lg p-1.5 text-slate-400 hover:bg-brand-50 hover:text-brand-700" aria-label={`Register more for ${e.code}`}><UserPlus className="h-4 w-4" /></button>
                    <button type="button" onClick={() => setRemoving({ id: e.id, label: `${e.code} on ${fmtDay(e.exam_date)}` })} className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600" aria-label={`Remove the ${e.code} sitting`}><Trash2 className="h-4 w-4" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      ))}
      <p className="text-xs text-slate-500">After the sitting, enter the end-semester marks in Marks Entry (the student shows as attempt 2 or later) and process the batch&apos;s results again.</p>
      {scheduling && <ScheduleModal c={scheduling} sessions={sessions} onClose={() => setScheduling(null)} onDone={(m) => { setScheduling(null); refresh(); notify(m); }} />}
      {removing && <ConfirmModal title="Remove this sitting" tone="danger" confirmLabel="Remove" message={`${removing.label} comes off the timetable. The students stay registered for their next attempt.`}
        onClose={() => setRemoving(null)} onConfirm={() => remove.mutate(removing.id)} />}
      <Toast message={toast} />
    </div>
  );
}

function ScheduleModal({ c, sessions, onClose, onDone }: { c: SupplementaryCandidate; sessions: string[]; onClose: () => void; onDone: (m: string) => void }) {
  const month = new Date().toLocaleDateString("en-IN", { month: "long", year: "numeric" });
  const [f, setF] = useState({ session: sessions[0] ?? `Supplementary exams, ${month}`, exam_date: "", start_time: "10:00", end_time: "13:00", venue: "" });
  const [err, setErr] = useState("");
  const m = useMutation({ mutationFn: () => api.scheduleSupplementary({ course_id: c.course_id, ...f, start_time: f.start_time || null, end_time: f.end_time || null, venue: f.venue || null }),
    onSuccess: (r) => onDone(`${c.code} scheduled; ${r.registered} student${r.registered === 1 ? "" : "s"} registered`), onError: (e) => setErr(errText(e, "Could not schedule")) });
  return (
    <CollegeModal title={`Schedule ${c.code} ${c.title}`} sub={`${c.outstanding} student${c.outstanding === 1 ? "" : "s"} will be registered for their next attempt.`} onClose={onClose}>
      <div className="mt-4 space-y-3">
        <Field label="Session"><input value={f.session} onChange={(e) => setF({ ...f, session: e.target.value })} maxLength={120} list="supp-sessions" className={inp} /></Field>
        <datalist id="supp-sessions">{sessions.map((s) => <option key={s} value={s} />)}</datalist>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Date"><input type="date" value={f.exam_date} onChange={(e) => setF({ ...f, exam_date: e.target.value })} className={inp} /></Field>
          <Field label="From"><input type="time" value={f.start_time} onChange={(e) => setF({ ...f, start_time: e.target.value })} className={inp} /></Field>
          <Field label="To"><input type="time" value={f.end_time} onChange={(e) => setF({ ...f, end_time: e.target.value })} className={inp} /></Field>
        </div>
        <Field label="Venue"><input value={f.venue} onChange={(e) => setF({ ...f, venue: e.target.value })} maxLength={120} placeholder="Exam hall A" className={inp} /></Field>
        {err && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="button" disabled={!f.exam_date || f.session.trim().length < 3 || m.isPending} onClick={() => m.mutate()} className={btnPrimary}>Schedule and register</button>
        </div>
      </div>
    </CollegeModal>
  );
}
