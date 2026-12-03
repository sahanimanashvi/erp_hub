"use client";

import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { IndianRupee, PackageCheck } from "lucide-react";
import { api } from "@skolar/api";
import { RecordsModule, type Field, type RecordRow } from "@principal/components/RecordsModule";
import { Toast, useToast } from "@principal/components/actions";
import { StoreOrderEditor } from "@principal/components/inventory/StoreOrderEditor";
import { STORE_ORDER_MODULE, STORE_STOCK_IN_MODULE, STORE_STOCK_OUT_MODULE } from "@principal/lib/student-store";

const FIELDS: Field[] = [
  { key: "student", label: "Student (recipient)", required: true, placeholder: "Who the order is for" },
  { key: "admission_no", label: "Admission No." },
  { key: "phone", label: "Phone" },
  { key: "item", label: "Item", required: true, placeholder: "e.g. School Diary, Uniform" },
  { key: "quantity", label: "Quantity", type: "number", required: true, placeholder: "1", min: 1, integer: true },
  { key: "amount", label: "Amount (INR)", type: "number", required: true, min: 0 },
  { key: "status", label: "Status", type: "select", options: ["Pending", "Paid", "Delivered", "Cancelled"] },
];
const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

// "Open" = still needs action: not yet delivered and not cancelled.
const isOpen = (status: unknown) => status !== "Delivered" && status !== "Cancelled";

export default function Page() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [busy, setBusy] = useState("");

  // Fulfilling = delivered: the order leaves this queue, shows as Delivered in All Orders, and
  // erp-service takes its quantity out of the Student Store's stock - or says the shelf is short (BUG-152).
  async function set(r: RecordRow, status: string, done: string) {
    setBusy(r.id);
    try {
      await api.updateModuleRecord(STORE_ORDER_MODULE, r.id, { status });
      for (const m of [STORE_ORDER_MODULE, STORE_STOCK_IN_MODULE, STORE_STOCK_OUT_MODULE]) await qc.invalidateQueries({ queryKey: ["records", m] });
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
      <RecordsModule filterKeys={["item"]}
        module="orders"
        title="Order Fulfilment"
        subtitle="Open store orders: mark them paid, and fulfil them to hand the items over and take them out of the store's stock."
        addLabel="Add Order"
        fields={FIELDS}
        columns={["student", "admission_no", "item", "quantity", "amount", "status"]}
        filter={(r) => isOpen(r.data.status)}
        editor={({ record, close }) => <StoreOrderEditor record={record} close={close} />}
        rowActions={(r) => (
          <>
            {r.data.status === "Pending" && (
              <button onClick={() => set(r, "Paid", "Marked paid.")} disabled={busy === r.id} className={`${btn} border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100`}>
                <IndianRupee className="h-3.5 w-3.5" /> Mark paid
              </button>
            )}
            <button onClick={() => set(r, "Delivered", "Order fulfilled.")} disabled={busy === r.id} className={`${btn} border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100`}>
              <PackageCheck className="h-3.5 w-3.5" /> Fulfill
            </button>
          </>
        )}
        extraKpis={(rows) => {
          const awaitingPayment = rows.filter((r) => r.data.status === "Pending").length;
          const awaitingDelivery = rows.filter((r) => r.data.status === "Paid").length;
          const value = rows.reduce((s, r) => s + (Number(r.data.amount) || 0), 0);
          return [
            { label: "Awaiting payment", value: awaitingPayment },
            { label: "Awaiting delivery", value: awaitingDelivery },
            { label: "Open value", value: inr(value) },
          ];
        }}
      />
      <Toast message={toast} />
    </>
  );
}
