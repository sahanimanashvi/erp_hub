"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Save } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { btnPrimary, errText, Failed, Field, Heading, inp, Loading, money, Panel } from "@principal/lib/ledger-ui";

/**
 * Semester fees: what each fee head costs in each semester of a programme. A batch can have its own price for a
 * head (a fee revised for new admissions), which replaces the programme's for that batch only.
 */
export default function SemesterFeesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const progs = useQuery({ queryKey: ["college", "programmes"], queryFn: api.collegeProgrammes });
  const [programme, setProgramme] = useState("");
  const [batch, setBatch] = useState("");
  useEffect(() => { if (!programme && progs.data?.length) setProgramme(progs.data[0]!.id); }, [programme, progs.data]);
  const batches = useQuery({ queryKey: ["college", "batches", programme, false], queryFn: () => api.collegeBatches({ programmeId: programme }), enabled: !!programme });
  const plan = useQuery({ queryKey: ["college", "fee-plan", programme, batch], queryFn: () => api.semesterFeePlan(programme, batch || undefined), enabled: !!programme });
  const base = useQuery({ queryKey: ["college", "fee-plan", programme, ""], queryFn: () => api.semesterFeePlan(programme), enabled: !!programme && !!batch });

  const key = (sem: number, comp: string) => `${sem}:${comp}`;
  // What this scope sets itself: the programme's lines, or only the batch's own.
  const initial = useMemo(() => {
    const m: Record<string, string> = {};
    for (const s of plan.data?.semesters ?? []) for (const l of s.lines) if (batch ? l.source === "batch" : true) m[key(s.semester_no, l.component_id)] = String(l.amount);
    return m;
  }, [plan.data, batch]);
  const fallback = useMemo(() => {
    const m: Record<string, number> = {};
    for (const s of (batch ? base.data : plan.data)?.semesters ?? []) for (const l of s.lines) m[key(s.semester_no, l.component_id)] = l.amount;
    return m;
  }, [plan.data, base.data, batch]);
  const [cells, setCells] = useState<Record<string, string>>({});
  useEffect(() => setCells(initial), [initial]);
  const d = plan.data;
  const sems = d?.semesters ?? [];
  const comps = d?.components ?? [];
  const changedSems = [...new Set(Object.keys({ ...cells, ...initial }).filter((k) => (cells[k] ?? "") !== (initial[k] ?? "")).map((k) => Number(k.split(":")[0])))];
  const bad = Object.values(cells).some((v) => v.trim() !== "" && (Number.isNaN(Number(v)) || Number(v) < 0));
  const effective = (sem: number, comp: string) => {
    const v = cells[key(sem, comp)];
    if (v !== undefined && v.trim() !== "") return Number(v) || 0;
    return batch ? fallback[key(sem, comp)] ?? 0 : 0;
  };

  const save = useMutation({
    mutationFn: async () => {
      for (const n of changedSems) {
        await api.saveSemesterFee({ programme_id: programme, batch_id: batch || null, semester_no: n,
          lines: comps.map((c) => ({ component_id: c.id, amount: Number(cells[key(n, c.id)] || 0) })).filter((l) => l.amount > 0) });
      }
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["college", "fee-plan"] }); notify(`Fees saved for ${changedSems.length} semester${changedSems.length > 1 ? "s" : ""}`); },
    onError: (e) => notify(errText(e, "Could not save the fees")),
  });

  return (
    <div className="w-full space-y-5">
      <Heading title="Semester Fees"
        action={<button type="button" disabled={!changedSems.length || bad || save.isPending} onClick={() => save.mutate()} className={btnPrimary}><Save className="h-4 w-4" /> Save {changedSems.length ? `${changedSems.length} semester${changedSems.length > 1 ? "s" : ""}` : ""}</button>} />
      <Panel>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Programme">
            <select value={programme} onChange={(e) => { setProgramme(e.target.value); setBatch(""); }} className={inp}>
              {!(progs.data ?? []).length && <option value="">{progs.isLoading ? "Loading…" : "No programmes yet"}</option>}
              {(progs.data ?? []).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Field>
          <Field label="Fee for" hint={batch ? "Blank: the programme's fee applies" : "Every batch, unless a batch has its own"}>
            <select value={batch} onChange={(e) => setBatch(e.target.value)} className={inp}>
              <option value="">The programme (all batches)</option>
              {(batches.data ?? []).map((b) => <option key={b.id} value={b.id}>{b.name} only</option>)}
            </select>
          </Field>
        </div>
      </Panel>
      {!programme ? null : plan.isLoading ? <Loading /> : plan.isError ? <Failed error={plan.error} /> : d && (
        comps.length === 0 ? (
          <Panel><p className="py-6 text-center text-sm text-slate-500">No fee heads yet. Add tuition, laboratory, examination… in <Link href="/setup/fee-structure" className="font-semibold text-brand-700 hover:underline">Fee Structure &amp; Concessions</Link>, then price them here.</p></Panel>
        ) : (
          <Panel title={`${d.programme.name} · ${batch ? (batches.data ?? []).find((b) => b.id === batch)?.name ?? "batch" : "programme fee"}`}>
            {bad && <p className="mb-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">An amount is not a number.</p>}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                    <th className="rounded-l-xl px-3 py-3">Fee head</th>
                    {sems.map((s, i) => <th key={s.semester_no} className={`px-2 py-3 text-center ${i === sems.length - 1 ? "rounded-r-xl" : ""}`}>Sem {s.semester_no}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {comps.map((c) => (
                    <tr key={c.id}>
                      <td className="px-3 py-1.5 font-medium text-ink-900">{c.name}</td>
                      {sems.map((s) => {
                        const k = key(s.semester_no, c.id);
                        const changed = (cells[k] ?? "") !== (initial[k] ?? "");
                        return (
                          <td key={s.semester_no} className="px-1.5 py-1.5 text-center">
                            <input value={cells[k] ?? ""} onChange={(e) => setCells({ ...cells, [k]: e.target.value })} inputMode="decimal" aria-label={`${c.name} semester ${s.semester_no}`}
                              placeholder={batch && fallback[k] ? String(fallback[k]) : "—"}
                              className={`h-9 w-24 rounded-lg border px-2 text-right tabular-nums ${changed ? "border-amber-300 bg-amber-50" : "border-slate-200"}`} />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  <tr className="font-semibold">
                    <td className="px-3 py-2 text-ink-900">Semester total</td>
                    {sems.map((s) => <td key={s.semester_no} className="px-2 py-2 text-right tabular-nums">{money(comps.reduce((n, c) => n + effective(s.semester_no, c.id), 0))}</td>)}
                  </tr>
                </tbody>
              </table>
            </div>
            {batch && <p className="mt-3 text-xs text-slate-500">Greyed figures are the programme&apos;s fee, which this batch pays unless you enter its own.</p>}
          </Panel>
        )
      )}
      <Toast message={toast} />
    </div>
  );
}
