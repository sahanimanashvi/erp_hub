"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Pencil, Plus, Trash2, X } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { CHOICE_FIELD_TYPES, parseFieldChoices, useCategoryMaster, useInventory, useProductFields, type FieldData, type ProductData } from "@principal/lib/inventory";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const FIELD_TYPES = ["Text Box", "Dropdown", "Checkbox", "Radio", "Date"];
const FIELD_DATA_TYPES = ["Text", "Number", "Date", "Boolean"];
const TAB_INDEX = ["1", "2", "3", "4", "5"];

type FieldBlock = {
  id: number;
  enabled: boolean;
  displayText: string;
  fieldType: string;
  choices: string;
  dataType: string;
  tabIndex: string;
  required: boolean;
  visibleAdd: boolean;
  visibleView: boolean;
};

let nextId = 2;
function makeBlock(): FieldBlock {
  return {
    id: nextId++,
    enabled: true,
    displayText: "",
    fieldType: "Text Box",
    choices: "",
    dataType: "Text",
    tabIndex: "1",
    required: false,
    visibleAdd: true,
    visibleView: true,
  };
}

function Sel({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: string[] }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9`}>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function CatSel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string }) {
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
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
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

export default function ProductAdditionalFieldsPage() {
  const [toast, notify] = useToast();
  // Persisted per school (inv-field module records) and read by Manage Product,
  // which renders every field defined here on its Add/Edit form. Submit used to
  // show a toast and change nothing at all.
  const store = useProductFields();
  // The one category master (Inventory Setup → Categories, sheet round 11, BUG-141).
  const master = useCategoryMaster();
  const invent = useInventory();
  const saved = useMemo(() => store.rows.map((r) => ({ id: r.id, ...r.data })), [store.rows]);
  const [delId, setDelId] = useState<string | null>(null);
  const [category, setCategory] = useState("");
  // The saved field open in the form for editing (sheet round 11, BUG-143).
  const [editId, setEditId] = useState<string | null>(null);
  const CATEGORIES = category && !master.names.includes(category) ? [...master.names, category] : master.names;
  const [blocks, setBlocks] = useState<FieldBlock[]>([
    { id: 1, enabled: true, displayText: "", fieldType: "Text Box", choices: "", dataType: "Text", tabIndex: "1", required: false, visibleAdd: true, visibleView: true },
  ]);

  function patch(id: number, changes: Partial<FieldBlock>) {
    setBlocks((prev) => prev.map((b) => (b.id === id ? { ...b, ...changes } : b)));
  }
  function addBlock() {
    setBlocks((prev) => [...prev, makeBlock()]);
  }

  function freshBlocks() {
    return [{ id: nextId++, enabled: true, displayText: "", fieldType: "Text Box", choices: "", dataType: "Text", tabIndex: "1", required: false, visibleAdd: true, visibleView: true }];
  }
  function cancelEdit() {
    setEditId(null); setCategory(""); setBlocks(freshBlocks());
  }
  /** Load a saved field into the form; Submit then updates it instead of adding one. */
  function startEdit(f: (typeof saved)[number]) {
    setEditId(f.id);
    setCategory(String(f.category ?? ""));
    setBlocks([{
      id: nextId++, enabled: f.enabled !== false, displayText: String(f.label ?? ""), fieldType: String(f.type || "Text Box"),
      choices: (f.options ?? []).join(", "), dataType: String(f.dataType || "Text"), tabIndex: String(f.tabIndex || "1"),
      required: !!f.required, visibleAdd: f.visibleAdd !== false, visibleView: f.visibleView !== false,
    }]);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function saveEdit(b: FieldBlock) {
    const was = saved.find((f) => f.id === editId);
    if (!was || !editId) return;
    const label = b.displayText.trim();
    if (!label) return notify("Enter Display Text for the field");
    if (saved.some((f) => f.id !== editId && f.label.trim().toLowerCase() === label.toLowerCase())) return notify(`A field called "${label}" already exists`);
    if (CHOICE_FIELD_TYPES.includes(b.fieldType) && parseFieldChoices(b.choices).length < 2) return notify(`Enter at least two choices for "${label}"`);
    // Merged over the stored field, so anything this form does not show survives the edit.
    const prev = Object.fromEntries(Object.entries(was).filter(([k]) => k !== "id"));
    const data: FieldData = {
      ...(prev as FieldData),
      label, type: b.fieldType, dataType: b.dataType,
      category, required: b.required, tabIndex: b.tabIndex, enabled: b.enabled,
      visibleAdd: b.visibleAdd, visibleView: b.visibleView,
      options: CHOICE_FIELD_TYPES.includes(b.fieldType) ? parseFieldChoices(b.choices) : [],
    };
    try {
      await store.update({ id: editId, data });
      // Products keep their answers under the field's name, so a renamed field
      // carries the answers already captured across to the new name.
      const oldLabel = String(was.label ?? "");
      if (oldLabel && oldLabel !== label) {
        const holders = invent.productStore.rows.filter((r) => r.data.extra && oldLabel in r.data.extra);
        for (const r of holders) {
          const { [oldLabel]: value, ...rest } = r.data.extra ?? {};
          await invent.productStore.update({ id: r.id, data: { ...r.data, extra: { ...rest, [label]: value ?? "" } } as ProductData });
        }
      }
      notify(`"${label}" updated ✓`);
      cancelEdit();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  async function submit() {
    if (editId) return saveEdit(blocks[0]!);
    const named = blocks.filter((b) => b.displayText.trim().length > 0);
    if (named.length === 0) return notify("Enter Display Text for at least one field");
    const dup = named.find((b) => saved.some((f) => f.label.trim().toLowerCase() === b.displayText.trim().toLowerCase()));
    if (dup) return notify(`A field called "${dup.displayText.trim()}" already exists`);
    const noChoices = named.find((b) => CHOICE_FIELD_TYPES.includes(b.fieldType) && parseFieldChoices(b.choices).length < 2);
    if (noChoices) return notify(`Enter at least two choices for "${noChoices.displayText.trim()}"`);
    try {
      for (const b of named) {
        const data: FieldData = {
          label: b.displayText.trim(), type: b.fieldType, dataType: b.dataType,
          category, required: b.required, tabIndex: b.tabIndex, enabled: b.enabled,
          visibleAdd: b.visibleAdd, visibleView: b.visibleView,
          ...(CHOICE_FIELD_TYPES.includes(b.fieldType) ? { options: parseFieldChoices(b.choices) } : {}),
        };
        await store.create(data);
      }
      notify(named.length === 1 ? `"${named[0]!.displayText.trim()}" added to the product form ✓` : `${named.length} fields added to the product form ✓`);
      setBlocks(freshBlocks());
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  async function confirmDelete() {
    if (!delId) return;
    try { await store.remove(delId); notify("Field removed ✓"); if (editId === delId) cancelEdit(); }
    catch (e) { notify(e instanceof Error ? e.message : "Couldn't delete"); }
    finally { setDelId(null); }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Item Custom Fields"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
          {editId ? "Edit Product Additional Field" : "Add/Edit Item Custom Fields"}
          {editId && <button onClick={cancelEdit} className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-700"><X className="h-3.5 w-3.5" /> Cancel edit</button>}
        </h2>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="w-full sm:max-w-xs">
            <Lbl>Select Product Category</Lbl>
            <CatSel value={category} onChange={setCategory} options={CATEGORIES} placeholder="All categories" />
          </div>
          {!editId && (
            <button onClick={addBlock} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-5 text-sm font-semibold text-white transition hover:bg-emerald-700">
              <Plus className="h-4 w-4" /> Add more additional fields
            </button>
          )}
        </div>

        <div className="mt-6 space-y-5">
          {blocks.map((b, i) => (
            <div key={b.id} className="space-y-3">
              <Check label={editId ? "Additional Field" : `Additional Field ${i + 1}`} checked={b.enabled} onChange={() => patch(b.id, { enabled: !b.enabled })} />
              <div className="rounded-xl border border-slate-200 p-4">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <div><Lbl req>Display Text</Lbl><input value={b.displayText} onChange={(e) => patch(b.id, { displayText: e.target.value })} placeholder="Enter Display Text" className={inp} /></div>
                  <div><Lbl>Field Type</Lbl><Sel value={b.fieldType} onChange={(v) => patch(b.id, { fieldType: v })} options={FIELD_TYPES} /></div>
                  <div><Lbl>Field Data Type</Lbl><Sel value={b.dataType} onChange={(v) => patch(b.id, { dataType: v })} options={FIELD_DATA_TYPES} /></div>
                  <div><Lbl>Display Tab Index</Lbl><Sel value={b.tabIndex} onChange={(v) => patch(b.id, { tabIndex: v })} options={TAB_INDEX} /></div>
                </div>
                {CHOICE_FIELD_TYPES.includes(b.fieldType) && (
                  <div className="mt-4">
                    <Lbl req>Choices</Lbl>
                    <input value={b.choices} onChange={(e) => patch(b.id, { choices: e.target.value })} placeholder="Separate with commas, e.g. Hard, Soft" aria-label="Choices" className={inp} />
                  </div>
                )}
                <div className="mt-4 flex flex-wrap items-center gap-x-8 gap-y-3 border-t border-slate-100 pt-4">
                  <Check label="Enabled" checked={b.enabled} onChange={() => patch(b.id, { enabled: !b.enabled })} />
                  <Check label="Required Enabled" checked={b.required} onChange={() => patch(b.id, { required: !b.required })} />
                  <Check label="Visible in Add Product" checked={b.visibleAdd} onChange={() => patch(b.id, { visibleAdd: !b.visibleAdd })} />
                  <Check label="Visible in View Product" checked={b.visibleView} onChange={() => patch(b.id, { visibleView: !b.visibleView })} />
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-6 flex justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} disabled={store.saving} className="inline-flex h-11 items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-8 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">{editId ? "Update" : "Submit"}</button>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Fields on the product form</h2>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Display Text</th><th className="px-4 py-3">Field Type</th><th className="px-4 py-3">Data Type</th><th className="px-4 py-3">Category</th><th className="px-4 py-3">Required</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {saved.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn't load." : "No additional fields yet"}</td></tr>
              ) : saved.map((f) => (
                <tr key={f.id} data-field={f.label} className={`border-b border-slate-50 last:border-0 hover:bg-slate-50/60 ${editId === f.id ? "bg-brand-50/50" : ""}`}>
                  <td className="px-4 py-3 font-medium text-ink-800">{f.label}</td>
                  <td className="px-4 py-3 text-ink-700">{f.type}{f.options?.length ? `: ${f.options.join(", ")}` : ""}</td>
                  <td className="px-4 py-3 text-ink-700">{f.dataType}</td>
                  <td className="px-4 py-3 text-ink-700">{f.category || "All"}</td>
                  <td className="px-4 py-3 text-ink-700">{f.required ? "Yes" : "No"}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${f.enabled !== false ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{f.enabled !== false ? "Yes" : "No"}</span></td>
                  <td className="px-4 py-3 text-right">
                    <button onClick={() => startEdit(f)} title="Edit" aria-label={`Edit ${f.label}`} className="mr-1.5 inline-grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50"><Pencil className="h-3.5 w-3.5" /></button>
                    <button onClick={() => setDelId(f.id)} title="Delete" aria-label={`Delete ${f.label}`} className="inline-grid h-8 w-8 place-items-center rounded-lg border border-rose-200 text-rose-600 transition hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {delId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setDelId(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-ink-900">Remove this field?</h3>
            <p className="mt-1.5 text-sm text-slate-500">It disappears from the product form. Values already captured against it stay on their products.</p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setDelId(null)} className="h-10 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button onClick={confirmDelete} className="h-10 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700">Remove</button>
            </div>
          </div>
        </div>
      )}

      <Toast message={toast} />
    </div>
  );
}
