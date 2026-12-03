"use client";

import { Printer } from "lucide-react";

/**
 * A fee invoice as a printable document, with every payment received against it
 * and its receipt number — the family's receipt as much as the office's copy.
 *
 * One component for every portal: the principal's /fees/invoice/[id], and the
 * student's and parent's, so a parent's printout and the office's match line for
 * line. When the school is registered for GST and a line is taxed it prints as a
 * Tax Invoice: GSTIN, each line's HSN / SAC, taxable value and CGST / SGST.
 * The document is passed in (GET /api/payments/invoices/{id}/document), so this
 * package needs no API client.
 */

export interface InvoiceDocumentData {
  invoice_no: string | null;
  title: string;
  student_name: string | null;
  issued_on: string | null;
  due_date: string | null;
  status: string;
  period_label: string | null;
  terms: string | null;
  fine: number;
  tax_total: number;
  amount: number;
  amount_paid: number;
  balance: number;
  lines: Array<{ description: string; hsn_sac: string | null; discount: number; taxable_value: number; tax_rate: number; cgst: number; sgst: number; amount: number }>;
  payments: Array<{ id?: string; receipt_no: string | null; amount: number; method: string; reference: string | null; date: string; days_late?: number }>;
  tax_invoice: boolean;
  school: { name: string; address: string; gstin: string | null; legal_name: string | null; state: string | null; state_code: string | null };
}

