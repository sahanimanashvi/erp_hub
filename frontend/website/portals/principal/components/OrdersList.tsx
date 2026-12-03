"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { PageTitle } from "@principal/components/shell/PageTitle";

type OrderRow = {
  id: string;
  studentName: string;
  phone: string;
  city: string;
  amount: number;
  paid: number;
  due: number;
  createDate: string;
  status: string;
  deliveryDate: string;
  deliveryStatus: string;
};

const COLUMNS = [
  "Order Id",
  "Student Name",
  "Phone",
  "City",
  "Amount",
  "Paid",
  "Due",
  "Create Date",
  "Status",
  "Delivery Date",
  "Delivery Status",
];

export function OrdersList({ heading, listTitle }: { heading: string; listTitle: string }) {
  const base = useMemo(() => new Date(), []);
  const [offset, setOffset] = useState(0);

  function labelFor(off: number): string {
    const d = new Date(base.getFullYear(), base.getMonth() + off, 1);
    return d.toLocaleString("en-US", { month: "short" }) + "-" + d.getFullYear();
  }
  const currentLabel = labelFor(offset);
  const prevLabel = labelFor(offset - 1);
  const nextLabel = labelFor(offset + 1);

  // No orders backend — list starts empty and stays local.
  const rows = useMemo<OrderRow[]>(() => [], []);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter(
      (r) => !q || [r.id, r.studentName, r.phone, r.city, r.status, r.deliveryStatus].some((x) => x.toLowerCase().includes(q)),
    );
  }, [rows, query]);

  const totals = filtered.reduce(
    (a, r) => ({ amount: a.amount + r.amount, paid: a.paid + r.paid, due: a.due + r.due }),
    { amount: 0, paid: 0, due: 0 },
  );

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  const money = (n: number) => "₹ " + n.toLocaleString("en-IN");

  return (
    <div className="w-full space-y-6">
      <PageTitle>{heading}</PageTitle>
      <div className="flex flex-wrap items-center justify-end gap-3">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setOffset((o) => o - 1)}
            className="inline-flex h-11 items-center gap-1 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"
          >
            <ChevronLeft className="h-4 w-4" /> {prevLabel}
          </button>
          <button
            onClick={() => setOffset((o) => o + 1)}
            className="inline-flex h-11 items-center gap-1 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"
          >
            {nextLabel} <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
          {currentLabel} || {listTitle}
        </h2>

        <div className="mb-5 flex flex-wrap items-center gap-x-10 gap-y-2">
          <span className="text-lg font-bold text-brand-700">Total Amount: {money(totals.amount)}</span>
          <span className="text-lg font-bold text-emerald-600">Total Paid: {money(totals.paid)}</span>
          <span className="text-lg font-bold text-rose-600">Due Amount: {money(totals.due)}</span>
        </div>

        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">
            Show
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setPage(1);
              }}
              className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
            >
              {[10, 25, 50].map((n) => (
                <option key={n} value={n}>{n}</option>
              ))}
            </select>
            entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">
            Search:
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm"
            />
          </label>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[1100px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                {COLUMNS.map((c) => (
                  <th key={c} className="whitespace-nowrap px-4 py-3">{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td colSpan={COLUMNS.length} className="px-4 py-10 text-center text-slate-400">
                    No data available in table
                  </td>
                </tr>
              ) : (
                pageRows.map((r) => (
                  <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                    <td className="whitespace-nowrap px-4 py-3 font-medium text-ink-800">{r.id}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-700">{r.studentName}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-700">{r.phone}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-700">{r.city}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-700">{money(r.amount)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-emerald-600">{money(r.paid)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-rose-600">{money(r.due)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-700">{r.createDate}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-700">{r.status}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-700">{r.deliveryDate}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-slate-700">{r.deliveryStatus}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <span>
            Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={safePage === 1}
              className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              onClick={() => setPage((p) => Math.min(pageCount, p + 1))}
              disabled={safePage === pageCount}
              className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
