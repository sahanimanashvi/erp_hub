"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel, Select, today, useLedgerAccounts, VOUCHER_LABEL } from "@principal/lib/ledger-ui";

/**
 * Bank Reconciliation: tick each bank entry off against the bank statement, with the date the bank shows it. What
 * is left unticked (cheques not yet cleared, deposits not yet credited) explains the difference between the books
 * and the statement; the balance the bank should show is worked out here to compare.
 */
export default function BankReconciliationPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const accountsQ = useLedgerAccounts();
  const banks = (accountsQ.data ?? []).filter((a) => a.is_cash_bank && a.active);
  const [account, setAccount] = useState("");
  const [asOf, setAsOf] = useState(today());
  const [shown, setShown] = useState<{ account: string; asOf: string } | null>(null);
  const [filter, setFilter] = useState<"open" | "all">("open");

  // Default to the first bank account (not cash in hand, which has no statement).
  useEffect(() => {
    if (!account && banks.length) setAccount((banks.find((a) => !/cash/i.test(a.name)) ?? banks[0])!.id);
  }, [account, banks]);

  const q = useQuery({
    queryKey: ["ledger", "reconciliation", shown],
    queryFn: () => api.reconciliation(shown!.account, shown!.asOf),
    enabled: !!shown,
  });
  const clear = useMutation({
    mutationFn: (v: { id: string; cleared_on: string | null; bank_ref?: string | null }) => api.clearLedgerLine(v.id, v),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ledger", "reconciliation"] }),
    onError: (e) => notify(errText(e, "Could not save")),
  });
  const r = q.data;
  const lines = (r?.lines ?? []).filter((l) => filter === "all" || !l.cleared_on || l.cleared_on > (r?.as_of ?? ""));

  return (
    <div className="w-full space-y-5">
      <Heading title="Bank Reconciliation" />
      <Panel>
        <form
          className="grid gap-3 sm:grid-cols-[2fr_1fr_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            if (account) setShown({ account, asOf });
          }}
        >
          <Field label="Bank account">
            <Select value={account} onChange={setAccount}>
              <option value="">Choose…</option>
              {banks.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.code} · {a.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Statement date">
            <input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} className={inp} />
          </Field>
          <div className="flex items-end">
            <button type="submit" disabled={!account} className={btnPrimary}>
              Show
            </button>
          </div>
        </form>
      </Panel>
      {shown && (q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : r && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: "Balance in the books", value: r.book_balance, tone: "text-ink-900" },
              { label: "Deposits not yet in the bank", value: r.uncleared_in, tone: "text-emerald-700" },
              { label: "Payments not yet out of the bank", value: r.uncleared_out, tone: "text-rose-700" },
              { label: "Balance the bank should show", value: r.bank_balance, tone: "text-brand-700" },
            ].map((c) => (
              <div key={c.label} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
                <p className="text-xs font-medium text-slate-500">{c.label}</p>
                <p className={`mt-1 text-xl font-bold tabular-nums ${c.tone}`}>{money(c.value)}</p>
              </div>
            ))}
          </div>
          <Panel
            title={`${r.account.name} · as on ${fmtDay(r.as_of)}`}
            action={
              <Select value={filter} onChange={(v) => setFilter(v as "open" | "all")} className="w-48">
                <option value="open">Not yet cleared</option>
                <option value="all">All entries</option>
              </Select>
            }
          >
            {lines.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">{filter === "open" ? "Everything has cleared." : "No entries yet."}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">Date</th>
                      <th className="px-3 py-3">No.</th>
                      <th className="px-3 py-3">Narration</th>
                      <th className="px-3 py-3 text-right">Deposit</th>
                      <th className="px-3 py-3 text-right">Withdrawal</th>
                      <th className="px-3 py-3">Cleared on</th>
                      <th className="rounded-r-xl px-3 py-3">Statement ref.</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lines.map((l) => (
                      <tr key={l.id} className={l.cleared_on ? "bg-emerald-50/30" : ""}>
                        <td className="whitespace-nowrap px-3 py-2 text-ink-700">{fmtDay(l.entry_date)}</td>
                        <td className="px-3 py-2 font-mono text-xs text-slate-500">{l.entry_no}</td>
                        <td className="px-3 py-2 text-ink-800">
                          {l.narration}
                          <span className="block text-xs text-slate-400">
                            {VOUCHER_LABEL[l.voucher_type]}
                            {l.reference && ` · ${l.reference}`}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{l.debit ? money(l.debit) : ""}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{l.credit ? money(l.credit) : ""}</td>
                        <td className="px-3 py-2">
                          <input
                            type="date"
                            aria-label={`Cleared on, entry ${l.entry_no}`}
                            defaultValue={l.cleared_on ?? ""}
                            min={l.entry_date}
                            onChange={(e) => clear.mutate({ id: l.id, cleared_on: e.target.value || null, bank_ref: l.bank_ref })}
                            className="h-9 rounded-lg border border-slate-200 px-2 text-sm"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            aria-label={`Statement reference, entry ${l.entry_no}`}
                            defaultValue={l.bank_ref ?? ""}
                            disabled={!l.cleared_on}
                            maxLength={80}
                            onBlur={(e) => l.cleared_on && e.target.value !== (l.bank_ref ?? "") && clear.mutate({ id: l.id, cleared_on: l.cleared_on, bank_ref: e.target.value || null })}
                            placeholder={l.cleared_on ? "Optional" : "Set the date first"}
                            className="h-9 w-40 rounded-lg border border-slate-200 px-2 text-sm disabled:bg-slate-50"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>
        </>
      ))}
      <Toast message={toast} />
    </div>
  );
}
