"use client";

import { useMemo } from "react";
import { RecordsModule, type Field } from "@principal/components/RecordsModule";
import { TAX_ALL_PRODUCTS, TAX_APPLIES_TO, TAX_RULE_MODULE, TAX_TYPES } from "@principal/lib/rate-plans";
import { useCategoryMaster, useInventory } from "@principal/lib/inventory";

/**
 * Product Tax Rules (sheet round 11, BUG-144/145). Applies To names what in the
 * product catalogue a rule covers: All Products, one Specific Product, a Product
 * Category or a Product Subcategory, picked from Manage Product and the one
 * category master. Tax Type says whether the rate is inside the price
 * (Inclusive) or added on top of it (Exclusive). The API holds the same rules
 * (record_rules.check_tax_rule).
 */
export default function Page() {
  const invent = useInventory();
  const master = useCategoryMaster();
  const subcategories = useMemo(
    () => master.categories.filter((c) => c.enabled && !c.isMain).map((c) => c.name),
    [master.categories],
  );
  const targetsFor = (appliesTo: string): string[] =>
    appliesTo === "Specific Product" ? invent.productNames
    : appliesTo === "Product Category" ? master.mainNames
    : appliesTo === "Product Subcategory" ? subcategories
    : [];

  const FIELDS: Field[] = [
    { key: "name", label: "Tax Name", required: true, placeholder: "e.g. GST" },
    { key: "rate", label: "Rate %", type: "number", required: true, min: 0, max: 100 },
    { key: "taxType", label: "Tax Type", type: "select", options: TAX_TYPES, required: true, defaultValue: () => "Exclusive" },
    { key: "appliesTo", label: "Applies To", type: "select", options: TAX_APPLIES_TO, required: true, defaultValue: () => TAX_ALL_PRODUCTS, clears: ["target"] },
    {
      key: "target", label: "Applicable Product / Category", type: "select", required: true,
      showWhen: (v) => !!v.appliesTo && v.appliesTo !== TAX_ALL_PRODUCTS && TAX_APPLIES_TO.includes(v.appliesTo),
      optionsFrom: (v) => targetsFor(v.appliesTo ?? ""),
      labelFrom: (v) => v.appliesTo === "Specific Product" ? "Applicable Product" : v.appliesTo === "Product Subcategory" ? "Applicable Subcategory" : "Applicable Category",
    },
    { key: "status", label: "Status", type: "select", options: ["Active", "Inactive"], defaultValue: () => "Active" },
  ];

  return (
    <RecordsModule
      module={TAX_RULE_MODULE}
      title="Tax Rules"
      addLabel="Add Tax Rule"
      fields={FIELDS}
      columns={["name", "rate", "taxType", "appliesTo", "target", "status"]}
      cell={(r, key) => (key === "target" && !r.data.target ? "All products" : undefined)}
      validate={(v, _rows, changed) => {
        const name = (v.name ?? "").trim();
        if (changed("name") && (name.length < 2 || name.length > 40 || !/[A-Za-z]/.test(name))) return "Tax name is 2 to 40 characters and has letters, like GST.";
        if (changed("taxType") && v.taxType && !TAX_TYPES.includes(v.taxType)) return "Tax Type is Inclusive or Exclusive.";
        const applies = v.appliesTo ?? "";
        if (changed("appliesTo") && applies && !TAX_APPLIES_TO.includes(applies)) return "Pick what the rule applies to from the list.";
        if (applies && applies !== TAX_ALL_PRODUCTS && TAX_APPLIES_TO.includes(applies) && (changed("appliesTo") || changed("target"))) {
          const options = targetsFor(applies);
          const what = applies === "Specific Product" ? "product" : applies === "Product Subcategory" ? "subcategory" : "category";
          if (options.length === 0) return `There is no ${what} to pick yet. Add one first, or apply the rule to All Products.`;
          if (!options.includes(v.target ?? "")) return `Pick the ${what} this rule applies to from the list.`;
        }
        return "";
      }}
    />
  );
}
