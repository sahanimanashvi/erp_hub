"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type AdmissionApplication, type AdmissionPayment, type AdmissionPaymentKind } from "@skolar/api";
import { Armchair, CheckCircle2, FileText, Printer, Receipt, X } from "lucide-react";

/**
 * Payments & Seat for one enquiry: the money taken before the child is a student (application form fee,
 * registration fee, seat confirmation) with a receipt for each, the application form (sold, returned), and the seat
 * held for the class applied for, with how many seats that class has left. Amounts start from Admission Settings.
 */

const KINDS: Array<{ key: AdmissionPaymentKind; label: string; setting: string }> = [
  { key: "form", label: "Application form fee", setting: "formFee" },
  { key: "registration", label: "Registration fee", setting: "registrationFee" },
  { key: "seat", label: "Seat confirmation", setting: "seatFee" },
  { key: "other", label: "Other", setting: "" },
];
const METHODS = [
  ["cash", "Cash"], ["upi", "UPI"], ["card", "Card"], ["bank", "Bank transfer"], ["cheque", "Cheque"], ["online", "Online"],
] as const;
const inp = "h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const rs = (n: number) => "₹" + n.toLocaleString("en-IN", { maximumFractionDigits: 2 });
const day = (iso?: string | null) => (iso ? new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const today = () => new Date().toISOString().slice(0, 10);
const errText = (e: unknown, f: string) => (e instanceof ApiClientError ? e.error.message : f);

export function AdmissionPaymentsModal({ row, onClose }: { row: AdmissionApplication; onClose: () => void }) {
  const qc = useQueryClient();
  const payQ = useQuery({ queryKey: ["admission-payments", row.id], queryFn: () => api.admissionPayments({ application_id: row.id }) });
  const settingsQ = useQuery({ queryKey: ["setting", "admission_settings"], queryFn: () => api.getSetting("admission_settings") });
  const seatsQ = useQuery({ queryKey: ["admission-seats"], queryFn: () => api.admissionSeats() });
  const appQ = useQuery({ queryKey: ["admission", row.id], queryFn: () => api.admission(row.id), initialData: row });
  const app = appQ.data ?? row;
  const settings = (settingsQ.data?.value ?? {}) as Record<string, string>;

  const paid = useMemo(() => (payQ.data?.items ?? []).filter((p) => p.status === "paid"), [payQ.data]);
  const paidKinds = new Set(paid.map((p) => p.kind));
  const firstOpen = KINDS.find((k) => k.key !== "other" && !paidKinds.has(k.key))?.key ?? "other";

  const [kind, setKind] = useState<AdmissionPaymentKind | "">("");
  const k = kind || firstOpen;
  const defaultAmount = (key: AdmissionPaymentKind) => {
    const s = KINDS.find((x) => x.key === key)?.setting;
    const n = s ? Number(settings[s] ?? 0) : 0;
    return n > 0 ? String(n) : "";
  };
  const [amount, setAmount] = useState<string | null>(null);
  const amt = amount ?? defaultAmount(k);
  const [method, setMethod] = useState("cash");
  const [reference, setReference] = useState("");
  const [paidOn, setPaidOn] = useState(today());
  const [payer, setPayer] = useState(row.parent_name ?? "");
  const [err, setErr] = useState("");
  const [last, setLast] = useState<AdmissionPayment | null>(null);
  const [cancelling, setCancelling] = useState<AdmissionPayment | null>(null);
  const [reason, setReason] = useState("");
  const [returnedOn, setReturnedOn] = useState(today());

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["admission-payments"] });
    qc.invalidateQueries({ queryKey: ["admission", row.id] });
    qc.invalidateQueries({ queryKey: ["admissions"] });
    qc.invalidateQueries({ queryKey: ["admission-seats"] });
    qc.invalidateQueries({ queryKey: ["ledger"] });
  };
  const collect = useMutation({
    mutationFn: () =>
      api.collectAdmissionPayment({
        application_id: row.id, kind: k, amount: Number(amt), method, reference: reference || null, paid_on: paidOn, payer_name: payer || null,
      }),
    onSuccess: (p) => {
      setLast(p);
      setErr("");
      setKind("");
      setAmount(null);
      setReference("");
      refresh();
    },
    onError: (e) => setErr(errText(e, "Could not record the payment")),
  });
  const cancel = useMutation({
    mutationFn: () => api.cancelAdmissionPayment(cancelling!.id, reason),
    onSuccess: () => {
      setCancelling(null);
      setReason("");
      refresh();
    },
    onError: (e) => setErr(errText(e, "Could not cancel")),
  });
  const seat = useMutation({
    mutationFn: (s: "reserved" | "released" | "none") => api.setAdmissionSeat(row.id, s),
    onSuccess: refresh,
    onError: (e) => setErr(errText(e, "Could not change the seat")),
  });
  const form = useMutation({
    mutationFn: (on: string | null) => api.setAdmissionFormReturned(row.id, on),
    onSuccess: refresh,
    onError: (e) => setErr(errText(e, "Could not update the form")),
  });

  const cls = (seatsQ.data ?? []).find((c) => c.class_name.trim().toLowerCase() === (app.class_applied ?? "").trim().toLowerCase());
  const seatStatus = app.seat?.status;
  const enrolled = app.stage === "enrolled" || !!app.enrolled_student_id;

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" role="dialog" aria-modal="true" aria-label={`Payments and seat for ${row.applicant_name}`}>
      <div className="h-full w-full overflow-y-auto bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-brand-600">{row.application_no}</p>
            <h2 className="text-lg font-bold text-ink-900">Payments &amp; seat · {row.applicant_name}</h2>
            <p className="text-sm text-slate-500">{[row.class_applied && `Class applied: ${row.class_applied}`, row.parent_name, row.phone].filter(Boolean).join(" · ")}</p>
            {row.class_applied && (
              <Link href={`/admissions/fee-estimator?class=${encodeURIComponent(row.class_applied)}&child=${encodeURIComponent(row.applicant_name)}`} target="_blank" className="text-xs font-semibold text-brand-700 hover:underline">
                Fee estimate for {row.class_applied}
              </Link>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-100 p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <FileText className="h-3.5 w-3.5" /> Application form
            </p>
            {app.form?.sold_on ? (
              <>
                <p className="mt-1 text-sm font-semibold text-ink-900">{app.form.number}</p>
                <p className="text-xs text-slate-500">Sold {day(app.form.sold_on)}</p>
                {app.form.returned_on ? (
                  <p className="mt-1 flex items-center gap-1 text-xs text-emerald-700">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Returned {day(app.form.returned_on)}
                    <button type="button" onClick={() => form.mutate(null)} className="ml-1 text-slate-400 underline">
                      undo
                    </button>
                  </p>
                ) : (
                  <div className="mt-2 flex gap-1.5">
                    <input type="date" value={returnedOn} min={app.form.sold_on} max={today()} onChange={(e) => setReturnedOn(e.target.value)} aria-label="Form returned on" className="h-8 min-w-0 flex-1 rounded-lg border border-slate-200 px-2 text-xs" />
                    <button type="button" onClick={() => form.mutate(returnedOn)} className="rounded-lg bg-brand-600 px-2.5 text-xs font-semibold text-white">
                      Returned
                    </button>
                  </div>
                )}
              </>
            ) : (
              <p className="mt-1 text-sm text-slate-500">Not sold yet. Collect the form fee to sell it.</p>
            )}
          </div>
          <div className="rounded-xl border border-slate-100 p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <Armchair className="h-3.5 w-3.5" /> Seat {app.class_applied ? `in ${app.class_applied}` : ""}
            </p>
            <p className={`mt-1 text-sm font-semibold ${seatStatus === "confirmed" ? "text-emerald-700" : seatStatus === "reserved" ? "text-amber-600" : "text-slate-500"}`}>
              {seatStatus === "confirmed" ? `Confirmed ${day(app.seat?.confirmed_on)}` : seatStatus === "reserved" ? `Reserved ${day(app.seat?.reserved_on)}` : seatStatus === "released" ? "Released" : "Not held"}
            </p>
            {cls ? (
              <p className="text-xs text-slate-500">
                {cls.available} of {cls.capacity} seats left ({cls.filled} students, {cls.confirmed + cls.reserved} held)
              </p>
            ) : (
              app.class_applied && <p className="text-xs text-slate-400">No class named {app.class_applied} this session</p>
            )}
            {!enrolled && seatStatus !== "confirmed" && (
              <div className="mt-2 flex gap-1.5">
                {seatStatus !== "reserved" ? (
                  <button type="button" onClick={() => seat.mutate("reserved")} className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-ink-800 hover:border-brand-300">
                    Reserve
                  </button>
                ) : (
                  <button type="button" onClick={() => seat.mutate("released")} className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-600 hover:border-rose-300">
                    Release
                  </button>
                )}
              </div>
            )}
          </div>
          <div className="rounded-xl border border-slate-100 p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <Receipt className="h-3.5 w-3.5" /> Paid so far
            </p>
            <p className="mt-1 text-lg font-bold text-ink-900">{rs(payQ.data?.total ?? 0)}</p>
            <p className="text-xs text-slate-500">
              {paidKinds.has("registration") ? "Registration paid" : "Registration not paid"}
            </p>
          </div>
        </div>

        <div className="mt-5">
          <h3 className="mb-2 text-sm font-bold text-ink-900">Payments</h3>
          {payQ.isLoading ? (
            <p className="text-sm text-slate-400">Loading…</p>
          ) : (payQ.data?.items.length ?? 0) === 0 ? (
            <p className="rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-500">Nothing collected yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-400">
                  <th className="py-1.5 font-medium">Receipt</th>
                  <th className="py-1.5 font-medium">For</th>
                  <th className="py-1.5 font-medium">Date</th>
                  <th className="py-1.5 font-medium">Mode</th>
                  <th className="py-1.5 text-right font-medium">Amount</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payQ.data!.items.map((p) => (
                  <tr key={p.id} className={p.status === "cancelled" ? "text-slate-400" : ""}>
                    <td className="py-2">
                      <Link href={`/admissions/receipt/${p.id}`} target="_blank" className="font-mono text-xs text-brand-700 hover:underline">
                        {p.receipt_no}
                      </Link>
                    </td>
                    <td className="py-2">
                      {p.kind_label}
                      {p.status === "cancelled" && <span className="block text-xs">Cancelled: {p.cancelled_reason}</span>}
                    </td>
                    <td className="py-2">{day(p.paid_on)}</td>
                    <td className="py-2 uppercase">{p.method}</td>
                    <td className={`py-2 text-right tabular-nums ${p.status === "cancelled" ? "line-through" : "font-semibold"}`}>{rs(p.amount)}</td>
                    <td className="py-2 text-right">
                      {p.status === "paid" && (
                        <button type="button" onClick={() => setCancelling(p)} className="rounded px-2 py-0.5 text-xs font-semibold text-rose-600 hover:bg-rose-50">
                          Cancel
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {cancelling && (
            <div className="mt-3 rounded-xl border border-rose-100 bg-rose-50/50 p-3">
              <p className="text-sm font-semibold text-rose-700">
                Cancel {cancelling.receipt_no} ({rs(cancelling.amount)})? It stays on record as cancelled.
              </p>
              <div className="mt-2 flex gap-2">
                <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" maxLength={500} className={inp} />
                <button type="button" disabled={reason.trim().length < 3 || cancel.isPending} onClick={() => cancel.mutate()} className="h-10 shrink-0 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white disabled:opacity-50">
                  Cancel payment
                </button>
                <button type="button" onClick={() => setCancelling(null)} className="h-10 shrink-0 rounded-xl px-3 text-sm text-slate-600 hover:bg-slate-100">
                  Keep
                </button>
              </div>
            </div>
          )}
        </div>

        {enrolled ? (
          <p className="mt-5 rounded-xl bg-slate-50 px-3 py-2.5 text-sm text-slate-600">This child is a student now; fees are collected at the fee counter.</p>
        ) : (
          <div className="mt-5 rounded-xl border border-slate-100 p-4">
            <h3 className="mb-3 text-sm font-bold text-ink-900">Collect a payment</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-500">For</span>
                <select value={k} onChange={(e) => { setKind(e.target.value as AdmissionPaymentKind); setAmount(null); }} className={inp}>
                  {KINDS.map((x) => (
                    <option key={x.key} value={x.key} disabled={x.key !== "other" && paidKinds.has(x.key)}>
                      {x.label}
                      {x.key !== "other" && paidKinds.has(x.key) ? " (paid)" : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-500">Amount (₹)</span>
                <input type="number" min={1} value={amt} onChange={(e) => setAmount(e.target.value)} className={inp} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-500">Mode</span>
                <select value={method} onChange={(e) => setMethod(e.target.value)} className={inp}>
                  {METHODS.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-500">Reference {method !== "cash" && "(UPI / cheque / txn no.)"}</span>
                <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} className={inp} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-500">Paid on</span>
                <input type="date" value={paidOn} max={today()} onChange={(e) => setPaidOn(e.target.value)} className={inp} />
              </label>
              <label className="block">
                <span className="mb-1 block text-xs font-medium text-slate-500">Paid by</span>
                <input value={payer} onChange={(e) => setPayer(e.target.value)} maxLength={200} className={inp} />
              </label>
            </div>
            {k === "seat" && app.class_applied && cls && cls.available <= 0 && seatStatus !== "reserved" && (
              <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">{app.class_applied} has no seats left; confirming this one goes over capacity.</p>
            )}
            {err && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
            {last && (
              <p className="mt-3 flex flex-wrap items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
                <CheckCircle2 className="h-4 w-4" /> {last.kind_label} {rs(last.amount)} received, receipt {last.receipt_no}.
                <Link href={`/admissions/receipt/${last.id}`} target="_blank" className="inline-flex items-center gap-1 font-semibold underline">
                  <Printer className="h-3.5 w-3.5" /> Print receipt
                </Link>
              </p>
            )}
            <div className="mt-4 flex justify-end">
              <button
                type="button"
                disabled={collect.isPending || !(Number(amt) > 0)}
                onClick={() => {
                  setLast(null);
                  collect.mutate();
                }}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {collect.isPending ? "Recording…" : `Collect ${amt ? rs(Number(amt)) : ""}`}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
