"use client";

import { useEffect, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type NaacMetric } from "@skolar/api";
import { Database, FileSpreadsheet, Pencil } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { CollegeModal } from "@principal/components/college/CollegeModal";
import { btnGhost, btnPrimary, downloadCsv, errText, Failed, Field, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

/** "1 meeting", "2 meetings": the units are written plural. */
const unitFor = (m: NaacMetric) => (Number(m.value) === 1 ? m.unit.replace(/ies$/, "y").replace(/(?<=[a-z])s$/i, "") : m.unit);
const show = (m: NaacMetric) => (m.value === null || m.value === "" ? "—" : m.unit === "₹" && typeof m.value === "number" ? `₹${m.value.toLocaleString("en-IN")}` : m.unit === "%" ? `${m.value}%` : String(m.value));

/**
 * NAAC data for the self-study report and AQAR: the figures the ERP works out from its own records, criterion by
 * criterion, and the ones the IQAC enters with notes and a link to the evidence.
 */
export default function NaacPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [year, setYear] = useState("");
  const q = useQuery({ queryKey: ["college", "naac", year], queryFn: () => api.naacReport(year || undefined) });
  useEffect(() => { if (!year && q.data) setYear(q.data.year); }, [year, q.data]);
  const [editing, setEditing] = useState<NaacMetric | null>(null);
  const d = q.data;
  return (
    <div className="w-full space-y-5">
      <Heading title="NAAC Data"
        action={d ? <button type="button" className={btnGhost} onClick={() => downloadCsv(`naac-${d.year}`, ["Criterion", "Metric", "Title", "Value", "Unit", "Source or notes", "Evidence"],
          d.criteria.flatMap((c) => c.metrics.map((m) => [`${c.criterion}. ${c.title}`, m.code, m.title, m.value ?? "", m.unit, m.source ?? m.notes ?? "", m.evidence_url ?? ""])))}><FileSpreadsheet className="h-4 w-4" /> Excel</button> : undefined} />
      <Panel>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="w-56"><Field label="Academic year"><select value={year} onChange={(e) => setYear(e.target.value)} className={inp}>{(d?.years ?? []).map((y) => <option key={y} value={y}>{y}</option>)}</select></Field></div>
          {d && <p className="text-sm text-slate-600"><b className="text-ink-900">{d.filled}</b> of {d.total} metrics have a figure · <Link href="/college/iqac" className="font-semibold text-brand-700 hover:underline">IQAC meetings</Link></p>}
        </div>
      </Panel>
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && d.criteria.map((c) => (
        <Panel key={c.criterion} title={`Criterion ${c.criterion}: ${c.title}`}>
          <table className="w-full text-sm">
            <tbody className="divide-y divide-slate-100">
              {c.metrics.map((m) => (
                <tr key={m.code}>
                  <td className="w-16 py-2 font-mono text-xs text-slate-500">{m.code}</td>
                  <td className="py-2">
                    <span className="text-ink-900">{m.title}</span>
                    <span className="block text-xs text-slate-500">{m.kind === "auto" ? <span className="inline-flex items-center gap-1"><Database className="h-3 w-3" /> {m.source}</span> : (m.notes ?? "Entered by the IQAC")}
                      {m.evidence_url && <> · <a href={m.evidence_url} target="_blank" rel="noreferrer" className="font-semibold text-brand-700 hover:underline">evidence</a></>}</span>
                  </td>
                  <td className="w-40 py-2 text-right font-semibold tabular-nums text-ink-900">{show(m)} {m.value !== null && m.value !== "" && !["%", "₹"].includes(m.unit) ? <span className="text-xs font-normal text-slate-400">{unitFor(m)}</span> : null}</td>
                  <td className="w-12 py-2 text-right">{m.kind === "manual" && <button type="button" aria-label={`Edit ${m.code}`} onClick={() => setEditing(m)} className="rounded-lg p-1.5 text-slate-400 hover:bg-brand-50 hover:text-brand-700"><Pencil className="h-4 w-4" /></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      ))}
      {editing && d && <EntryModal m={editing} year={d.year} onClose={() => setEditing(null)} onDone={(msg) => { setEditing(null); qc.invalidateQueries({ queryKey: ["college", "naac"] }); notify(msg); }} />}
      <Toast message={toast} />
    </div>
  );
}

function EntryModal({ m, year, onClose, onDone }: { m: NaacMetric; year: string; onClose: () => void; onDone: (msg: string) => void }) {
  const [f, setF] = useState({ value: m.value === null ? "" : String(m.value), notes: m.notes ?? "", evidence_url: m.evidence_url ?? "" });
  const save = useMutation({ mutationFn: () => api.saveNaacEntry({ metric_code: m.code, year, value: f.value || null, notes: f.notes || null, evidence_url: f.evidence_url || null }),
    onSuccess: () => onDone(`${m.code} saved for ${year}`) });
  return (
    <CollegeModal compact title={`${m.code} ${m.title}`} sub={`Academic year ${year}`} onClose={onClose}>
      <div className="mt-4 space-y-3">
        <Field label={`Value (${m.unit})`}><input value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} maxLength={200} className={inp} /></Field>
        <Field label="Notes"><textarea value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} rows={3} maxLength={4000} className={`${inp} h-auto py-2`} /></Field>
        <Field label="Evidence link" hint="Where the supporting documents are (a shared folder, the college website…)"><input value={f.evidence_url} onChange={(e) => setF({ ...f, evidence_url: e.target.value })} maxLength={500} placeholder="https://" className={inp} /></Field>
        {save.isError && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{errText(save.error, "Could not save")}</p>}
        <div className="flex justify-end gap-2"><button type="button" onClick={onClose} className={btnGhost}>Cancel</button><button type="button" disabled={save.isPending} onClick={() => save.mutate()} className={btnPrimary}>Save</button></div>
      </div>
    </CollegeModal>
  );
}
