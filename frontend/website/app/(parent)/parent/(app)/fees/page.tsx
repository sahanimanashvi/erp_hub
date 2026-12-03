"use client";

import Link from "@parent/link";
import { useDates } from "@parent/lib/preferences";
import { useMemo, useRef, useState } from "react";
import {
  Loader2, Wallet, CheckCircle2, AlertCircle, FileText, CalendarDays,
  CreditCard, ShieldCheck, X, Receipt,
} from "lucide-react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type Invoice, type PaymentTxn } from "@skolar/api";
import { Card } from "@parent/components/ui";
import { useChildren } from "@parent/lib/children";
import { useAuth } from "@parent/lib/auth";
import { payInvoiceOnline } from "@parent/lib/pay";
import { localToday, nextDue as nextDueOf, totalBilled } from "@parent/lib/fees";
import { useModalBehaviour } from "@parent/lib/modal";
import { usePreferences } from "@parent/lib/preferences";

/** Settings' "Preferred payment method", as Razorpay Checkout names it. */
const RZP_METHOD: Record<string, string> = { UPI: "upi", Card: "card", "Net Banking": "netbanking" };

const num = (s: string | number | null | undefined) => Number(s ?? 0);
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");


const STATUS_STYLE: Record<string, string> = {
  paid: "bg-emerald-50 text-emerald-700",
  partial: "bg-amber-50 text-amber-700",
  pending: "bg-rose-50 text-rose-700",
  unpaid: "bg-rose-50 text-rose-700",
  cancelled: "bg-slate-100 text-slate-500",
};
const STATUS_DEFAULT = "bg-slate-100 text-ink-700";
const isPayable = (s: string) => s !== "paid" && s !== "cancelled";

/** The receipt number a payment is known by school-wide — the same one printed
 *  at the fee counter, listed in the receipt report and written to the audit
 *  trail, so a parent can quote it back. */
const receiptNo = (p: { id: string; receipt_no?: string | null }) =>
  p.receipt_no || `RCP/${p.id.slice(0, 8).toUpperCase()}`;
/** The gateway's id as a family reads it; a demo payment's internal id is not one (BUG-053). */
const txnLabel = (ref: string | null | undefined) => (!ref ? null : ref.startsWith("sim_") ? "demo payment, no money moved" : ref);

