"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { ChevronDown, Pencil, Trash2, X } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { fmtCreated } from "@principal/lib/records";
import { useCategoryMaster, useInventory, useInventoryUnits, useProductFields, type FieldData, type ProductData } from "@principal/lib/inventory";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { PhotoPicker } from "@principal/components/PhotoPicker";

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
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}
function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-md border transition ${checked ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300 bg-white"}`}>
        {checked && <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor"><path d="M8 13.5l-3.5-3.5 1.4-1.4L8 10.7l6.1-6.1 1.4 1.4z" /></svg>}
      </span>
      <input type="checkbox" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

/**
 * One Additional Field, drawn as its Field Type. A Dropdown or Radio saved before
 * choices could be entered has none to offer, so it stays a box the value can be typed in.
 */
function ExtraField({ field: f, value, onChange }: { field: FieldData; value: string; onChange: (v: string) => void }) {
  // A value saved before a choice was dropped from the list stays on offer, like a retired unit.
  const choices = value && f.options?.length && !f.options.includes(value) ? [...f.options, value] : f.options ?? [];
  if (f.type === "Dropdown" && choices.length > 0) {
    return (
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={f.label} className={`${inp} ${value ? "" : "text-slate-400"}`}>
        <option value="">Select…</option>
        {choices.map((c) => <option key={c} value={c} className="text-ink-800">{c}</option>)}
      </select>
    );
  }
  if (f.type === "Radio" && choices.length > 0) {
    return (
      <div role="radiogroup" aria-label={f.label} className="flex flex-wrap gap-x-5 gap-y-2 py-2.5">
        {choices.map((c) => (
          <label key={c} className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
            <input type="radio" name={`extra-${f.label}`} checked={value === c} onChange={() => onChange(c)} className="h-4 w-4 accent-brand-500" />
            {c}
          </label>
        ))}
      </div>
    );
  }
  if (f.type === "Checkbox") {
    return <div className="py-2.5"><Check label="Yes" checked={value === "Yes"} onChange={() => onChange(value === "Yes" ? "" : "Yes")} /></div>;
  }
  return (
    <input
      value={value}
      onChange={(e) => onChange(e.target.value)}
      type={f.dataType === "Number" ? "number" : f.type === "Date" || f.dataType === "Date" ? "date" : "text"}
      placeholder={`Enter ${f.label}`}
      aria-label={f.label}
      className={inp}
    />
  );
}

export default function ProductPage() {
  const [toast, notify] = useToast();
  // Persisted per school. The category pickers list the school's own product
  // categories (Product Inventory → Product Category) rather than eight names
  // baked into this file, and the custom fields defined under Product
  // Additional Fields are rendered here — that is where they are meant to show.
  const invent = useInventory();
  const store = invent.productStore;
  // The one category master, Inventory Setup → Categories (sheet round 11,
  // BUG-141): a main category, then optionally one of its subcategories (BUG-142).
  const master = useCategoryMaster();
  const custom = useProductFields();
  // The school's own units from Setup → Inventory → Units; the built-in list
  // only stands in while it has defined none.
  const units = useInventoryUnits();
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data })),
    [store.rows],
  );

  const [editId, setEditId] = useState<string | null>(null);
  const [delId, setDelId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [parentCategory, setParentCategory] = useState("");
  const [subCategory, setSubCategory] = useState("");
  const [unit, setUnit] = useState("");
  const [mrp, setMrp] = useState("");
  const [rate, setRate] = useState("");
  const [brand, setBrand] = useState("");
  const [description, setDescription] = useState("");
  const [barcode, setBarcode] = useState("");
  const [enabled, setEnabled] = useState(true);
  const [image, setImage] = useState("");
  const [extra, setExtra] = useState<Record<string, string>>({});
  // A field ticked off "Visible in Add Product" is not drawn, and so cannot be demanded.
  // Nor is a field tied to a category, until the product is in that category.
  const addFields = useMemo(
    () => custom.fields.filter((f) => f.visibleAdd !== false).filter((f) => !f.category || f.category === subCategory || f.category === parentCategory),
    [custom.fields, subCategory, parentCategory],
  );
  // A product being edited keeps its unit on offer even if that unit is no
  // longer on the school's list, rather than the picker showing it blank.
  const unitOptions = unit && !units.names.includes(unit) ? [...units.names, unit] : units.names;
  // A category the product is already filed under stays on offer, like its unit.
  const keep = (list: string[], v: string) => (v && !list.includes(v) ? [...list, v] : list);
  const mainOptions = keep(master.mainNames, parentCategory);
  const subOptions = keep(parentCategory ? master.subcategoriesOf(parentCategory) : [], subCategory);

  // Opening Quantity is no longer asked for (sheet round 11, BUG-142): a new
  // product starts at nothing on the shelf and stock arrives through Product
  // Inventory In, which leaves a record. A product saved earlier with an
  // opening quantity keeps it (`stockOf` still counts it); the edit form shows
  // it read-only, and the save leaves the stored figure alone.
  const editing = editId ? invent.products.find((p) => p.id === editId) ?? null : null;

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.code, r.category, r.created].some((x) => String(x ?? "").toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  function reset() {
    setEditId(null); setName(""); setCode(""); setParentCategory(""); setSubCategory(""); setUnit("");
    setMrp(""); setRate(""); setBrand(""); setDescription(""); setBarcode("");
    setEnabled(true); setImage(""); setExtra({});
  }

  async function submit() {
    if (!name.trim()) return notify("Name is required");
    // The product code is required and one per product (BUG-142).
    if (!code.trim()) return notify("Product code is required");
    if (code.trim().toUpperCase() === "N/A") return notify("Enter the product's own code");
    // The main category is required; a subcategory is optional (BUG-142).
    const category = subCategory || parentCategory;
    if (!parentCategory) return notify("Please select a product category");
    if (!unit) return notify("Please select a unit");
    if (!rate.trim() || !Number.isFinite(Number(rate)) || Number(rate) < 0) return notify("Purchase price must be a number of 0 or more");
    // A code or barcode is what a scanner or a stock entry matches on. A record that
    // already shares one can still be edited, as long as this save does not change it.
    const taken = (field: "code" | "barcode", value: string) => {
      const v = value.trim().toLowerCase();
      if (!v || v === String(rows.find((r) => r.id === editId)?.[field] ?? "").trim().toLowerCase()) return undefined;
      return rows.find((r) => r.id !== editId && String(r[field] ?? "").trim().toLowerCase() === v);
    };
    const sameCode = taken("code", code);
    if (sameCode) return notify(`Product code ${code.trim()} is already used by ${sameCode.name}`);
    const sameBarcode = taken("barcode", barcode);
    if (sameBarcode) return notify(`Barcode ${barcode.trim()} is already used by ${sameBarcode.name}`);
    if (mrp.trim() && (!Number.isFinite(Number(mrp)) || Number(mrp) < 0)) return notify("Product MRP must be a number of 0 or more");
    for (const f of addFields) {
      if (f.required && !(extra[f.label] ?? "").trim()) return notify(`${f.label} is required`);
    }
    const clash = rows.find((r) => r.id !== editId && r.name.trim().toLowerCase() === name.trim().toLowerCase());
    if (clash) return notify(`A product called "${clash.name}" already exists`);
    // Selling above the printed MRP is not allowed; a blank or zero MRP means none is printed.
    if (Number(mrp) > 0 && Number(rate) > Number(mrp)) return notify(`Purchase price ${rate.trim()} cannot be more than the MRP ${mrp.trim()}`);
    // A value typed before the category changed belongs to a field no longer on the form.
    const offForm = new Set(custom.fields.filter((f) => f.visibleAdd !== false && !addFields.includes(f)).map((f) => f.label));
    const savedExtra = Object.fromEntries(Object.entries(extra).filter(([label]) => !offForm.has(label)));
    // `rate` stays the stored key for the purchase price, which Purchase
    // Orders read as a product's unit cost. `opening` is not written: a new
    // product has none, and an edit keeps whatever the stored row holds.
    const data: ProductData = {
      name: name.trim(), code: code.trim(), category, parentCategory,
      unit, mrp: Number(mrp) || 0, rate: Number(rate) || 0,
      brand: brand.trim(), barcode: barcode.trim(), description: description.trim(), enabled, extra: savedExtra, image: image || undefined,
    };
    try {
      if (editId) { await store.update({ id: editId, data }); notify("Product updated ✓"); }
      else { await store.create(data); notify("Product saved ✓"); }
      reset();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  async function confirmDelete() {
    if (!delId) return;
    try { await store.remove(delId); notify("Product deleted ✓"); if (editId === delId) reset(); }
    catch (e) { notify(e instanceof Error ? e.message : "Couldn't delete"); }
    finally { setDelId(null); }
  }

  function startEdit(r: ReturnType<typeof rows.at> & object) {
    const d = r as ProductData & { id: string };
    setEditId(d.id); setName(d.name); setCode(d.code === "N/A" ? "" : d.code);
    // An older product may hold only `category`: its main category is read off the master.
    const main = String(d.parentCategory ?? "") || master.mainOf(String(d.category ?? "")) || String(d.category ?? "");
    setParentCategory(main); setSubCategory(d.category && d.category !== main ? d.category : "");
    setUnit(String(d.unit ?? "")); setMrp(String(d.mrp ?? "")); setRate(String(d.rate ?? ""));
    setBrand(String(d.brand ?? "")); setDescription(String(d.description ?? ""));
    setImage(String(d.image ?? ""));
    setBarcode(String(d.barcode ?? "")); setEnabled(d.enabled !== false); setExtra({ ...(d.extra ?? {}) });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Items"}</PageTitle>

      {/* Add / Edit */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
          {editId ? "Edit Product" : "Add Product"}
          {editId && <button onClick={reset} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-700"><X className="h-3.5 w-3.5" /> Cancel edit</button>}
        </h2>

        <div className="grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Name</Lbl><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter Name" className={inp} /></div>
          <div><Lbl req>Product Code</Lbl><input value={code} maxLength={30} onChange={(e) => setCode(e.target.value)} placeholder="Enter Product Code" aria-label="Product Code" className={inp} /></div>
          <div><Lbl>Barcode No</Lbl><input value={barcode} onChange={(e) => setBarcode(e.target.value)} placeholder="Enter Barcode No" className={inp} /></div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-4">
          <div>
            <Lbl req>Product Category</Lbl>
            <Sel value={parentCategory} onChange={(v) => { setParentCategory(v); setSubCategory(""); }} options={mainOptions} placeholder={mainOptions.length ? "Select…" : "Add a category first"} />
            {!master.isLoading && master.mainNames.length === 0 && (
              <p className="mt-1.5 text-xs text-slate-500">Categories are kept in <Link href="/setup/inventory" className="font-semibold text-brand-600 hover:text-brand-700">Inventory Setup</Link>.</p>
            )}
          </div>
          <div>
            <Lbl>Product Subcategory</Lbl>
            <Sel value={subCategory} onChange={setSubCategory} options={subOptions} placeholder={!parentCategory ? "Pick a category first" : subOptions.length ? "None (optional)" : "No subcategories"} />
          </div>
          <div>
            <Lbl req>Unit</Lbl><Sel value={unit} onChange={setUnit} options={unitOptions} placeholder="Select…" />
            {units.builtIn && !units.isLoading && (
              <p className="mt-1.5 text-xs text-slate-500">Standard units. Define your school&apos;s own in <Link href="/setup/inventory?tab=units" className="font-semibold text-brand-600 hover:text-brand-700">Setup → Inventory</Link>.</p>
            )}
          </div>
          <div><Lbl req>Purchase Price</Lbl><input value={rate} onChange={(e) => setRate(e.target.value)} type="number" min={0} placeholder="Enter Purchase Price" aria-label="Purchase Price" className={inp} /></div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div><Lbl>Product MRP</Lbl><input value={mrp} onChange={(e) => setMrp(e.target.value)} type="number" min={0} placeholder="Enter Product MRP" className={inp} /></div>
          {editing && editing.opening > 0 && (
            <div>
              <Lbl>Opening Quantity</Lbl>
              <input value={editing.opening} readOnly aria-readonly title="Saved before opening quantities left the product form" className={`${inp} cursor-not-allowed bg-slate-50 text-slate-500`} />
              <p className="mt-1.5 text-xs text-slate-500">
                Saved with this product earlier. Change the balance in{" "}
                <Link href="/product-inventory/stock-in" className="font-semibold text-brand-600 hover:text-brand-700">Stock In</Link> or{" "}
                <Link href="/product-inventory/stock-out" className="font-semibold text-brand-600 hover:text-brand-700">Stock Out</Link>.
              </p>
            </div>
          )}
          <div><Lbl>Brand Name</Lbl><input value={brand} onChange={(e) => setBrand(e.target.value)} placeholder="Enter Brand Name" className={inp} /></div>
        </div>

        <div className="mt-4">
          <Lbl>Description</Lbl>
          <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} placeholder="Enter Description" className={inp} />
        </div>

        {addFields.length > 0 && (
          <div className="mt-5 border-t border-slate-100 pt-5">
            <h3 className="mb-3 text-sm font-bold text-ink-900">Additional Fields</h3>
            <div className="grid gap-4 lg:grid-cols-3">
              {addFields.map((f) => (
                <div key={f.id}>
                  <Lbl req={f.required}>{f.label}</Lbl>
                  <ExtraField field={f} value={extra[f.label] ?? ""} onChange={(v) => setExtra((p) => ({ ...p, [f.label]: v }))} />
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
          <div className="flex flex-wrap items-center gap-3">
            {/* Only the file's name was kept, in the form: Update said saved and the picture was gone. */}
            <PhotoPicker value={image} onChange={setImage} label="Primary Product Image" hint="Optional. Shown on the product list." />
          </div>
          <div className="flex items-center gap-5">
            <Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} />
            <button onClick={submit} disabled={store.saving} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50">{editId ? "Update" : "Submit"}</button>
          </div>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Product List</h2>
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
                <th className="px-4 py-3">Name</th><th className="px-4 py-3">Product Code</th><th className="px-4 py-3">Category Name</th><th className="px-4 py-3">Unit</th><th className="px-4 py-3 text-right">MRP</th><th className="px-4 py-3 text-right">Purchase Price</th><th className="px-4 py-3 text-right">In Stock</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={10} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn't load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} data-product={r.name} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">
                    <span className="flex items-center gap-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {r.image && <img src={String(r.image)} alt="" className="h-8 w-8 rounded-lg border border-slate-200 object-cover" />}
                      {r.name}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-ink-700">{r.code}</td>
                  <td className="px-4 py-3 text-ink-700">{r.category}</td>
                  <td className="px-4 py-3 text-ink-700">{r.unit ?? "—"}</td>
                  <td className="px-4 py-3 text-right text-ink-700">{(Number(r.mrp) || 0).toFixed(1)}</td>
                  <td className="px-4 py-3 text-right text-ink-700">{(Number(r.rate) || 0).toFixed(1)}</td>
                  <td className="px-4 py-3 text-right font-semibold text-ink-800" data-stock={invent.stockOf(r.name)}>{invent.stockOf(r.name)}</td>
                  <td className="px-4 py-3 text-ink-700">{r.created}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled !== false ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled !== false ? "Yes" : "No"}</span></td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      <button onClick={() => startEdit(r)} title="Edit" aria-label={`Edit ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50"><Pencil className="h-3.5 w-3.5" /></button>
                      <button onClick={() => setDelId(r.id)} title="Delete" aria-label={`Delete ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-rose-200 text-rose-600 transition hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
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

      {delId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setDelId(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-ink-900">Delete this product?</h3>
            <p className="mt-1.5 text-sm text-slate-500">Its stock-in and stock-out history stays on the register, but the product is no longer stocked or sellable.</p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setDelId(null)} className="h-10 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button onClick={confirmDelete} className="h-10 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700">Delete</button>
            </div>
          </div>
        </div>
      )}

      <Toast message={toast} />
    </div>
  );
}
