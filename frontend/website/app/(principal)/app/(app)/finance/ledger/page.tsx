"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "@principal/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Download, Printer } from "lucide-react";
import {
  AccountOptions, btnGhost, btnPrimary, downloadCsv, drcr, Failed, Field, fmtDay, fyStart, Heading, inp, Loading, money, Panel, Select,
  today, useLedgerAccounts, VOUCHER_LABEL,
} from "@principal/lib/ledger-ui";

/** Ledger: one account's entries over a period, in date order, with the running balance (Dr / Cr). */
export default function LedgerPage() {
  // useSearchParams needs a Suspense boundary for the production build.
  return (
    <Suspense fallback={<Loading />}>
      <Ledger />
    </Suspense>
  );
}

function Ledger() {
  const params = useSearchParams();
  const accountsQ = useLedgerAccounts();
  const [f, setF] = useState({ account: params.get("account") ?? "", from: fyStart(), to: today() });
  const [shown, setShown] = useState<typeof f | null>(params.get("account") ? f : null);

  // Opened from the chart of accounts with ?account=…: show it straight away.
  useEffect(() => {
    const a = params.get("account");
    if (a) {
      setF((x) => ({ ...x, account: a }));
      setShown((s) => (s ? { ...s, account: a } : { account: a, from: fyStart(), to: today() }));
    }
  }, [params]);

  const q = useQuery({
    queryKey: ["ledger", "statement", shown],
    queryFn: () => api.accountLedger(shown!.account, shown!.from || undefined, shown!.to || undefined),
    enabled: !!shown?.account,
  });
  const s = q.data;

  return (
    <div className="w-full space-y-5">
      <Heading title="Ledger" />
      <Panel>
        <form
          className="grid gap-3 lg:grid-cols-[2fr_1fr_1fr_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            if (f.from && f.to && f.from > f.to) return;
            if (f.account) setShown({ ...f });
          }}
        >
          {/* The list said nothing while it loaded, failed or was empty, so the
              page looked broken (Principal BUG-245); each case is said now, and a
              closed account's past entries can still be looked up. */}
          <Field
            label="Account"
            hint={accountsQ.isLoading ? "Loading the accounts…" : accountsQ.isError ? undefined
              : (accountsQ.data ?? []).length === 0 ? "No accounts yet. Add them in Chart of Accounts." : undefined}
          >
            <Select value={f.account} onChange={(v) => setF({ ...f, account: v })}>
              <option value="">{accountsQ.isLoading ? "Loading…" : "Choose an account…"}</option>
              <AccountOptions accounts={accountsQ.data ?? []} includeInactive />
            </Select>
            {accountsQ.isError && (
              <span className="mt-1 flex items-center gap-2 text-xs text-rose-600">
                The accounts could not be loaded: {accountsQ.error instanceof Error ? accountsQ.error.message : "try again"}.
                <button type="button" onClick={() => void accountsQ.refetch()} className="font-semibold underline">Try again</button>
              </span>
            )}
          </Field>
          <Field label="From">
            <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className={inp} />
          </Field>
          <Field label="To">
            <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className={inp} />
          </Field>
          <div className="flex items-end">
            <button type="submit" disabled={!f.account || (!!f.from && !!f.to && f.from > f.to)} title={f.from && f.to && f.from > f.to ? "From must be on or before To" : undefined} className={btnPrimary}>
              Show
            </button>
          </div>
        </form>
      </Panel>

      {shown && (q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : s && (
        <Panel
          title={`${s.account.code} · ${s.account.name}`}
          action={
            <div className="flex gap-2 print:hidden">
              <button type="button" onClick={() => window.print()} className={btnGhost}>
                <Printer className="h-4 w-4" /> Print
              </button>
              <button
                type="button"
                onClick={() =>
                  downloadCsv(`ledger-${s.account.code}-${shown.from}-to-${shown.to}`, ["Date", "No.", "Type", "Particulars", "Narration", "Debit", "Credit", "Balance"], [
                    ["", "", "", "Opening balance", "", "", "", drcr(s.opening)],
                    ...s.rows.map((r) => [r.entry_date, r.entry_no, VOUCHER_LABEL[r.voucher_type], r.particulars, r.narration, r.debit || "", r.credit || "", drcr(r.balance)]),
                  ])
                }
                className={btnGhost}
              >
                <Download className="h-4 w-4" /> Export
              </button>
            </div>
          }
        >
          <p className="mb-3 text-sm text-slate-500">
            {fmtDay(shown.from)} to {fmtDay(shown.to)}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Date</th>
                  <th className="px-3 py-3">No.</th>
                  <th className="px-3 py-3">Particulars</th>
                  <th className="px-3 py-3">Type</th>
                  <th className="px-3 py-3 text-right">Debit</th>
                  <th className="px-3 py-3 text-right">Credit</th>
                  <th className="rounded-r-xl px-3 py-3 text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <tr className="bg-slate-50/40">
                  <td className="px-3 py-2.5 text-slate-500">{fmtDay(shown.from)}</td>
                  <td />
                  <td className="px-3 py-2.5 font-semibold text-ink-800">Opening balance</td>
                  <td />
                  <td />
                  <td />
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">{drcr(s.opening)}</td>
                </tr>
                {s.rows.map((r) => (
                  <tr key={r.entry_id + r.debit + r.credit}>
                    <td className="whitespace-nowrap px-3 py-2.5 text-ink-700">{fmtDay(r.entry_date)}</td>
                    <td className="px-3 py-2.5 font-mono text-xs text-slate-500">{r.entry_no}</td>
                    <td className="px-3 py-2.5 text-ink-800">
                      {r.particulars}
                      <span className="block text-xs text-slate-400">{r.narration}</span>
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{VOUCHER_LABEL[r.voucher_type]}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.debit ? money(r.debit) : ""}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{r.credit ? money(r.credit) : ""}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums text-ink-900">{drcr(r.balance)}</td>
                  </tr>
                ))}
                {s.rows.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-slate-500">
                      No entries in this period.
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-200 font-semibold">
                  <td colSpan={4} className="px-3 py-3 text-right text-slate-500">Totals and closing balance</td>
                  <td className="px-3 py-3 text-right tabular-nums">{money(s.total_debit)}</td>
                  <td className="px-3 py-3 text-right tabular-nums">{money(s.total_credit)}</td>
                  <td className="px-3 py-3 text-right tabular-nums text-ink-900">{drcr(s.closing)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </Panel>
      ))}
    </div>
  );
}
