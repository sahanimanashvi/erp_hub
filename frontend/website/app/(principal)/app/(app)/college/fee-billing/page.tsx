"use client";

import { useCallback, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { FileSpreadsheet, Send } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { BatchSemesterPicker } from "@principal/components/college/BatchSemesterPicker";
import { btnGhost, btnPrimary, downloadCsv, errText, Failed, Field, Heading, inp, Loading, money, Panel } from "@principal/lib/ledger-ui";

const STATUS_TONE: Record<string, string> = {
  paid: "bg-emerald-50 text-emerald-700", partial: "bg-amber-50 text-amber-700", overdue: "bg-rose-50 text-rose-700", pending: "bg-slate-100 text-slate-600",
};

/** Bill a batch for a semester's fee (one invoice per student, concessions applied) and follow what each still owes. */
export default function SemesterFeeBillingPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [batchId, setBatchId] = useState("");
  const [sem, setSem] = useState<number | null>(null);
  const pick = useCallback((b: string, s: number | null) => { setBatchId(b); setSem(s); }, []);
  const [due, setDue] = useState("");
  const [confirming, setConfirming] = useState(false);
  const q = useQuery({ queryKey: ["college", "fee-billing", batchId, sem], queryFn: () => api.semesterBilling(batchId, sem!), enabled: !!batchId && !!sem });
  const dues = useQuery({ queryKey: ["college", "fee-dues", batchId], queryFn: () => api.semesterDues(batchId), enabled: !!batchId });
  const raise = useMutation({
    mutationFn: () => api.raiseSemesterFees({ batch_id: batchId, semester_no: sem!, due_date: due || null }),
    onSuccess: (r) => { setConfirming(false); qc.invalidateQueries({ queryKey: ["college"] }); notify(`${r.invoices.length} invoice${r.invoices.length === 1 ? "" : "s"} raised, ${money(r.total)}, due ${r.due_date}`); },
    onError: (e) => { setConfirming(false); notify(errText(e, "Could not raise the invoices")); },
  });
  const d = q.data;
  const du = dues.data;
  // Up to the current semester, or further when a later one has been billed already.
  const lastSem = du ? Math.max(du.current_semester, ...du.students.flatMap((s) => Object.keys(s.semesters).map(Number))) : 0;
  const semCols = Array.from({ length: lastSem }, (_, i) => String(i + 1));

  return (
    <div className="w-full space-y-5">
      <Heading title="Semester Fee Billing"
        action={<button type="button" disabled={!d?.to_bill || raise.isPending} onClick={() => setConfirming(true)} className={btnPrimary}><Send className="h-4 w-4" /> Raise {d?.to_bill || ""} invoice{d?.to_bill === 1 ? "" : "s"}</button>} />
      <Panel>
        <div className="grid gap-3 lg:grid-cols-[2fr_1fr]">
          <BatchSemesterPicker batchId={batchId} semester={sem} onChange={pick} />
          <Field label="Due date" hint="Blank: 15 days into the semester"><input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={inp} /></Field>
        </div>
      </Panel>
      {!batchId ? null : q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <Panel title={d.period} action={<span className="text-sm text-slate-500">{d.already_billed} billed · {d.to_bill} to bill · {money(d.total)}</span>}>
          {d.fee.length === 0 ? (
            <p className="py-6 text-center text-sm text-slate-500">No fee is set for semester {d.semester_no} of {d.programme}. Set it in <Link href="/college/fees" className="font-semibold text-brand-700 hover:underline">Semester Fees</Link>.</p>
          ) : (
            <>
              <div className="mb-4 flex flex-wrap gap-2">
                {d.fee.map((f) => <span key={f.component_id} className="rounded-full bg-slate-50 px-3 py-1 text-xs text-slate-600">{f.component} <b className="text-ink-900">{money(f.amount)}</b>{f.source === "batch" ? " (this batch)" : ""}</span>)}
              </div>
              {d.students.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nobody is studying in this batch.</p> : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">Student</th><th className="px-2 py-3 text-right">Fee</th><th className="px-2 py-3 text-right">Concession</th><th className="px-2 py-3 text-right">Payable</th><th className="rounded-r-xl px-3 py-3">Invoice</th>
                    </tr></thead>
                    <tbody className="divide-y divide-slate-100">
                      {d.students.map((s) => (
                        <tr key={s.student_id}>
                          <td className="px-3 py-2"><span className="font-medium text-ink-900">{s.name}</span><span className="block text-xs text-slate-400">{s.university_reg_no ?? s.admission_no}</span></td>
                          <td className="px-2 py-2 text-right tabular-nums">{money(s.gross)}</td>
                          <td className="px-2 py-2 text-right tabular-nums text-emerald-700">{s.concession ? `− ${money(s.concession)}` : "—"}</td>
                          <td className="px-2 py-2 text-right font-semibold tabular-nums">{money(s.invoice?.amount ?? s.net)}</td>
                          <td className="px-3 py-2">{s.invoice ? <span className="inline-flex items-center gap-2"><span className="font-mono text-xs">{s.invoice.invoice_no}</span><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[s.invoice.status] ?? STATUS_TONE.pending}`}>{s.invoice.status}</span></span> : <span className="text-xs text-slate-400">Not billed yet</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </Panel>
      )}
      {batchId && (dues.isLoading ? <Loading /> : dues.isError ? <Failed error={dues.error} /> : du && (
        <Panel title={`Dues · ${du.batch}`}
          action={du.students.length ? (
            <div className="flex items-center gap-3">
              <span className="text-sm text-slate-500">Collected {money(du.collected)} · outstanding <b className="text-rose-600">{money(du.outstanding)}</b></span>
              <button type="button" className={btnGhost} onClick={() => downloadCsv(`fee-dues-${du.batch}`, ["Student", "Reg no", ...semCols.map((n) => `Sem ${n} due`), "Billed", "Paid", "Outstanding"],
                du.students.map((s) => [s.name, s.university_reg_no ?? s.admission_no, ...semCols.map((n) => s.semesters[n]?.balance ?? ""), s.billed, s.paid, s.balance]))}>
                <FileSpreadsheet className="h-4 w-4" /> Excel
              </button>
            </div>
          ) : undefined}>
          {du.students.length === 0 ? <p className="py-6 text-center text-sm text-slate-500">Nobody is studying in this batch.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead><tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Student</th>{semCols.map((n) => <th key={n} className="px-2 py-3 text-right">Sem {n}</th>)}<th className="px-2 py-3 text-right">Paid</th><th className="rounded-r-xl px-3 py-3 text-right">Outstanding</th>
                </tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {du.students.map((s) => (
                    <tr key={s.student_id}>
                      <td className="px-3 py-2 font-medium text-ink-900">{s.name}</td>
                      {semCols.map((n) => {
                        const x = s.semesters[n];
                        return <td key={n} className={`px-2 py-2 text-right tabular-nums ${!x ? "text-slate-300" : x.balance > 0 ? "text-rose-600" : "text-emerald-700"}`} title={x ? `${x.invoice_no ?? ""} · billed ${money(x.billed)}, paid ${money(x.paid)}` : "Not billed"}>{!x ? "—" : x.balance > 0 ? money(x.balance) : "Paid"}</td>;
                      })}
                      <td className="px-2 py-2 text-right tabular-nums">{money(s.paid)}</td>
                      <td className={`px-3 py-2 text-right font-semibold tabular-nums ${s.balance > 0 ? "text-rose-600" : "text-ink-900"}`}>{money(s.balance)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-3 text-xs text-slate-500">Payments are collected as for any fee: at the counter (Fees → Collect Fee), or online by the student or parent.</p>
        </Panel>
      ))}
      {confirming && d && (
        <ConfirmModal title={`Raise ${d.period}`} confirmLabel={`Raise ${d.to_bill} invoice${d.to_bill === 1 ? "" : "s"}`}
          message={`${d.to_bill === 1 ? "1 student gets an invoice" : `${d.to_bill} students will each get an invoice`} for semester ${d.semester_no}, ${money(d.total)} in all${due ? `, due ${due}` : ""}. Students and parents see it on their Fees page straight away.`}
          onClose={() => setConfirming(false)} onConfirm={() => raise.mutate()} />
      )}
      <Toast message={toast} />
    </div>
  );
}