const money = (n: number) =>
  (n < 0 ? "-" : "") + "₹" + Math.abs(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtDay = (iso?: string | null) =>
  iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—";

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
function below100(n: number): string {
  return n < 20 ? ONES[n]! : `${TENS[Math.floor(n / 10)]}${n % 10 ? " " + ONES[n % 10] : ""}`;
}
function below1000(n: number): string {
  const h = Math.floor(n / 100), r = n % 100;
  return `${h ? `${ONES[h]} Hundred` : ""}${h && r ? " " : ""}${r ? below100(r) : ""}`;
}
/** "Rupees Twelve Thousand Five Hundred Only" — Indian grouping (lakh, crore). */
export function amountInWords(amount: number): string {
  const rupees = Math.floor(Math.abs(amount));
  const paise = Math.round((Math.abs(amount) - rupees) * 100);
  if (rupees === 0 && paise === 0) return "Rupees Zero Only";
  const parts: string[] = [];
  const crore = Math.floor(rupees / 10000000);
  const lakh = Math.floor((rupees % 10000000) / 100000);
  const thousand = Math.floor((rupees % 100000) / 1000);
  const rest = rupees % 1000;
  if (crore) parts.push(`${below100(crore)} Crore`);
  if (lakh) parts.push(`${below100(lakh)} Lakh`);
  if (thousand) parts.push(`${below100(thousand)} Thousand`);
  if (rest) parts.push(below1000(rest));
  let s = `Rupees ${parts.join(" ")}`.trim();
  if (paise) s += ` and ${below100(paise)} Paise`;
  return `${s} Only`;
}

export function InvoiceDocumentView({ doc: d, receiptHref }: { doc: InvoiceDocumentData; receiptHref?: (paymentId: string) => string }) {
  const tax = d.tax_invoice;
  return (
    <div className="mx-auto w-full max-w-4xl">
      <div className="mb-4 flex justify-end print:hidden">
        <button type="button" onClick={() => window.print()} className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white">
          <Printer className="h-4 w-4" /> Print or save as PDF
        </button>
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-8 print:border-0 print:p-0">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            {/* The school's own name heads the bill, as it heads every portal;
                the GST legal name, when it differs, is the line under the GSTIN
                (Parent BUG-049), labelled as the registration's own field so it
                does not read as a third name for the school (Parent BUG-105). */}
            <p className="text-lg font-bold text-ink-900">{d.school.name || d.school.legal_name}</p>
            {d.school.address && <p className="text-sm text-slate-500">{d.school.address}</p>}
            {d.school.gstin && <p className="text-sm text-slate-600">GSTIN {d.school.gstin}{d.school.state && ` · ${d.school.state} (${d.school.state_code})`}</p>}
            {d.school.gstin && d.school.legal_name && d.school.legal_name !== d.school.name && <p className="text-xs text-slate-500">Legal name on the GST registration: {d.school.legal_name}</p>}
          </div>
          <div className="text-right">
            <p className="text-sm font-bold uppercase tracking-wider text-slate-500">{tax ? "Tax invoice" : "Fee invoice"}</p>
            <p className="font-mono font-semibold text-ink-900">{d.invoice_no ?? "—"}</p>
            <p className="text-sm text-slate-500">Issued {fmtDay(d.issued_on)}{d.due_date && ` · due ${fmtDay(d.due_date)}`}</p>
            {d.status === "cancelled" && <p className="mt-1 text-sm font-bold uppercase text-rose-600">Cancelled</p>}
          </div>
        </div>
        <p className="mt-4 text-sm">
          <span className="text-slate-500">Billed for</span> <span className="font-semibold text-ink-900">{d.student_name ?? "—"}</span>
          {d.period_label && <span className="text-slate-500"> · {d.period_label}</span>}
        </p>
        <div className="overflow-x-auto">
          <table className="mt-4 w-full text-sm">
            <thead>
              <tr className="border-y border-slate-200 text-left text-xs font-semibold text-slate-500">
                <th className="py-2">Item</th>
                {tax && <th className="py-2">HSN/SAC</th>}
                <th className="py-2 text-right">{tax ? "Taxable value" : "Amount"}</th>
                {tax && <th className="py-2 text-right">CGST</th>}
                {tax && <th className="py-2 text-right">SGST</th>}
                {tax && <th className="py-2 text-right">Total</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums">
              {d.lines.map((l, i) => (
                <tr key={i}>
                  <td className="py-2">
                    {l.description}
                    {l.discount > 0 && <span className="block text-xs text-slate-400">less {money(l.discount)}</span>}
                  </td>
                  {tax && <td className="py-2">{l.hsn_sac ?? "—"}</td>}
                  <td className="py-2 text-right">{money(tax ? l.taxable_value : l.amount)}</td>
                  {tax && <td className="py-2 text-right">{l.tax_rate ? `${money(l.cgst)} (${l.tax_rate / 2}%)` : "—"}</td>}
                  {tax && <td className="py-2 text-right">{l.tax_rate ? `${money(l.sgst)} (${l.tax_rate / 2}%)` : "—"}</td>}
                  {tax && <td className="py-2 text-right">{money(l.amount)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-4 ml-auto w-full max-w-xs space-y-1 text-sm tabular-nums">
          {d.fine > 0 && <p className="flex justify-between"><span className="text-slate-500">Late fee</span><span>{money(d.fine)}</span></p>}
          {tax && <p className="flex justify-between"><span className="text-slate-500">GST</span><span>{money(d.tax_total)}</span></p>}
          <p className="flex justify-between border-t border-slate-200 pt-1 text-base font-bold text-ink-900"><span>Total</span><span>{money(d.amount)}</span></p>
          <p className="flex justify-between"><span className="text-slate-500">Paid</span><span>{money(d.amount_paid)}</span></p>
          <p className="flex justify-between font-semibold"><span>Balance</span><span>{money(d.balance)}</span></p>
        </div>
        <p className="mt-3 text-sm text-slate-600">{amountInWords(d.amount)}</p>
        {d.payments.length > 0 && (
          <div className="mt-5 text-sm">
            <p className="font-semibold text-slate-700">Received</p>
            <table className="mt-1 w-full text-xs text-slate-600">
              <tbody className="divide-y divide-slate-100">
                {d.payments.map((p, i) => (
                  <tr key={i}>
                    <td className="py-1.5">{fmtDay(p.date)}</td>
                    <td className="py-1.5 font-mono font-semibold text-ink-800">
                      {p.id && receiptHref ? <a href={receiptHref(p.id)} className="text-brand-700 underline print:no-underline">{p.receipt_no ?? "Receipt"}</a> : p.receipt_no ?? "—"}
                    </td>
                    <td className="py-1.5"><span className="capitalize">{p.method}</span>{p.reference ? ` · Transaction ID ${p.reference}` : ""}{p.days_late ? ` · ${p.days_late} day${p.days_late === 1 ? "" : "s"} late` : ""}</td>
                    <td className="py-1.5 text-right tabular-nums">{money(p.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {d.terms && <p className="mt-5 whitespace-pre-line text-xs text-slate-500">{d.terms}</p>}
      </div>
    </div>
  );
}
