"use client";

import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { useInventory } from "@principal/lib/inventory";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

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
function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}

export default function ProductStockPage() {
  // Every product's real balance: its opening quantity plus every receipt on
  // Product Inventory In, less every issue on Product Inventory Out. The page
  // used to print five invented products with invented in/out figures, and
  // demanded two category pickers before it would show anything at all.
  const invent = useInventory();
  const [category, setCategory] = useState("");

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const stock = useMemo(
    () => invent.products.map((p) => ({
      id: p.id, name: p.name, category: p.category,
      opening: p.opening, stockIn: invent.inOf(p.name), stockOut: invent.outOf(p.name),
      available: invent.stockOf(p.name),
    })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [invent.products, invent.stockIn.rows, invent.stockOut.rows],
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return stock.filter((r) =>
      (!category || r.category === category)
      && (!q || [r.name, r.category].some((x) => x.toLowerCase().includes(q))));
  }, [stock, query, category]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Stock Levels"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Product Stock</h2>
        <div className="grid items-end gap-4 sm:grid-cols-2">
          <div><Lbl>Product Category</Lbl><Sel value={category} onChange={(v) => { setCategory(v); setPage(1); }} options={invent.categories.names} placeholder="All categories" /></div>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Product Stock{category && <span className="font-normal text-slate-400"> · {category}</span>}</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">#</th><th className="px-4 py-3">Product Name</th><th className="px-4 py-3">Category</th><th className="px-4 py-3 text-right">Opening</th><th className="px-4 py-3 text-right">Stock In</th><th className="px-4 py-3 text-right">Stock Out</th><th className="px-4 py-3 text-right">Available</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">{invent.isLoading ? "Loading…" : "No data available in table"}</td></tr>
              ) : pageRows.map((r, i) => (
                <tr key={r.id} data-stock-product={r.name} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 text-slate-500">{start + i + 1}</td>
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 text-ink-700">{r.category}</td>
                  <td className="px-4 py-3 text-right text-ink-700">{r.opening}</td>
                  <td className="px-4 py-3 text-right text-ink-700" data-in={r.stockIn}>{r.stockIn}</td>
                  <td className="px-4 py-3 text-right text-ink-700" data-out={r.stockOut}>{r.stockOut}</td>
                  <td className="px-4 py-3 text-right" data-available={r.available}>
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.available > 0 ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{r.available}</span>
                  </td>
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
    </div>
  );
}
