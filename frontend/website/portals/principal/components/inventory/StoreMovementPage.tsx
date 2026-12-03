"use client";

import { useMemo, useState } from "react";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { fmtCreated } from "@principal/lib/records";
import { nowIso } from "@principal/lib/inventory";
import { useStudentStore, type StoreMovementData } from "@principal/lib/student-store";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const QTY_MAX = 100000;

const TYPES = {
  in: ["Purchase", "Return", "Opening Stock", "Adjustment"],
  out: ["Damaged", "Lost", "Returned to Supplier", "Adjustment"],
};

/**
 * Store Inventory In / Out (sheet round 11, BUG-152): the Student Store's own
 * stock book, apart from School Inventory. Out lists every issue, the ones
 * a delivered store order made (mode ORDER) as well as those typed here.
 */
export function StoreMovementPage({ direction }: { direction: "in" | "out" }) {
  const [toast, notify] = useToast();
  const store = useStudentStore();
  const book = direction === "in" ? store.stockIn : store.stockOut;
  const title = direction === "in" ? "Store Inventory In" : "Store Inventory Out";

  const [product, setProduct] = useState("");
  const [quantity, setQuantity] = useState("");
  const [type, setType] = useState("");
  const [reference, setReference] = useState("");
  const [description, setDescription] = useState("");
  const [query, setQuery] = useState("");

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return book.rows
      .map((r) => ({ id: r.id, ...r.data, when: fmtCreated(r.created_at) }))
      .filter((r) => !q || [r.product, r.category, r.mode, r.description, r.orderId].some((x) => String(x ?? "").toLowerCase().includes(q)));
  }, [book.rows, query]);

  async function submit() {
    if (!product) return notify("Please select a product");
    const qty = Number(quantity);
    if (!quantity.trim() || !Number.isInteger(qty) || qty < 1) return notify("Quantity must be a whole number of 1 or more");
    if (qty > QTY_MAX) return notify(`Quantity can be at most ${QTY_MAX.toLocaleString("en-IN")}`);
    if (direction === "out" && qty > store.stockOf(product)) return notify(`Insufficient stock — ${product} has only ${store.stockOf(product)} in stock`);
    if (!type) return notify(`Please select a stock ${direction} type`);
    if (!description.trim()) return notify("Description is required");
    const data: StoreMovementData = {
      product, category: store.productOf(product)?.category ?? "", qty, mode: type.toUpperCase(),
      orderId: reference.trim(), description: description.trim(), date: nowIso(),
    };
    try {
      await book.create(data);
      notify(`Saved. ${product} now ${store.stockOf(product) + (direction === "in" ? qty : -qty)} in the store.`);
      setProduct(""); setQuantity(""); setType(""); setReference(""); setDescription("");
    } catch (e) {
      notify((e as { error?: { message?: string } })?.error?.message || (e instanceof Error ? e.message : "Couldn't save"));
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{title}</PageTitle>
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-1 text-base font-bold text-ink-900">{direction === "in" ? "Add stock to the Student Store" : "Take stock out of the Student Store"}</h2>
        <p className="mb-4 border-b border-slate-100 pb-3 text-sm text-slate-500">
          {direction === "in"
            ? "Stock the store sells to students. School Inventory is kept separately."
            : "Damaged, lost or returned stock. Orders delivered to students are taken out by Order Fulfilment."}
        </p>
        <div className="grid gap-4 lg:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Product<span className="text-rose-500">*</span></label>
            <select value={product} onChange={(e) => setProduct(e.target.value)} aria-label="Product" className={inp}>
              <option value="">{store.productNames.length ? "Select…" : "Add a store product first"}</option>
              {store.productNames.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
            {product && <p className="mt-1.5 text-xs text-slate-500">In stock: <b className="text-slate-700" data-testid="store-current-stock">{store.stockOf(product)}</b></p>}
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Quantity<span className="text-rose-500">*</span></label>
            <input value={quantity} onChange={(e) => setQuantity(e.target.value)} type="number" min={1} step={1} aria-label="Quantity" className={inp} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">{direction === "in" ? "Stock In Type" : "Stock Out Type"}<span className="text-rose-500">*</span></label>
            <select value={type} onChange={(e) => setType(e.target.value)} aria-label="Type" className={inp}>
              <option value="">Select…</option>
              {TYPES[direction].map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Reference</label>
            <input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Bill or order number" aria-label="Reference" className={inp} />
          </div>
          <div className="lg:col-span-2">
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Description<span className="text-rose-500">*</span></label>
            <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} aria-label="Description" className={inp} />
          </div>
        </div>
        <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} disabled={book.saving} className="inline-flex h-11 items-center rounded-xl bg-brand-600 px-8 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-50">Submit</button>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">{direction === "in" ? "Store stock in" : "Store stock out"} <span className="text-sm font-normal text-slate-400">· {rows.length}</span></h2>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search" className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Product</th><th className="px-4 py-3">Category</th><th className="px-4 py-3">Date</th><th className="px-4 py-3 text-right">Qty</th><th className="px-4 py-3">Mode</th><th className="px-4 py-3">Reference</th><th className="px-4 py-3">Description</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">{book.isLoading ? "Loading…" : book.isError ? "Couldn't load." : "Nothing recorded yet"}</td></tr>
              ) : rows.map((r) => (
                <tr key={r.id} data-store-move={r.product} className="border-b border-slate-50 last:border-0">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.product}{r.retired ? <span className="ml-1 text-xs text-slate-400">(deleted product)</span> : null}</td>
                  <td className="px-4 py-3 text-ink-700">{r.category || "—"}</td>
                  <td className="px-4 py-3 text-ink-700">{r.when}</td>
                  <td className="px-4 py-3 text-right text-ink-700">{r.qty}</td>
                  <td className="px-4 py-3 text-ink-700">{r.mode}</td>
                  <td className="px-4 py-3 text-ink-700">{r.storeOrderId ? "Store order" : r.orderId || "—"}</td>
                  <td className="px-4 py-3 text-ink-700">{r.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <Toast message={toast} />
    </div>
  );
}
