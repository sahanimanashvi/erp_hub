"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";
import { StoreOrderEditor } from "@principal/components/inventory/StoreOrderEditor";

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

export default function Page() {
  return (
    <RecordsModule filterKeys={["item"]}
      module="orders"
      title="All Store Orders"
      addLabel="Add Order"
      fields={FIELDS}
      columns={["student", "admission_no", "item", "quantity", "amount", "status"]}
      editor={({ record, close }) => <StoreOrderEditor record={record} close={close} />}
      extraKpis={(rows) => {
        const collected = rows.filter((r) => r.data.status === "Paid" || r.data.status === "Delivered").reduce((s, r) => s + (Number(r.data.amount) || 0), 0);
        const outstanding = rows.filter((r) => r.data.status === "Pending").reduce((s, r) => s + (Number(r.data.amount) || 0), 0);
        const delivered = rows.filter((r) => r.data.status === "Delivered").length;
        return [
          { label: "Collected", value: inr(collected) },
          { label: "Outstanding", value: inr(outstanding) },
          { label: "Delivered", value: delivered },
        ];
      }}
    />
  );
}
