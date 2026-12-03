"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { useModuleRecords, type ModuleRow } from "@principal/lib/records";

/**
 * The Finance module's single source of truth.
 *
 * Accounts, income, expense and transfers each live in the generic per-school
 * record store (`/api/erp/records/<module>`); this file is what turns those four
 * lists into the numbers the reporting screens quote. Before it, Record Income /
 * Record Expense pushed rows into `useState` and Account Statement, Daily
 * Register and Profit & Loss printed hard-coded constants, so nothing a school
 * entered ever reached a report and the three reports disagreed with each other.
 *
 * Every screen in Finance now reads its accounts from `useFinanceAccounts` and
 * its figures from `useFinanceLedger`, so a voucher saved on one screen moves
 * the balance on all of them.
 */
export const FIN_ACCOUNT_MODULE = "fin-account";
export const FIN_INCOME_MODULE = "fin-income";
export const FIN_EXPENSE_MODULE = "fin-expense";
export const FIN_TRANSFER_MODULE = "fin-transfer";

export type FinanceAccountData = { name: string; type: string; balance: number; startDate: string; enabled: boolean };
export type FinanceIncomeData = { head: string; from: string; account: string; amount: number; date: string; remarks: string };
export type FinanceExpenseData = { voucherNo: number; head: string; for: string; account: string; amount: number; date: string; remarks: string };
export type FinanceTransferData = { amount: number; from: string; to: string; createDate: string; valueDate: string; remarks: string };

/** Account names a screen offers when the school has not defined any yet. */
// Only cash: every school has a cash box. This used to offer "Pri account",
// "Paytm/payphon" and "SBI Bank" — another school's accounts — to every new one.
export const DEFAULT_ACCOUNTS = ["Cash"];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-07-05" → "05 Jul, 2026". Anything unparseable is passed through. */
export function fmtDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return iso || "—";
  return `${m[3]} ${MONTHS[Number(m[2]) - 1] ?? ""}, ${m[1]}`;
}
export function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

export type Account = { id: string; name: string; type: string; opening: number; startDate: string; enabled: boolean };

/** Finance accounts for the school, newest first, plus the built-in fallbacks. */
export function useFinanceAccounts() {
  const store = useModuleRecords<FinanceAccountData>(FIN_ACCOUNT_MODULE);
  const accounts = useMemo<Account[]>(
    () => store.rows.map((r) => ({
      id: r.id,
      name: String(r.data.name ?? ""),
      type: String(r.data.type ?? ""),
      opening: Number(r.data.balance) || 0,
      startDate: String(r.data.startDate ?? ""),
      enabled: r.data.enabled !== false,
    })).filter((a) => a.name),
    [store.rows],
  );
  // A school with no accounts defined would otherwise get empty pickers on every
  // voucher screen, so the built-ins stand in (opening balance 0) until it does.
  // Once it has defined its own they replace the built-ins outright: a phantom
  // account with a zero opening balance would fail every transfer for no reason.
  const names = useMemo(() => {
    const own = Array.from(new Set(accounts.filter((a) => a.enabled).map((a) => a.name)));
    return own.length ? own : DEFAULT_ACCOUNTS;
  }, [accounts]);
  const openingOf = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of accounts) m.set(a.name, (m.get(a.name) ?? 0) + a.opening);
    return (name: string) => m.get(name) ?? 0;
  }, [accounts]);
  return { ...store, accounts, names, openingOf };
}

export type LedgerEntry = {
  id: string;
  date: string;          // ISO, sortable
  account: string;
  particulars: string;
  head: string;
  kind: "income" | "expense" | "transfer";
  debit: number;         // money out of `account`
  credit: number;        // money into `account`
};

function toEntries(
  income: ModuleRow<FinanceIncomeData>[],
  expense: ModuleRow<FinanceExpenseData>[],
  transfer: ModuleRow<FinanceTransferData>[],
): LedgerEntry[] {
  const out: LedgerEntry[] = [];
  for (const r of income) {
    out.push({
      id: r.id, date: String(r.data.date ?? "").slice(0, 10), account: String(r.data.account ?? ""),
      particulars: String(r.data.from || r.data.head || "Income"), head: String(r.data.head ?? ""),
      kind: "income", debit: 0, credit: Number(r.data.amount) || 0,
    });
  }
  for (const r of expense) {
    out.push({
      id: r.id, date: String(r.data.date ?? "").slice(0, 10), account: String(r.data.account ?? ""),
      particulars: String(r.data.for || r.data.head || "Expense"), head: String(r.data.head ?? ""),
      kind: "expense", debit: Number(r.data.amount) || 0, credit: 0,
    });
  }
  // A transfer is two ledger lines — out of source, into destination — which is
  // what keeps the total across accounts unchanged.
  for (const r of transfer) {
    const amt = Number(r.data.amount) || 0;
    const when = String(r.data.valueDate || r.data.createDate || "").slice(0, 10);
    out.push({ id: r.id + ":out", date: when, account: String(r.data.from ?? ""), particulars: `Transfer to ${r.data.to}`, head: "Transfer", kind: "transfer", debit: amt, credit: 0 });
    out.push({ id: r.id + ":in", date: when, account: String(r.data.to ?? ""), particulars: `Transfer from ${r.data.from}`, head: "Transfer", kind: "transfer", debit: 0, credit: amt });
  }
  return out.sort((a, b) => (a.date === b.date ? a.id.localeCompare(b.id) : a.date.localeCompare(b.date)));
}

