"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2, Search, X } from "lucide-react";
import { api, type StudentRecord } from "@skolar/api";
import type { RecordRow } from "@principal/components/RecordsModule";
import { nameProblem } from "@principal/lib/transport-rules";
import {
  STORE_ORDER_MODULE, STORE_ORDER_STATUSES, STORE_STOCK_IN_MODULE, STORE_STOCK_OUT_MODULE, mobileOf, useStudentStore,
} from "@principal/lib/student-store";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100";
const PRICE_MAX = 10000000;

function errText(e: unknown): string {
  const m = (e as { error?: { message?: string } } | null)?.error?.message;
  return m || (e instanceof Error ? e.message : "") || "Could not save. Please try again.";
}

/** The student an order is for, as the order keeps them. */
type Buyer = { student_id: string; student: string; admission_no: string; phone: string; class_name: string };

const fullName = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

/** The phone on a student's record: the first guardian's, else the student's own (as their profile reads it). */
async function phoneOf(s: StudentRecord): Promise<string> {
  try {
    const guardians = await api.studentGuardians(s.id);
    for (const g of guardians) { const m = mobileOf(g.phone); if (m) return m; }
  } catch { /* no guardians readable: fall back to the student's own */ }
  const p = (s.profile ?? {}) as Record<string, unknown>;
  return mobileOf(String(p.contact ?? "")) || mobileOf(String(p.phone ?? "")) || mobileOf(String(p.mobile ?? ""));
}

/**
 * New / Edit Store Order. The student is found by admission number and the
 * registered student's name, admission number and phone are filled in from
 * their record (BUG-151); the item is a Student Store product, priced at its
 * selling price, with what is on the shelf shown (BUG-152). An order saved as
 * Delivered takes its stock out of the store (erp-service does it, and refuses
 * more than is on the shelf).
 */
