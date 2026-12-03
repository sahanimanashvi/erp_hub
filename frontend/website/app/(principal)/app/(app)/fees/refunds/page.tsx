"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Banknote, Check, Loader2, Search, Undo2, X } from "lucide-react";
import { FilterBar, FilterSelect, Pager } from "@skolar/ui";
import { FilterDate, inRange, useClampedOffset } from "@principal/lib/ops-filters";
import { api, fetchAllPages, type FeeRefund, type StudentRecord } from "@skolar/api";
import { Card, PageHeader } from "@principal/components/ui";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { apiErrorMessage, inr, num } from "@principal/lib/fees";

/**
 * Fee Refunds — ask for money to go back to a family, then approve, reject and
 * mark it paid.
 *
 * Nothing leaves at "requested" or "approved". Money leaves at "paid", and only
 * there does the invoice's refunded total move and the refund post to the books
 * (Dr Fee Income, Cr Cash/Bank). The server refuses a refund larger than what
 * was paid on the invoice less what is already refunded or awaiting a refund.
 */

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const STATUS_TONE: Record<FeeRefund["status"], string> = {
  requested: "bg-amber-50 text-amber-700",
  approved: "bg-sky-50 text-sky-700",
  paid: "bg-emerald-50 text-emerald-700",
  rejected: "bg-rose-50 text-rose-700",
};

const METHODS: { value: "bank" | "cash" | "cheque" | "upi"; label: string; refLabel: string; refHint: string }[] = [
  // Each way of paying back has its own reference, named for what the office
  // copies from the bank statement, the UPI app or the cheque book. The one
  // "UTR / cheque no." box read wrong for UPI and cash.
  { value: "bank", label: "Bank transfer", refLabel: "UTR / NEFT reference", refHint: "e.g. HDFCN52024111612345" },
  { value: "cash", label: "Cash", refLabel: "Voucher no.", refHint: "e.g. CV-0142" },
  { value: "cheque", label: "Cheque", refLabel: "Cheque no.", refHint: "6 digits, e.g. 004512" },
  { value: "upi", label: "UPI", refLabel: "UPI transaction ID", refHint: "12-digit UPI reference, e.g. 432118765432" },
];

const PAGE = 50;

const fullName = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

type Decision = { refund: FeeRefund; status: "approved" | "rejected" | "paid" };

