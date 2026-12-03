"use client";

import { useParams } from "@principal/navigation";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Printer } from "lucide-react";
import { useSchools } from "@principal/lib/schools";

/**
 * A receipt for money taken during admission (form fee, registration, seat confirmation). Printed on the school's
 * letterhead (Setup > Print Header / Footer), which the portal adds to every printed page.
 */

const METHOD: Record<string, string> = { cash: "Cash", upi: "UPI", card: "Card", bank: "Bank transfer", cheque: "Cheque", online: "Online" };
const day = (iso?: string | null) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "long", year: "numeric" }) : "—");

/** Rupees in words, Indian style (lakh, crore), for the line a receipt is signed against. */
function inWords(n: number): string {
  const ones = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
  const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
  const two = (x: number) => (x < 20 ? ones[x]! : `${tens[Math.floor(x / 10)]}${x % 10 ? " " + ones[x % 10] : ""}`);
  const three = (x: number) => (x >= 100 ? `${ones[Math.floor(x / 100)]} Hundred${x % 100 ? " " + two(x % 100) : ""}` : two(x));
  let r = Math.floor(n);
  const paise = Math.round((n - r) * 100);
  const parts: string[] = [];
  for (const [div, name] of [[10000000, "Crore"], [100000, "Lakh"], [1000, "Thousand"]] as const) {
    if (r >= div) {
      parts.push(`${two(Math.floor(r / div))} ${name}`);
      r %= div;
    }
  }
  if (r) parts.push(three(r));
  const rupees = parts.join(" ") || "Zero";
  return `Rupees ${rupees}${paise ? ` and ${two(paise)} Paise` : ""} Only`;
}

export default function AdmissionReceiptPage() {
  const { id } = useParams<{ id: string }>();
  const { active } = useSchools();
  const q = useQuery({ queryKey: ["admission-payment", id], queryFn: () => api.admissionPayment(id) });
  const p = q.data;

  if (q.isLoading) return <p className="text-sm text-slate-400">Loading the receipt…</p>;
  if (!p) return <p className="text-sm text-rose-600">This receipt could not be found.</p>;

  const rows: Array<[string, string | null | undefined]> = [
    ["Received from", p.payer_name || p.parent_name],
    ["For the child", p.applicant_name],
    ["Class applied for", p.class_applied],
    ["Enquiry no.", p.application_no],
    ["Application form no.", p.kind === "form" ? p.form_number : null],
    ["Towards", p.kind_label],
    ["Mode", `${METHOD[p.method] ?? p.method}${p.reference ? ` (${p.reference})` : ""}`],
  ];

  return (
    <div className="mx-auto w-full max-w-2xl">
      <div className="mb-4 flex justify-end print:hidden">
        <button type="button" onClick={() => window.print()} className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white">
          <Printer className="h-4 w-4" /> Print
        </button>
      </div>
      {/* The receipt keeps its own look in print: no letterhead page settings (see PrintLetterhead). */}
      <div data-print-own-look className="relative rounded-2xl border border-slate-200 bg-white p-8 print:border-0 print:p-0">
        {p.status === "cancelled" && (
          <span className="pointer-events-none absolute inset-0 grid place-items-center text-6xl font-black uppercase tracking-widest text-rose-200/70">Cancelled</span>
        )}
        <div className="flex items-start justify-between border-b border-slate-200 pb-4">
          <div>
            <p className="text-lg font-bold text-ink-900">{active.name}</p>
            <p className="text-sm font-semibold uppercase tracking-wider text-slate-500">Admission receipt</p>
          </div>
          <div className="text-right text-sm">
            <p className="font-mono font-semibold text-ink-900">{p.receipt_no}</p>
            <p className="text-slate-500">{day(p.paid_on)}</p>
          </div>
        </div>
        <dl className="mt-5 space-y-2.5 text-sm">
          {rows
            .filter(([, v]) => v)
            .map(([k, v]) => (
              <div key={k} className="grid grid-cols-[180px_1fr] gap-3">
                <dt className="text-slate-500">{k}</dt>
                <dd className="font-medium text-ink-900">{v}</dd>
              </div>
            ))}
        </dl>
        <div className="mt-6 rounded-xl bg-slate-50 px-4 py-3 print:bg-transparent print:px-0">
          <p className="text-2xl font-bold text-ink-900">₹{p.amount.toLocaleString("en-IN", { minimumFractionDigits: 2 })}</p>
          <p className="text-sm text-slate-600">{inWords(p.amount)}</p>
        </div>
        {p.status === "cancelled" && <p className="mt-4 text-sm font-semibold text-rose-600">Cancelled: {p.cancelled_reason}</p>}
        <div className="mt-14 flex justify-between text-sm text-slate-500">
          <span>Parent / guardian</span>
          <span>Authorised signatory</span>
        </div>
      </div>
    </div>
  );
}
