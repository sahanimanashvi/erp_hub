"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useStudentStore } from "@principal/lib/student-store";

const inr = (n: number) => "₹" + Math.round(n).toLocaleString("en-IN");

/**
 * Store Stock (sheet round 11, BUG-152): each Student Store product's opening,
 * in, out and what is on the shelf, with the ones at or below their reorder
 * level marked. Counted from the store's own book, apart from School Inventory.
 */
export default function Page() {
  const store = useStudentStore();
  const [query, setQuery] = useState("");
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return store.products
      .filter((p) => !q || [p.name, p.code, p.category].some((x) => x.toLowerCase().includes(q)))
      .map((p) => {
        const available = store.stockOf(p.name);
        const state = available <= 0 ? "Out of stock" : available <= p.reorder ? "Low" : "In stock";
        return { ...p, inn: store.inOf(p.name), out: store.outOf(p.name), available, state };
      });
  }, [store, query]);
  const low = rows.filter((r) => r.state !== "In stock").length;
  const value = rows.reduce((s, r) => s + Math.max(0, r.available) * (r.cost || 0), 0);

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Store Stock"}</PageTitle>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"><p className="text-xs text-slate-500">Store products</p><p className="text-2xl font-bold text-ink-900">{store.products.length}</p></div>
        <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"><p className="text-xs text-slate-500">Low or out of stock</p><p className="text-2xl font-bold text-accent-500" data-testid="store-low">{low}</p></div>
        <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"><p className="text-xs text-slate-500">Stock value (at purchase price)</p><p className="text-2xl font-bold text-ink-900">{inr(value)}</p></div>
      </div>
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">Student Store stock</h2>
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" aria-label="Search" className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" />
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Product</th><th className="px-4 py-3">Category</th><th className="px-4 py-3 text-right">Opening</th><th className="px-4 py-3 text-right">In</th><th className="px-4 py-3 text-right">Out</th><th className="px-4 py-3 text-right">Available</th><th className="px-4 py-3 text-right">Reorder at</th><th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                  {store.isLoading ? "Loading…" : store.isError ? "Couldn't load." : <>No store products yet. <Link href="/orders/products" className="font-semibold text-brand-600">Add one under Store Products</Link>.</>}
                </td></tr>
              ) : rows.map((r) => (
                <tr key={r.id} data-store-stock={r.name} className="border-b border-slate-50 last:border-0">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 text-ink-700">{r.category || "—"}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.opening}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.inn}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.out}</td>
                  <td className="px-4 py-3 text-right font-semibold tabular-nums" data-testid="store-available">{r.available}</td>
                  <td className="px-4 py-3 text-right tabular-nums">{r.reorder || "—"}</td>
                  <td className="px-4 py-3">
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.state === "In stock" ? "bg-emerald-50 text-emerald-700" : r.state === "Low" ? "bg-orange-50 text-orange-700" : "bg-rose-50 text-rose-600"}`}>{r.state}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