export function StoreOrderEditor({ record, close }: { record: RecordRow | null; close: () => void }) {
  const qc = useQueryClient();
  const editing = record !== null;
  const initial = record?.data ?? {};
  const store = useStudentStore();

  const [buyer, setBuyer] = useState<Buyer | null>(() =>
    editing && initial.student
      ? {
          student_id: String(initial.student_id ?? ""), student: String(initial.student ?? ""),
          admission_no: String(initial.admission_no ?? ""), phone: String(initial.phone ?? ""), class_name: String(initial.class_name ?? ""),
        }
      : null,
  );
  const [adm, setAdm] = useState("");
  const [matches, setMatches] = useState<StudentRecord[]>([]);
  const [lookup, setLookup] = useState("");
  const [finding, setFinding] = useState(false);

  const [product, setProduct] = useState(String(initial.product ?? initial.item ?? ""));
  const [quantity, setQuantity] = useState(initial.quantity != null ? String(initial.quantity) : "1");
  const [price, setPrice] = useState(() => {
    if (initial.unit_price != null) return String(initial.unit_price);
    const q = Number(initial.quantity) || 0;
    return q && initial.amount != null ? String(Math.round((Number(initial.amount) / q) * 100) / 100) : "";
  });
  const [status, setStatus] = useState(String(initial.status ?? "Pending"));
  const [problem, setProblem] = useState("");

  const productOptions = useMemo(
    () => Array.from(new Set([...store.productNames, ...(product ? [product] : [])])),
    [store.productNames, product],
  );
  const known = store.productOf(product);
  // What a delivery of this order may take: on the shelf, plus what this order already took.
  const tookAlready = editing && initial.status === "Delivered" && initial.product === product ? Number(initial.quantity) || 0 : 0;
  const onShelf = known ? store.stockOf(product) + tookAlready : 0;
  const qty = Number(quantity) || 0;
  const amount = Math.round(qty * (Number(price) || 0) * 100) / 100;

  async function pick(s: StudentRecord) {
    setMatches([]); setLookup("");
    setBuyer({
      student_id: s.id, student: fullName(s), admission_no: s.admission_no, phone: await phoneOf(s),
      class_name: String(s.class_label ?? ""),
    });
  }

  /** Find the registered student with this admission number. */
  async function find() {
    const term = adm.trim();
    setMatches([]); setLookup("");
    if (!term) { setLookup("Enter an admission number."); return; }
    setFinding(true);
    try {
      const page = await api.searchStudents(term, 20);
      const items = page.items ?? [];
      const exact = items.filter((s) => s.admission_no?.trim().toLowerCase() === term.toLowerCase());
      if (exact.length === 1 && exact[0]) await pick(exact[0]);
      else if (exact.length > 1) setMatches(exact);
      else if (items.length) { setMatches(items); setLookup(`No student has admission number ${term} exactly. Pick one of these, or check the number.`); }
      else setLookup(`No registered student has admission number ${term}.`);
    } catch (e) {
      setLookup(errText(e));
    } finally {
      setFinding(false);
    }
  }

  function pickProduct(name: string) {
    setProduct(name);
    const p = store.productOf(name);
    if (p) setPrice(String(p.price));
  }

  function check(): string {
    if (!buyer) return "Find the student by admission number first.";
    const why = nameProblem(product, "Item");
    if (why) return why;
    if (!editing && !known) return "Pick a product from the Student Store.";
    if (!quantity.trim() || !Number.isInteger(qty) || qty < 1) return "Quantity must be a whole number of 1 or more.";
    const p = Number(price);
    if (!price.trim() || !Number.isFinite(p) || p < 0) return "Unit price must be a number of 0 or more.";
    if (p > PRICE_MAX) return `Unit price can be at most ${PRICE_MAX.toLocaleString("en-IN")}.`;
    if (status === "Delivered" && known && qty > onShelf) return `Insufficient stock: ${product} has only ${onShelf} in the store.`;
    return "";
  }

  const save = useMutation({
    mutationFn: () => {
      const data: Record<string, unknown> = {
        student: buyer!.student, student_id: buyer!.student_id || null, admission_no: buyer!.admission_no || null,
        phone: buyer!.phone || null, class_name: buyer!.class_name || null,
        product: known ? product : (initial.product ?? null), item: product, category: known?.category || null,
        quantity: qty, unit_price: Number(price), amount, status,
      };
      if (!editing) for (const k of Object.keys(data)) if (data[k] === null) delete data[k];
      return editing ? api.updateModuleRecord(STORE_ORDER_MODULE, record!.id, data) : api.createModuleRecord(STORE_ORDER_MODULE, data);
    },
    onSuccess: () => {
      for (const m of [STORE_ORDER_MODULE, STORE_STOCK_IN_MODULE, STORE_STOCK_OUT_MODULE]) qc.invalidateQueries({ queryKey: ["records", m] });
      close();
    },
    onError: (e) => setProblem(errText(e)),
  });

  function submit() {
    const why = check();
    setProblem(why);
    if (!why) save.mutate();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={save.isPending ? undefined : close}>
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-label={editing ? "Edit Store Order" : "New Store Order"}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">{editing ? "Edit Store Order" : "New Store Order"}</h3>
          <button onClick={close} disabled={save.isPending} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"><X className="h-4 w-4" /></button>
        </div>

        <div className="space-y-4 px-5 py-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Student (Admission Number)<span className="text-rose-500"> *</span></label>
            {buyer ? (
              <div className="rounded-xl border border-brand-200 bg-brand-50/40 p-3" data-testid="order-student">
                <div className="flex items-start justify-between gap-3">
                  <dl className="grid flex-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-3">
                    <div><dt className="text-[11px] uppercase tracking-wide text-slate-400">Name</dt><dd className="font-semibold text-ink-900" data-testid="order-student-name">{buyer.student}</dd></div>
                    <div><dt className="text-[11px] uppercase tracking-wide text-slate-400">Admission No.</dt><dd className="text-ink-800" data-testid="order-student-adm">{buyer.admission_no || "—"}</dd></div>
                    <div><dt className="text-[11px] uppercase tracking-wide text-slate-400">Phone</dt><dd className="text-ink-800" data-testid="order-student-phone">{buyer.phone || "None on record"}</dd></div>
                    {buyer.class_name && <div><dt className="text-[11px] uppercase tracking-wide text-slate-400">Class</dt><dd className="text-ink-800">{buyer.class_name}</dd></div>}
                  </dl>
                  <button type="button" onClick={() => { setBuyer(null); setAdm(""); }} className="text-xs font-semibold text-brand-600 hover:text-brand-700">Change</button>
                </div>
              </div>
            ) : (
              <>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input value={adm} onChange={(e) => setAdm(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void find(); } }}
                      placeholder="Admission number" aria-label="Admission number" className={`${inputCls} pl-10`} />
                  </div>
                  <button type="button" onClick={() => void find()} disabled={finding} className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60">
                    {finding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Find
                  </button>
                </div>
                {lookup && <p className="mt-1.5 text-xs text-slate-500" data-testid="order-lookup">{lookup}</p>}
                {matches.length > 0 && (
                  <ul className="mt-2 max-h-48 overflow-y-auto rounded-xl border border-slate-100 p-1">
                    {matches.map((s) => (
                      <li key={s.id}>
                        <button type="button" onClick={() => void pick(s)} className="block w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-50">
                          <span className="font-medium text-ink-900">{fullName(s)}</span> <span className="text-slate-400">{s.admission_no}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Item (Student Store product)<span className="text-rose-500"> *</span></label>
              <select value={product} onChange={(e) => pickProduct(e.target.value)} aria-label="Item" className={inputCls}>
                <option value="">{store.productNames.length ? "Select…" : "Add a product under Store Products first"}</option>
                {productOptions.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
              {known && <p className="mt-1.5 text-xs text-slate-500">In the store: <b className="text-slate-700" data-testid="order-on-shelf">{store.stockOf(product)}</b> · Price ₹{known.price.toLocaleString("en-IN")}</p>}
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Quantity<span className="text-rose-500"> *</span></label>
              <input type="number" min={1} step={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} aria-label="Quantity" className={inputCls} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Unit Price (INR)<span className="text-rose-500"> *</span></label>
              <input type="number" min={0} max={PRICE_MAX} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} aria-label="Unit Price" className={inputCls} />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Amount (INR)</label>
              <p className="flex h-11 items-center rounded-xl border border-slate-100 bg-slate-50 px-3 text-sm font-semibold tabular-nums text-ink-900" data-testid="order-amount">₹{amount.toLocaleString("en-IN")}</p>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Status</label>
              <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status" className={inputCls}>
                {Array.from(new Set([...STORE_ORDER_STATUSES, status])).map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
              {status === "Delivered" && known && <p className="mt-1 text-[11px] text-slate-500">Delivering takes it out of the store&apos;s stock.</p>}
            </div>
          </div>
          {problem && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600" role="alert">{problem}</p>}
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button onClick={close} disabled={save.isPending} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button onClick={submit} disabled={save.isPending} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-60">{save.isPending ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
