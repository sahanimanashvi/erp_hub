"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, fmtDay, type PayMethod } from "@skolar/api";
import { BadgePercent } from "lucide-react";
import { UpiQr } from "@principal/components/UpiQr";

/**
 * At the fee counter: when the school offers a discount for paying the rest of the year at once and this student's
 * remaining instalments qualify, the offer, worked out, and a way to take it. Paying records each instalment with
 * its discount and issues a receipt for each.
 */

const inr = (n: number) => "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const MODES: Array<[PayMethod, string]> = [["cash", "Cash"], ["upi", "UPI"], ["card", "Card"], ["bank", "Bank transfer"], ["cheque", "Cheque"]];

export function AdvanceOffer({ studentId, onPaid }: { studentId: string; onPaid: (msg: string) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["advance-discount", studentId], queryFn: () => api.advanceDiscount(studentId) });
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<PayMethod>("cash");
  const [ref, setRef] = useState("");
  const [err, setErr] = useState("");
  const pay = useMutation({
    mutationFn: () => api.payInAdvance(studentId, { invoice_ids: q.data!.invoices.map((i) => i.id), method: mode, reference: ref.trim() || undefined }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["student-invoices", studentId] });
      qc.invalidateQueries({ queryKey: ["advance-discount", studentId] });
      setOpen(false);
      onPaid(`Paid ${inr(r.paid)} in advance (saved ${inr(r.discount)}); receipts ${r.receipts.map((x) => x.receipt_no).join(", ")}`);
    },
    onError: (e) => setErr(e instanceof ApiClientError ? e.error.message : "Could not take the payment"),
  });
  const o = q.data;
  if (!o?.offered) return null;
  return (
    <div className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm text-emerald-900">
          <BadgePercent className="h-5 w-5 text-emerald-600" />
          <span>
            Pay the remaining {o.invoices.length} instalment{o.invoices.length === 1 ? "" : "s"} now: <b>{inr(o.total)}</b> less {o.percent}% = <b>{inr(o.pay_now)}</b>, saving{" "}
            {inr(o.discount)}
            {o.last_date && <span className="text-emerald-700"> (offer until {new Date(`${o.last_date}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })})</span>}
          </span>
        </p>
        {!open && (
          <button type="button" onClick={() => setOpen(true)} className="h-9 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white hover:bg-emerald-700">
            Take the offer
          </button>
        )}
      </div>
      {open && (
        <div className="mt-3 space-y-3">
          <ul className="text-xs text-emerald-900">
            {o.invoices.map((i) => (
              <li key={i.id}>
                {i.title}
                {i.due_date && ` (due ${fmtDay(i.due_date)})`}: {inr(i.amount)} less {inr(i.discount)}
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">
              <span className="mb-1 block text-xs font-semibold text-slate-600">Mode</span>
              <select value={mode} onChange={(e) => setMode(e.target.value as PayMethod)} className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm">
                {MODES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-xs font-semibold text-slate-600">Reference</span>
              <input value={ref} onChange={(e) => setRef(e.target.value)} maxLength={120} placeholder={mode === "upi" ? "UTR" : mode === "cheque" ? "Cheque no. · bank" : "Optional"} className="h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm" />
            </label>
            <button type="button" disabled={pay.isPending} onClick={() => pay.mutate()} className="h-10 rounded-xl bg-emerald-600 px-4 text-sm font-semibold text-white disabled:opacity-60">
              {pay.isPending ? "Collecting…" : `Collect ${inr(o.pay_now)}`}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="h-10 rounded-xl px-3 text-sm text-slate-600 hover:bg-white">
              Not now
            </button>
          </div>
          {mode === "upi" && <UpiQr amount={o.pay_now} note="School fees, paid in advance" size={170} />}
          {err && <p className="text-sm text-rose-700">{err}</p>}
        </div>
      )}
    </div>
  );
}
