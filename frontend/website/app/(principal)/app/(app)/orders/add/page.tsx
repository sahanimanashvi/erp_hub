"use client";

import { RecordsModule, type Field } from "@principal/components/RecordsModule";
import { StoreOrderEditor } from "@principal/components/inventory/StoreOrderEditor";

// The list's columns and filters; the form is StoreOrderEditor, which finds the
// student by admission number (BUG-151) and sells a Student Store product (BUG-152).
const FIELDS: Field[] = [
  { key: "student", label: "Student (recipient)", required: true, placeholder: "Who the order is for" },
  { key: "admission_no", label: "Admission No." },
  { key: "phone", label: "Phone", digits: 10, placeholder: "10-digit mobile" },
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
      title="New Store Order"
      subtitle="Sell from the Student Store: find the student by admission number and pick the item."
      addLabel="Add Order"
      fields={FIELDS}
      columns={["student", "admission_no", "phone", "item", "quantity", "amount", "status"]}
      editor={({ record, close }) => <StoreOrderEditor record={record} close={close} />}
      defaultOpen
      extraKpis={(rows) => {
        const today = rows.length; // most-recent-first list; simple running total for the clerk
        const collected = rows.filter((r) => r.data.status === "Paid" || r.data.status === "Delivered").reduce((s, r) => s + (Number(r.data.amount) || 0), 0);
        return [{ label: "Collected", value: inr(collected) }, { label: "Orders on file", value: today }];
      }}
    />
  );
}
