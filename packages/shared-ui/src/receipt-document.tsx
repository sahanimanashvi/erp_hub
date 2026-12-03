"use client";

import { Printer } from "lucide-react";
import { amountInWords } from "./invoice-document";

/**
 * One payment as its own receipt, the proof a family keeps: what was paid, when,
 * how, against which bill, and what is left on it. Separate from the invoice,
 * which is the bill (Parent BUG-051, BUG-056). The document is passed in
 * (GET /api/payments/receipts/{id}/document), so this package needs no API client.
 */
export interface ReceiptDocumentData {
  receipt_no: string | null;
  date: string;
  amount: number;
  method: string;
  transaction: string | null;
  status: string;
  collected_by: string | null;
  invoice: { id: string; invoice_no: string | null; title: string; student_name: string | null; due_date: string | null; amount: number; fine: number };
  paid_to_date: number;
  balance_after: number;
  days_late: number;
  school: { name: string; address: string };
}

const money = (n: number) => "₹" + n.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDay = (iso?: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";
const METHOD: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card", bank: "Bank transfer", cheque: "Cheque", online: "Online" };

export function ReceiptDocumentView({ doc: d }: { doc: ReceiptDocumentData }) {
  const rows: Array<[string, string]> = [
    ["Received from", d.invoice.student_name ? `For ${d.invoice.student_name}` : "—"],
    ["Towards", `${d.invoice.title}${d.invoice.invoice_no ? ` (invoice ${d.invoice.invoice_no})` : ""}`],
    ["Payment method", METHOD[d.method] ?? d.method],
    ...(d.transaction ? [["Transaction ID", d.transaction] as [string, string]] : []),
    ...(d.collected_by ? [["Received by", d.collected_by] as [string, string]] : []),
    ["Bill total", money(d.invoice.amount)],
    ["Paid to date", money(d.paid_to_date)],
    ["Balance on the bill", d.balance_after > 0 ? money(d.balance_after) : "Nothing due"],
  ];
  return (
    <div className="mx-auto w-full max-w-2xl">
      <div className="mb-4 flex justify-end print:hidden">
        <button type="button" onClick={() => window.print()} className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white">
          <Printer className="h-4 w-4" /> Print or save as PDF
        </button>
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-8 print:border-0 print:p-0">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <p className="text-lg font-bold text-ink-900">{d.school.name}</p>
            {d.school.address && <p className="text-sm text-slate-500">{d.school.address}</p>}
          </div>
          <div className="text-right">
            <p className="text-sm font-bold uppercase tracking-wider text-slate-500">Payment receipt</p>
            <p className="font-mono font-semibold text-ink-900">{d.receipt_no ?? "—"}</p>
            <p className="text-sm text-slate-500">{fmtDay(d.date)}</p>
            {d.status === "reverted" && <p className="mt-1 text-sm font-bold uppercase text-rose-600">Reverted</p>}
          </div>
        </div>
        <div className="mt-6 rounded-xl bg-emerald-50 p-4 text-center">
          <p className="text-xs uppercase tracking-wide text-emerald-700">Amount received</p>
          <p className="mt-1 text-3xl font-bold text-emerald-700">{money(d.amount)}</p>
          <p className="mt-1 text-xs text-emerald-800">{amountInWords(d.amount)}</p>
        </div>
        <dl className="mt-6 divide-y divide-slate-100 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4 py-2">
              <dt className="text-slate-500">{k}</dt>
              <dd className="text-right font-medium text-ink-800">{v}</dd>
            </div>
          ))}
        </dl>
        {d.days_late > 0 && (
          <p className="mt-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">
            Paid {d.days_late} day{d.days_late === 1 ? "" : "s"} after the due date ({fmtDay(d.invoice.due_date)}).
            {d.invoice.fine > 0 ? ` A late fee of ${money(d.invoice.fine)} is on the bill.` : ""}
          </p>
        )}
      </div>
    </div>
  );
}
