"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ObeSettings } from "@skolar/api";
import { Plus, Save, Trash2 } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { btnGhost, btnPrimary, errText, Failed, Field, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

type Row = { id?: string; kind: "PO" | "PSO"; code: string; statement: string };

/** Programme outcomes (POs) and programme-specific outcomes (PSOs), and the targets attainment is judged by. */
export default function ProgrammeOutcomesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const progs = useQuery({ queryKey: ["college", "programmes"], queryFn: api.collegeProgrammes });
  const [programme, setProgramme] = useState("");
  useEffect(() => { if (!programme && progs.data?.length) setProgramme(progs.data[0]!.id); }, [programme, progs.data]);
  const q = useQuery({ queryKey: ["college", "programme-outcomes", programme], queryFn: () => api.programmeOutcomes(programme), enabled: !!programme });
  const [rows, setRows] = useState<Row[]>([]);
  useEffect(() => { if (q.data) setRows(q.data.map((o) => ({ ...o }))); }, [q.data]);
  const save = useMutation({ mutationFn: () => api.saveProgrammeOutcomes(programme, rows.map((r) => ({ ...r, code: r.code.trim(), statement: r.statement.trim() }))),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["college"] }); notify("Programme outcomes saved"); }, onError: (e) => notify(errText(e, "Could not save")) });
  const next = (kind: "PO" | "PSO") => `${kind}${rows.filter((r) => r.kind === kind).length + 1}`;
  const bad = rows.some((r) => !r.code.trim() || r.statement.trim().length < 5);
  const settings = useQuery({ queryKey: ["college", "obe-settings"], queryFn: api.obeSettings });
  const [st, setSt] = useState<ObeSettings | null>(null);
  useEffect(() => { if (settings.data) setSt(settings.data); }, [settings.data]);
  const saveSt = useMutation({ mutationFn: () => api.saveObeSettings(st!), onSuccess: () => { qc.invalidateQueries({ queryKey: ["college", "obe-settings"] }); notify("Targets saved"); },
    onError: (e) => notify(errText(e, "Could not save")) });

  return (
    <div className="w-full space-y-5">
      <Heading title="Programme Outcomes" />
      <Panel>
        <Field label="Programme"><select value={programme} onChange={(e) => setProgramme(e.target.value)} className={inp}>{(progs.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      </Panel>
      {!programme ? null : q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : (
        <Panel title="Outcomes" action={<div className="flex gap-2">
          <button type="button" onClick={() => setRows([...rows, { kind: "PO", code: next("PO"), statement: "" }])} className={btnGhost}><Plus className="h-4 w-4" /> PO</button>
          <button type="button" onClick={() => setRows([...rows, { kind: "PSO", code: next("PSO"), statement: "" }])} className={btnGhost}><Plus className="h-4 w-4" /> PSO</button>
          <button type="button" disabled={bad || save.isPending} onClick={() => save.mutate()} className={btnPrimary}><Save className="h-4 w-4" /> Save</button>
        </div>}>
          {rows.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">No outcomes yet. Add the programme&apos;s POs (for example from NBA&apos;s graduate attributes) and its PSOs.</p> : (
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs text-slate-400"><th className="w-24 py-1.5">Code</th><th className="py-1.5">Statement</th><th className="w-10" /></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id ?? `new-${i}`}>
                    <td className="py-1 pr-2"><input value={r.code} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, code: e.target.value } : x)))} maxLength={12} aria-label="Code" className={`${inp} font-mono`} /></td>
                    <td className="py-1 pr-2"><input value={r.statement} onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, statement: e.target.value } : x)))} maxLength={600} aria-label={`${r.code} statement`} placeholder="Graduates will be able to…" className={inp} /></td>
                    <td className="py-1"><button type="button" aria-label={`Remove ${r.code}`} onClick={() => setRows(rows.filter((_, j) => j !== i))} className="rounded-lg p-2 text-slate-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <p className="mt-3 text-xs text-slate-500">Removing an outcome also removes how courses were mapped to it.</p>
        </Panel>
      )}
      <Panel title="Attainment targets" action={<button type="button" disabled={!st || saveSt.isPending} onClick={() => saveSt.mutate()} className={btnGhost}><Save className="h-4 w-4" /> Save</button>}>
        {!st ? <Loading /> : (
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="A student reaches an outcome at" hint="% of the marks that test it"><input type="number" min={1} max={100} value={st.target_pct} onChange={(e) => setSt({ ...st, target_pct: Number(e.target.value) })} className={inp} /></Field>
            {[1, 2, 3].map((n) => (
              <Field key={n} label={`Level ${n} when`} hint="% of students reach it"><input type="number" min={1} max={100} value={st.levels[n - 1]}
                onChange={(e) => { const l = [...st.levels] as ObeSettings["levels"]; l[n - 1] = Number(e.target.value); setSt({ ...st, levels: l }); }} className={inp} /></Field>
            ))}
          </div>
        )}
      </Panel>
      <Toast message={toast} />
    </div>
  );
}
