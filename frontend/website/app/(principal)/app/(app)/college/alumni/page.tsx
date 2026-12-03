"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type CollegeAlumnus } from "@skolar/api";
import { AlumnusFields, fromAlumnusValue, OCCUPATION_OPTIONS, toAlumnusValue } from "@skolar/ui";
import { FileSpreadsheet, Send } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { CollegeModal } from "@principal/components/college/CollegeModal";
import { btnGhost, btnPrimary, downloadCsv, errText, Failed, Field, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

/** Every graduate of the college and what they do now; graduates keep their own record up to date from the student portal. */
export default function AlumniPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [batchId, setBatchId] = useState("");
  const [occupation, setOccupation] = useState("");
  const [q, setQ] = useState("");
  const dir = useQuery({ queryKey: ["college", "alumni", batchId, occupation, q], queryFn: () => api.alumni({ batchId, occupation, q }) });
  const [editing, setEditing] = useState<CollegeAlumnus | null>(null);
  const [writing, setWriting] = useState(false);
  const d = dir.data;
  const s = d?.summary;
  return (
    <div className="w-full space-y-5">
      <Heading title="Alumni"
        action={<div className="flex gap-2">
          {d && d.alumni.length > 0 && <button type="button" className={btnGhost} onClick={() => downloadCsv("alumni", ["Name", "Programme", "Batch", "Graduated", "Now", "Organisation", "Designation", "City", "Email", "Phone", "LinkedIn", "May contact"],
            d.alumni.map((a) => [a.name, a.programme, a.batch, a.graduated, a.occupation_label ?? "", a.organisation ?? "", a.designation ?? "", a.city ?? "", a.email ?? "", a.phone ?? "", a.linkedin ?? "", a.consent ? "Yes" : "No"]))}>
            <FileSpreadsheet className="h-4 w-4" /> Excel</button>}
          <button type="button" disabled={!s?.consent} onClick={() => setWriting(true)} className={btnPrimary}><Send className="h-4 w-4" /> Write to alumni</button>
        </div>} />
      {s && (
        <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
          {[["Alumni", s.alumni], ["Known now", s.known], ["Employed", s.employed], ["Higher studies", s.higher_studies], ["Own business", s.business], ["May contact", s.consent]].map(([k, v]) => (
            <div key={k as string} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"><p className="text-xs font-medium text-slate-500">{k}</p><p className="mt-1 text-xl font-bold text-ink-900">{v}</p></div>
          ))}
        </div>
      )}
      <Panel>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Batch"><select value={batchId} onChange={(e) => setBatchId(e.target.value)} className={inp}><option value="">All batches</option>{(d?.batches ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
          <Field label="Now"><select value={occupation} onChange={(e) => setOccupation(e.target.value)} className={inp}><option value="">Anything</option>{OCCUPATION_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}<option value="unknown">Not known</option></select></Field>
          <Field label="Search"><input value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} placeholder="Name, organisation or city" className={inp} /></Field>
        </div>
      </Panel>
      <Panel>
        {dir.isLoading ? <Loading /> : dir.isError ? <Failed error={dir.error} /> : !d?.alumni.length ? (
          <p className="py-6 text-center text-sm text-slate-500">{s?.alumni ? "Nobody matches." : "No graduates yet: students become alumni when their batch graduates."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500"><th className="rounded-l-xl px-3 py-3">Alumnus</th><th className="px-3 py-3">Now</th><th className="px-3 py-3">City</th><th className="px-3 py-3">Contact</th><th className="rounded-r-xl px-3 py-3" /></tr></thead>
              <tbody className="divide-y divide-slate-100">
                {d.alumni.map((a) => (
                  <tr key={a.student_id}>
                    <td className="px-3 py-2"><span className="font-medium text-ink-900">{a.name}</span><span className="block text-xs text-slate-400">{a.programme} · {a.batch}</span></td>
                    <td className="px-3 py-2">{a.occupation_label ? <><span className="text-ink-800">{a.occupation_label}</span><span className="block text-xs text-slate-500">{[a.designation, a.organisation].filter(Boolean).join(", ")}</span></> : <span className="text-xs text-slate-400">Not known</span>}</td>
                    <td className="px-3 py-2 text-slate-600">{a.city ?? "—"}</td>
                    <td className="px-3 py-2 text-xs text-slate-600">{[a.email, a.phone].filter(Boolean).join(" · ") || "—"}{a.consent ? "" : <span className="block text-slate-400">Not to be contacted</span>}</td>
                    <td className="px-3 py-2 text-right"><button type="button" onClick={() => setEditing(a)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">Edit</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {editing && <EditModal a={editing} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); qc.invalidateQueries({ queryKey: ["college", "alumni"] }); notify(m); }} />}
      {writing && <WriteModal batches={d?.batches ?? []} onClose={() => setWriting(false)} onDone={(m) => { setWriting(false); notify(m); }} />}
      <Toast message={toast} />
    </div>
  );
}

function EditModal({ a, onClose, onDone }: { a: CollegeAlumnus; onClose: () => void; onDone: (m: string) => void }) {
  const [v, setV] = useState(toAlumnusValue(a));
  const m = useMutation({ mutationFn: () => api.saveAlumnus(a.student_id, fromAlumnusValue(v)), onSuccess: () => onDone(`${a.name}: record saved`) });
  return (
    <CollegeModal title={a.name} sub={`${a.programme} · ${a.batch}${a.updated_by_self ? " · last updated by the graduate" : ""}`} onClose={onClose}>
      <div className="mt-4"><AlumnusFields value={v} onChange={setV} /></div>
      {m.isError && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{errText(m.error, "Could not save")}</p>}
      <div className="mt-4 flex justify-end gap-2"><button type="button" onClick={onClose} className={btnGhost}>Cancel</button><button type="button" disabled={m.isPending} onClick={() => m.mutate()} className={btnPrimary}>Save</button></div>
    </CollegeModal>
  );
}

function WriteModal({ batches, onClose, onDone }: { batches: Array<{ id: string; name: string }>; onClose: () => void; onDone: (m: string) => void }) {
  const [f, setF] = useState({ title: "", body: "", batch_id: "" });
  const [sent, setSent] = useState<{ in_app: number; by_email: Array<{ name: string; email: string }>; unreachable: number } | null>(null);
  const m = useMutation({ mutationFn: () => api.messageAlumni({ title: f.title.trim(), body: f.body.trim(), batch_id: f.batch_id || null }), onSuccess: setSent });
  if (sent) return (
    <CollegeModal compact title="Message sent" onClose={() => onDone(`Sent in the app to ${sent.in_app}`)}>
      <div className="mt-4 space-y-3 text-sm">
        <p><b>{sent.in_app}</b> {sent.in_app === 1 ? "alumnus" : "alumni"} got it in the app.{sent.unreachable ? ` ${sent.unreachable} ${sent.unreachable === 1 ? "has" : "have"} no email and no login.` : ""}</p>
        {sent.by_email.length > 0 && <>
          <p>{sent.by_email.length === 1 ? "One cannot sign in; send it by email:" : `These ${sent.by_email.length} cannot sign in; send it to them by email:`}</p>
          <textarea readOnly value={sent.by_email.map((x) => x.email).join(", ")} rows={3} aria-label="Email addresses" className={`${inp} h-auto py-2 text-xs`} />
        </>}
        <div className="flex justify-end"><button type="button" onClick={() => onDone(`Sent in the app to ${sent.in_app}`)} className={btnPrimary}>Done</button></div>
      </div>
    </CollegeModal>
  );
  return (
    <CollegeModal compact title="Write to alumni" sub="Only to those who agreed to be contacted." onClose={onClose}>
      <div className="mt-4 space-y-3">
        <Field label="To"><select value={f.batch_id} onChange={(e) => setF({ ...f, batch_id: e.target.value })} className={inp}><option value="">Every batch</option>{batches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>
        <Field label="Title"><input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={160} placeholder="Alumni meet 2026" className={inp} /></Field>
        <Field label="Message"><textarea value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} rows={4} maxLength={2000} className={`${inp} h-auto py-2`} /></Field>
        {m.isError && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{errText(m.error, "Could not send")}</p>}
        <div className="flex justify-end gap-2"><button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="button" disabled={f.title.trim().length < 3 || f.body.trim().length < 5 || m.isPending} onClick={() => m.mutate()} className={btnPrimary}>Send</button></div>
      </div>
    </CollegeModal>
  );
}
