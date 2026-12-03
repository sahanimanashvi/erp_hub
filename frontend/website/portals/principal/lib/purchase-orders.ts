/**
 * Purchase Orders (Inventory & Store), sheet round 11 BUG-146 to BUG-150.
 *
 * An order holds several item lines (`items`), each priced from the product's
 * saved purchase price (still editable to the supplier's quote) and taxed by a
 * Product Tax Rule, exclusive or inclusive. The order's own life (`status`) is
 * kept apart from whether it is paid (`payment_status`). Goods received
 * against a line go into School Inventory as Product Inventory In rows, which
 * erp-service writes in the same transaction as the order (records.py).
 *
 * Orders saved before this held one `item` / `quantity` / `unit_cost` and a
 * status of Ordered / Received / Paid / Cancelled. They are not rewritten: they
 * are read as one line and in today's statuses (`poStatusOf`, `poPaymentOf`),
 * the same mapping as the API's record_rules.PO_LEGACY_STATUSES.
 */
export const PO_MODULE = "purchase-orders";

export const PO_STATUSES = ["Draft", "Pending Approval", "Approved", "Partially Received", "Completed", "Cancelled"] as const;
export type PoStatus = (typeof PO_STATUSES)[number];
export const PO_PAYMENT_STATUSES = ["Unpaid", "Partially Paid", "Paid"] as const;
export type PoPayment = (typeof PO_PAYMENT_STATUSES)[number];
/** What an order saved before BUG-147 says, read in today's words. */
export const PO_LEGACY_STATUSES: Record<string, PoStatus> = { Ordered: "Approved", Received: "Completed", Paid: "Completed" };
/** Goods are received only against an order the school has placed. */
export const PO_RECEIVING: PoStatus[] = ["Approved", "Partially Received"];

// What the API holds an order to (erp-service record_rules.check_purchase_order).
export const PO_QTY_MAX = 100000;
export const PO_COST_MAX = 10000000;
export const PO_AHEAD_DAYS = 730;
export const PO_LINES_MAX = 50;

export function poStatusOf(data: Record<string, unknown>): PoStatus | string {
  const s = String(data.status ?? "").trim();
  if (!s) return "Draft";
  return PO_LEGACY_STATUSES[s] ?? s;
}

export function poPaymentOf(data: Record<string, unknown>): PoPayment | string {
  const p = String(data.payment_status ?? "").trim();
  if (p) return p;
  return String(data.status ?? "").trim() === "Paid" ? "Paid" : "Unpaid";
}

/** The number an order is known by, the API's record_rules.po_ref. */
export const poRef = (id: string) => "PO-" + id.replace(/-/g, "").slice(0, 8).toUpperCase();

export type PoLine = {
  id: string;
  product: string;
  category?: string;
  quantity: number;
  unit_cost: number;
  /** The rule's picker label, "GST (18%)", or "" for no tax. */
  tax_rule: string;
  tax_rate: number;
  tax_inclusive: boolean;
  subtotal: number;
  tax_amount: number;
  total: number;
  /** How many have come in so far. */
  received: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

/** A line's money: exclusive tax goes on top of qty x cost; inclusive tax is inside it. */
export function lineAmounts(quantity: number, unitCost: number, rate: number, inclusive: boolean) {
  const base = (Number(quantity) || 0) * (Number(unitCost) || 0);
  const r = Number(rate) || 0;
  if (inclusive) {
    const subtotal = round2(base / (1 + r / 100));
    return { subtotal, tax_amount: round2(base - subtotal), total: round2(base) };
  }
  const subtotal = round2(base);
  const tax_amount = round2(base * r / 100);
  return { subtotal, tax_amount, total: round2(subtotal + tax_amount) };
}

export function orderTotals(lines: Pick<PoLine, "quantity" | "subtotal" | "tax_amount" | "total">[]) {
  return {
    quantity: lines.reduce((s, l) => s + (Number(l.quantity) || 0), 0),
    subtotal: round2(lines.reduce((s, l) => s + (Number(l.subtotal) || 0), 0)),
    tax_amount: round2(lines.reduce((s, l) => s + (Number(l.tax_amount) || 0), 0)),
    total: round2(lines.reduce((s, l) => s + (Number(l.total) || 0), 0)),
  };
}

export const newLineId = () => Math.random().toString(36).slice(2, 10);

/** An order's lines: its `items`, or the one line an older order was saved as. */
export function poLinesOf(data: Record<string, unknown>): PoLine[] {
  const items = data.items;
  if (Array.isArray(items)) {
    return items.filter((l) => l && typeof l === "object").map((raw, i) => {
      const l = raw as Record<string, unknown>;
      const quantity = Number(l.quantity) || 0;
      const unit_cost = Number(l.unit_cost) || 0;
      const tax_rate = Number(l.tax_rate) || 0;
      const tax_inclusive = l.tax_inclusive === true;
      const money = lineAmounts(quantity, unit_cost, tax_rate, tax_inclusive);
      return {
        id: String(l.id ?? `#${i}`), product: String(l.product ?? ""), category: l.category ? String(l.category) : undefined,
        quantity, unit_cost, tax_rule: String(l.tax_rule ?? ""), tax_rate, tax_inclusive,
        subtotal: l.subtotal != null ? Number(l.subtotal) || 0 : money.subtotal,
        tax_amount: l.tax_amount != null ? Number(l.tax_amount) || 0 : money.tax_amount,
        total: l.total != null ? Number(l.total) || 0 : money.total,
        received: Number(l.received) || 0,
      };
    });
  }
  const product = String(data.item ?? "").trim();
  if (!product) return [];
  const quantity = Number(data.quantity) || 0;
  const unit_cost = Number(data.unit_cost) || 0;
  const tax_rate = Number(data.tax_rate) || 0;
  const money = lineAmounts(quantity, unit_cost, tax_rate, false);
  // An older order marked Received or Paid had its goods in.
  const done = ["Received", "Paid"].includes(String(data.status ?? ""));
  return [{
    id: "#0", product, category: data.category ? String(data.category) : undefined, quantity, unit_cost,
    tax_rule: String(data.tax_rule ?? ""), tax_rate, tax_inclusive: false,
    subtotal: data.subtotal != null ? Number(data.subtotal) || 0 : money.subtotal,
    tax_amount: data.tax_amount != null ? Number(data.tax_amount) || 0 : money.tax_amount,
    total: data.total != null ? Number(data.total) || 0 : money.total,
    received: done ? quantity : 0,
  }];
}

/** "A4 Paper", or "A4 Paper + 2 more". */
export function poItemsLabel(data: Record<string, unknown>): string {
  const lines = poLinesOf(data);
  const first = lines[0];
  if (!first) return "—";
  return lines.length === 1 ? first.product : `${first.product} + ${lines.length - 1} more`;
}

/** The status receipts leave an order in: every line in, or some. */
export function statusAfterReceipt(lines: Pick<PoLine, "quantity" | "received">[]): PoStatus {
  const all = lines.every((l) => l.received >= l.quantity);
  return all ? "Completed" : lines.some((l) => l.received > 0) ? "Partially Received" : "Approved";
}

// ---- Tax rules --------------------------------------------------------------
// Product Tax Rules have been saved in more than one shape: the first with
// Applies To "All Plans / Tuition / Transport / Other", the reworked one with
// "All Products / Specific Product / Product Category / Product Subcategory" and
// a Tax Type of Inclusive or Exclusive. Both are read here.

export type TaxChoice = {
  id: string;
  /** "GST (18%)": what an order line stores and the picker shows. */
  label: string;
  rate: number;
  inclusive: boolean;
  scope: "all" | "product" | "category" | "subcategory" | "other";
  /** The product, category or subcategory names the rule names, lower case. */
  targets: string[];
};

const squash = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();

function names(v: unknown): string[] {
  if (Array.isArray(v)) return v.flatMap(names);
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    return names(o.name ?? o.label ?? o.value ?? "");
  }
  return String(v ?? "").split(",").map(squash).filter(Boolean);
}

