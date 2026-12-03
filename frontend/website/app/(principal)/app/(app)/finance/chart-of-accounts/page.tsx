"use client";

import { useState } from "react";
import Link from "@principal/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type LedgerAccount, type LedgerAccountType } from "@skolar/api";
import { Plus, X } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { nonNegativeAmount, OPENING_HINT } from "@principal/lib/amount-input";
import {
  btnGhost, btnPrimary, drcr, errText, Failed, Field, Heading, inp, Loading, Panel, Select, TYPE_LABEL, useLedgerAccounts,
} from "@principal/lib/ledger-ui";

/**
 * Chart of Accounts: every account the school's books use, grouped as assets, liabilities, capital, income and
 * expenses, with each one's balance today. The accounts the automatic postings rely on (cash, bank, fee income,
 * salaries) can be renamed but not disabled; the ones made from Finance > Create Finance Account and the income and
 * expense heads take their opening balance from there.
 */

type Draft = {
  id?: string;
  code: string;
  name: string;
  acc_type: LedgerAccountType;
  group_name: string;
  is_cash_bank: boolean;
  side: "debit" | "credit";
  opening: string;
  opening_date: string;
  system?: boolean;
  from_finance?: boolean;
};

const blank: Draft = { code: "", name: "", acc_type: "expense", group_name: "", is_cash_bank: false, side: "debit", opening: "", opening_date: "" };

