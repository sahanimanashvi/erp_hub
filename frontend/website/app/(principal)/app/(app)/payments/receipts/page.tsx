"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { RotateCcw } from "lucide-react";
import { FilterBar, FilterSearch, FilterSelect, Pager } from "@skolar/ui";
import { api, fetchAllPages, type Receipt } from "@skolar/api";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "@principal/components/ui";
import { useReportBase, fullName, fmtDate } from "@principal/lib/report-data";
import { inr } from "@principal/lib/exports";
import { receiptNo as rcpNo } from "@principal/lib/fees";
import { FilterDate, distinctOptions, useClampedOffset } from "@principal/lib/ops-filters";
import { compareClasses } from "@principal/lib/class-order";

const PER = 50;

/**
 * The receipt's own number — the same one the printed receipt, the
 * transactions report and the audit trail show. It used to fall back to the
 * payment REFERENCE (the cheque no. or UTR the cashier typed), so the ledger
 * called a receipt one thing and the counter slip another and the two could
 * not be reconciled. The reference is still shown, next to the method.
 */
const receiptNo = (r: Receipt) => rcpNo(r);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

/**
 * Payments → Receipts: the receipt ledger with the one action the fee desk
 * needs on it — Revert. A receipt recorded against the wrong invoice or amount
 * is marked reverted (kept, not deleted) and its amount goes back onto the
 * invoice; the Receipt Revert Report then lists it with the revert date.
 */