export type StatementRow = LedgerEntry & { balance: number };

/**
 * Every finance movement of the school, with the helpers the reports need.
 * `balanceOf` is opening + credits − debits for that account, so the closing
 * figure of a full statement equals the account balance by construction.
 */
export function useFinanceLedger() {
  const accountsQ = useFinanceAccounts();
  const incomeQ = useModuleRecords<FinanceIncomeData>(FIN_INCOME_MODULE);
  const expenseQ = useModuleRecords<FinanceExpenseData>(FIN_EXPENSE_MODULE);
  const transferQ = useModuleRecords<FinanceTransferData>(FIN_TRANSFER_MODULE);

  const entries = useMemo(
    () => toEntries(incomeQ.rows, expenseQ.rows, transferQ.rows),
    [incomeQ.rows, expenseQ.rows, transferQ.rows],
  );

  // An account's balance is the ledger's: fee receipts, admission payments,
  // refunds and salaries post there, not to these records, so a balance worked
  // out from the records alone left the fee cash out of "Cash". The records are
  // the fallback until the ledger has answered (or for a login without books).
  // Keyed on the records too, so saving an income, expense or transfer here
  // re-reads the books (the ledger posts it on the next read).
  const recordsSig = `${entries.length}:${entries.reduce((t, e) => t + e.debit - e.credit, 0)}:${accountsQ.names.join("|")}`;
  const booksQ = useQuery({ queryKey: ["ledger-accounts", recordsSig], queryFn: () => api.ledgerAccounts(), retry: false });
  const booked = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of booksQ.data ?? []) if (a.finance_key) m.set(a.finance_key, a.balance);
    return m;
  }, [booksQ.data]);
  const balanceOf = useMemo(() => (name: string) => {
    const fromBooks = booked.get(name.trim().toLowerCase());
    if (fromBooks !== undefined) return fromBooks;
    let b = accountsQ.openingOf(name);
    for (const e of entries) if (e.account === name) b += e.credit - e.debit;
    return b;
  }, [entries, accountsQ, booked]);

  /** Balance of `account` immediately before `from` (ISO, optional). */
  const openingFor = useMemo(() => (name: string, from?: string) => {
    let b = accountsQ.openingOf(name);
    for (const e of entries) if (e.account === name && (!from || e.date < from)) b += e.credit - e.debit;
    return b;
  }, [entries, accountsQ]);

  /** The rows of an account statement, each carrying the running balance. */
  const statement = useMemo(() => (name: string, from?: string, to?: string): { opening: number; rows: StatementRow[]; closing: number } => {
    let running = openingFor(name, from);
    const opening = running;
    const rows: StatementRow[] = [];
    for (const e of entries) {
      if (e.account !== name) continue;
      if (from && e.date < from) continue;
      if (to && e.date > to) continue;
      running += e.credit - e.debit;
      rows.push({ ...e, balance: running });
    }
    return { opening, rows, closing: running };
  }, [entries, openingFor]);

  /** Income / expense / net over a period — Transfers move money between the
   *  school's own accounts and are not income or expense, so they are excluded. */
  const profitAndLoss = useMemo(() => (from?: string, to?: string) => {
    let income = 0, expense = 0;
    for (const e of entries) {
      if (e.kind === "transfer") continue;
      if (from && e.date < from) continue;
      if (to && e.date > to) continue;
      if (e.kind === "income") income += e.credit; else expense += e.debit;
    }
    return { income, expense, net: income - expense };
  }, [entries]);

  return {
    ...accountsQ,
    entries,
    balanceOf,
    openingFor,
    statement,
    profitAndLoss,
    income: incomeQ,
    expense: expenseQ,
    transfer: transferQ,
    isLoading: accountsQ.isLoading || incomeQ.isLoading || expenseQ.isLoading || transferQ.isLoading,
  };
}
