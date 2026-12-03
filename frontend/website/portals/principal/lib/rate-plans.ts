"use client";

/**
 * Tax rules — the store behind Tax Rules, read by Purchase Orders, which
 * prices an order with a rule.
 */
export const TAX_RULE_MODULE = "tax-rules";

/**
 * `appliesTo` is one of TAX_APPLIES_TO (older rules may still read "All Plans",
 * "Tuition", ...); `target` names the product, category or subcategory it
 * applies to, blank for All Products; `taxType` is Inclusive or Exclusive
 * (sheet round 11, BUG-144/145).
 */
export type TaxRuleData = { name: string; rate: number; appliesTo?: string; target?: string; taxType?: string; status?: string };

export const TAX_ALL_PRODUCTS = "All Products";
export const TAX_APPLIES_TO = [TAX_ALL_PRODUCTS, "Specific Product", "Product Category", "Product Subcategory"];
export const TAX_TYPES = ["Exclusive", "Inclusive"];

/**
 * Whether a tax rule covers a product. A rule saved before Applies To named
 * products ("All Plans", "Tuition", ...) or with none covers every product,
 * as it did before. `product`: its name, its category as stored, and the main
 * category that category files under.
 */
export function taxRuleApplies(rule: Pick<TaxRuleData, "appliesTo" | "target">, product: { name: string; category?: string; parentCategory?: string }): boolean {
  const same = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
  switch (rule.appliesTo) {
    case "Specific Product": return same(rule.target, product.name);
    case "Product Category": return same(rule.target, product.parentCategory) || same(rule.target, product.category);
    case "Product Subcategory": return same(rule.target, product.category);
    default: return true;
  }
}

/** The percentage behind a "GST (18%)" picker label, 0 when nothing is chosen. */
export function taxRate(label: string, byLabel: Map<string, number>): number {
  if (!label) return 0;
  const exact = byLabel.get(label);
  if (exact !== undefined) return exact;
  // A rule renamed or re-rated after the order was placed: fall back to the
  // percentage the label itself carries rather than silently charging nothing.
  const m = /\(([\d.]+)\s*%\)\s*$/.exec(label);
  return m ? Number(m[1]) || 0 : 0;
}
