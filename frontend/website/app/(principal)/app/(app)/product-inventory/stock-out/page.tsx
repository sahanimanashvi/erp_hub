"use client";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { fmtCreated } from "@principal/lib/records";
import { nowIso, useInventory, type MovementData, wholeUnitsOnly } from "@principal/lib/inventory";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const STOCK_OUT_TYPES = ["Sale", "Damage", "Return", "Adjustment"];

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}

export default function ProductInventoryOutPage() {
  const [toast, notify] = useToast();
  // Issues are persisted (inv-stock-out module records) and are the other half
  // of what Product Stock counts. Issuing more than the shelf holds is refused
  // here — nothing else in the module stops stock going negative.
  const invent = useInventory();
  const store = invent.stockOut;
  const rows = useMemo(
    () => store.rows.map((r) => ({
      id: r.id,
      product: String(r.data.product ?? ""),
      category: String(r.data.category ?? ""),
      date: fmtCreated(r.created_at),
      qty: Number(r.data.qty) || 0,
      orderId: String(r.data.orderId ?? ""),
      mode: String(r.data.mode ?? "N/A"),
      description: String(r.data.description ?? ""),
    })),
    [store.rows],
  );

  const [product, setProduct] = useState("");
  const [quantity, setQuantity] = useState("");
  const [stockOutType, setStockOutType] = useState("");
  const [orderId, setOrderId] = useState("");
  const [description, setDescription] = useState("");

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.product, r.category, r.date, r.mode, r.description].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  async function submit() {
    if (!product) return notify("Please select a product");
    if (!quantity.trim()) return notify("Quantity is required");
    const qty = Number(quantity);
    if (!Number.isFinite(qty)) return notify("Quantity must be a number");
    if (qty <= 0) return notify("Quantity must be greater than zero");
    if (!Number.isInteger(qty) && wholeUnitsOnly(invent.unitOf(product))) return notify(`Quantity must be a whole number for ${product}`);
    if (!stockOutType) return notify("Please select a stock out type");
    if (!description.trim()) return notify("Description is required");
    const available = invent.stockOf(product);
    if (qty > available) return notify(`Insufficient stock — ${product} has only ${available} in stock`);
    const data: MovementData = {
      product, category: invent.categoryOf(product), qty,
      mode: stockOutType.toUpperCase(), orderId: orderId.trim(), description: description.trim(), date: nowIso(),
    };
    try {
      await store.create(data);
      notify(`Stock issued ✓ — ${product} now ${available - qty}`);
      setProduct(""); setQuantity(""); setStockOutType(""); setOrderId(""); setDescription("");
      setPage(1);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Stock Out"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Issue Product Stock</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          <div>
            <Lbl req>Product</Lbl>
            <Sel value={product} onChange={setProduct} options={invent.productNames} placeholder={invent.productNames.length ? "Select…" : "Add a product first"} />
            {product && <p className="mt-1.5 text-xs text-slate-500">In stock: <b className="text-slate-700" data-testid="current-stock">{invent.stockOf(product)}</b></p>}
          </div>
          <div><Lbl req>Quantity</Lbl><input value={quantity} onChange={(e) => setQuantity(e.target.value)} type="number" min={1} placeholder="Enter Issue Quantity" className={inp} /></div>
          <div><Lbl req>Stock Out Type</Lbl><Sel value={stockOutType} onChange={setStockOutType} options={STOCK_OUT_TYPES} placeholder="Select…" /></div>
          <div><Lbl>Order Id</Lbl><input value={orderId} onChange={(e) => setOrderId(e.target.value)} placeholder="Enter Order Id" className={inp} /></div>
          <div className="lg:col-span-2"><Lbl req>Description</Lbl><textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Enter Description" className={inp} /></div>
        </div>

        <div className="mt-5 flex items-center justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} disabled={store.saving} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50">Submit</button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Product Stock Out Transaction</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[1000px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Product Name</th><th className="px-4 py-3">Category Name</th><th className="px-4 py-3">Date</th><th className="px-4 py-3 text-right">Qty</th><th className="px-4 py-3">Order Id</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Mode</th><th className="px-4 py-3">Description</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn't load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} data-out-product={r.product} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.product}</td>
                  <td className="px-4 py-3 text-ink-700">{r.category}</td>
                  <td className="px-4 py-3 text-ink-700">{r.date}</td>
                  <td className="px-4 py-3 text-right text-ink-700">{r.qty}</td>
                  <td className="px-4 py-3 text-ink-700">{r.orderId || "—"}</td>
                  <td className="px-4 py-3"><span className="inline-flex rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700">OUT</span></td>
                  <td className="px-4 py-3 text-ink-700">{r.mode}</td>
                  <td className="px-4 py-3 text-ink-700">{r.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <span>Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage === 1} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Previous</button>
            {Array.from({ length: pageCount }, (_, i) => i + 1).slice(Math.max(0, safePage - 3), safePage + 2).map((n) => (
              <button key={n} onClick={() => setPage(n)} className={n === safePage ? "rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white" : "rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50"}>{n}</button>
            ))}
            <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage === pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Next</button>
          </div>
        </div>
      </section>

      <Toast message={toast} />
    </div>
  );
}