export default function ReceiptsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const base = useReportBase();
  const [start, setStart] = useState(daysAgo(30));
  const [end, setEnd] = useState(daysAgo(0));
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [method, setMethod] = useState("");
  // Session -> Class -> Section by id, read from where the receipt's student sits.
  const [yearId, setYearRaw] = useState("");
  const [classId, setClassRaw] = useState("");
  const [sectionId, setSectionId] = useState("");
  const setYearId = (v: string) => { setYearRaw(v); setClassRaw(""); setSectionId(""); };
  const setClassId = (v: string) => { setClassRaw(v); setSectionId(""); };
  const [confirm, setConfirm] = useState<Receipt | null>(null);
  // Why the receipt is being cancelled: the server requires it (3+ characters)
  // and writes it into the audit trail, so a revert can be explained later.
  const [reason, setReason] = useState("");
  const reasonOk = reason.trim().length >= 3;

  const listQ = useQuery({
    queryKey: ["receipts", start, end, status],
    queryFn: () => fetchAllPages((l, o) => api.paymentsList(l, o, { start, end, status: status || undefined })),
    enabled: !!start && !!end,
  });

  const revertM = useMutation({
    mutationFn: ({ id, why }: { id: string; why: string }) => api.revertPayment(id, why),
    onSuccess: (r) => {
      notify(`Receipt ${receiptNo(r)} reverted — ${inr(r.amount)} put back on '${r.invoice_title ?? "the invoice"}'`);
      void qc.invalidateQueries({ queryKey: ["receipts"] });
      void qc.invalidateQueries({ queryKey: ["student-invoices"] });
      void qc.invalidateQueries({ queryKey: ["rep-invoices"] });
      void qc.invalidateQueries({ queryKey: ["rep-fee-sum"] });
    },
    onError: (e: unknown) => notify(e instanceof Error ? e.message : "Could not revert the receipt"),
  });

  // Where each receipt's student sits: their section, its class and that class's session.
  const placeOf = (r: Receipt) => {
    const s = r.student_id ? base.studentById.get(r.student_id) : undefined;
    const sec = s?.section_id ? base.sections.find((x) => x.id === s.section_id) : undefined;
    const cls = sec ? base.classes.find((c) => c.id === sec.class_id) : undefined;
    return { sectionId: sec?.id ?? "", classId: cls?.id ?? "", yearId: cls?.academic_year_id ?? "" };
  };
  const passes = (r: Receipt, skipMethod = false) => {
    const term = q.trim().toLowerCase();
    if (term && ![receiptNo(r), r.student_name, r.invoice_title, r.reference].some((v) => (v ?? "").toLowerCase().includes(term))) return false;
    if (!skipMethod && method && r.method !== method) return false;
    if (yearId || classId || sectionId) {
      const p = placeOf(r);
      if (yearId && p.yearId !== yearId) return false;
      if (sectionId ? p.sectionId !== sectionId : classId && p.classId !== classId) return false;
    }
    return true;
  };
  const items = listQ.data?.items ?? [];
  const rows = items.filter((r) => passes(r));
  const methodOptions = distinctOptions(items.filter((r) => passes(r, true)), (r) => r.method, { keep: method, label: (v) => v.charAt(0).toUpperCase() + v.slice(1) });
  const yearOptions = base.years.map((y) => ({ value: y.id, label: y.is_current ? `${y.name} (current)` : y.name }));
  const classOptions = base.classes.filter((c) => c.academic_year_id === yearId).sort(compareClasses).map((c) => ({ value: c.id, label: c.name }));
  const sectionOptions = base.sections.filter((s) => s.class_id === classId).sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ value: s.id, label: s.name }));
  const activeFilters = [q, method, yearId, classId, sectionId, status].filter(Boolean).length + (start !== daysAgo(30) ? 1 : 0) + (end !== daysAgo(0) ? 1 : 0);
  const clearFilters = () => { setQ(""); setMethod(""); setYearId(""); setStatus(""); setStart(daysAgo(30)); setEnd(daysAgo(0)); };
  const filterKey = [q, method, yearId, classId, sectionId, status, start, end].join("|");
  const [offset, setOffset] = useClampedOffset(rows.length, PER, filterKey);
  const pageRows = rows.slice(offset, offset + PER);

  return (
    <>
      <PageHeader title="Payment Receipts" />

      <Card className="mb-6">
        <FilterBar active={activeFilters} onClear={clearFilters}>
          <FilterSearch value={q} onChange={setQ} placeholder="Receipt no, student, fee" />
          <FilterDate label="From" value={start} onChange={(v) => v && setStart(v)} max={end} />
          <FilterDate label="To" value={end} onChange={(v) => v && setEnd(v)} min={start} />
          <FilterSelect label="Status" value={status} onChange={setStatus} options={[{ value: "success", label: "Active" }, { value: "reverted", label: "Reverted" }]} allLabel="All receipts" />
          <FilterSelect label="Payment method" value={method} onChange={setMethod} options={methodOptions} allLabel="All methods" />
          <FilterSelect label="Session" value={yearId} onChange={setYearId} options={yearOptions} allLabel="All sessions" loading={base.loading} />
          <FilterSelect label="Class" value={classId} onChange={setClassId} options={classOptions} allLabel="All classes" dependsOn={{ label: "Session", value: yearId }} />
          <FilterSelect label="Section" value={sectionId} onChange={setSectionId} options={sectionOptions} allLabel="All sections" dependsOn={{ label: "Class", value: classId }} />
        </FilterBar>
      </Card>

      <Card className="p-0">
        <h2 className="border-b border-slate-100 px-5 py-4 font-semibold text-ink-900">Receipts <span className="font-normal text-slate-400">· {rows.length} of {items.length}</span></h2>
        {listQ.isLoading ? <Spinner /> : listQ.isError ? <ErrorState message="Could not load receipts." /> : rows.length === 0 ? (
          <EmptyState title={items.length ? "No receipts match" : "No receipts in this range"} hint={items.length ? "Try other filters, or clear them." : "Widen the dates or clear the status filter."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[840px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="px-5 py-3 font-semibold">Receipt No</th>
                  <th className="px-3 py-3 font-semibold">Date</th>
                  <th className="px-3 py-3 font-semibold">Student</th>
                  <th className="px-3 py-3 font-semibold">Fee</th>
                  <th className="px-3 py-3 text-right font-semibold">Amount</th>
                  <th className="px-3 py-3 font-semibold">Method</th>
                  <th className="px-3 py-3 font-semibold">Status</th>
                  <th className="px-5 py-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageRows.map((r) => {
                  const s = r.student_id ? base.studentById.get(r.student_id) : undefined;
                  const reverted = r.status === "reverted";
                  return (
                    <tr key={r.id} data-testid="receipt-row" data-receipt={receiptNo(r)} className="hover:bg-slate-50/50">
                      <td className="px-5 py-3 font-semibold text-ink-800">{receiptNo(r)}</td>
                      <td className="px-3 py-3 text-slate-600">{fmtDate(r.created_at)}</td>
                      <td className="px-3 py-3">
                        <p className="font-medium text-ink-800">{r.student_name ?? (s ? fullName(s) : "—")}</p>
                        <p className="text-xs text-slate-400">{s?.admission_no ?? ""}{s ? ` · ${base.sectionLabelOf(s)}` : ""}</p>
                      </td>
                      <td className="px-3 py-3 text-slate-600">{r.invoice_title ?? "—"}</td>
                      <td className="px-3 py-3 text-right font-semibold tabular-nums text-ink-800">{inr(r.amount)}</td>
                      <td className="px-3 py-3 text-slate-600">
                        <span className="capitalize">{r.method}</span>
                        {r.reference && <span className="block text-xs text-slate-400">{r.reference}</span>}
                      </td>
                      <td className="px-3 py-3">
                        <span className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ${reverted ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-emerald-50 text-emerald-700 ring-emerald-200"}`}>
                          {reverted ? `Reverted ${fmtDate(r.updated_at ?? r.created_at)}` : "Active"}
                        </span>
                      </td>
                      <td className="px-5 py-3 text-right">
                        {!reverted && (
                          <button onClick={() => { setReason(""); setConfirm(r); }} disabled={revertM.isPending} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50">
                            <RotateCcw className="h-3.5 w-3.5" /> Revert
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <Pager offset={offset} limit={PER} total={rows.length} onOffset={setOffset} />
          </div>
        )}
      </Card>

      {confirm && (
        <ConfirmModal
          title={`Revert receipt ${receiptNo(confirm)}?`}
          message={
            <div className="space-y-3">
              <p>{`${inr(confirm.amount)} received from ${confirm.student_name ?? "the payer"} for '${confirm.invoice_title ?? "fees"}' will be cancelled and put back onto the invoice as outstanding. The receipt is kept and listed in the Cancelled Receipts.`}</p>
              <label className="block">
                <span className="mb-1 block text-xs font-semibold text-slate-600">Reason (kept in the audit log)</span>
                <textarea
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  rows={2}
                  placeholder="e.g. Recorded against the wrong invoice"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-accent-400 focus:outline-none"
                />
              </label>
            </div>
          }
          confirmLabel="Revert receipt"
          tone="danger"
          busy={!reasonOk}
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            if (!reasonOk) return;
            const id = confirm.id;
            setConfirm(null);
            revertM.mutate({ id, why: reason.trim() });
          }}
        />
      )}
      <Toast message={toast} />
    </>
  );
}
