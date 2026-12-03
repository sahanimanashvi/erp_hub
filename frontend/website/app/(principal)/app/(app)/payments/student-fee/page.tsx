"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Invoice, type StudentRecord } from "@skolar/api";
import { ChevronDown, Search as SearchIcon, Wallet, Receipt, Loader2, Check, AlertTriangle } from "lucide-react";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import Link from "@principal/link";
import { AdvanceOffer } from "@principal/components/AdvanceOffer";
import { UpiQr } from "@principal/components/UpiQr";
import { useSessionNames, useClassNames, useSessionOptions } from "@principal/lib/academics";
import { useAuth } from "@principal/lib/auth";
import {
  PAYMENT_MODES, amountInWords, apiErrorMessage, inr, modeLabel, num, parseAmount, receiptNo,
} from "@principal/lib/fees";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { FeePaymentTabs } from "@principal/components/FeeTabs";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const SEARCH_BY = ["Student Code", "Class Filter"] as const;
type SearchBy = (typeof SEARCH_BY)[number];

const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const fmtDateTime = (d: Date) => d.toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const fullName = (s?: Pick<StudentRecord, "first_name" | "last_name"> | null) => (s ? `${s.first_name} ${s.last_name ?? ""}`.trim() : "");

const STATUS_STYLE: Record<string, string> = {
  paid: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  partial: "bg-amber-50 text-amber-700 ring-amber-200",
  pending: "bg-slate-100 text-ink-700 ring-slate-200",
  unpaid: "bg-slate-100 text-ink-700 ring-slate-200",
  overdue: "bg-rose-50 text-rose-700 ring-rose-200",
  cancelled: "bg-slate-100 text-slate-400 ring-slate-200",
};
const statusLabel = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * An invoice with its money parsed. `amount` on the wire is the NET payable
 * (after any discount / fine already applied). Late fines are added to the
 * invoice by the fee engine's late-fee run (Fee Structure), never worked out
 * here, so the counter, the invoice and the reports all show one figure.
 *
 *   gross    = amount + discount − fine        (what was originally billed)
 *   payable  = amount                          (what is owed today)
 *   balance  = payable − paid
 */
