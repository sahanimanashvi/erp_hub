"use client";

import { useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Plus } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { CollegeModal } from "@principal/components/college/CollegeModal";
import { btnGhost, btnPrimary, errText, Failed, Field, Heading, inp, Loading, Panel, Select } from "@principal/lib/ledger-ui";

/** Batches: each programme's intake of a year, the semester it is in, and its students. */
export default function CollegeBatchesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [programme, setProgramme] = useState("");
  const [closed, setClosed] = useState(false);
  const progs = useQuery({ queryKey: ["college", "programmes"], queryFn: api.collegeProgrammes });
  const q = useQuery({ queryKey: ["college", "batches", programme, closed], queryFn: () => api.collegeBatches({ programmeId: programme || undefined, includeClosed: closed }) });
  const [adding, setAdding] = useState(false);
  return (
    <div className="w-full space-y-5">
      <Heading title="Batches & Semesters"
        action={<button type="button" onClick={() => setAdding(true)} className={btnPrimary} disabled={!(progs.data ?? []).length}><Plus className="h-4 w-4" /> Open a batch</button>} />
      <div className="flex flex-wrap items-center gap-3">
        <Select value={programme} onChange={setProgramme} className="w-72">
          <option value="">All programmes</option>
          {(progs.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
        <label className="flex items-center gap-2 text-sm text-ink-800"><input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} /> Show graduated batches</label>
      </div>
      <Panel>
        {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : (q.data ?? []).length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">{(progs.data ?? []).length ? "No batches yet." : "Add a programme first, in Programmes & Branches."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Batch</th><th className="px-3 py-3">Programme</th><th className="px-3 py-3">Years</th>
                  <th className="px-3 py-3">Semester</th><th className="px-3 py-3 text-right">Students</th><th className="rounded-r-xl px-3 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(q.data ?? []).map((b) => (
                  <tr key={b.id}>
                    <td className="px-3 py-2.5"><Link href={`/college/batches/${b.id}`} className="font-medium text-ink-900 hover:text-brand-700 hover:underline">{b.name}</Link></td>
                    <td className="px-3 py-2.5">{b.programme}</td>
                    <td className="px-3 py-2.5 tabular-nums">{b.start_year}–{b.end_year}</td>
                    <td className="px-3 py-2.5">
                      {b.status === "active" ? `${b.current_semester} of ${b.total_semesters}` : "—"}
                      {b.status === "active" && <span className="ml-2 inline-block h-1.5 w-20 rounded-full bg-slate-100 align-middle"><span className="block h-1.5 rounded-full bg-brand-500" style={{ width: `${(b.current_semester / b.total_semesters) * 100}%` }} /></span>}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{b.students}</td>
                    <td className="px-3 py-2.5 text-xs capitalize">{b.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {adding && <NewBatch onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); notify(m); qc.invalidateQueries({ queryKey: ["college"] }); }} />}
      <Toast message={toast} />
    </div>
  );
}

function NewBatch({ onClose, onDone }: { onClose: () => void; onDone: (m: string) => void }) {
  const progs = useQuery({ queryKey: ["college", "programmes"], queryFn: api.collegeProgrammes });
  const now = new Date();
  const [f, setF] = useState({ programme_id: "", start_year: String(now.getMonth() >= 5 ? now.getFullYear() : now.getFullYear() - 1), name: "" });
  const [err, setErr] = useState("");
  const p = (progs.data ?? []).find((x) => x.id === f.programme_id);
  const save = useMutation({
    mutationFn: () => api.createCollegeBatch({ programme_id: f.programme_id, start_year: Number(f.start_year), name: f.name.trim() || null }),
    onSuccess: () => onDone(`Batch opened with ${p?.total_semesters ?? ""} semesters`),
    onError: (e) => setErr(errText(e, "Could not open the batch")),
  });
  return (
    <CollegeModal compact title="Open a batch" onClose={onClose}>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Programme">
            <select value={f.programme_id} onChange={(e) => setF({ ...f, programme_id: e.target.value })} className={inp}>
              <option value="">Choose…</option>
              {(progs.data ?? []).filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Year of intake"><input type="number" min={2000} max={2100} value={f.start_year} onChange={(e) => setF({ ...f, start_year: e.target.value })} className={inp} /></Field>
        <Field label="Name" hint={p ? `Blank: ${p.code} ${f.start_year}-${String(Number(f.start_year) + p.duration_years).slice(2)}` : undefined}>
          <input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={60} className={inp} />
        </Field>
      </div>
      {p && <p className="mt-3 text-xs text-slate-500">{p.total_semesters} semesters will be laid out: odd ones from July, even ones from January. Correct the dates to the university calendar on the batch.</p>}
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={save.isPending || !f.programme_id} onClick={() => save.mutate()} className={btnPrimary}>Open batch</button>
      </div>
    </CollegeModal>
  );
}