export default function FeeRefundsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  // ---- Request
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  useEffect(() => { const t = setTimeout(() => setTerm(q.trim()), 300); return () => clearTimeout(t); }, [q]);
  const searchQ = useQuery({ queryKey: ["student-search", term], queryFn: () => api.searchStudents(term, 20), enabled: term.length >= 2 });
  const [student, setStudent] = useState<StudentRecord | null>(null);
  const invoicesQ = useQuery({
    queryKey: ["invoices-for-student", student?.id],
    queryFn: () => api.invoicesForStudent(student!.id),
    enabled: !!student,
  });
  // Only invoices with money on them can be refunded.
  const paidInvoices = useMemo(
    () => (invoicesQ.data?.items ?? []).filter((i) => num(i.amount_paid) - num(i.refunded) > 0),
    [invoicesQ.data],
  );
  const [invoiceId, setInvoiceId] = useState("");
  const invoice = paidInvoices.find((i) => i.id === invoiceId) ?? null;
  const receiptsQ = useQuery({
    queryKey: ["invoice-payments", invoiceId],
    queryFn: () => api.invoicePayments(invoiceId),
    enabled: !!invoiceId,
  });
  const receipts = (receiptsQ.data?.items ?? []).filter((p) => p.status === "success");
  const [paymentId, setPaymentId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [method, setMethod] = useState<(typeof METHODS)[number]["value"]>("bank");
  const [reference, setReference] = useState("");

  function resetForm() {
    setStudent(null); setQ(""); setInvoiceId(""); setPaymentId(""); setAmount(""); setReason(""); setMethod("bank"); setReference("");
  }

  const request = useMutation({
    mutationFn: () =>
      api.requestRefund({
        invoice_id: invoiceId,
        payment_id: paymentId || null,
        amount: amount.trim(),
        reason: reason.trim(),
        method,
        reference: reference.trim() || null,
      }),
    onSuccess: (r) => {
      notify(`Refund of ${inr(num(r.amount))} requested for ${r.student_name ?? "the student"} — it waits for approval`);
      resetForm();
      qc.invalidateQueries({ queryKey: ["fee-refunds"] });
    },
    onError: (e) => notify(apiErrorMessage(e, "Couldn't request the refund")),
  });

  function submitRequest() {
    if (!student) return notify("Pick the student");
    if (!invoice) return notify("Pick the invoice the money was paid on");
    const value = Number(amount);
    if (!Number.isFinite(value) || value <= 0) return notify("Enter the amount to refund");
    const most = num(invoice.amount_paid) - num(invoice.refunded);
    if (value > most) return notify(`At most ${inr(most)} was paid on this invoice and not yet refunded`);
    if (reason.trim().length < 3) return notify("Say why the money is going back");
    request.mutate();
  }

  // ---- Register
  const [statusFilter, setStatusFilter] = useState<"" | FeeRefund["status"]>("");
  // The date range reads the refund's last decision: the day it was paid, else
  // the day it was approved. The API gives no request date, so a refund still
  // only requested has no date and drops out while a range is set.
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const refundsQ = useQuery({
    queryKey: ["fee-refunds", statusFilter, "all"],
    queryFn: () => fetchAllPages<FeeRefund>((limit, offset) => api.refunds({ status: statusFilter || undefined, limit, offset })),
  });
  const allRefunds = refundsQ.data?.items ?? [];
  const dayOf = (r: FeeRefund) => r.paid_on ?? r.approved_on ?? "";
  const matching = allRefunds.filter((r) => inRange(dayOf(r), from, to));
  const total = matching.length;
  const [offset, setOffset] = useClampedOffset(total, PAGE, [statusFilter, from, to].join("|"));
  const refunds = matching.slice(offset, offset + PAGE);

  const [decision, setDecision] = useState<Decision | null>(null);
  const [note, setNote] = useState("");
  const decide = useMutation({
    mutationFn: (d: Decision) => api.decideRefund(d.refund.id, d.status, note.trim() || undefined),
    onSuccess: (r) => {
      setDecision(null); setNote("");
      notify(
        r.status === "paid"
          ? `Refund${r.refund_no ? ` ${r.refund_no}` : ""} paid: ${inr(num(r.amount))} to ${r.student_name ?? "the student"}`
          : `Refund for ${r.student_name ?? "the student"}: ${r.status}`,
      );
      qc.invalidateQueries({ queryKey: ["fee-refunds"] });
      qc.invalidateQueries({ queryKey: ["invoices-for-student"] });
    },
    onError: (e) => { setDecision(null); notify(apiErrorMessage(e, "Couldn't record the decision")); },
  });

  return (
    <>
      <PageHeader title="Fee Refunds" />

      <Card className="mb-6">
        <h2 className="mb-4 flex items-center gap-2 font-semibold text-ink-900"><Undo2 className="h-4 w-4 text-brand-600" /> Request a refund</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="relative">
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Student</label>
            {student ? (
              <div className="flex items-center justify-between rounded-xl border border-brand-200 bg-brand-50/50 px-3.5 py-2.5 text-sm">
                <span className="font-medium text-ink-800">{fullName(student)} <span className="text-slate-400">{student.admission_no}</span></span>
                <button type="button" onClick={resetForm} aria-label="Change student" className="text-slate-400 hover:text-ink-700"><X className="h-4 w-4" /></button>
              </div>
            ) : (
              <>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or admission no." className={`${inp} pl-9`} />
                </div>
                {term.length >= 2 && (
                  <div className="absolute z-10 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-100 bg-white shadow-lg">
                    {searchQ.isLoading ? <p className="p-3 text-sm text-slate-400">Searching…</p>
                      : (searchQ.data?.items ?? []).length === 0 ? <p className="p-3 text-sm text-slate-400">No student matches.</p>
                      : (searchQ.data?.items ?? []).map((s) => (
                        <button key={s.id} type="button" onClick={() => { setStudent(s); setQ(""); }} className="block w-full px-3 py-2 text-left text-sm hover:bg-slate-50">
                          {fullName(s)} <span className="text-slate-400">{s.admission_no}</span>
                        </button>
                      ))}
                  </div>
                )}
              </>
            )}
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Invoice</label>
            <select value={invoiceId} onChange={(e) => { setInvoiceId(e.target.value); setPaymentId(""); }} disabled={!student} className={inp}>
              <option value="">
                {!student ? "Pick the student first" : invoicesQ.isLoading ? "Loading…" : invoicesQ.isError ? "Couldn't load invoices" : paidInvoices.length === 0 ? "Nothing paid to refund" : "Select…"}
              </option>
              {paidInvoices.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.invoice_no ?? i.title} · {i.title} · paid {inr(num(i.amount_paid))}{num(i.refunded) ? `, refunded ${inr(num(i.refunded))}` : ""}
                </option>
              ))}
            </select>
            {invoice && <p className="mt-1 text-xs text-slate-500">Up to {inr(num(invoice.amount_paid) - num(invoice.refunded))} can be refunded, less any refund already awaiting approval.</p>}
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Against receipt (optional)</label>
            <select value={paymentId} onChange={(e) => setPaymentId(e.target.value)} disabled={!invoiceId} className={inp}>
              <option value="">{receiptsQ.isLoading ? "Loading…" : "The invoice as a whole"}</option>
              {receipts.map((p) => (
                <option key={p.id} value={p.id}>{p.receipt_no ?? p.id.slice(0, 8)} · {inr(num(p.amount))} · {p.method}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Amount (₹)</label>
            <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0.00" className={inp} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Paid back by</label>
            <select value={method} onChange={(e) => setMethod(e.target.value as typeof method)} className={inp}>
              {METHODS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">{METHODS.find((m) => m.value === method)?.refLabel ?? "Reference"} (optional)</label>
            <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} placeholder={METHODS.find((m) => m.value === method)?.refHint ?? ""} className={inp} />
          </div>
          <div className="lg:col-span-3">
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Reason</label>
            <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} placeholder="e.g. Withdrawn before term start; excess paid" className={inp} />
          </div>
          <div className="flex justify-end lg:col-span-3">
            <button type="button" onClick={submitRequest} disabled={request.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
              {request.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />} Request refund
            </button>
          </div>
        </div>
      </Card>

      <Card className="p-0">
        <div className="space-y-3 border-b border-slate-100 p-4">
          <h2 className="font-semibold text-ink-900">Refunds <span className="text-sm font-normal text-slate-400">· {total} of {allRefunds.length}</span></h2>
          <FilterBar active={[statusFilter, from, to].filter(Boolean).length} onClear={() => { setStatusFilter(""); setFrom(""); setTo(""); }}>
            <FilterSelect
              label="Status"
              value={statusFilter}
              onChange={(v) => setStatusFilter(v as typeof statusFilter)}
              allLabel="All"
              options={[{ value: "requested", label: "Requested" }, { value: "approved", label: "Approved" }, { value: "paid", label: "Paid" }, { value: "rejected", label: "Rejected" }]}
            />
            <FilterDate label="Paid / approved from" value={from} onChange={setFrom} max={to} />
            <FilterDate label="Paid / approved to" value={to} onChange={setTo} min={from} />
          </FilterBar>
        </div>
        {refundsQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : refundsQ.isError ? (
          <div className="py-12 text-center text-sm text-rose-600">
            {apiErrorMessage(refundsQ.error, "Couldn't load the refunds.")}{" "}
            <button type="button" onClick={() => refundsQ.refetch()} className="font-semibold text-brand-700 hover:underline">Retry</button>
          </div>
        ) : refunds.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">{from || to ? "No refunds paid or approved in those dates." : `No refunds${statusFilter ? ` ${statusFilter}` : ""}.`}</p>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-3 font-semibold">Student</th>
                    <th className="px-3 py-3 font-semibold">Invoice</th>
                    <th className="px-3 py-3 text-right font-semibold">Amount</th>
                    <th className="px-3 py-3 font-semibold">Reason</th>
                    <th className="px-3 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 text-right font-semibold"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {refunds.map((r) => (
                    <tr key={r.id}>
                      <td className="px-4 py-2.5 font-medium text-ink-800">{r.student_name ?? "—"}</td>
                      <td className="px-3 py-2.5 text-ink-700">{r.invoice_no ?? "—"}</td>
                      <td className="px-3 py-2.5 text-right font-semibold text-ink-800">
                        {inr(num(r.amount))}
                        <p className="text-xs font-normal capitalize text-slate-400">{METHODS.find((m) => m.value === r.method)?.label ?? r.method}{r.reference ? ` · ${r.reference}` : ""}</p>
                      </td>
                      <td className="px-3 py-2.5 text-slate-600">{r.reason}{r.notes ? <p className="text-xs text-slate-400">{r.notes}</p> : null}</td>
                      <td className="px-3 py-2.5">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold capitalize ${STATUS_TONE[r.status]}`}>{r.status}</span>
                        {r.status === "paid" ? (
                          <p className="mt-0.5 text-xs text-slate-400">{r.refund_no} · {r.paid_on}</p>
                        ) : r.approved_on ? (
                          <p className="mt-0.5 text-xs text-slate-400">{r.approved_on}</p>
                        ) : null}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex gap-1.5">
                          {r.status === "requested" && (
                            <button type="button" onClick={() => setDecision({ refund: r, status: "approved" })} className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"><Check className="h-3.5 w-3.5" /> Approve</button>
                          )}
                          {r.status === "approved" && (
                            <button type="button" onClick={() => setDecision({ refund: r, status: "paid" })} className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50"><Banknote className="h-3.5 w-3.5" /> Mark paid</button>
                          )}
                          {(r.status === "requested" || r.status === "approved") && (
                            <button type="button" onClick={() => setDecision({ refund: r, status: "rejected" })} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-semibold text-rose-700 hover:bg-rose-50"><X className="h-3.5 w-3.5" /> Reject</button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pager offset={offset} limit={PAGE} total={total} onOffset={setOffset} />
          </>
        )}
      </Card>

      {decision && (
        <ConfirmModal
          title={decision.status === "approved" ? "Approve refund?" : decision.status === "paid" ? "Mark refund paid?" : "Reject refund?"}
          message={
            <div className="space-y-3">
              <p>
                {inr(num(decision.refund.amount))} to {decision.refund.student_name ?? "this student"} on invoice {decision.refund.invoice_no ?? "—"}.{" "}
                {decision.status === "approved"
                  ? "Nothing is paid yet; mark it paid when the money leaves."
                  : decision.status === "paid"
                    ? "This issues a refund number, adds it to the invoice's refunded total and posts it to the books. It cannot be undone."
                    : "The money stays with the school. A new request can be made later."}
              </p>
              <label className="block text-sm font-semibold text-slate-700">
                Note (optional)
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} className={`${inp} mt-1.5`} />
              </label>
            </div>
          }
          confirmLabel={decision.status === "approved" ? "Approve" : decision.status === "paid" ? "Mark paid" : "Reject"}
          tone={decision.status === "rejected" ? "danger" : "brand"}
          busy={decide.isPending}
          onClose={() => { setDecision(null); setNote(""); }}
          onConfirm={() => decide.mutate(decision)}
        />
      )}
      <Toast message={toast} />
    </>
  );
}
