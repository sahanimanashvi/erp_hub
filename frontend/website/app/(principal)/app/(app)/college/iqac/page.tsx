"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type IqacMeeting } from "@skolar/api";
import { Plus } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { CollegeModal } from "@principal/components/college/CollegeModal";
import { btnGhost, btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, Panel, today } from "@principal/lib/ledger-ui";

/** The Internal Quality Assurance Cell's meetings: agenda, minutes and the actions decided. NAAC counts them (6.5.1). */
export default function IqacMeetingsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useQuery({ queryKey: ["college", "iqac"], queryFn: api.iqacMeetings });
  const [editing, setEditing] = useState<IqacMeeting | "new" | null>(null);
  const [removing, setRemoving] = useState<IqacMeeting | null>(null);
  const remove = useMutation({ mutationFn: (id: string) => api.deleteIqacMeeting(id), onSuccess: () => { setRemoving(null); qc.invalidateQueries({ queryKey: ["college"] }); notify("Meeting removed"); },
    onError: (e) => { setRemoving(null); notify(errText(e, "Could not remove it")); } });
  return (
    <div className="w-full space-y-5">
      <Heading title="IQAC Meetings"
        action={<button type="button" onClick={() => setEditing("new")} className={btnPrimary}><Plus className="h-4 w-4" /> Record a meeting</button>} />
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : !(q.data ?? []).length ? (
        <Panel><p className="py-6 text-center text-sm text-slate-500">No meetings recorded yet.</p></Panel>
      ) : (q.data ?? []).map((m) => (
        <Panel key={m.id} title={`${fmtDay(m.held_on)} · ${m.title}`} action={<div className="flex gap-2">
          <button type="button" onClick={() => setEditing(m)} className={btnGhost}>Edit</button>
          <button type="button" onClick={() => setRemoving(m)} className="rounded-xl px-3 text-sm font-semibold text-rose-600 hover:bg-rose-50">Remove</button>
        </div>}>
          <div className="grid gap-4 text-sm md:grid-cols-3">
            {[["Agenda", m.agenda], ["Minutes", m.minutes], ["Actions decided", m.actions]].map(([k, v]) => (
              <div key={k as string}><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">{k}</p><p className="mt-1 whitespace-pre-wrap text-ink-800">{v || "—"}</p></div>
            ))}
          </div>
          {m.attendees !== null && <p className="mt-3 text-xs text-slate-500">{m.attendees} attended</p>}
        </Panel>
      ))}
      {editing && <MeetingModal m={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={(msg) => { setEditing(null); qc.invalidateQueries({ queryKey: ["college"] }); notify(msg); }} />}
      {removing && <ConfirmModal title="Remove this meeting" tone="danger" confirmLabel="Remove" message={`The record of ${removing.title} (${fmtDay(removing.held_on)}) will be removed.`}
        onClose={() => setRemoving(null)} onConfirm={() => remove.mutate(removing.id)} />}
      <Toast message={toast} />
    </div>
  );
}

function MeetingModal({ m, onClose, onDone }: { m: IqacMeeting | null; onClose: () => void; onDone: (msg: string) => void }) {
  const [f, setF] = useState({ held_on: m?.held_on ?? today(), title: m?.title ?? "", agenda: m?.agenda ?? "", minutes: m?.minutes ?? "", actions: m?.actions ?? "", attendees: m?.attendees?.toString() ?? "" });
  const save = useMutation({ mutationFn: () => api.saveIqacMeeting({ held_on: f.held_on, title: f.title.trim(), agenda: f.agenda || null, minutes: f.minutes || null, actions: f.actions || null,
    attendees: f.attendees ? Number(f.attendees) : null }, m?.id), onSuccess: () => onDone(m ? "Meeting saved" : "Meeting recorded") });
  const area = (k: "agenda" | "minutes" | "actions", label: string) => <Field label={label}><textarea value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} rows={3} className={`${inp} h-auto py-2`} /></Field>;
  return (
    <CollegeModal title={m ? m.title : "Record an IQAC meeting"} onClose={onClose}>
      <div className="mt-4 space-y-3">
        <div className="grid gap-3 sm:grid-cols-[1fr_2fr_0.7fr]">
          <Field label="Held on"><input type="date" value={f.held_on} onChange={(e) => setF({ ...f, held_on: e.target.value })} className={inp} /></Field>
          <Field label="Title"><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} placeholder="IQAC meeting 2 of 2026-27" className={inp} /></Field>
          <Field label="Attended"><input inputMode="numeric" value={f.attendees} onChange={(e) => setF({ ...f, attendees: e.target.value })} className={inp} /></Field>
        </div>
        {area("agenda", "Agenda")}{area("minutes", "Minutes")}{area("actions", "Actions decided")}
        {save.isError && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{errText(save.error, "Could not save")}</p>}
        <div className="flex justify-end gap-2"><button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="button" disabled={!f.held_on || f.title.trim().length < 3 || (!!f.attendees && Number.isNaN(Number(f.attendees))) || save.isPending} onClick={() => save.mutate()} className={btnPrimary}>Save</button></div>
      </div>
    </CollegeModal>
  );
}