export default function FeesPage() {
  const dates = useDates();
  const fmtDue = (d: string | null) => dates.day(d);
  const { activeChild, isLoading: childLoading } = useChildren();
  const qc = useQueryClient();
  const [paying, setPaying] = useState<Invoice | null>(null);

  const invoicesQ = useQuery({
    queryKey: ["parent-invoices"],
    queryFn: () => api.myInvoices(),
  });
  // Pay is offered only where money can actually move (or in the demo school).
  // Elsewhere the page says so instead of "paying" with nothing behind it.
  const onlineQ = useQuery({ queryKey: ["online-payment-status"], queryFn: () => api.onlinePaymentStatus(), retry: false });
  const online = onlineQ.data;
  const canPayOnline = !!online?.available;

  const childName = activeChild
    ? `${activeChild.first_name} ${activeChild.last_name ?? ""}`.trim()
    : "";

  // myInvoices() returns every invoice addressed to the parent (all children).
  const invoices: Invoice[] = useMemo(() => {
    const all = invoicesQ.data?.items ?? [];
    if (!activeChild) return all;
    return all.filter((i) => i.student_id === activeChild.id);
  }, [invoicesQ.data, activeChild]);

  const totals = useMemo(() => {
    // A cancelled invoice is not money owed. Outstanding used to be
    // billed − paid over EVERY invoice, so cancelling a ₹500 bill left ₹500
    // sitting in the parent's "Outstanding" tile forever — while the "· N due"
    // count beside it and the Next Due Date tile both filtered correctly.
    // Billed counts every invoice, cancelled ones too (PP-109): it is what the
    // school billed, while Outstanding is what is still owed.
    const billed = totalBilled(invoices);
    const paid = invoices.reduce((s, i) => s + num(i.amount_paid), 0);
    const open = invoices.filter((i) => isPayable(i.status));
    const outstanding = open.reduce((s, i) => s + Math.max(0, num(i.amount) - num(i.amount_paid)), 0);
    const { next: nextDue, overdue } = nextDueOf(open.map((i) => i.due_date), localToday());
    return { billed, paid, outstanding, nextDue, overdue, openCount: open.length };
  }, [invoices]);

  // Receipts for the fees already settled — a counter payment recorded by the
  // school shows up here too, so the family can check the amount and receipt
  // number against the slip they were handed.
  const settled = useMemo(() => invoices.filter((i) => num(i.amount_paid) > 0), [invoices]);
  const paymentQs = useQueries({
    queries: settled.map((i) => ({ queryKey: ["invoice-payments", i.id], queryFn: () => api.invoicePayments(i.id) })),
  });
  const receipts = useMemo(
    () => settled
      .flatMap((inv, idx) => ((paymentQs[idx]?.data?.items ?? []) as PaymentTxn[]).map((p) => ({ p, title: inv.title })))
      .filter(({ p }) => p.status !== "reverted")
      .sort((a, b) => (b.p.created_at ?? "").localeCompare(a.p.created_at ?? "")),
    [settled, paymentQs],
  );

  function onPaid() {
    qc.invalidateQueries({ queryKey: ["parent-invoices"] });
    qc.invalidateQueries({ queryKey: ["child-fees"] });
  }

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Fees</h1>
        <p className="mt-1 text-sm text-slate-500">
          {childName ? `Fee invoices for ${childName} — pay online in a tap.` : "Your child's fee invoices."}
        </p>
      </div>

      {childLoading || invoicesQ.isLoading ? (
        <Card>
          <p className="flex items-center justify-center gap-2 py-16 text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin" /> Loading fees…
          </p>
        </Card>
      ) : !activeChild ? (
        <Card>
          <p className="py-10 text-center text-sm text-slate-500">
            No child is selected yet. Once a child is linked to your account, their fee invoices will appear here.
          </p>
        </Card>
      ) : invoicesQ.isError ? (
        <Card>
          <p className="py-10 text-center text-sm text-slate-500">Could not load fees. Please try again.</p>
        </Card>
      ) : (
        <>
          {/* KPIs */}
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
            <Kpi tile="bg-brand-50 text-brand-600" icon={<Wallet className="h-6 w-6" />} value={inr(totals.billed)} label="Total Billed" />
            <Kpi tile="bg-emerald-50 text-emerald-600" icon={<CheckCircle2 className="h-6 w-6" />} value={inr(totals.paid)} valueClass="text-emerald-600" label="Paid" />
            <Kpi tile="bg-rose-50 text-rose-600" icon={<AlertCircle className="h-6 w-6" />} value={inr(totals.outstanding)} valueClass="text-rose-600" label={`Outstanding${totals.openCount ? ` · ${totals.openCount} due` : ""}`} />
            <Kpi tile="bg-blue-50 text-blue-600" icon={<CalendarDays className="h-6 w-6" />} value={totals.openCount === 0 ? "No dues" : totals.nextDue ? fmtDue(totals.nextDue) : "No due date"} label={totals.overdue ? `Next Due Date · ${totals.overdue} overdue` : "Next Due Date"} />
          </div>

          {online && !online.available && totals.openCount > 0 && (
            <div className="mt-6 flex items-start gap-3 rounded-2xl border border-amber-100 bg-amber-50/70 px-5 py-4 text-sm text-amber-800" role="status">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" />
              <p><span className="font-semibold">Online payment isn&apos;t set up for this school.</span> Please pay at the school office; your receipt will appear here once it is recorded.</p>
            </div>
          )}

          {/* Invoices */}
          <Card className="mt-6 p-0">
            <h2 className="border-b border-slate-100 p-4 font-semibold text-ink-900">Invoices</h2>
            {invoices.length === 0 ? (
              <p className="flex flex-col items-center gap-2 py-14 text-center text-sm text-slate-400">
                <FileText className="h-6 w-6 text-slate-300" />
                No fee invoices yet
              </p>
            ) : (
              <ul className="divide-y divide-slate-50">
                {invoices.map((inv) => {
                  const pill = STATUS_STYLE[inv.status] ?? STATUS_DEFAULT;
                  const due = num(inv.amount) - num(inv.amount_paid);
                  return (
                    <li key={inv.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                      <div className="min-w-0">
                        <Link href={`/fees/invoice/${inv.id}`} className="block truncate text-sm font-semibold text-ink-800 hover:text-brand-700 hover:underline" title="Open the invoice">{inv.title}</Link>
                        <p className="mt-0.5 text-xs text-slate-400">{inv.invoice_no ? `${inv.invoice_no} · ` : ""}Due {fmtDue(inv.due_date)}</p>
                      </div>
                      <div className="flex items-center gap-4">
                        <div className="text-right">
                          <p className="text-sm font-semibold text-ink-900">{inr(num(inv.amount))}</p>
                          {num(inv.amount_paid) > 0 && <p className="mt-0.5 text-xs text-emerald-600">{inr(num(inv.amount_paid))} paid</p>}
                        </div>
                        {isPayable(inv.status) && canPayOnline ? (
                          <button
                            onClick={() => setPaying(inv)}
                            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2"
                          >
                            <CreditCard className="h-4 w-4" /> Pay {inr(due)}
                          </button>
                        ) : isPayable(inv.status) ? (
                          <span className="shrink-0 rounded-full bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-700">{inr(due)} due · pay at the office</span>
                        ) : (
                          <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold capitalize ${pill}`}>{inv.status}</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>
          {/* Receipts */}
          {receipts.length > 0 && (
            <Card className="mt-6 p-0">
              <h2 className="border-b border-slate-100 p-4 font-semibold text-ink-900">Receipts</h2>
              <ul className="divide-y divide-slate-50" data-testid="parent-receipts">
                {receipts.map(({ p, title }) => (
                  <li key={p.id} data-receipt={receiptNo(p)} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                    <div className="min-w-0">
                      {/* The receipt itself, not the invoice it paid (BUG-051). */}
                      <Link href={`/fees/receipt/${p.id}`} className="block truncate font-mono text-sm font-semibold text-ink-800 hover:text-brand-700 hover:underline" title="Open the receipt to print or save">{receiptNo(p)}</Link>
                      <p className="mt-0.5 text-xs text-slate-400">{title} · {dates.dayTime(p.created_at, {}, p.created_at)} · <span className="capitalize">{p.method}</span>{txnLabel(p.reference) ? ` · Transaction ID ${txnLabel(p.reference)}` : ""}</p>
                    </div>
                    <p className="text-sm font-semibold text-emerald-600">{inr(num(p.amount))}</p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}

      {paying && (
        <PayModal invoice={paying} demo={online?.mode === "demo"} onClose={() => setPaying(null)} onPaid={onPaid} />
      )}
    </>
  );
}

function Kpi({ tile, icon, value, label, valueClass }: { tile: string; icon: React.ReactNode; value: string; label: string; valueClass?: string }) {
  return (
    <Card className="flex items-center gap-4">
      <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${tile}`}>{icon}</span>
      <div className="min-w-0">
        <p className={`text-xl font-bold ${valueClass ?? "text-ink-900"}`}>{value}</p>
        <p className="text-sm text-slate-500">{label}</p>
      </div>
    </Card>
  );
}

/**
 * Confirm → gateway → receipt.
 *
 * This modal used to derive the payment id by string-slicing "sim_order_" off
 * the order id, which only ever works for the simulated provider: against a
 * real Razorpay order the prefix does not match, payment_id came out
 * `undefined`, Razorpay Checkout was never opened, and verify was called with
 * no payment id or signature — which verify_checkout rejects. Turning on
 * PAYMENT_PROVIDER=razorpay would therefore have left every parent unable to
 * pay, even though the backend supports it fully.
 *
 * `payInvoiceOnline` already handles both providers — it loads Razorpay
 * Checkout, opens it, and verifies the signed result — so the flow is deferred
 * to it rather than reimplemented here.
 */
function PayModal({ invoice, demo, onClose, onPaid }: { invoice: Invoice; demo: boolean; onClose: () => void; onPaid: () => void }) {
  const { user } = useAuth();
  const prefs = usePreferences();
  const due = num(invoice.amount) - num(invoice.amount_paid);
  const [receipt, setReceipt] = useState<PaymentTxn | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  const pay = useMutation({
    mutationFn: () =>
      payInvoiceOnline(invoice.id, { name: user?.full_name, email: user?.email, method: RZP_METHOD[prefs.text("billing.preferredMethod")] }),
    onSuccess: (res) => {
      // The payer closed Razorpay's window without paying: leave the modal on
      // its confirm step so they can try again.
      if (res.status !== "paid") return;
      setReceipt(res.txn);
      onPaid();
    },
  });

  // Escape closes and focus stays inside — but never while a payment is being
  // processed: a half-finished payment must not be dismissable by a keypress.
  useModalBehaviour(panel, onClose, { dismissible: !pay.isPending });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      role="dialog"
      aria-modal="true"
      onClick={pay.isPending ? undefined : onClose}
    >
      <div ref={panel} className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
        {receipt ? (
          <div className="text-center">
            <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-emerald-50 text-emerald-600">
              <CheckCircle2 className="h-8 w-8" />
            </span>
            <h3 className="mt-3 text-lg font-bold text-ink-900">Payment successful</h3>
            <p className="mt-1 text-sm text-slate-500">{invoice.title}</p>
            <dl className="mt-4 space-y-2 rounded-xl bg-slate-50 p-4 text-left text-sm">
              <Row k="Amount paid" v={inr(num(receipt.amount))} strong />
              <Row k="Method" v={<span className="capitalize">{receipt.method}</span>} />
              <Row k="Transaction ID" v={<span className="font-mono text-xs">{txnLabel(receipt.reference) ?? "—"}</span>} />
              <Row k="Status" v={<span className="font-semibold capitalize text-emerald-600">{receipt.status}</span>} />
            </dl>
            <button onClick={onClose} className="mt-5 inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-800">
              <Receipt className="h-4 w-4" /> Done
            </button>
          </div>
        ) : (
          <>
            <div className="flex items-start justify-between">
              <h3 className="text-lg font-bold text-ink-900">Pay fees</h3>
              <button onClick={onClose} disabled={pay.isPending} className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-1 text-sm text-slate-500">{invoice.title}{invoice.student_name ? ` · ${invoice.student_name}` : ""}</p>
            <div className="mt-4 rounded-xl border border-slate-100 bg-slate-50 p-4 text-center">
              <p className="text-xs uppercase tracking-wide text-slate-400">Amount due</p>
              <p className="mt-1 text-3xl font-bold text-ink-900">{inr(due)}</p>
            </div>
            {pay.isError && (
              <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">
                {pay.error instanceof Error && pay.error.message ? pay.error.message : "Payment could not be completed. Please try again."}
              </p>
            )}
            <button
              onClick={() => pay.mutate()}
              disabled={pay.isPending}
              className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:brightness-95 disabled:opacity-60"
            >
              {pay.isPending ? (<><Loader2 className="h-4 w-4 animate-spin" /> Processing…</>) : (<><CreditCard className="h-4 w-4" /> Pay {inr(due)} securely</>)}
            </button>
            <p className="mt-3 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
              <ShieldCheck className="h-3.5 w-3.5" /> {demo ? "Demo school: no money moves, the payment is only simulated" : "Secured by Razorpay · UPI, card or net banking"}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function Row({ k, v, strong }: { k: string; v: React.ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-slate-500">{k}</dt>
      <dd className={strong ? "font-bold text-ink-900" : "text-slate-700"}>{v}</dd>
    </div>
  );
}
