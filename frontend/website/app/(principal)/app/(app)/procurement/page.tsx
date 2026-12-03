"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, PackageCheck, Send } from "lucide-react";
import { api } from "@skolar/api";
import Link from "@principal/link";
import { RecordsModule, type Field, type RecordRow } from "@principal/components/RecordsModule";
import { Toast, useToast } from "@principal/components/actions";
import { PurchaseOrderEditor, ReceiveGoodsDialog } from "@principal/components/inventory/PurchaseOrderEditor";
import { useSuppliers } from "@principal/lib/inventory";
import {
  PO_MODULE, PO_PAYMENT_STATUSES, PO_RECEIVING, PO_STATUSES, poItemsLabel, poPaymentOf, poRef, poStatusOf,
} from "@principal/lib/purchase-orders";

const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

// The list's columns and filters. The form is PurchaseOrderEditor: an order
// holds several items (sheet round 11, BUG-146), which a flat form cannot.
const FIELDS: Field[] = [
  { key: "vendor", label: "Vendor / Supplier" },
  { key: "item", label: "Items" },
  { key: "quantity", label: "Total Qty" },
  { key: "total", label: "Grand Total" },
  { key: "expected_date", label: "Expected Delivery", type: "date" },
  { key: "status", label: "Status", type: "select", options: [...PO_STATUSES] },
  { key: "payment_status", label: "Payment", type: "select", options: [...PO_PAYMENT_STATUSES] },
];

const STATUS_TONE: Record<string, string> = {
  Draft: "bg-slate-100 text-slate-600",
  "Pending Approval": "bg-amber-50 text-amber-700",
  Approved: "bg-brand-50 text-brand-700",
  "Partially Received": "bg-orange-50 text-orange-700",
  Completed: "bg-emerald-50 text-emerald-700",
  Cancelled: "bg-rose-50 text-rose-600",
};
const pill = (text: string, tone = "bg-slate-100 text-slate-600") =>
  <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone}`}>{text}</span>;

export default function Page() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [receiving, setReceiving] = useState<RecordRow | null>(null);
  const [busy, setBusy] = useState("");
  const suppliers = useSuppliers();
  const noSuppliers = !suppliers.isLoading && !suppliers.isError && suppliers.names.length === 0;

  /** Draft -> Pending Approval -> Approved, one click each. */
  async function move(r: RecordRow, status: string, done: string) {
    setBusy(r.id);
    try {
      await api.updateModuleRecord(PO_MODULE, r.id, { status });
      await qc.invalidateQueries({ queryKey: ["records", PO_MODULE] });
      notify(done);
    } catch (e) {
      notify((e as { error?: { message?: string } })?.error?.message || "Could not update the order.");
    } finally {
      setBusy("");
    }
  }

  const btn = "mr-1 inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition disabled:opacity-60";

  return (
    <>
      {noSuppliers && (
        <div className="mb-4 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-sm text-ink-700">
          No suppliers yet, so the vendor is typed in by hand.{" "}
          <Link href="/setup/inventory?tab=suppliers" className="font-semibold text-brand-600 hover:text-brand-700">Add suppliers in Setup → Inventory</Link>{" "}
          to pick vendors from a list.
        </div>
      )}
      <RecordsModule filterKeys={["vendor"]}
        module={PO_MODULE}
        title="Purchase Orders"
        subtitle="Order from suppliers for School Inventory. Goods received go into Stock In."
        addLabel="New Purchase Order"
        fields={FIELDS}
        columns={["po_no", "vendor", "item", "quantity", "total", "expected_date", "status", "payment_status"]}
        columnLabels={{ po_no: "PO No." }}
        editor={({ record, close }) => <PurchaseOrderEditor record={record} close={close} />}
        // Older orders are read in today's statuses (Ordered -> Approved, Received -> Completed,
        // Paid -> Completed and paid), for the filters as for the cells (BUG-147).
        facetValue={(r, k) => (k === "status" ? poStatusOf(r.data) : k === "payment_status" ? poPaymentOf(r.data) : k === "po_no" ? poRef(r.id) : undefined)}
        cell={(r, k) => {
          if (k === "po_no") return <span className="font-mono text-xs">{poRef(r.id)}</span>;
          if (k === "item") return poItemsLabel(r.data);
          if (k === "total") return inr(Number(r.data.total) || 0);
          if (k === "status") { const s = poStatusOf(r.data); return pill(s, STATUS_TONE[s]); }
          if (k === "payment_status") { const p = poPaymentOf(r.data); return pill(p, p === "Paid" ? "bg-emerald-50 text-emerald-700" : p === "Partially Paid" ? "bg-amber-50 text-amber-700" : undefined); }
          return undefined;
        }}
        rowActions={(r) => {
          const s = poStatusOf(r.data);
          if (s === "Draft") return <button onClick={() => move(r, "Pending Approval", "Sent for approval.")} disabled={busy === r.id} className={`${btn} border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100`}><Send className="h-3.5 w-3.5" /> Send for approval</button>;
          if (s === "Pending Approval") return <button onClick={() => move(r, "Approved", "Purchase order approved.")} disabled={busy === r.id} className={`${btn} border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100`}><CheckCircle2 className="h-3.5 w-3.5" /> Approve</button>;
          if ((PO_RECEIVING as string[]).includes(s)) return <button onClick={() => setReceiving(r)} className={`${btn} border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100`}><PackageCheck className="h-3.5 w-3.5" /> Receive</button>;
          return null;
        }}
        extraKpis={(rows) => {
          const live = rows.filter((r) => poStatusOf(r.data) !== "Cancelled");
          const spend = live.reduce((s, r) => s + (Number(r.data.total) || 0), 0);
          const tax = live.reduce((s, r) => s + (Number(r.data.tax_amount) || 0), 0);
          const pending = rows.filter((r) => poStatusOf(r.data) === "Pending Approval").length;
          const awaiting = rows.filter((r) => (PO_RECEIVING as string[]).includes(poStatusOf(r.data))).length;
          return [
            { label: "Total Spend (incl. tax)", value: inr(spend) },
            { label: "Tax Charged", value: inr(tax) },
            { label: "Pending Approval", value: pending },
            { label: "Awaiting Delivery", value: awaiting },
          ];
        }}
      />
      {receiving && <ReceiveGoodsDialog record={receiving} close={() => setReceiving(null)} done={notify} />}
      <Toast message={toast} />
    </>
  );
}
