"use client";

import { useMemo } from "react";
import { RecordsModule, type Field } from "@principal/components/RecordsModule";
import { useInventoryUnits } from "@principal/lib/inventory";
import { STORE_PRODUCT_MODULE, useStudentStore } from "@principal/lib/student-store";
import { nameProblem } from "@principal/lib/transport-rules";

const PRICE_MAX = 10000000;

/**
 * Student Store Product Setup (sheet round 11, BUG-152): what the store sells
 * students, with its selling price and opening stock. Kept apart from School
 * Inventory's products; the API holds names one per store (record_rules).
 */
export default function Page() {
  const units = useInventoryUnits();
  const store = useStudentStore();
  const FIELDS: Field[] = useMemo(() => [
    { key: "name", label: "Product Name", required: true, placeholder: "e.g. School Diary 2026" },
    { key: "code", label: "Product Code" },
    { key: "category", label: "Category", placeholder: "e.g. Uniform, Books, Stationery" },
    { key: "unit", label: "Unit", type: "select", options: units.names },
    { key: "price", label: "Selling Price (INR)", type: "number", required: true, min: 0, max: PRICE_MAX },
    { key: "cost", label: "Purchase Price (INR)", type: "number", min: 0, max: PRICE_MAX },
    { key: "opening", label: "Opening Stock", type: "number", min: 0, max: 100000, integer: true },
    { key: "reorder", label: "Reorder Level", type: "number", min: 0, max: 100000, integer: true },
    { key: "status", label: "Status", type: "select", options: ["Active", "Inactive"], defaultValue: () => "Active" },
  ], [units.names]);

  return (
    <RecordsModule
      module={STORE_PRODUCT_MODULE}
      title="Store Products"
      subtitle="What the Student Store sells to students. School Inventory products are set up under Product."
      addLabel="Add Store Product"
      fields={FIELDS}
      uniqueBy="name"
      dateFilter={false}
      columns={["name", "code", "category", "price", "stock", "status"]}
      columnLabels={{ stock: "In Stock" }}
      cell={(r, k) => (k === "stock" ? store.stockOf(String(r.data.name ?? "").trim()) : undefined)}
      validate={(v, _rows, changed) => (changed("name") && nameProblem(v.name ?? "", "Product name")) || ""}
    />
  );
}
