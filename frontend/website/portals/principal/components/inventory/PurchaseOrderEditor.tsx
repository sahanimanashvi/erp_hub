"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Plus, Trash2, X } from "lucide-react";
import { api } from "@skolar/api";
import type { RecordRow } from "@principal/components/RecordsModule";
import { useModuleRecords } from "@principal/lib/records";
import { INV_PRODUCT_MODULE, useProductCategories, useSuppliers, type ProductData } from "@principal/lib/inventory";
import { TAX_RULE_MODULE } from "@principal/lib/rate-plans";
import { nameProblem } from "@principal/lib/transport-rules";
import {
  PO_AHEAD_DAYS, PO_COST_MAX, PO_LINES_MAX, PO_MODULE, PO_PAYMENT_STATUSES, PO_QTY_MAX, PO_STATUSES,
  isoDay, lineAmounts, newLineId, orderTotals, poLinesOf, poPaymentOf, poRef, poStatusOf, purchasePriceOf,
  taxChoices, taxFor, type PoLine,
} from "@principal/lib/purchase-orders";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100";
const money = (n: number) => "₹" + (Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A line as the form holds it: what was typed, as text. */
type Draft = { id: string; product: string; quantity: string; unit_cost: string; tax_rule: string; received: number };

function errText(e: unknown): string {
  const m = (e as { error?: { message?: string } } | null)?.error?.message;
  return m || (e instanceof Error ? e.message : "") || "Could not save. Please try again.";
}

/**
 * New / Edit Purchase Order: several items (BUG-146), each priced from the
 * product's saved purchase price (BUG-149) and taxed by a Product Tax Rule,
 * with Subtotal, Tax Amount and Grand Total worked out as it is typed
 * (BUG-150); an expected delivery from today (BUG-148); the order's status
 * and its payment kept apart (BUG-147).
 */
export function PurchaseOrderEditor({ record, close }: { record: RecordRow | null; close: () => void }) {
  const qc = useQueryClient();
  const editing = record !== null;
  const initial = record?.data ?? {};

  const suppliers = useSuppliers();
  const categories = useProductCategories();
  const productsQ = useModuleRecords<ProductData>(INV_PRODUCT_MODULE);
  const taxQ = useModuleRecords<Record<string, unknown>>(TAX_RULE_MODULE);
  const products = useMemo(
    () => productsQ.rows.filter((r) => r.data.enabled !== false && String(r.data.name ?? "").trim()).map((r) => r.data),
    [productsQ.rows],
  );
  const productNamed = (name: string) => products.find((p) => String(p.name).trim() === name.trim());
  const choices = useMemo(() => taxChoices(taxQ.rows), [taxQ.rows]);
  const choiceByLabel = useMemo(() => new Map(choices.map((c) => [c.label, c])), [choices]);

  const [vendor, setVendor] = useState(String(initial.vendor ?? ""));
  const [category, setCategory] = useState(String(initial.category ?? ""));
  const [expected, setExpected] = useState(String(initial.expected_date ?? ""));
  const [status, setStatus] = useState<string>(editing ? poStatusOf(initial) : "Draft");
  const [payment, setPayment] = useState<string>(editing ? poPaymentOf(initial) : "Unpaid");
  const [notes, setNotes] = useState(String(initial.notes ?? ""));
  const [lines, setLines] = useState<Draft[]>(() => {
    const saved = poLinesOf(initial);
    if (saved.length) {
      return saved.map((l) => ({
        id: l.id, product: l.product, quantity: String(l.quantity || ""), unit_cost: String(l.unit_cost ?? ""),
        tax_rule: l.tax_rule, received: l.received,
      }));
    }
    return [{ id: newLineId(), product: "", quantity: "", unit_cost: "", tax_rule: "", received: 0 }];
  });
  const [problem, setProblem] = useState("");

  const today = isoDay(new Date());
  const latest = isoDay(new Date(Date.now() + PO_AHEAD_DAYS * 86400000));
  const vendorOptions = useMemo(
    () => Array.from(new Set([...suppliers.names, ...(initial.vendor ? [String(initial.vendor)] : [])])),
    [suppliers.names, initial.vendor],
  );
  const productOptions = (current: string) =>
    Array.from(new Set([...products.map((p) => String(p.name).trim()), ...(current ? [current] : [])]));

  /** A line's money, from the rule picked for it (or the rate it was saved with). */
  const priced = (d: Draft): PoLine => {
    const rule = choiceByLabel.get(d.tax_rule);
    const saved = poLinesOf(initial).find((l) => l.id === d.id && l.tax_rule === d.tax_rule);
    const rate = rule?.rate ?? saved?.tax_rate ?? (Number(/\(([\d.]+)\s*%\)\s*$/.exec(d.tax_rule)?.[1]) || 0);
    const inclusive = rule?.inclusive ?? saved?.tax_inclusive ?? false;
    const qty = Number(d.quantity) || 0;
    const cost = Number(d.unit_cost) || 0;
    const p = productNamed(d.product);
    return {
      id: d.id, product: d.product.trim().replace(/\s+/g, " "), category: p?.category ? String(p.category) : undefined,
      quantity: qty, unit_cost: cost, tax_rule: d.tax_rule, tax_rate: rate, tax_inclusive: inclusive,
      ...lineAmounts(qty, cost, rate, inclusive), received: d.received,
    };
  };
  const pricedLines = lines.map(priced);
  const totals = orderTotals(pricedLines);

  const setLine = (id: string, patch: Partial<Draft>) => setLines((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  /** Picking a product fills in its saved purchase price and the tax rule that applies to it; both stay editable. */
  const pickProduct = (id: string, name: string) => {
    const p = productNamed(name);
    const patch: Partial<Draft> = { product: name };
    if (p) {
      const price = purchasePriceOf(p as unknown as Record<string, unknown>);
      if (price > 0) patch.unit_cost = String(price);
      const rule = taxFor({
        name, category: String(p.category ?? ""), parentCategory: String(p.parentCategory ?? ""),
        subcategory: String((p as unknown as Record<string, unknown>).subcategory ?? ""),
      }, choices);
      if (rule) patch.tax_rule = rule.label;
    }
    setLine(id, patch);
  };
  const addLine = () => setLines((ls) => [...ls, { id: newLineId(), product: "", quantity: "", unit_cost: "", tax_rule: "", received: 0 }]);
  const removeLine = (id: string) => setLines((ls) => (ls.length > 1 ? ls.filter((l) => l.id !== id) : ls));

  function check(): string {
    const v = nameProblem(vendor, "Vendor");
    if (v) return v;
    if (!lines.length) return "Add at least one item.";
    if (lines.length > PO_LINES_MAX) return `A purchase order can have at most ${PO_LINES_MAX} items.`;
    const seen = new Set<string>();
    for (const [i, l] of lines.entries()) {
      const n = i + 1;
      const why = nameProblem(l.product, `Item ${n}`);
      if (why) return why;
      const key = l.product.trim().toLowerCase();
      if (seen.has(key)) return `${l.product.trim()} is on the order twice. Change its quantity instead.`;
      seen.add(key);
      const q = Number(l.quantity);
      if (!l.quantity.trim() || !Number.isInteger(q) || q < 1) return `Item ${n}: quantity must be a whole number of 1 or more.`;
      if (q > PO_QTY_MAX) return `Item ${n}: quantity can be at most ${PO_QTY_MAX.toLocaleString("en-IN")}.`;
      if (q < l.received) return `Item ${n}: ${l.received} have already been received, so the quantity cannot be less.`;
      const c = Number(l.unit_cost);
      if (!l.unit_cost.trim() || !Number.isFinite(c) || c < 0) return `Item ${n}: unit cost must be a number of 0 or more.`;
      if (c > PO_COST_MAX) return `Item ${n}: unit cost can be at most ${PO_COST_MAX.toLocaleString("en-IN")}.`;
    }
    const dateChanged = !editing || expected !== String(initial.expected_date ?? "");
    if (expected && dateChanged) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(expected)) return "Expected delivery is not a date.";
      if (expected < today) return "The expected delivery date cannot be in the past.";
      if (expected > latest) return "The expected delivery date is more than two years away.";
    }
    const anyIn = lines.some((l) => l.received > 0);
    if (anyIn && (status === "Draft" || status === "Pending Approval")) return "An order with goods received cannot go back to Draft or Pending Approval.";
    if (status === "Partially Received" && !anyIn) return "Nothing has been received yet. Use Receive on the list to record goods in.";
    return "";
  }

  const save = useMutation({
    mutationFn: () => {
      const items = pricedLines.map((l) => ({ ...l, category: l.category ?? null }));
      const data: Record<string, unknown> = {
        vendor: vendor.trim().replace(/\s+/g, " "),
        category: category || null,
        expected_date: expected || null,
        status, payment_status: payment,
        notes: notes.trim() || null,
        items,
        // The first item and the order's totals, for the list, its filters and Inventory Reports.
        item: items[0]?.product ?? "", item_count: items.length,
        ...totals,
        // An older one-item order's own price fields now live on its line.
        ...(editing && !Array.isArray(initial.items) ? { unit_cost: null, tax_rule: null, tax_rate: null } : {}),
      };
      if (!editing) for (const k of Object.keys(data)) if (data[k] === null) delete data[k];
      return editing ? api.updateModuleRecord(PO_MODULE, record!.id, data) : api.createModuleRecord(PO_MODULE, data);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["records", PO_MODULE] }); close(); },
    onError: (e) => setProblem(errText(e)),
  });

  function submit() {
    const why = check();
    setProblem(why);
    if (!why) save.mutate();
  }

  const statusOptions = Array.from(new Set([...PO_STATUSES, status]));
  const noProducts = !productsQ.isLoading && products.length === 0;

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50" onClick={save.isPending ? undefined : close}>
      <div className="h-full w-full overflow-y-auto bg-white shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={editing ? "Edit Purchase Order" : "New Purchase Order"}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">
            {editing ? `Edit Purchase Order ${poRef(record!.id)}` : "New Purchase Order"}
          </h3>
          <button onClick={close} disabled={save.isPending} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"><X className="h-4 w-4" /></button>
        </div>

        <div className="grid gap-4 px-5 py-5 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Vendor / Supplier<span className="text-rose-500"> *</span></label>
            {suppliers.names.length > 0 ? (
              <select value={vendor} onChange={(e) => setVendor(e.target.value)} className={inputCls} aria-label="Vendor / Supplier">
                <option value="">Select…</option>
                {vendorOptions.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : (
              <input value={vendor} onChange={(e) => setVendor(e.target.value)} placeholder="Supplier name" aria-label="Vendor / Supplier" className={inputCls} />
            )}
          </div>
          {categories.names.length > 0 && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Product Category</label>
              <select value={category} onChange={(e) => setCategory(e.target.value)} className={inputCls} aria-label="Product Category">
                <option value="">Select…</option>
                {Array.from(new Set([...categories.names, ...(category ? [category] : [])])).map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Expected Delivery</label>
            {/* Today or later only (BUG-148); an order already saved with an older date keeps it until changed. */}
            <input type="date" value={expected} min={today} max={latest} onChange={(e) => setExpected(e.target.value)} aria-label="Expected Delivery" className={inputCls} />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Status</label>
            <select value={status} onChange={(e) => setStatus(e.target.value)} className={inputCls} aria-label="Status">
              {statusOptions.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Payment Status</label>
            <select value={payment} onChange={(e) => setPayment(e.target.value)} className={inputCls} aria-label="Payment Status">
              {Array.from(new Set([...PO_PAYMENT_STATUSES, payment])).map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </div>
        </div>

        <div className="px-5">
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-sm font-bold text-ink-900">Items</h4>
            {noProducts && <p className="text-xs text-slate-500">No products yet, so items are typed in. Add products under Product to pick them and their purchase price.</p>}
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full min-w-[980px] text-sm" data-testid="po-lines">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">Item *</th>
                  <th className="px-3 py-2">Quantity *</th>
                  <th className="px-3 py-2">Unit Cost (INR) *</th>
                  <th className="px-3 py-2">Tax Rule</th>
                  <th className="px-3 py-2 text-right">Subtotal</th>
                  <th className="px-3 py-2 text-right">Tax</th>
                  <th className="px-3 py-2 text-right">Total</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {lines.map((l, i) => {
                  const p = pricedLines[i] ?? priced(l);
                  const locked = l.received > 0;
                  const rule = choiceByLabel.get(l.tax_rule);
                  return (
                    <tr key={l.id} data-po-line={i + 1}>
                      <td className="px-3 py-2 text-slate-400">{i + 1}</td>
                      <td className="px-3 py-2">
                        {products.length > 0 ? (
                          <select value={l.product} disabled={locked} onChange={(e) => pickProduct(l.id, e.target.value)} aria-label={`Item ${i + 1}`} className={inputCls}>
                            <option value="">Select…</option>
                            {productOptions(l.product).map((o) => <option key={o} value={o}>{o}</option>)}
                          </select>
                        ) : (
                          <input value={l.product} disabled={locked} onChange={(e) => setLine(l.id, { product: e.target.value })} placeholder="e.g. A4 paper, 500 sheets" aria-label={`Item ${i + 1}`} className={inputCls} />
                        )}
                        {locked && <p className="mt-1 text-[11px] text-slate-500">{l.received} received</p>}
                      </td>
                      <td className="px-3 py-2 w-28">
                        <input type="number" min={Math.max(1, l.received)} max={PO_QTY_MAX} step={1} value={l.quantity} onChange={(e) => setLine(l.id, { quantity: e.target.value })} aria-label={`Item ${i + 1} quantity`} className={inputCls} />
                      </td>
                      <td className="px-3 py-2 w-36">
                        <input type="number" min={0} max={PO_COST_MAX} step="0.01" value={l.unit_cost} onChange={(e) => setLine(l.id, { unit_cost: e.target.value })} aria-label={`Item ${i + 1} unit cost`} className={inputCls} />
                      </td>
                      <td className="px-3 py-2 w-48">
                        <select value={l.tax_rule} onChange={(e) => setLine(l.id, { tax_rule: e.target.value })} aria-label={`Item ${i + 1} tax rule`} className={inputCls}>
                          <option value="">No tax</option>
                          {l.tax_rule && !choiceByLabel.has(l.tax_rule) && <option value={l.tax_rule}>{l.tax_rule}</option>}
                          {choices.map((c) => <option key={c.id} value={c.label}>{c.label}{c.inclusive ? " incl." : ""}</option>)}
                        </select>
                        {(rule?.inclusive ?? p.tax_inclusive) && l.tax_rule && <p className="mt-1 text-[11px] text-slate-500">Tax included in the cost</p>}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-ink-700">{money(p.subtotal)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-ink-700">{money(p.tax_amount)}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums text-ink-900">{money(p.total)}</td>
                      <td className="px-3 py-2 text-right">
                        <button type="button" onClick={() => removeLine(l.id)} disabled={lines.length === 1 || locked} aria-label={`Remove item ${i + 1}`} className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-500 disabled:opacity-30"><Trash2 className="h-4 w-4" /></button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button type="button" onClick={addLine} disabled={lines.length >= PO_LINES_MAX} className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-xl border border-brand-200 bg-brand-50 px-3 text-sm font-semibold text-brand-700 hover:bg-brand-100 disabled:opacity-50">
            <Plus className="h-4 w-4" /> Add Item
          </button>

          <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div className="w-full sm:max-w-md">
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Notes</label>
              <textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} aria-label="Notes" className={inputCls} />
            </div>
            <dl className="w-full rounded-xl border border-slate-100 bg-slate-50/60 p-4 text-sm sm:w-72" data-testid="po-totals">
              <div className="flex justify-between py-1"><dt className="text-slate-500">Subtotal</dt><dd className="tabular-nums text-ink-800" data-testid="po-subtotal">{money(totals.subtotal)}</dd></div>
              <div className="flex justify-between py-1"><dt className="text-slate-500">Tax Amount</dt><dd className="tabular-nums text-ink-800" data-testid="po-tax">{money(totals.tax_amount)}</dd></div>
              <div className="mt-1 flex justify-between border-t border-slate-200 pt-2"><dt className="font-semibold text-ink-900">Grand Total</dt><dd className="font-bold tabular-nums text-ink-900" data-testid="po-grand-total">{money(totals.total)}</dd></div>
            </dl>
          </div>
        </div>

        {problem && <p className="mx-5 mt-4 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600" role="alert">{problem}</p>}
        <div className="mt-4 flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button onClick={close} disabled={save.isPending} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button onClick={submit} disabled={save.isPending} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-60">{save.isPending ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : "Save"}</button>
        </div>
      </div>
    </div>
  );
}

/**
 * Receive goods against an approved order: how many of each line came in.
 * The order moves to Partially Received or Completed, and erp-service adds
 * what came in to School Inventory as Product Inventory In (records.py).
 */
export function ReceiveGoodsDialog({ record, close, done }: { record: RecordRow; close: () => void; done: (msg: string) => void }) {
  const qc = useQueryClient();
  const productsQ = useModuleRecords<ProductData>(INV_PRODUCT_MODULE);
  const known = useMemo(() => new Set(productsQ.rows.map((r) => String(r.data.name ?? "").trim())), [productsQ.rows]);
  const lines = useMemo(() => poLinesOf(record.data), [record.data]);
  const [now, setNow] = useState<Record<string, string>>(
    () => Object.fromEntries(lines.map((l) => [l.id, String(Math.max(0, l.quantity - l.received))])),
  );
  const [problem, setProblem] = useState("");

  const save = useMutation({
    mutationFn: (items: PoLine[]) => {
      const status = items.every((l) => l.received >= l.quantity) ? "Completed" : "Partially Received";
      return api.updateModuleRecord(PO_MODULE, record.id, {
        items, status, item: items[0]?.product ?? "", item_count: items.length, ...orderTotals(items),
        ...(!Array.isArray(record.data.items) ? { unit_cost: null, tax_rule: null, tax_rate: null } : {}),
      });
    },
    onSuccess: (_r, items) => {
      qc.invalidateQueries({ queryKey: ["records", PO_MODULE] });
      qc.invalidateQueries({ queryKey: ["records", "inv-stock-in"] });
      const stocked = items.filter((l, i) => l.received > (lines[i]?.received ?? 0) && known.has(l.product)).length;
      done(stocked ? `Goods received. ${stocked} item${stocked === 1 ? "" : "s"} added to Stock In.` : "Goods received.");
      close();
    },
    onError: (e) => setProblem(errText(e)),
  });

  function submit() {
    const items: PoLine[] = [];
    let any = false;
    for (const [i, l] of lines.entries()) {
      const raw = (now[l.id] ?? "").trim();
      const n = raw === "" ? 0 : Number(raw);
      const left = l.quantity - l.received;
      if (!Number.isInteger(n) || n < 0) return setProblem(`Item ${i + 1}: enter a whole number of 0 or more.`);
      if (n > left) return setProblem(`Item ${i + 1}: only ${left} still to come.`);
      if (n > 0) any = true;
      items.push({ ...l, received: l.received + n });
    }
    if (!any) return setProblem("Enter how many came in for at least one item.");
    setProblem("");
    save.mutate(items);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={save.isPending ? undefined : close}>
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Receive goods">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">Receive goods: {poRef(record.id)}</h3>
          <button onClick={close} disabled={save.isPending} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"><X className="h-4 w-4" /></button>
        </div>
        <div className="px-5 py-4">
          <p className="mb-3 text-sm text-slate-500">What came in from {String(record.data.vendor ?? "the supplier")}. It is added to School Inventory (Stock In) against this order.</p>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="py-2">Item</th><th className="py-2 text-right">Ordered</th><th className="py-2 text-right">Received</th><th className="py-2 pl-3">Received now</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {lines.map((l, i) => (
                <tr key={l.id}>
                  <td className="py-2 text-ink-800">
                    {l.product}
                    {!known.has(l.product) && <p className="text-[11px] text-amber-700">Not one of the school&apos;s products, so it is not added to stock.</p>}
                  </td>
                  <td className="py-2 text-right tabular-nums">{l.quantity}</td>
                  <td className="py-2 text-right tabular-nums">{l.received}</td>
                  <td className="py-2 pl-3 w-32">
                    <input type="number" min={0} max={l.quantity - l.received} step={1} value={now[l.id] ?? ""} disabled={l.received >= l.quantity}
                      onChange={(e) => setNow((m) => ({ ...m, [l.id]: e.target.value }))} aria-label={`Item ${i + 1} received now`} className={inputCls} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {problem && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600" role="alert">{problem}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button onClick={close} disabled={save.isPending} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button onClick={submit} disabled={save.isPending} className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">{save.isPending ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : "Receive"}</button>
        </div>
      </div>
    </div>
  );
}
