"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "@principal/link";
import { api, type ChequeStatus, type FeeCheque, type StudentRecord } from "@skolar/api";
import { Plus, X } from "lucide-react";
import { FilterBar, FilterSearch, Pager } from "@skolar/ui";
import { Toast, useToast } from "@principal/components/actions";
import { FilterDate, useClampedOffset } from "@principal/lib/ops-filters";
import { StudentPicker } from "@principal/components/StudentPicker";
import { btnGhost, btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel, Select } from "@principal/lib/ledger-ui";

/**
 * Cheque Register: cheques handed in for fees, most of them dated ahead. Each is entered against an invoice when it
 * is received, banked on or after its date, and then cleared (the payment is recorded and a receipt issued) or
 * bounced (a cleared payment is taken back, and a bounce charge can be raised). One handed back is returned.
 */

const STATUS_STYLE: Record<ChequeStatus, string> = {
  received: "bg-amber-50 text-amber-700", deposited: "bg-sky-50 text-sky-700", cleared: "bg-emerald-50 text-emerald-700",
  bounced: "bg-rose-50 text-rose-700", returned: "bg-slate-100 text-slate-500",
};
const today = () => new Date().toISOString().slice(0, 10);
const PER = 50;

export default function ChequeRegisterPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [view, setView] = useState<"open" | "cleared" | "bounced" | "returned" | "">("open");
  // Search and the cheque-date range go to the server (q, from, to).
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const q = useQuery({
    queryKey: ["cheques", view, search, from, to],
    queryFn: () => api.cheques({ status: view || undefined, q: search || undefined, from: from || undefined, to: to || undefined }),
  });
  const items = q.data?.items ?? [];
  const [offset, setOffset] = useClampedOffset(items.length, PER, [view, search, from, to].join("|"));
  const [adding, setAdding] = useState(false);
  const [acting, setActing] = useState<{ c: FeeCheque; what: "bounce" | "return" } | null>(null);
  const act = useMutation({
    mutationFn: (fn: () => Promise<FeeCheque>) => fn(),
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ["cheques"] });
      qc.invalidateQueries({ queryKey: ["ledger"] });
      setActing(null);
      notify(c.status === "cleared" ? `Cleared; receipt ${c.receipt_no}` : `Cheque ${c.cheque_no} ${c.status}`);
    },
    onError: (e) => notify(errText(e, "Could not update the cheque")),
  });
  const s = q.data?.summary;

  return (
    <div className="w-full space-y-5">
      <Heading
        title="Cheque Register"
        action={
          <button type="button" onClick={() => setAdding(true)} className={btnPrimary}>
            <Plus className="h-4 w-4" /> Receive a cheque
          </button>
        }
      />
      {s && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["To bank now", s.to_bank_now, "dated today or earlier", "text-rose-600"],
            ["Due this week", s.due_this_week, "dated in the next 7 days", "text-amber-600"],
            ["Waiting to clear", s.waiting_to_clear, "banked", "text-sky-700"],
            ["Held in all", s.held, "not yet banked", "text-ink-900"],
          ].map(([k, v, hint, tone]) => (
            <div key={k as string} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">{k as string}</p>
              <p className={`mt-1 text-xl font-bold ${tone}`}>{money((v as { amount: number }).amount)}</p>
              <p className="text-[11px] text-slate-400">
                {(v as { count: number }).count} cheque{(v as { count: number }).count === 1 ? "" : "s"}, {hint as string}
              </p>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {([["open", "In hand and banked"], ["cleared", "Cleared"], ["bounced", "Bounced"], ["returned", "Returned"], ["", "All"]] as const).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={`h-10 rounded-xl border px-4 text-sm font-medium ${view === k ? "border-brand-500 bg-brand-50/50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}>
            {l}
          </button>
        ))}
      </div>
      <FilterBar active={[search, from, to].filter(Boolean).length} onClear={() => { setSearch(""); setFrom(""); setTo(""); }}>
        <FilterSearch value={search} onChange={setSearch} placeholder="Cheque no, student or bank" />
        <FilterDate label="Cheque dated from" value={from} onChange={setFrom} max={to} />
        <FilterDate label="Cheque dated to" value={to} onChange={setTo} min={from} />
      </FilterBar>
      <Panel>
        {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : (q.data?.items ?? []).length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">{search || from || to ? "No cheques match your filters." : "No cheques here."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Cheque date</th>
                  <th className="px-3 py-3">Cheque</th>
                  <th className="px-3 py-3">Student · for</th>
                  <th className="px-3 py-3 text-right">Amount</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="rounded-r-xl px-3 py-3 text-right">Next</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.slice(offset, offset + PER).map((c) => {
                  const due = c.status === "received" && c.cheque_date <= today();
                  // Dated ahead: it can be neither banked nor cleared before its date, and both
                  // buttons have to say so — a button that is simply dead tells the clerk nothing.
                  const notYet = c.cheque_date > today() ? `Dated ${fmtDay(c.cheque_date)}` : undefined;
                  return (
                    <tr key={c.id}>
                      <td className={`whitespace-nowrap px-3 py-2.5 ${due ? "font-semibold text-rose-600" : ""}`}>{fmtDay(c.cheque_date)}</td>
                      <td className="px-3 py-2.5">
                        <span className="font-mono text-xs font-semibold text-ink-900">{c.cheque_no}</span>
                        <span className="block text-xs text-slate-400">
                          {c.bank_name}
                          {c.branch ? `, ${c.branch}` : ""}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <span className="font-medium text-ink-900">{c.student_name ?? "—"}</span>
                        <span className="block text-xs text-slate-400">
                          {c.invoice_title}
                          {c.invoice_no && c.invoice_id && (
                            <>
                              {" · "}
                              <Link href={`/fees/invoice/${c.invoice_id}`} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">{c.invoice_no}</Link>
                            </>
                          )}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{money(c.amount)}</td>
                      <td className="px-3 py-2.5">
                        <span className={`rounded-md px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[c.status]}`}>{c.status}</span>
                        <span className="block text-xs text-slate-400">
                          {c.status === "cleared" && `${fmtDay(c.cleared_on)} · ${c.receipt_no ?? ""}`}
                          {c.status === "deposited" && `banked ${fmtDay(c.deposited_on)}`}
                          {c.status === "bounced" && `${c.bounce_reason}${c.bounce_charge ? ` · charge ${money(c.bounce_charge)}` : ""}`}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-right">
                        {c.status === "received" && (
                          <>
                            <button type="button" disabled={!!notYet} title={notYet} onClick={() => act.mutate(() => api.depositCheque(c.id))} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:text-slate-300 disabled:hover:bg-transparent">
                              Banked
                            </button>
                            <button type="button" onClick={() => setActing({ c, what: "return" })} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100">
                              Return
                            </button>
                          </>
                        )}
                        {(c.status === "received" || c.status === "deposited") && (
                          <button type="button" disabled={!!notYet} title={notYet} onClick={() => act.mutate(() => api.clearCheque(c.id))} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:text-slate-300 disabled:hover:bg-transparent">
                            Cleared
                          </button>
                        )}
                        {(c.status === "received" || c.status === "deposited" || c.status === "cleared") && (
                          <button type="button" onClick={() => setActing({ c, what: "bounce" })} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50">
                            Bounced
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager offset={offset} limit={PER} total={items.length} onOffset={setOffset} />
          </div>
        )}
      </Panel>
      {adding && <ReceiveCheque onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); notify(m); qc.invalidateQueries({ queryKey: ["cheques"] }); }} />}
      {acting && <ChequeAction {...acting} pending={act.isPending} onClose={() => setActing(null)} onSubmit={(reason, charge) => act.mutate(() => (acting.what === "bounce" ? api.bounceCheque(acting.c.id, { reason, charge }) : api.returnCheque(acting.c.id, reason)))} />}
      <Toast message={toast} />
    </div>
  );
}

function ChequeAction({ c, what, pending, onClose, onSubmit }: { c: FeeCheque; what: "bounce" | "return"; pending: boolean; onClose: () => void; onSubmit: (reason: string, charge: number) => void }) {
  const [reason, setReason] = useState("");
  const [charge, setCharge] = useState("");
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label={what === "bounce" ? "Cheque bounced" : "Return cheque"}>
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-bold text-ink-900">{what === "bounce" ? "Cheque bounced" : "Return the cheque"}</h2>
        <p className="mt-1 text-sm text-slate-500">
          {c.cheque_no} · {c.bank_name} · {money(c.amount)} · {c.student_name}
        </p>
        {what === "bounce" && c.status === "cleared" && (
          <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">It was recorded as paid ({c.receipt_no}); that payment will be reversed and the invoice will owe it again.</p>
        )}
        <div className="mt-4 space-y-3">
          <Field label={what === "bounce" ? "Reason given by the bank" : "Why it is handed back"}>
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder={what === "bounce" ? "e.g. Insufficient funds" : "e.g. Paid by UPI instead"} className={inp} />
          </Field>
          {what === "bounce" && (
            <Field label="Bounce charge (₹)" hint="Raised as an invoice to the student. Leave blank for none.">
              <input type="number" min={0} value={charge} onChange={(e) => setCharge(e.target.value)} className={inp} />
            </Field>
          )}
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="button" disabled={pending || reason.trim().length < 2} onClick={() => onSubmit(reason.trim(), Number(charge) || 0)} className={btnPrimary}>
            {what === "bounce" ? "Mark bounced" : "Return"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ReceiveCheque({ onClose, onDone }: { onClose: () => void; onDone: (msg: string) => void }) {
  const [student, setStudent] = useState<StudentRecord | null>(null);
  const invQ = useQuery({ queryKey: ["student-invoices", student?.id], queryFn: () => api.invoicesForStudent(student!.id), enabled: !!student });
  const open = (invQ.data?.items ?? []).filter((i) => i.status !== "paid" && i.status !== "cancelled");
  const [f, setF] = useState({ invoice_id: "", cheque_no: "", bank_name: "", branch: "", amount: "", cheque_date: today(), notes: "" });
  const [err, setErr] = useState("");
  const inv = open.find((i) => i.id === f.invoice_id);
  const save = useMutation({
    mutationFn: () => api.receiveCheque({ ...f, amount: Number(f.amount), branch: f.branch || undefined, notes: f.notes || undefined }),
    onSuccess: (c) => onDone(`Cheque ${c.cheque_no} for ${money(c.amount)} entered; bank it on ${fmtDay(c.cheque_date)}`),
    onError: (e) => setErr(errText(e, "Could not enter the cheque")),
  });
  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" role="dialog" aria-modal="true" aria-label="Receive a cheque">
      <div className="h-full w-full overflow-y-auto bg-white p-6 shadow-xl">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-lg font-bold text-ink-900">Receive a cheque</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="space-y-3">
          <Field label="Student">
            <StudentPicker value={student} onChange={(s) => { setStudent(s); setF({ ...f, invoice_id: "" }); }} />
          </Field>
          {student && (
            <Field label="For">
              <Select value={f.invoice_id} onChange={(v) => { const i = open.find((x) => x.id === v); setF({ ...f, invoice_id: v, amount: i ? String(Number(i.amount) - Number(i.amount_paid)) : f.amount }); }}>
                <option value="">{invQ.isLoading ? "Loading…" : open.length ? "Choose the invoice…" : "Nothing outstanding"}</option>
                {open.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.title} · owes {money(Number(i.amount) - Number(i.amount_paid))}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Cheque no.">
              <input value={f.cheque_no} onChange={(e) => setF({ ...f, cheque_no: e.target.value.replace(/[^0-9A-Za-z-]/g, "").slice(0, 20) })} className={inp} />
            </Field>
            <Field label="Cheque date">
              <input type="date" value={f.cheque_date} onChange={(e) => setF({ ...f, cheque_date: e.target.value })} className={inp} />
            </Field>
            <Field label="Bank">
              <input value={f.bank_name} onChange={(e) => setF({ ...f, bank_name: e.target.value })} maxLength={120} placeholder="e.g. SBI" className={inp} />
            </Field>
            <Field label="Branch">
              <input value={f.branch} onChange={(e) => setF({ ...f, branch: e.target.value })} maxLength={120} className={inp} />
            </Field>
            <Field label="Amount (₹)" hint={inv ? `Owes ${money(Number(inv.amount) - Number(inv.amount_paid))}` : undefined}>
              <input type="number" min={1} value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} className={inp} />
            </Field>
          </div>
        </div>
        {err && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
          <button type="button" disabled={save.isPending || !f.invoice_id || !f.cheque_no || !f.bank_name || !(Number(f.amount) > 0)} onClick={() => save.mutate()} className={btnPrimary}>
            {save.isPending ? "Saving…" : "Enter cheque"}
          </button>
        </div>
      </div>
    </div>
  );
}
