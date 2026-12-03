"use client";

import { useMemo } from "react";
import Link from "@principal/link";
import { RecordsModule, type Field } from "@principal/components/RecordsModule";
import { useCategoryMaster, useInventory, useInventoryUnits } from "@principal/lib/inventory";

/**
 * The Inventory register (sheet round 11, BUG-153 to BUG-155).
 *
 * - Item is picked from the products in Product Management (Manage Product), so
 *   an entry here and a product there are the same thing (BUG-153). Until the
 *   school has products it is typed in, as before.
 * - Category is picked from the one category master, Inventory Setup →
 *   Categories, in place of seven names written into this file (BUG-154).
 *   Picking a product fills its category and unit when they are left blank.
 * - Unit is picked from the school's units (Setup → Inventory → Units, the
 *   standard list until it has its own), so words cannot be typed into it;
 *   Quantity is the number, and takes numbers only (BUG-155).
 *
 * Entries saved earlier keep the item, category and unit they were saved with:
 * the pickers show a stored value the list no longer offers.
 */
export default function Page() {
  const invent = useInventory();
  const master = useCategoryMaster();
  const units = useInventoryUnits();

  const FIELDS = useMemo<Field[]>(() => [
    invent.productNames.length > 0
      ? { key: "item", label: "Item", required: true, type: "select" as const, options: invent.productNames }
      : { key: "item", label: "Item", required: true, placeholder: "Add products in Manage Product to pick from a list" },
    {
      "key": "category",
      "label": "Category",
      "type": "select",
      "options": master.names,
    },
    {
      "key": "quantity",
      "label": "Quantity",
      "type": "number",
      "min": 0,
      "required": true
    },
    {
      "key": "unit",
      "label": "Unit",
      "type": "select",
      "options": units.names,
    },
    {
      "key": "location",
      "label": "Location"
    }
  ], [invent.productNames, master.names, units.names]);

  // A product picked as the item brings its own category and unit when the form leaves them blank.
  const derive = (data: Record<string, unknown>) => {
    const product = invent.products.find((p) => p.name === String(data.item ?? ""));
    if (!product) return {};
    return {
      ...(data.category ? {} : product.category ? { category: product.category } : {}),
      ...(data.unit ? {} : product.data.unit ? { unit: product.data.unit } : {}),
    };
  };

  const noCategories = !master.isLoading && !master.isError && master.names.length === 0;
  return (
    <>
      {noCategories && (
        <div className="mb-4 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-sm text-ink-700">
          No categories yet.{" "}
          <Link href="/setup/inventory" className="font-semibold text-brand-600 hover:text-brand-700">Add them in Inventory Setup</Link>{" "}
          to file entries under them.
        </div>
      )}
      <RecordsModule
        filterKeys={["location", "unit"]}
        module="inventory"
        title="Stock Overview"
        addLabel="Add Item"
        fields={FIELDS}
        columns={["item", "category", "quantity", "location"]}
        derive={derive}
      />
    </>
  );
}