// The API serialises money as strings (Decimal), so `discount` and `fine` arrive
// as strings on Invoice. A row carries them parsed, which means they have to be
// omitted from the base type before being re-declared as numbers.
type Row = Omit<Invoice, "discount" | "fine"> & {
  gross: number; discount: number; fine: number;
  payable: number; paidNum: number; balance: number; overdue: boolean;
};

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.value} value={o.value} className="text-ink-800">{o.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}
function Radio({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-full border-2 transition ${checked ? "border-emerald-500" : "border-slate-300"}`}>
        {checked && <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />}
      </span>
      <input type="radio" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

type ReceiptData = {
  no: string; at: Date; mode: string; reference: string;
  items: { title: string; amount: number; fine: number }[]; total: number;
};

export default function StudentFeePaymentPage() {
  const SESSIONS = useSessionNames();
  const SESSION_OPTS = useSessionOptions();
  const CLASSES = useClassNames();
  const { activeSchool } = useAuth();
  const [toast, notify] = useToast();
  const qc = useQueryClient();

  const [searchBy, setSearchBy] = useState<SearchBy>("Class Filter");
  const [session, setSession] = useState("");
  const [klass, setKlass] = useState("");
  const [code, setCode] = useState("");
  const [searchQuery, setSearchQuery] = useState(""); // submitted term for api.searchStudents
  const [selected, setSelected] = useState<StudentRecord | null>(null);
  const [deselected, setDeselected] = useState<Set<string>>(new Set()); // invoices the cashier opted OUT of
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [confirm, setConfirm] = useState(false);

  // Collection form: mode + its reference, and the amount (partial payments allowed).
  const [mode, setMode] = useState("cash");
  const [reference, setReference] = useState("");
  const [amount, setAmount] = useState("");
  const [amountTouched, setAmountTouched] = useState(false);
  const [error, setError] = useState("");

  function pickStudent(s: StudentRecord | null) {
    setSelected(s);
    setDeselected(new Set());
    setReceipt(null);
    setAmount(""); setAmountTouched(false); setError("");
  }

  // --- Class-filter picker: whole roster, filtered client-side by class name. ---
  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });

  const classById = useMemo(() => new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const)), [classesQ.data]);
  const sectionInfo = useMemo(() => {
    const m = new Map<string, { klass: string; section: string }>();
    for (const s of sectionsQ.data?.items ?? []) m.set(s.id, { klass: classById.get(s.class_id) ?? "", section: s.name });
    return m;
  }, [sectionsQ.data, classById]);

  const students = useMemo(() => (studentsQ.data?.items ?? []) as StudentRecord[], [studentsQ.data]);
  const studentOptions = useMemo(() => {
    const list = klass ? students.filter((s) => (s.section_id ? sectionInfo.get(s.section_id)?.klass : "") === klass) : students;
    return list.map((s) => ({ value: s.id, label: fullName(s) + (s.admission_no ? ` (${s.admission_no})` : "") }));
  }, [students, klass, sectionInfo]);
  const selectedClass = selected?.section_id ? sectionInfo.get(selected.section_id) : undefined;

  // --- Student-code mode: server-side search on submit. ---
  const searchResultsQ = useQuery({
    queryKey: ["student-search", searchQuery],
    queryFn: () => api.searchStudents(searchQuery),
    enabled: searchBy === "Student Code" && searchQuery.trim().length > 0,
  });
  const searchResults = (searchResultsQ.data?.items ?? []) as StudentRecord[];

  // --- Selected student's invoices (live). ---
  const invoicesQ = useQuery({
    queryKey: ["student-invoices", selected?.id],
    queryFn: () => api.invoicesForStudent(selected!.id),
    enabled: !!selected,
  });

  const rows = useMemo<Row[]>(() => (invoicesQ.data?.items ?? []).map((inv) => {
    const amountNum = num(inv.amount), paidNum = num(inv.amount_paid), discount = num(inv.discount), fine = num(inv.fine);
    const payable = amountNum;
    const overdue = !!inv.due_date && new Date(inv.due_date) < new Date() && paidNum < amountNum && inv.status !== "cancelled";
    return { ...inv, gross: amountNum + discount - fine, discount, fine, payable, paidNum, balance: Math.max(0, payable - paidNum), overdue };
  }), [invoicesQ.data]);

  const totals = rows.filter((r) => r.status !== "cancelled").reduce(
    (a, r) => ({ gross: a.gross + r.gross, discount: a.discount + r.discount, fine: a.fine + r.fine, payable: a.payable + r.payable, paid: a.paid + r.paidNum, balance: a.balance + r.balance }),
    { gross: 0, discount: 0, fine: 0, payable: 0, paid: 0, balance: 0 },
  );

  const collectable = rows.filter((r) => r.balance > 0 && r.status !== "cancelled");
  const toCollect = collectable.filter((r) => !deselected.has(r.id));
  const collectTotal = toCollect.reduce((s, r) => s + r.balance, 0);
  const allChecked = collectable.length > 0 && collectable.every((r) => !deselected.has(r.id));

  // The amount field follows the ticked invoices until the cashier types their own.
  useEffect(() => {
    if (!amountTouched) setAmount(collectTotal > 0 ? String(collectTotal) : "");
  }, [collectTotal, amountTouched]);

  function toggle(id: string) {
    setDeselected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  function toggleAll() {
    setDeselected(allChecked ? new Set(collectable.map((r) => r.id)) : new Set());
  }

  const modeMeta = PAYMENT_MODES.find((m) => m.value === mode) ?? PAYMENT_MODES[0]!;

  /** Validate the collection form; returns the amount to collect or shows why not. */
  function validate(): number | null {
    const parsed = parseAmount(amount, { label: "Amount", max: collectTotal });
    if (!parsed.ok) { setError(parsed.error); return null; }
    if (modeMeta.refLabel && !reference.trim()) { setError(`${modeMeta.refLabel} is required for ${modeMeta.label}`); return null; }
    setError("");
    return parsed.value;
  }

  // --- The real collection: one payInvoice per ticked invoice, oldest first,
  // until the amount is used up. ---
  const collectM = useMutation({
    mutationFn: async (total: number) => {
      let left = total;
      const paid: { title: string; amount: number; fine: number; receipt: string }[] = [];
      const ordered = [...toCollect].sort((a, b) => (a.due_date ?? "").localeCompare(b.due_date ?? ""));
      for (const r of ordered) {
        if (left <= 0) break;
        const pay = Math.min(left, r.balance);
        const txn = await api.payInvoice(r.id, { amount: pay, method: mode, reference: reference.trim() || undefined });
        paid.push({ title: r.title, amount: pay, fine: r.fine, receipt: receiptNo(txn) });
        left = Math.round((left - pay) * 100) / 100;
      }
      return paid;
    },
    onSuccess: async (paid) => {
      const total = paid.reduce((s, i) => s + i.amount, 0);
      // One payment per invoice, each with its own receipt number — all of them
      // go on the slip, so the parent's copy matches every line of the ledger.
      setReceipt({ no: paid.map((p) => p.receipt).join(", "), at: new Date(), mode, reference: reference.trim(), items: paid.map(({ title, amount, fine }) => ({ title, amount, fine })), total });
      setDeselected(new Set());
      setConfirm(false);
      setAmount(""); setAmountTouched(false); setReference("");
      await qc.invalidateQueries({ queryKey: ["student-invoices", selected?.id] });
      await qc.invalidateQueries({ queryKey: ["billing-invoices"] });
      notify(`Collected ${inr(total)} from ${fullName(selected)}`);
    },
    onError: async (e) => {
      setConfirm(false);
      await qc.invalidateQueries({ queryKey: ["student-invoices", selected?.id] });
      setError(apiErrorMessage(e, "Could not record the payment. Please try again."));
    },
  });

  const collectAmount = parseAmount(amount, { max: collectTotal });
  const collectValue = collectAmount.ok ? collectAmount.value : 0;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Collect Fee"}</PageTitle>
      <FeePaymentTabs current="all" />

      {/* Search */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6 print:hidden">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Search Class Fee Payment</h2>

        <div className="mb-5 flex flex-wrap items-center gap-6">
          {SEARCH_BY.map((o) => (
            <Radio key={o} label={o} checked={searchBy === o} onChange={() => { setSearchBy(o); pickStudent(null); }} />
          ))}
        </div>

        {searchBy === "Class Filter" ? (
          <div className="grid gap-4 lg:grid-cols-2">
            <div><Lbl>Session :</Lbl><Sel value={session} onChange={setSession} options={SESSION_OPTS} placeholder="Select…" /></div>
            <div><Lbl>Class :</Lbl><Sel value={klass} onChange={(v) => { setKlass(v); pickStudent(null); }} options={CLASSES.map((c) => ({ value: c, label: c }))} placeholder="Select…" /></div>
            <div className="lg:col-span-2 lg:max-w-[calc(50%-0.5rem)]">
              <Lbl>Student :</Lbl>
              <Sel value={selected?.id ?? ""} onChange={(id) => pickStudent(students.find((s) => s.id === id) ?? null)} options={studentOptions} placeholder={klass ? `Select… (${studentOptions.length} in ${klass})` : "Select…"} />
            </div>
          </div>
        ) : (
          <>
            <form
              onSubmit={(e) => { e.preventDefault(); setSearchQuery(code.trim()); pickStudent(null); }}
              className="flex flex-wrap items-end gap-3"
            >
              <div className="min-w-[320px] flex-1">
                <Lbl>Registration No / Student Code / Name</Lbl>
                <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Enter Student Code / Name" className={inp} />
              </div>
              <button type="submit" className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-6 text-sm font-semibold text-white transition hover:bg-emerald-700">
                {searchResultsQ.isFetching ? <Loader2 className="h-4 w-4 animate-spin" /> : <SearchIcon className="h-4 w-4" />} Search
              </button>
            </form>

            {searchQuery.trim().length > 0 && (
              <div className="mt-4 overflow-hidden rounded-xl border border-slate-100">
                {searchResultsQ.isLoading ? (
                  <div className="px-4 py-6 text-center text-sm text-slate-400">Searching…</div>
                ) : searchResults.length === 0 ? (
                  <div className="px-4 py-6 text-center text-sm text-slate-400">No students match “{searchQuery}”.</div>
                ) : (
                  <ul className="divide-y divide-slate-50">
                    {searchResults.map((s) => (
                      <li key={s.id}>
                        <button
                          onClick={() => pickStudent(s)}
                          className={`flex w-full items-center justify-between px-4 py-3 text-left text-sm transition hover:bg-slate-50 ${selected?.id === s.id ? "bg-brand-50/60" : ""}`}
                        >
                          <span className="font-medium text-ink-800">{fullName(s)}</span>
                          <span className="text-xs text-slate-500">Adm No: <span className="font-semibold text-slate-700">{s.admission_no}</span></span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </section>

      {/* Fee summary + collection */}
      {selected && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6 print:hidden" data-testid="fee-summary">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="flex items-center gap-2 text-base font-bold text-ink-900"><Wallet className="h-4 w-4 text-brand-600" /> Fee Payment — {fullName(selected)}</h2>
            <span className="text-sm text-slate-500">
              Adm No: <span className="font-semibold text-slate-700">{selected.admission_no}</span>
              {selectedClass?.klass && <> · Class: <span className="font-semibold text-slate-700">{selectedClass.klass}{selectedClass.section ? ` – ${selectedClass.section}` : ""}</span></>}
            </span>
          </div>

          {invoicesQ.isLoading ? (
            <div className="grid place-items-center gap-2 py-12 text-slate-400"><Loader2 className="h-6 w-6 animate-spin" /><span className="text-sm">Loading invoices…</span></div>
          ) : invoicesQ.isError ? (
            <div className="py-12 text-center text-sm text-rose-600">Could not load invoices for this student.</div>
          ) : rows.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">No invoices raised for this student yet.</div>
          ) : (
            <>
              <div className="overflow-x-auto rounded-xl border border-slate-100">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <th className="px-3 py-3">
                        <input type="checkbox" checked={allChecked} disabled={collectable.length === 0} onChange={toggleAll} className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500 disabled:opacity-40" />
                      </th>
                      <th className="px-3 py-3">Fee Head</th>
                      <th className="px-3 py-3">Due</th>
                      <th className="px-3 py-3">Status</th>
                      <th className="px-3 py-3 text-right">Fee</th>
                      <th className="px-3 py-3 text-right">Discount</th>
                      <th className="px-3 py-3 text-right">Fine</th>
                      <th className="px-3 py-3 text-right">Payable</th>
                      <th className="px-3 py-3 text-right">Paid</th>
                      <th className="px-3 py-3 text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => {
                      const payable = r.balance > 0 && r.status !== "cancelled";
                      const shown = r.overdue && r.status !== "paid" ? "overdue" : r.status;
                      return (
                        <tr key={r.id} data-invoice={r.id} data-balance={r.balance} className={`border-b border-slate-50 last:border-0 hover:bg-slate-50/60 ${r.status === "cancelled" ? "text-slate-400" : ""}`}>
                          <td className="px-3 py-3">
                            {payable ? (
                              <input type="checkbox" checked={!deselected.has(r.id)} onChange={() => toggle(r.id)} className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-500" />
                            ) : r.status === "cancelled" ? null : (
                              <Check className="h-4 w-4 text-emerald-500" />
                            )}
                          </td>
                          <td className="px-3 py-3 font-medium text-ink-800">
                            {r.title}
                            <Link href={`/fees/invoice/${r.id}`} target="_blank" className="ml-2 text-xs font-semibold text-brand-700 hover:underline print:hidden">Invoice</Link>
                          </td>
                          <td className="px-3 py-3 text-slate-500">{fmtDate(r.due_date)}</td>
                          <td className="px-3 py-3">
                            <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${STATUS_STYLE[shown] ?? STATUS_STYLE.pending}`}>{statusLabel(shown)}</span>
                          </td>
                          <td className="px-3 py-3 text-right text-ink-700 tabular-nums">{inr(r.gross)}</td>
                          <td className="px-3 py-3 text-right text-ink-700 tabular-nums">{r.discount > 0 ? `− ${inr(r.discount)}` : "—"}</td>
                          <td className="px-3 py-3 text-right tabular-nums">
                            {r.fine > 0 ? (
                              <span className="inline-flex items-center gap-1 text-rose-600" title="Late fine on the invoice">
                                <AlertTriangle className="h-3.5 w-3.5" /> {inr(r.fine)}
                              </span>
                            ) : "—"}
                          </td>
                          <td className="px-3 py-3 text-right text-ink-800 tabular-nums">{inr(r.payable)}</td>
                          <td className="px-3 py-3 text-right text-emerald-600 tabular-nums">{inr(r.paidNum)}</td>
                          <td className="px-3 py-3 text-right font-semibold text-ink-800 tabular-nums">{inr(r.balance)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-slate-100 bg-slate-50/60 text-sm font-bold text-ink-800" data-testid="fee-totals">
                      <td className="px-3 py-3" colSpan={4}>Total</td>
                      <td className="px-3 py-3 text-right tabular-nums" data-total="gross">{inr(totals.gross)}</td>
                      <td className="px-3 py-3 text-right tabular-nums" data-total="discount">{totals.discount > 0 ? `− ${inr(totals.discount)}` : "—"}</td>
                      <td className="px-3 py-3 text-right tabular-nums text-rose-600" data-total="fine">{totals.fine > 0 ? inr(totals.fine) : "—"}</td>
                      <td className="px-3 py-3 text-right tabular-nums" data-total="payable">{inr(totals.payable)}</td>
                      <td className="px-3 py-3 text-right text-emerald-600 tabular-nums" data-total="paid">{inr(totals.paid)}</td>
                      <td className="px-3 py-3 text-right text-rose-600 tabular-nums" data-total="balance">{inr(totals.balance)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <AdvanceOffer studentId={selected.id} onPaid={notify} />

              {/* Collection form */}
              <div className="mt-5 grid gap-4 rounded-xl border border-slate-100 bg-slate-50/60 p-4 lg:grid-cols-[1fr_1fr_1fr_auto] lg:items-end">
                <div>
                  <Lbl>Payment Mode</Lbl>
                  <Sel value={mode} onChange={(v) => { setMode(v); setReference(""); setError(""); }} options={PAYMENT_MODES.map((m) => ({ value: m.value, label: m.label }))} placeholder="Select…" />
                </div>
                <div>
                  <Lbl>{modeMeta.refLabel ?? "Reference (optional)"}</Lbl>
                  <input name="reference" value={reference} onChange={(e) => { setReference(e.target.value); setError(""); }} placeholder={modeMeta.refPlaceholder ?? "e.g. counter slip no."} className={inp} />
                </div>
                <div>
                  <Lbl>Amount to Collect (₹)</Lbl>
                  <input name="amount" type="text" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setAmountTouched(true); setError(""); }} placeholder="0" className={inp} aria-invalid={!!error} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => window.print()}
                    disabled={!receipt}
                    className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                  >
                    <Receipt className="h-4 w-4" /> Print Receipt
                  </button>
                  <button
                    onClick={() => { const v = validate(); if (v != null) setConfirm(true); }}
                    disabled={collectTotal <= 0 || collectM.isPending}
                    className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
                  >
                    {collectM.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Wallet className="h-4 w-4" />}
                    {collectM.isPending ? "Collecting…" : "Collect"}
                  </button>
                </div>
                <p className="text-sm text-slate-500 lg:col-span-4">
                  {error ? <span role="alert" className="font-medium text-rose-600">{error}</span>
                    : toCollect.length > 0
                      ? <>Collecting against <span className="font-semibold text-slate-700">{toCollect.length}</span> item{toCollect.length > 1 ? "s" : ""} · outstanding <span className="font-semibold text-brand-700">{inr(collectTotal)}</span>{toCollect.some((r) => r.fine > 0) ? <> (includes late fine {inr(toCollect.reduce((s, r) => s + r.fine, 0))})</> : null}</>
                      : "Nothing outstanding to collect."}
                </p>
              </div>
              {mode === "upi" && collectTotal > 0 && (
                <div className="mt-4">
                  <UpiQr amount={(() => { const p = parseAmount(amount); return p.ok && p.value > 0 ? p.value : collectTotal; })()} note={`Fees ${selected.admission_no ?? ""}`.trim()} />
                </div>
              )}
              {mode === "cheque" && (
                <p className="mt-3 text-sm text-slate-500">
                  A cheque dated ahead?{" "}
                  <Link href="/fees/cheques" className="font-semibold text-brand-700 underline">
                    Enter it in the Cheque Register
                  </Link>
                  ; it is recorded as paid when it clears.
                </p>
              )}
              {receipt && (
                <p className="mt-3 text-sm text-emerald-700" data-testid="last-receipt">
                  Receipt <span className="font-semibold">{receipt.no}</span> · {inr(receipt.total)} by {modeLabel(receipt.mode)}{receipt.reference ? ` (${receipt.reference})` : ""} · {fmtDateTime(receipt.at)}
                </p>
              )}
            </>
          )}
        </section>
      )}

      {/* Print-only receipt */}
      {selected && receipt && (
        <section className="hidden print:block" data-testid="print-receipt" data-print-own-look>
          <div className="mx-auto max-w-2xl border border-slate-300 p-6 text-ink-900">
            <div className="border-b-2 border-slate-800 pb-3 text-center">
              <h2 className="text-xl font-bold uppercase tracking-wide">{activeSchool?.school_name ?? "School"}</h2>
              <p className="text-xs text-slate-600">Fee Receipt · Session {session || SESSIONS[0] || ""}</p>
            </div>
            <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
              <div><span className="font-semibold">Receipt No:</span> {receipt.no}</div>
              <div className="text-right"><span className="font-semibold">Date:</span> {fmtDateTime(receipt.at)}</div>
              <div><span className="font-semibold">Student:</span> {fullName(selected)}</div>
              <div className="text-right"><span className="font-semibold">Adm No:</span> {selected.admission_no}</div>
              <div><span className="font-semibold">Class:</span> {selectedClass ? `${selectedClass.klass}${selectedClass.section ? ` – ${selectedClass.section}` : ""}` : "—"}</div>
              <div className="text-right"><span className="font-semibold">Mode:</span> {modeLabel(receipt.mode)}{receipt.reference ? ` · ${receipt.reference}` : ""}</div>
            </div>
            <table className="mt-4 w-full border-t border-slate-800 text-sm">
              <thead>
                <tr className="border-b border-slate-400 text-left">
                  <th className="py-2">#</th>
                  <th className="py-2">Fee Head</th>
                  <th className="py-2 text-right">Fine</th>
                  <th className="py-2 text-right">Amount (₹)</th>
                </tr>
              </thead>
              <tbody>
                {receipt.items.map((it, i) => (
                  <tr key={i} className="border-b border-slate-200">
                    <td className="py-1.5">{i + 1}</td>
                    <td className="py-1.5">{it.title}</td>
                    <td className="py-1.5 text-right tabular-nums">{it.fine > 0 ? inr(it.fine) : "—"}</td>
                    <td className="py-1.5 text-right tabular-nums">{inr(it.amount)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-800 font-bold">
                  <td className="py-2" colSpan={3}>Total Collected</td>
                  <td className="py-2 text-right tabular-nums">{inr(receipt.total)}</td>
                </tr>
              </tfoot>
            </table>
            <p className="mt-2 text-sm"><span className="font-semibold">Amount in words:</span> {amountInWords(receipt.total)}</p>
            <div className="mt-8 flex items-end justify-between text-xs text-slate-600">
              <span>This is a computer-generated receipt.</span>
              <span className="border-t border-slate-500 px-6 pt-1">Cashier / Accountant</span>
            </div>
          </div>
        </section>
      )}

      {confirm && selected && (
        <ConfirmModal
          title="Collect fee"
          message={`Collect ${inr(collectValue)} from ${fullName(selected)} by ${modeMeta.label}${reference.trim() ? ` (${reference.trim()})` : ""} against ${toCollect.length} invoice${toCollect.length > 1 ? "s" : ""}?`}
          confirmLabel="Collect"
          confirmIcon={<Wallet className="h-4 w-4" />}
          onClose={() => setConfirm(false)}
          onConfirm={() => collectM.mutate(collectValue)}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
