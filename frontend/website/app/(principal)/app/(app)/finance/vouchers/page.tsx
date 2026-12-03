"use client";

import { Fragment, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type JournalEntry, type LedgerAccount, type VoucherType } from "@skolar/api";
import { ChevronDown, ChevronRight, Download, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import {
  AccountOptions, btnGhost, btnPrimary, downloadCsv, errText, Failed, Field, fmtDay, fyStart, Heading, inp, Loading, money, Panel, Select,
  today, useLedgerAccounts, VOUCHER_LABEL, VOUCHER_STYLE,
} from "@principal/lib/ledger-ui";

/**
 * Vouchers: every entry in the books, newest first, and the form for a new one. A receipt brings money into cash or
 * a bank, a payment takes it out, a contra moves it between them, and a journal is anything else (a depreciation, an
 * adjustment). Entries posted automatically from fee payments, refunds, payslips and the Finance records are listed
 * with where they came from; they are corrected at that source. A wrong voucher is reversed, not edited.
 */

const PAGE = 50;
type Line = { account_id: string; debit: string; credit: string; memo: string };
const emptyLine = (): Line => ({ account_id: "", debit: "", credit: "", memo: "" });

export default function VouchersPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const accountsQ = useLedgerAccounts();
  const [f, setF] = useState({ from: fyStart(), to: today(), voucher_type: "", source: "", q: "" });
  const [applied, setApplied] = useState(f);
  const [limit, setLimit] = useState(PAGE);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [composing, setComposing] = useState<VoucherType | null>(null);
  const [reverse, setReverse] = useState<JournalEntry | null>(null);

  const listQ = useQuery({
    queryKey: ["ledger", "entries", applied, limit],
    queryFn: () =>
      api.journalEntries({
        from: applied.from || undefined, to: applied.to || undefined, q: applied.q || undefined, limit,
        voucher_type: (applied.voucher_type || undefined) as VoucherType | undefined,
        source: (applied.source || undefined) as "manual" | "automatic" | undefined,
      }),
  });

  const rev = useMutation({
    mutationFn: (e: JournalEntry) => api.reverseJournalEntry(e.id),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["ledger"] });
      setReverse(null);
      notify(`Reversed with entry ${r.entry_no}`);
    },
    onError: (e) => notify(errText(e, "Could not reverse the entry")),
  });

  const items = listQ.data?.items ?? [];
  const exportCsv = () =>
    downloadCsv(
      `vouchers-${applied.from}-to-${applied.to}`,
      ["No.", "Date", "Type", "Narration", "Reference", "Source", "Account", "Debit", "Credit"],
      items.flatMap((e) => e.lines.map((l) => [e.entry_no, e.entry_date, VOUCHER_LABEL[e.voucher_type], e.narration, e.reference, e.source_label ?? "Voucher", `${l.account_code} ${l.account_name}`, l.debit || "", l.credit || ""])),
    );

  return (
    <div className="w-full space-y-5">
      <Heading
        title="Vouchers"
        action={
          <div className="flex flex-wrap gap-2">
            {(["receipt", "payment", "contra", "journal"] as VoucherType[]).map((t) => (
              <button key={t} type="button" onClick={() => setComposing(t)} className={t === "receipt" ? btnPrimary : btnGhost}>
                <Plus className="h-4 w-4" /> {VOUCHER_LABEL[t]}
              </button>
            ))}
          </div>
        }
      />

      <Panel>
        <form
          className="grid gap-3 lg:grid-cols-[1fr_1fr_1fr_1fr_2fr_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            setApplied(f);
            setLimit(PAGE);
          }}
        >
          <Field label="From">
            <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} className={inp} />
          </Field>
          <Field label="To">
            <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} className={inp} />
          </Field>
          <Field label="Type">
            <Select value={f.voucher_type} onChange={(v) => setF({ ...f, voucher_type: v })}>
              <option value="">All types</option>
              {(Object.keys(VOUCHER_LABEL) as VoucherType[]).map((t) => (
                <option key={t} value={t}>
                  {VOUCHER_LABEL[t]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Entered">
            <Select value={f.source} onChange={(v) => setF({ ...f, source: v })}>
              <option value="">All</option>
              <option value="manual">By hand</option>
              <option value="automatic">Automatic</option>
            </Select>
          </Field>
          <Field label="Search">
            <span className="relative block">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} placeholder="Narration, reference or entry no." className={`${inp} pl-10`} />
            </span>
          </Field>
          <div className="flex items-end">
            <button type="submit" className={btnPrimary}>
              Show
            </button>
          </div>
        </form>
      </Panel>

      <Panel
        title={listQ.data ? `${listQ.data.total} entr${listQ.data.total === 1 ? "y" : "ies"}` : "Entries"}
        action={
          items.length > 0 && (
            <button type="button" onClick={exportCsv} className={btnGhost}>
              <Download className="h-4 w-4" /> Export
            </button>
          )
        }
      >
        {listQ.isLoading ? (
          <Loading />
        ) : listQ.isError ? (
          <Failed error={listQ.error} />
        ) : items.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">No entries in this period.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="w-8 rounded-l-xl px-3 py-3" />
                  <th className="px-3 py-3">No.</th>
                  <th className="px-3 py-3">Date</th>
                  <th className="px-3 py-3">Type</th>
                  <th className="px-3 py-3">Narration</th>
                  <th className="px-3 py-3">Reference</th>
                  <th className="px-3 py-3 text-right">Amount</th>
                  <th className="rounded-r-xl px-3 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((e) => {
                  const isOpen = open.has(e.id);
                  return (
                    <Fragment key={e.id}>
                      <tr className="hover:bg-slate-50/60">
                        <td className="px-3 py-3">
                          <button
                            type="button"
                            aria-label={isOpen ? "Hide lines" : "Show lines"}
                            aria-expanded={isOpen}
                            onClick={() => {
                              const n = new Set(open);
                              if (isOpen) n.delete(e.id);
                              else n.add(e.id);
                              setOpen(n);
                            }}
                            className="rounded p-0.5 text-slate-400 hover:bg-slate-100"
                          >
                            {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                          </button>
                        </td>
                        <td className="px-3 py-3 font-mono text-xs text-slate-500">{e.entry_no}</td>
                        <td className="whitespace-nowrap px-3 py-3 text-ink-700">{fmtDay(e.entry_date)}</td>
                        <td className="px-3 py-3">
                          <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${VOUCHER_STYLE[e.voucher_type]}`}>{VOUCHER_LABEL[e.voucher_type]}</span>
                        </td>
                        <td className="px-3 py-3 text-ink-800">
                          {e.narration || "—"}
                          <span className="mt-0.5 block text-xs text-slate-400">
                            {e.source_label ? `Automatic · ${e.source_label}` : e.reverses_id ? "Reversal" : "Entered by hand"}
                            {e.reversed && " · reversed"}
                          </span>
                        </td>
                        <td className="px-3 py-3 text-slate-600">{e.reference ?? "—"}</td>
                        <td className={`whitespace-nowrap px-3 py-3 text-right font-semibold tabular-nums ${e.reversed ? "text-slate-400 line-through" : "text-ink-900"}`}>{money(e.amount)}</td>
                        <td className="px-3 py-3 text-right">
                          {!e.automatic && !e.reversed && !e.reverses_id && (
                            <button type="button" onClick={() => setReverse(e)} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50">
                              <RotateCcw className="h-3.5 w-3.5" /> Reverse
                            </button>
                          )}
                        </td>
                      </tr>
                      {isOpen && (
                        <tr className="bg-slate-50/50">
                          <td />
                          <td colSpan={7} className="px-3 pb-3">
                            <table className="w-full text-xs">
                              <thead>
                                <tr className="text-left text-slate-400">
                                  <th className="py-1.5 font-medium">Account</th>
                                  <th className="py-1.5 font-medium">Memo</th>
                                  <th className="py-1.5 text-right font-medium">Debit</th>
                                  <th className="py-1.5 text-right font-medium">Credit</th>
                                </tr>
                              </thead>
                              <tbody>
                                {e.lines.map((l) => (
                                  <tr key={l.id}>
                                    <td className="py-1 text-ink-800">
                                      <span className="font-mono text-slate-400">{l.account_code}</span> {l.account_name}
                                    </td>
                                    <td className="py-1 text-slate-500">{l.memo ?? ""}</td>
                                    <td className="py-1 text-right tabular-nums">{l.debit ? money(l.debit) : ""}</td>
                                    <td className="py-1 text-right tabular-nums">{l.credit ? money(l.credit) : ""}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            {listQ.data && items.length < listQ.data.total && (
              <div className="pt-4 text-center">
                <button type="button" onClick={() => setLimit(limit + PAGE)} className={btnGhost}>
                  Show {Math.min(PAGE, listQ.data.total - items.length)} more
                </button>
              </div>
            )}
          </div>
        )}
      </Panel>

      {composing && accountsQ.data && (
        <VoucherForm
          type={composing}
          accounts={accountsQ.data}
          onClose={() => setComposing(null)}
          onSaved={(e) => {
            qc.invalidateQueries({ queryKey: ["ledger"] });
            setComposing(null);
            notify(`${VOUCHER_LABEL[e.voucher_type]} voucher ${e.entry_no} saved`);
          }}
        />
      )}
      {reverse && (
        <ConfirmModal
          title={`Reverse entry ${reverse.entry_no}`}
          message={`A mirror entry dated today will cancel ${money(reverse.amount)} "${reverse.narration || VOUCHER_LABEL[reverse.voucher_type]}". Both stay in the books.`}
          confirmLabel={rev.isPending ? "Reversing…" : "Reverse"}
          tone="danger"
          onClose={() => setReverse(null)}
          onConfirm={() => rev.mutate(reverse)}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}

/**
 * A new voucher. Receipts, payments and contras are one amount between two accounts; a journal is any number of
 * debit and credit lines that add up to the same total.
 */
function VoucherForm({ type, accounts, onClose, onSaved }: { type: VoucherType; accounts: LedgerAccount[]; onClose: () => void; onSaved: (e: JournalEntry) => void }) {
  const cash = useMemo(() => accounts.filter((a) => a.active && a.is_cash_bank), [accounts]);
  const [vt, setVt] = useState<VoucherType>(type);
  const [date, setDate] = useState(today());
  const [narration, setNarration] = useState("");
  const [reference, setReference] = useState("");
  const [money1, setMoney1] = useState(cash[0]?.id ?? "");
  const [other, setOther] = useState("");
  const [amount, setAmount] = useState("");
  const [lines, setLines] = useState<Line[]>([emptyLine(), emptyLine()]);
  const [err, setErr] = useState("");

  const dr = lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
  const cr = lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);

  const save = useMutation({
    mutationFn: () => {
      let body;
      if (vt === "journal") {
        body = lines
          .filter((l) => l.account_id && (Number(l.debit) || Number(l.credit)))
          .map((l) => ({ account_id: l.account_id, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, memo: l.memo || null }));
      } else {
        const amt = Number(amount) || 0;
        // receipt: money in (Dr cash/bank, Cr other); payment: money out (Dr other, Cr cash/bank);
        // contra: from `money1` to `other`, both cash/bank (Dr destination, Cr source).
        body =
          vt === "receipt"
            ? [{ account_id: money1, debit: amt }, { account_id: other, credit: amt }]
            : vt === "payment"
              ? [{ account_id: other, debit: amt }, { account_id: money1, credit: amt }]
              : [{ account_id: other, debit: amt }, { account_id: money1, credit: amt }];
      }
      return api.createJournalEntry({ voucher_type: vt, entry_date: date, narration, reference: reference || null, lines: body });
    },
    onSuccess: onSaved,
    onError: (e) => setErr(errText(e, "Could not save the voucher")),
  });

  const submit = () => {
    setErr("");
    if (!date) return setErr("Pick the date");
    if (vt === "journal") {
      const used = lines.filter((l) => l.account_id && (Number(l.debit) || Number(l.credit)));
      if (used.length < 2) return setErr("A journal needs at least two lines with an account and an amount");
      if (used.some((l) => Number(l.debit) && Number(l.credit))) return setErr("Each line is either a debit or a credit");
      if (Math.round(dr * 100) !== Math.round(cr * 100)) return setErr(`Debits (${money(dr)}) and credits (${money(cr)}) must be equal`);
    } else {
      if (!money1 || !other) return setErr("Pick both accounts");
      if (money1 === other) return setErr("Pick two different accounts");
      if (!(Number(amount) > 0)) return setErr("Enter the amount");
    }
    save.mutate();
  };

  const otherLabel = vt === "receipt" ? "Received for" : vt === "payment" ? "Paid for" : "To";
  const moneyLabel = vt === "receipt" ? "Into" : vt === "payment" ? "Paid from" : "From";

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" role="dialog" aria-modal="true" aria-label="New voucher">
      <div className="h-full w-full overflow-y-auto bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-bold text-ink-900">New voucher</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mb-5 flex flex-wrap gap-2">
          {(Object.keys(VOUCHER_LABEL) as VoucherType[]).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={vt === t}
              onClick={() => {
                setVt(t);
                setOther("");
                setErr("");
              }}
              className={`h-9 rounded-xl border px-4 text-sm font-medium ${vt === t ? "border-brand-500 bg-brand-50/50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}
            >
              {VOUCHER_LABEL[t]}
            </button>
          ))}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Date">
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inp} />
          </Field>
          <Field label="Reference" hint="Cheque, bill or receipt number">
            <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={80} className={inp} />
          </Field>
        </div>

        {vt === "journal" ? (
          <div className="mt-4 space-y-2">
            {lines.map((l, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]">
                <Select value={l.account_id} onChange={(v) => setLines(lines.map((x, j) => (j === i ? { ...x, account_id: v } : x)))}>
                  <option value="">Account…</option>
                  <AccountOptions accounts={accounts} />
                </Select>
                <input type="number" min={0} step="0.01" placeholder="Debit" value={l.debit} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, debit: e.target.value, credit: e.target.value ? "" : x.credit } : x)))} className={inp} />
                <input type="number" min={0} step="0.01" placeholder="Credit" value={l.credit} onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, credit: e.target.value, debit: e.target.value ? "" : x.debit } : x)))} className={inp} />
                <button type="button" disabled={lines.length <= 2} onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove line" className="grid h-11 w-11 place-items-center rounded-xl text-slate-400 hover:bg-slate-100 disabled:opacity-30">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-sm">
              <button type="button" onClick={() => setLines([...lines, emptyLine()])} className="font-semibold text-brand-700 hover:underline">
                + Add line
              </button>
              <span className={Math.round(dr * 100) === Math.round(cr * 100) ? "text-emerald-600" : "text-rose-600"}>
                Debit {money(dr)} · Credit {money(cr)}
                {Math.round(dr * 100) !== Math.round(cr * 100) && ` · difference ${money(Math.abs(dr - cr))}`}
              </span>
            </div>
          </div>
        ) : (
          <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_1fr_160px]">
            <Field label={moneyLabel}>
              <Select value={money1} onChange={setMoney1}>
                <option value="">Cash or bank…</option>
                {cash.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.code} · {a.name}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={otherLabel}>
              <Select value={other} onChange={setOther}>
                <option value="">Account…</option>
                {vt === "contra" ? (
                  cash.filter((a) => a.id !== money1).map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} · {a.name}
                    </option>
                  ))
                ) : (
                  <AccountOptions accounts={accounts} filter={(a) => !a.is_cash_bank} />
                )}
              </Select>
            </Field>
            <Field label="Amount">
              <input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" className={inp} />
            </Field>
          </div>
        )}

        <div className="mt-4">
          <Field label="Narration">
            <textarea value={narration} onChange={(e) => setNarration(e.target.value)} rows={2} maxLength={2000} placeholder="What this is for" className={`${inp} h-auto py-2.5`} />
          </Field>
        </div>
        {err && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onClose} className={btnGhost}>
            Cancel
          </button>
          <button type="button" onClick={submit} disabled={save.isPending} className={btnPrimary}>
            {save.isPending ? "Saving…" : `Save ${VOUCHER_LABEL[vt].toLowerCase()}`}
          </button>
        </div>
      </div>
    </div>
  );
}