export default function ChartOfAccountsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useLedgerAccounts();
  const [draft, setDraft] = useState<Draft | null>(null);
  // Said at the box when a negative is typed or pasted (BUG-241).
  const [openingNote, setOpeningNote] = useState("");
  const [showOff, setShowOff] = useState(false);

  const save = useMutation({
    mutationFn: (d: Draft) => {
      // The opening balance is asked for, not assumed: 0 is a real answer, a blank
      // is not (Principal BUG-86). An amount needs the date it is as of; the API
      // holds the same rules.
      if (!d.from_finance) {
        if (d.opening.trim() === "") throw new Error("Enter the opening balance (0 if the account starts empty)");
        const n = Number(d.opening);
        if (!Number.isFinite(n) || n < 0) throw new Error("The opening balance is an amount of 0 or more");
        if (n > 0 && !d.opening_date) throw new Error("Give the date the opening balance is as of");
        if (d.opening_date && d.opening_date > new Date().toLocaleDateString("en-CA")) throw new Error("The opening balance date cannot be in the future");
      }
      const amt = Number(d.opening) || 0;
      const body = {
        code: d.code.trim(), name: d.name.trim(), acc_type: d.acc_type, group_name: d.group_name.trim(),
        is_cash_bank: d.acc_type === "asset" && d.is_cash_bank,
        ...(d.from_finance ? {} : { opening_debit: d.side === "debit" ? amt : 0, opening_credit: d.side === "credit" ? amt : 0, opening_date: d.opening_date || null }),
      };
      return d.id ? api.updateLedgerAccount(d.id, body) : api.createLedgerAccount(body);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["ledger"] });
      setDraft(null);
      notify("Account saved");
    },
    onError: (e) => notify(e instanceof Error && !("error" in e) ? e.message : errText(e, "Could not save the account")),
  });
  const toggle = useMutation({
    mutationFn: (a: LedgerAccount) => api.updateLedgerAccount(a.id, { active: !a.active }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["ledger"] }),
    onError: (e) => notify(errText(e, "Could not change the account")),
  });

  const edit = (a: LedgerAccount) => {
    setOpeningNote("");
    setDraft({
      id: a.id, code: a.code, name: a.name, acc_type: a.acc_type, group_name: a.group_name, is_cash_bank: a.is_cash_bank,
      side: a.opening_credit > 0 ? "credit" : "debit", opening: String(a.opening_debit || a.opening_credit || 0),
      opening_date: a.opening_date ?? "", system: a.system, from_finance: a.from_finance,
    });
  };

  const accounts = (q.data ?? []).filter((a) => showOff || a.active);
  const off = (q.data ?? []).filter((a) => !a.active).length;

  return (
    <div className="w-full space-y-5">
      <Heading
        title="Chart of Accounts"
        action={
          <button type="button" onClick={() => { setOpeningNote(""); setDraft({ ...blank }); }} className={btnPrimary}>
            <Plus className="h-4 w-4" /> New Account
          </button>
        }
      />
      {q.isLoading ? (
        <Loading />
      ) : q.isError ? (
        <Failed error={q.error} />
      ) : (
        <>
          {off > 0 && (
            <label className="flex items-center gap-2 text-sm text-slate-600">
              <input type="checkbox" checked={showOff} onChange={(e) => setShowOff(e.target.checked)} /> Show {off} disabled account{off === 1 ? "" : "s"}
            </label>
          )}
          {(Object.keys(TYPE_LABEL) as LedgerAccountType[]).map((t) => {
            const rows = accounts.filter((a) => a.acc_type === t);
            if (!rows.length) return null;
            const groups = [...new Set(rows.map((a) => a.group_name || "Other"))];
            return (
              <Panel key={t} title={TYPE_LABEL[t]}>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] text-sm">
                    <thead>
                      <tr className="text-left text-xs font-semibold text-slate-500">
                        <th className="w-20 py-2 pr-3">Code</th>
                        <th className="py-2 pr-3">Account</th>
                        <th className="py-2 pr-3 text-right">Opening</th>
                        <th className="py-2 pr-3 text-right">Balance today</th>
                        <th className="w-40 py-2 text-right">Actions</th>
                      </tr>
                    </thead>
                    {groups.map((g) => (
                      <tbody key={g} className="divide-y divide-slate-100">
                        <tr>
                          <td colSpan={5} className="pb-1 pt-4 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{g}</td>
                        </tr>
                        {rows
                          .filter((a) => (a.group_name || "Other") === g)
                          .map((a) => (
                            <tr key={a.id} className={a.active ? "" : "opacity-50"}>
                              <td className="py-2.5 pr-3 font-mono text-xs text-slate-500">{a.code}</td>
                              <td className="py-2.5 pr-3">
                                <Link href={`/finance/ledger?account=${a.id}`} className="font-semibold text-ink-900 hover:text-brand-700">
                                  {a.name}
                                </Link>
                                <span className="ml-2 inline-flex gap-1">
                                  {a.is_cash_bank && <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-semibold text-sky-700">Cash / bank</span>}
                                  {a.system && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">Automatic postings</span>}
                                  {a.from_finance && <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700">From Finance records</span>}
                                </span>
                              </td>
                              <td className="py-2.5 pr-3 text-right tabular-nums text-slate-500">{drcr(a.opening_debit - a.opening_credit)}</td>
                              <td className="py-2.5 pr-3 text-right font-semibold tabular-nums text-ink-900">{drcr(a.balance)}</td>
                              <td className="py-2.5 text-right">
                                <button type="button" onClick={() => edit(a)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">
                                  Edit
                                </button>
                                {!a.system && (
                                  <button type="button" onClick={() => toggle.mutate(a)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100">
                                    {a.active ? "Disable" : "Enable"}
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    ))}
                    <tfoot>
                      <tr className="border-t border-slate-200 font-semibold">
                        <td colSpan={3} className="py-2.5 pr-3 text-right text-slate-500">Total {TYPE_LABEL[t].toLowerCase()}</td>
                        <td className="py-2.5 pr-3 text-right tabular-nums text-ink-900">
                          {drcr(rows.reduce((s, a) => s + a.balance, 0))}
                        </td>
                        <td />
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </Panel>
            );
          })}
        </>
      )}

      {draft && (
        <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" role="dialog" aria-modal="true" aria-label={draft.id ? "Edit account" : "New account"}>
          <form
            className="h-full w-full overflow-y-auto bg-white p-6 shadow-xl"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.code.trim() || !draft.name.trim()) return notify("Code and name are required");
              save.mutate(draft);
            }}
          >
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-lg font-bold text-ink-900">{draft.id ? "Edit account" : "New account"}</h2>
              <button type="button" onClick={() => setDraft(null)} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid gap-4 sm:grid-cols-[120px_1fr]">
              <Field label="Code">
                <input value={draft.code} onChange={(e) => setDraft({ ...draft, code: e.target.value })} maxLength={20} placeholder="5106" className={inp} />
              </Field>
              <Field label="Name">
                <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={120} placeholder="e.g. Sports Expenses" className={inp} />
              </Field>
            </div>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field label="Type" hint={draft.system ? "Used by automatic postings; the type is fixed." : undefined}>
                <Select value={draft.acc_type} onChange={(v) => setDraft({ ...draft, acc_type: v as LedgerAccountType })}>
                  {(Object.keys(TYPE_LABEL) as LedgerAccountType[]).map((t) => (
                    <option key={t} value={t} disabled={draft.system && t !== draft.acc_type}>
                      {TYPE_LABEL[t]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Group">
                <input value={draft.group_name} onChange={(e) => setDraft({ ...draft, group_name: e.target.value })} maxLength={60} placeholder="e.g. Running Costs" className={inp} list="ledger-groups" />
                <datalist id="ledger-groups">
                  {[...new Set((q.data ?? []).map((a) => a.group_name).filter(Boolean))].map((g) => (
                    <option key={g} value={g} />
                  ))}
                </datalist>
              </Field>
            </div>
            {draft.acc_type === "asset" && (
              <label className="mt-4 flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={draft.is_cash_bank} onChange={(e) => setDraft({ ...draft, is_cash_bank: e.target.checked })} />
                This is cash or a bank account (receipts, payments and contras go through it)
              </label>
            )}
            {draft.from_finance ? (
              <p className="mt-4 rounded-xl bg-violet-50 px-3 py-2 text-xs text-violet-700">
                This account comes from Finance records; its opening balance is set in Accounts &gt; Bank & Cash Accounts.
              </p>
            ) : (
              <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_120px_1fr]">
                <Field label="Opening balance *" hint={openingNote ? undefined : OPENING_HINT}>
                  {/* No minus sign can be typed or pasted (Principal BUG-241), and the box says so; the API refuses one too. */}
                  <input {...nonNegativeAmount(draft.opening, (v) => setDraft({ ...draft, opening: v }), undefined, setOpeningNote)} placeholder="0.00" aria-invalid={!!openingNote} className={`${inp} ${openingNote ? "border-rose-300" : ""}`} />
                  {openingNote && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">{openingNote}</p>}
                </Field>
                <Field label="Side">
                  <Select value={draft.side} onChange={(v) => setDraft({ ...draft, side: v as Draft["side"] })}>
                    <option value="debit">Dr</option>
                    <option value="credit">Cr</option>
                  </Select>
                </Field>
                <Field label={Number(draft.opening) > 0 ? "As on *" : "As on"}>
                  <input type="date" value={draft.opening_date} max={new Date().toLocaleDateString("en-CA")} onChange={(e) => setDraft({ ...draft, opening_date: e.target.value })} className={inp} />
                </Field>
              </div>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setDraft(null)} className={btnGhost}>
                Cancel
              </button>
              <button type="submit" disabled={save.isPending} className={btnPrimary}>
                {save.isPending ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </div>
      )}
      <Toast message={toast} />
    </div>
  );
}
