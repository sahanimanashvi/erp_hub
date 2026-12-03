"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type PayMethod, type StudentRecord } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { StudentPicker } from "@principal/components/StudentPicker";
import { btnGhost, btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel, Select } from "@principal/lib/ledger-ui";

/**
 * Imprest Accounts: money a family leaves with the school for a child's small expenses. Deposits come with a
 * receipt; charges say what they were for; what is left can be refunded. The balance cannot go below nothing, and a
 * wrong entry is cancelled with a reason.
 */

const KIND = { deposit: "Deposit", charge: "Charge", refund: "Refund" } as const;
const MODES: Array<[PayMethod, string]> = [["cash", "Cash"], ["upi", "UPI"], ["card", "Card"], ["bank", "Bank transfer"], ["cheque", "Cheque"]];

export default function ImprestPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const listQ = useQuery({ queryKey: ["imprest"], queryFn: () => api.imprestAccounts() });
  const [student, setStudent] = useState<StudentRecord | null>(null);
  const [sid, setSid] = useState<string | null>(null);
  const openId = student?.id ?? sid;
  const stQ = useQuery({ queryKey: ["imprest", openId], queryFn: () => api.imprestStatement(openId!), enabled: !!openId });
  const [f, setF] = useState({ kind: "deposit" as keyof typeof KIND, amount: "", method: "cash" as PayMethod, reference: "", description: "" });
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const refresh = () => qc.invalidateQueries({ queryKey: ["imprest"] });
  // The reason belongs to the entry being cancelled, so it starts empty every
  // time the box opens and does not survive being dismissed. Left behind, a
  // reason typed for one entry was saved onto another: "wrong entry" from a
  // refused cancellation ended up stored as "wrong entrytrip called off"
  // against the charge cancelled next (FEE-149).
  const askCancel = (id: string | null) => { setCancelId(id); setReason(""); };
  const add = useMutation({
    mutationFn: () => api.addImprestEntry(openId!, { kind: f.kind, amount: Number(f.amount), method: f.kind === "charge" ? undefined : f.method, reference: f.reference || undefined, description: f.description || undefined }),
    onSuccess: (r) => {
      refresh();
      setF({ ...f, amount: "", reference: "", description: "" });
      notify(r.receipt_no ? `Deposit received, receipt ${r.receipt_no}. Balance ${money(r.balance)}` : `Saved. Balance ${money(r.balance)}`);
    },
    onError: (e) => notify(errText(e, "Could not save")),
  });
  const cancel = useMutation({
    mutationFn: () => api.cancelImprestEntry(cancelId!, reason),
    onSuccess: () => { refresh(); askCancel(null); notify("Entry cancelled"); },
    onError: (e) => notify(errText(e, "Could not cancel")),
  });
  const st = stQ.data;

  return (
    <div className="w-full space-y-5">
      <Heading title="Advance Balances" />
      <div className="grid gap-5 lg:grid-cols-[320px_1fr]">
        <Panel title="Accounts">
          <div className="mb-3">
            <StudentPicker value={student} onChange={(s) => { setStudent(s); setSid(null); }} />
          </div>
          {listQ.isLoading ? <Loading /> : listQ.isError ? <Failed error={listQ.error} /> : (listQ.data ?? []).length === 0 ? (
            <p className="text-sm text-slate-500">No accounts yet. Find a student to open one with a deposit.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {listQ.data!.map((a) => (
                <li key={a.student_id}>
                  <button type="button" onClick={() => { setStudent(null); setSid(a.student_id); }} className={`flex w-full items-center justify-between px-2 py-2.5 text-left text-sm hover:bg-slate-50 ${openId === a.student_id ? "bg-brand-50/50" : ""}`}>
                    <span>
                      <span className="font-medium text-ink-900">{a.name}</span>
                      <span className="block text-xs text-slate-400">{a.admission_no}</span>
                    </span>
                    <span className="font-semibold tabular-nums">{money(a.balance)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
        {!openId ? (
          <Panel><p className="py-10 text-center text-sm text-slate-500">Choose a student.</p></Panel>
        ) : stQ.isLoading || !st ? (
          <Loading />
        ) : (
          <Panel title={`${st.name} · balance ${money(st.balance)}`}>
            <div className="grid gap-3 rounded-xl bg-slate-50 p-4 sm:grid-cols-2 lg:grid-cols-5">
              <Field label="Entry">
                <Select value={f.kind} onChange={(v) => setF({ ...f, kind: v as keyof typeof KIND })}>
                  {Object.entries(KIND).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Amount (₹)">
                <input type="number" min={1} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} className={inp} />
              </Field>
              {f.kind !== "charge" ? (
                <Field label="Mode">
                  <Select value={f.method} onChange={(v) => setF({ ...f, method: v as PayMethod })}>
                    {MODES.map(([v, l]) => (
                      <option key={v} value={v}>
                        {l}
                      </option>
                    ))}
                  </Select>
                </Field>
              ) : (
                <Field label="For">
                  <input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={300} placeholder="e.g. Science museum trip" className={inp} />
                </Field>
              )}
              <Field label="Reference">
                <input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} maxLength={120} className={inp} />
              </Field>
              <div className="flex items-end">
                <button type="button" disabled={add.isPending || !(Number(f.amount) > 0)} onClick={() => add.mutate()} className={btnPrimary}>
                  Save
                </button>
              </div>
            </div>
            {st.entries.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">No entries yet.</p>
            ) : (
              <table className="mt-4 w-full text-sm">
                <thead>
                  <tr className="text-left text-xs font-semibold text-slate-500">
                    <th className="py-2">Date</th>
                    <th className="py-2">Entry</th>
                    <th className="py-2 text-right">In</th>
                    <th className="py-2 text-right">Out</th>
                    <th className="py-2 text-right">Balance</th>
                    <th />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {st.entries.map((e) => (
                    <tr key={e.id} className={e.status === "cancelled" ? "text-slate-400" : ""}>
                      <td className="py-2">{fmtDay(e.entry_date)}</td>
                      <td className="py-2">
                        {KIND[e.kind]}
                        {e.description && ` · ${e.description}`}
                        <span className="block text-xs text-slate-400">
                          {[e.receipt_no, e.method?.toUpperCase(), e.reference, e.status === "cancelled" && `cancelled: ${e.cancelled_reason}`].filter(Boolean).join(" · ")}
                        </span>
                      </td>
                      <td className={`py-2 text-right tabular-nums ${e.status === "cancelled" ? "line-through" : ""}`}>{e.kind === "deposit" ? money(e.amount) : ""}</td>
                      <td className={`py-2 text-right tabular-nums ${e.status === "cancelled" ? "line-through" : ""}`}>{e.kind !== "deposit" ? money(e.amount) : ""}</td>
                      <td className="py-2 text-right font-semibold tabular-nums">{e.status === "posted" ? money(e.balance) : ""}</td>
                      <td className="py-2 text-right">
                        {e.status === "posted" && (
                          <button type="button" onClick={() => askCancel(e.id)} className="rounded px-2 py-0.5 text-xs font-semibold text-rose-600 hover:bg-rose-50">
                            Cancel
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {cancelId && (
              <div className="mt-3 flex gap-2 rounded-xl border border-rose-100 bg-rose-50/50 p-3">
                <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why it is cancelled" maxLength={300} className={inp} />
                <button type="button" disabled={reason.trim().length < 3 || cancel.isPending} onClick={() => cancel.mutate()} className="h-11 shrink-0 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white disabled:opacity-50">
                  Cancel entry
                </button>
                <button type="button" onClick={() => askCancel(null)} className={btnGhost}>Keep</button>
              </div>
            )}
          </Panel>
        )}
      </div>
      <Toast message={toast} />
    </div>
  );
}