function scopeOf(appliesTo: unknown): TaxChoice["scope"] {
  const a = squash(appliesTo);
  if (!a || a === "all products" || a === "all") return a ? "all" : "other";
  if (/sub[\s-]?categor/.test(a)) return "subcategory";
  if (/categor/.test(a)) return "category";
  if (/product/.test(a)) return "product";
  return "other";
}

/** The active rules a purchase order line can be taxed by. */
export function taxChoices(rows: { id: string; data: Record<string, unknown> }[]): TaxChoice[] {
  const out: TaxChoice[] = [];
  for (const r of rows) {
    const d = r.data ?? {};
    const name = String(d.name ?? "").trim();
    if (!name || squash(d.status) === "inactive" || d.enabled === false) continue;
    const rate = Number(d.rate ?? d.percentage ?? d.taxRate) || 0;
    const type = squash(d.taxType ?? d.tax_type ?? d.type ?? d.calculation ?? "");
    const inclusive = d.inclusive === true || type.startsWith("incl");
    const scope = scopeOf(d.appliesTo ?? d.applies_to);
    const targets = [
      d.product, d.products, d.productName, d.category, d.categories, d.productCategory,
      d.subcategory, d.subCategory, d.subcategories, d.productSubcategory, d.appliesToValue, d.target, d.targets,
    ].flatMap(names);
    out.push({ id: r.id, label: `${name} (${rate}%)`, rate, inclusive, scope, targets });
  }
  return out;
}

/**
 * The rule that applies to a product: one naming the product, else its
 * subcategory, else its category, else one for all products. Undefined when
 * none does (the line is then untaxed until a rule is picked).
 */
export function taxFor(
  product: { name: string; category?: string; parentCategory?: string; subcategory?: string } | undefined,
  choices: TaxChoice[],
): TaxChoice | undefined {
  if (!product) return undefined;
  const name = squash(product.name);
  const cat = squash(product.category);
  const parent = squash(product.parentCategory);
  const sub = squash(product.subcategory);
  const rank = (c: TaxChoice): number => {
    if (c.scope === "product") return c.targets.includes(name) ? 4 : -1;
    if (c.scope === "subcategory") return (sub && c.targets.includes(sub)) || (parent && cat && c.targets.includes(cat)) ? 3 : -1;
    if (c.scope === "category") return (cat && c.targets.includes(cat)) || (parent && c.targets.includes(parent)) ? 2 : -1;
    if (c.scope === "all") return 1;
    return -1;
  };
  let best: TaxChoice | undefined;
  let bestRank = 0;
  for (const c of choices) {
    const r = rank(c);
    if (r > bestRank) { best = c; bestRank = r; }
  }
  return best;
}

/** The purchase price a product is bought at: its `rate` (labelled Purchase Price). */
export function purchasePriceOf(data: Record<string, unknown> | undefined): number {
  if (!data) return 0;
  return Number(data.rate ?? data.purchasePrice ?? data.purchase_price ?? data.costPrice ?? data.cost_price) || 0;
}

export const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
