"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Boxes, Layers, Plus, Ruler, Trash2, Truck, X, Search, Upload, Pencil,
  ArrowRight, Tag, CornerDownRight,
} from "lucide-react";
import { Card, PageHeader, StatCard, StatsBar } from "@principal/components/ui";
import { useSchools } from "@principal/lib/schools";
import { FormModal, ConfirmModal, downloadCsv } from "@principal/components/actions";
import {
  INV_SUPPLIER_MODULE, INV_UNIT_MODULE, SETUP_STATUSES, SUPPLIER_CONTACT_MAX,
  isActiveStatus, parentCategoryOptions, supplierContactProblem, supplierEmailProblem, supplierGstProblem,
  useInventory, useSetupList,
  type CategoryData, type SupplierData, type UnitData,
} from "@principal/lib/inventory";
import { nameProblem } from "@principal/lib/transport-rules";

/** A category code: 1 to 10 letters and digits, like STAT (BUG-266). */
const codeProblem = (code: string) => (code && !/^[A-Z0-9]{1,10}$/.test(code) ? "A code is 1 to 10 letters and digits, like STAT." : null);

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** Categories here ARE the product categories — the same `inv-category` rows
 *  Product Inventory → Product Category manages and Manage Product offers — so a
 *  category added in Setup is immediately usable by the inventory module. */
type Category = { id: string; name: string; code: string; parent: string; description: string; active: boolean };
type Unit = { id: string; name: string; code: string; description: string; active: boolean };
type Supplier = { id: string; name: string; contact: string; category: string; email: string; address: string; gst: string; active: boolean };
type CategoryRow = CategoryData & { code?: string };

type Tab = "categories" | "units" | "suppliers";
const TABS: { key: Tab; label: string }[] = [
  { key: "categories", label: "Categories" },
  { key: "units", label: "Units" },
  { key: "suppliers", label: "Suppliers" },
];
const isTab = (v: string | null): v is Tab => v === "categories" || v === "units" || v === "suppliers";

/**
 * A select can't offer an empty choice through FormModal, so "no parent" is
 * named. One form makes both (sheet round 11, BUG-135): No Parent makes a main
 * category, an existing main category as the parent makes a subcategory of it.
 */
const NO_PARENT = "No Parent (main category)";

const th = "py-3 pr-3 text-xs font-semibold uppercase tracking-wide text-slate-400";

export default function InventorySetupPage() {
  const { active } = useSchools();
  const [tab, setTab] = useState<Tab>("categories");
  // Manage Product and Purchase Orders link straight to the Units / Suppliers tab.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (isTab(t)) setTab(t);
  }, []);
  // Every list on this page is persisted per school; they used to be arrays of
  // constants in `useState`, so nothing saved here survived a reload and the
  // inventory module never saw any of it.
  const invent = useInventory();
  const catStore = invent.categories;
  const unitStore = useSetupList<UnitData>(INV_UNIT_MODULE);
  const supplierStore = useSetupList<SupplierData>(INV_SUPPLIER_MODULE);
  const cats = useMemo<Category[]>(
    () => catStore.rows.map((r) => {
      const d = r.data as CategoryRow;
      return { id: r.id, name: String(d.name ?? ""), code: String(d.code ?? "").toUpperCase(), parent: String(d.parent ?? ""), description: String(d.description ?? ""), active: d.enabled !== false };
    }).filter((c) => c.name),
    [catStore.rows],
  );
  /**
   * The parent choices: the active main categories in the Categories list on
   * this page, read from the very rows the table shows, so the dropdown can
   * never offer a category the list does not have (Principal BUG-264). Only a
   * main category takes subcategories, so the list is main category ->
   * subcategory, the two levels Manage Product picks from (BUG-135).
   */
  const isMain = useMemo(() => {
    const known = new Set(cats.map((c) => c.name.toLowerCase()));
    return (c: Category) => !c.parent || !known.has(c.parent.toLowerCase());
  }, [cats]);
  const parentOptions = useMemo(() => parentCategoryOptions(cats.filter((c) => c.active && isMain(c)).map((c) => c.name)), [cats, isMain]);
  /** "Item Count" is the number of products actually filed under the category. */
  const countOf = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of invent.products) m.set(p.category, (m.get(p.category) ?? 0) + 1);
    return (name: string) => m.get(name) ?? 0;
  }, [invent.products]);
  const units = useMemo<Unit[]>(() => unitStore.rows.map((r) => ({ id: r.id, name: String(r.name ?? ""), code: String(r.code ?? ""), description: String(r.description ?? ""), active: isActiveStatus(r.status) })), [unitStore.rows]);
  const suppliers = useMemo<Supplier[]>(() => supplierStore.rows.map((r) => ({
    id: r.id, name: String(r.name ?? ""), contact: String(r.contact ?? ""), category: String(r.category ?? ""),
    email: String(r.email ?? ""), address: String(r.address ?? ""), gst: String(r.gst ?? ""), active: isActiveStatus(r.status),
  })), [supplierStore.rows]);
  const [modal, setModal] = useState(false);
  const [query, setQuery] = useState("");
  const [toast, setToast] = useState("");
  const [editCat, setEditCat] = useState<Category | null>(null);
  // The unit / supplier open in the Edit pop-up (BUG-137, BUG-140).
  const [editUnit, setEditUnit] = useState<Unit | null>(null);
  const [editSupplier, setEditSupplier] = useState<Supplier | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ label: string; onConfirm: () => void } | null>(null);

  function flash(m: string) { setToast(m); window.setTimeout(() => setToast(""), 1600); }
  /**
   * Written over the stored row, so a field this page doesn't show survives an
   * edit — it used to write `parent: ""` every time and wipe the parent chosen
   * under Product Inventory → Product Category.
   */
  const saveCat = (c: Category) => {
    const prev = catStore.rows.find((r) => r.id === c.id)?.data ?? {};
    return catStore.update({ id: c.id, data: { ...prev, name: c.name, parent: c.parent, description: c.description, enabled: c.active, code: c.code } as CategoryData });
  };
  const nameTaken = (name: string, exceptId?: string) =>
    cats.some((c) => c.id !== exceptId && c.name.trim().toLowerCase() === name.trim().toLowerCase());

  const stats = [
    { label: "Categories", value: cats.length, link: "Manage categories", tab: "categories" as Tab },
    { label: "Units", value: units.length, link: "Manage units", tab: "units" as Tab },
    { label: "Suppliers", value: suppliers.length, link: "Manage suppliers", tab: "suppliers" as Tab },
  ];

  // Each main category is followed by its subcategories, so the list reads as the tree it is.
  const orderedCats = useMemo(() => {
    const byName = (a: Category, b: Category) => a.name.localeCompare(b.name);
    const mains = cats.filter(isMain).sort(byName);
    const out: Category[] = [];
    for (const m of mains) out.push(m, ...cats.filter((c) => !isMain(c) && c.parent.toLowerCase() === m.name.toLowerCase()).sort(byName));
    return [...out, ...cats.filter((c) => !out.includes(c))];
  }, [cats, isMain]);
  const filteredCats = orderedCats.filter((c) => {
    const q = query.toLowerCase();
    return !q || c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q) || c.parent.toLowerCase().includes(q);
  });

  /** A unit as the API holds it (BUG-266), with its description and status (BUG-137). */
  async function saveUnit(v: UnitForm, editing: Unit | null) {
    const name = v.name.trim().replace(/\s+/g, " ");
    const code = v.code.trim();
    const why = editing && editing.name === name ? null : nameProblem(name, "Unit name", 30);
    if (why) throw new Error(why);
    if (!/^[A-Za-z0-9]{1,10}$/.test(code)) throw new Error("A unit code is 1 to 10 letters and digits, like PKT.");
    if (units.some((u) => u.id !== editing?.id && u.name.trim().toLowerCase() === name.toLowerCase())) throw new Error("A unit with that name already exists.");
    if (v.description.trim().length > UNIT_DESC_MAX) throw new Error(`The description can be at most ${UNIT_DESC_MAX} characters.`);
    const data = { name, code: code.toUpperCase(), description: v.description.trim(), status: v.status === "Inactive" ? "Inactive" : "Active" };
    if (editing) {
      // Merged over the stored row, so a field this form does not show survives the edit.
      await unitStore.update({ id: editing.id, data: { ...storedData(unitStore.rows, editing.id), ...data } as UnitData });
    } else {
      await unitStore.create(data);
    }
  }

  /** A supplier: a real name, a 10 to 12 digit mobile, and the optional email, address and GST number (BUG-138/139). */
  async function saveSupplier(v: SupplierForm, editing: Supplier | null) {
    const name = v.name.trim().replace(/\s+/g, " ");
    const why = editing && editing.name === name ? null : nameProblem(name, "Supplier name");
    if (why) throw new Error(why);
    // An edit that leaves an older contact alone is not re-judged, as on the API.
    const contactChanged = !editing || v.contact !== editing.contact.replace(/\D/g, "");
    const contactWhy = contactChanged ? supplierContactProblem(v.contact) : null;
    if (contactWhy) throw new Error(contactWhy);
    const emailWhy = supplierEmailProblem(v.email);
    if (emailWhy) throw new Error(emailWhy);
    const gstWhy = supplierGstProblem(v.gst);
    if (gstWhy) throw new Error(gstWhy);
    if (v.address.trim().length > SUPPLIER_ADDRESS_MAX) throw new Error(`The address can be at most ${SUPPLIER_ADDRESS_MAX} characters.`);
    const data = {
      name, contact: contactChanged ? v.contact : editing!.contact, category: v.category,
      email: v.email.trim(), address: v.address.trim(), gst: v.gst.trim().toUpperCase(),
      status: v.status === "Inactive" ? "Inactive" : "Active",
    };
    if (editing) {
      // Merged over the stored row, so a field this form does not show survives the edit.
      await supplierStore.update({ id: editing.id, data: { ...storedData(supplierStore.rows, editing.id), ...data } as SupplierData });
    } else {
      await supplierStore.create(data);
    }
  }

  const addLabel = tab === "categories" ? "Add Category" : tab === "units" ? "Add Unit" : "Add Supplier";

  const SETUP_NOTES = [
    { icon: <Boxes className="h-4 w-4" />, tint: "bg-emerald-50 text-emerald-600", text: "Categories are shared with Product Inventory, where products are filed under them." },
    { icon: <Tag className="h-4 w-4" />, tint: "bg-brand-50 text-brand-600", text: "Units listed here are the units Manage Product offers for a product." },
    { icon: <Truck className="h-4 w-4" />, tint: "bg-amber-50 text-amber-600", text: "Suppliers listed here are the vendors a purchase order is raised against." },
  ];

  return (
    <>
      <PageHeader title="Inventory Setup" subtitle={`Item categories, units, and suppliers for ${active.name || "your school"}.`} />

      {/* KPIs, with the page's actions beside them */}
      <StatsBar
        actions={<button data-feedback="off" onClick={() => setModal(true)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> {addLabel}</button>}
      >
        {stats.map((s) => (
          <StatCard
            key={s.label}
            label={s.label}
            value={s.value}
            hint={<button data-feedback="off" onClick={() => setTab(s.tab)} className="inline-flex items-center gap-1 font-semibold text-brand-600 hover:text-brand-700">{s.link} <ArrowRight className="h-3 w-3" /></button>}
          />
        ))}
      </StatsBar>

      {/* The Quick Add Category rail beside every tab is gone (sheet round 11,
          BUG-136): a category is added with the Add Category button, through
          the one form that makes main categories and subcategories. */}
      <div className="mt-6">
        <Card>
          {/* Tabs */}
          <div className="mb-5 flex flex-wrap gap-1 border-b border-slate-200">
            {TABS.map((t) => (
              <button key={t.key} data-feedback="off" onClick={() => setTab(t.key)} className={`-mb-px border-b-2 px-4 py-2.5 text-sm font-medium transition ${tab === t.key ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-700"}`}>{t.label}</button>
            ))}
          </div>

          {tab === "categories" && (
            <>
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[180px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search category" className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
                </div>
                <button data-feedback="off" disabled={filteredCats.length === 0} title={filteredCats.length === 0 ? "Nothing to export" : undefined} onClick={() => { if (filteredCats.length === 0) return flash("Nothing to export"); downloadCsv("inventory-categories", ["Category", "Code", "Parent Category", "Description", "Item Count", "Status"], filteredCats.map((c) => [c.name, c.code, c.parent, c.description, countOf(c.name), c.active ? "Active" : "Inactive"])); flash("Exported CSV"); }} className="inline-flex items-center gap-2 text-sm font-semibold text-brand-600 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-40"><Upload className="h-4 w-4" /> Export</button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead><tr className="border-b border-slate-200 text-left">
                    <th className={th}>Category</th><th className={th}>Code</th><th className={th}>Parent Category</th><th className={th}>Description</th><th className={th}>Item Count</th><th className={th}>Status</th><th className={`${th} text-right`}>Actions</th>
                  </tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredCats.map((c) => (
                      <tr key={c.id} data-category={c.name} className="hover:bg-slate-50/60">
                        <td className="py-3.5 pr-3 font-semibold text-ink-800">
                          {isMain(c) ? c.name : <span className="inline-flex items-center gap-1.5 pl-3"><CornerDownRight className="h-3.5 w-3.5 text-slate-400" />{c.name}</span>}
                        </td>
                        <td className="py-3.5 pr-3 text-slate-500">{c.code}</td>
                        <td className="py-3.5 pr-3 text-ink-700">{isMain(c) ? <span className="text-slate-400">Main category</span> : c.parent}</td>
                        <td className="py-3.5 pr-3 text-ink-700">{c.description}</td>
                        <td className="py-3.5 pr-3 font-medium tabular-nums text-slate-700">{countOf(c.name)}</td>
                        <td className="py-3.5 pr-3">
                          <button data-feedback="off" onClick={() => { void saveCat({ ...c, active: !c.active }).then(() => flash(c.active ? "Category disabled" : "Category enabled"), () => flash("Couldn't update the category")); }} className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${c.active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{c.active ? "Active" : "Inactive"}</button>
                        </td>
                        <td className="py-3.5 pr-1">
                          <div className="flex items-center justify-end gap-1">
                            <button data-feedback="off" onClick={() => setEditCat(c)} className="grid h-8 w-8 place-items-center rounded-lg text-brand-500 transition hover:bg-brand-50" title="Edit"><Pencil className="h-4 w-4" /></button>
                            <button data-feedback="off" onClick={() => setPendingDelete({ label: c.name, onConfirm: () => { void catStore.remove(c.id).then(() => flash("Category removed")); } })} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 transition hover:bg-red-50 hover:text-red-600" title="Remove"><Trash2 className="h-4 w-4" /></button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filteredCats.length === 0 && <tr><td colSpan={7} className="py-8 text-center text-sm text-slate-400">{catStore.isLoading ? "Loading…" : catStore.isError ? "Couldn't load the categories." : cats.length ? "No categories match." : "No categories yet. Add one with Add Category."}</td></tr>}
                  </tbody>
                </table>
              </div>
              <Pager showing={filteredCats.length} total={cats.length} />
            </>
          )}

          {tab === "units" && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead><tr className="border-b border-slate-200 text-left"><th className={th}>Unit</th><th className={th}>Code</th><th className={th}>Description</th><th className={th}>Status</th><th className={`${th} text-right`}>Actions</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {units.map((u) => (
                    <tr key={u.id} data-unit={u.name} className="hover:bg-slate-50/60">
                      <td className="py-3.5 pr-3 font-medium text-ink-800">{u.name}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{u.code}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{u.description || "—"}</td>
                      <td className="py-3.5 pr-3"><StatusPill active={u.active} /></td>
                      <td className="py-3.5 pr-1">
                        <RowActions name={u.name} onEdit={() => setEditUnit(u)} onRemove={() => setPendingDelete({ label: u.name, onConfirm: () => { void unitStore.remove(u.id).then(() => flash("Unit removed")); } })} />
                      </td>
                    </tr>
                  ))}
                  {units.length === 0 && <tr><td colSpan={5} className="py-8 text-center text-sm text-slate-400">{unitStore.isLoading ? "Loading…" : "No units yet. Manage Product offers the standard units until you add your own."}</td></tr>}
                </tbody>
              </table>
            </div>
          )}
          {tab === "suppliers" && (
            <div className="overflow-x-auto">
              {/* Email, Status and Edit / Delete on every row (sheet round 11, BUG-140). */}
              <table className="w-full min-w-[820px] text-sm">
                <thead><tr className="border-b border-slate-200 text-left"><th className={th}>Name</th><th className={th}>Contact</th><th className={th}>Email</th><th className={th}>Category</th><th className={th}>Status</th><th className={`${th} text-right`}>Actions</th></tr></thead>
                <tbody className="divide-y divide-slate-100">
                  {suppliers.map((s) => (
                    <tr key={s.id} data-supplier={s.name} className="hover:bg-slate-50/60">
                      <td className="py-3.5 pr-3 font-medium text-ink-800">
                        {s.name}
                        {s.gst && <span className="block text-xs font-normal text-slate-400">GST {s.gst}</span>}
                      </td>
                      <td className="py-3.5 pr-3 text-ink-700">{s.contact}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{s.email || "—"}</td>
                      <td className="py-3.5 pr-3">{s.category && <span className="inline-flex rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">{s.category}</span>}</td>
                      <td className="py-3.5 pr-3"><StatusPill active={s.active} /></td>
                      <td className="py-3.5 pr-1">
                        <RowActions name={s.name} onEdit={() => setEditSupplier(s)} onRemove={() => setPendingDelete({ label: s.name, onConfirm: () => { void supplierStore.remove(s.id).then(() => flash("Supplier removed")); } })} />
                      </td>
                    </tr>
                  ))}
                  {suppliers.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-sm text-slate-400">{supplierStore.isLoading ? "Loading…" : "No suppliers yet. Suppliers added here can be picked as the vendor on a purchase order."}</td></tr>}
                </tbody>
              </table>
            </div>
          )}
        </Card>

      </div>

      {/* Setup Notes */}
      <Card className="mt-6">
        <h3 className="mb-4 text-base font-bold text-brand-700">Setup Notes</h3>
        <div className="grid gap-4 sm:grid-cols-3">
          {SETUP_NOTES.map((n) => (
            <div key={n.text} className="flex items-center gap-3">
              <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${n.tint}`}>{n.icon}</span>
              <p className="text-sm text-ink-700">{n.text}</p>
            </div>
          ))}
        </div>
      </Card>

      {modal && tab === "categories" && (
        <CategoryModal parents={parentOptions} onClose={() => setModal(false)}
          onSave={async (v) => {
            const name = v.name.trim().replace(/\s+/g, " ");
            const code = v.code.trim().toUpperCase();
            const why = nameProblem(name, "Category name", 60);  // BUG-266
            if (why) throw new Error(why);
            const codeWhy = codeProblem(code);
            if (codeWhy) throw new Error(codeWhy);
            if (nameTaken(name)) throw new Error("A category with that name already exists.");
            if (v.parent && v.parent.toLowerCase() === name.toLowerCase()) throw new Error("A category cannot be its own parent.");
            if (v.parent && !parentOptions.includes(v.parent)) throw new Error("Pick the parent from the list of main categories.");
            if (v.description.trim().length > 250) throw new Error("The description can be at most 250 characters.");
            await catStore.create({ name, parent: v.parent, description: v.description.trim(), enabled: true, code: code || name.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase() } as CategoryData);
            setModal(false); flash(v.parent ? `Subcategory added under ${v.parent}` : "Category added");
          }}
        />
      )}

      {(modal && tab === "units") || editUnit ? (
        <UnitModal initial={editUnit} onClose={() => { setModal(false); setEditUnit(null); }}
          onSave={async (v) => {
            await saveUnit(v, editUnit);
            flash(editUnit ? "Unit updated" : "Unit added");
            setModal(false); setEditUnit(null);
          }}
        />
      ) : null}

      {(modal && tab === "suppliers") || editSupplier ? (
        <SupplierModal initial={editSupplier} categories={invent.categories.names} onClose={() => { setModal(false); setEditSupplier(null); }}
          onSave={async (v) => {
            await saveSupplier(v, editSupplier);
            flash(editSupplier ? "Supplier updated" : "Supplier added");
            setModal(false); setEditSupplier(null);
          }}
        />
      ) : null}

      {editCat && (
        <FormModal
          title="Edit Category"
          subtitle={`Update details for ${editCat.name}.`}
          submitLabel="Save Changes"
          fields={[
            { name: "name", label: "Category Name", required: true, defaultValue: editCat.name },
            { name: "code", label: "Code", defaultValue: editCat.code, placeholder: "e.g. STAT" },
            {
              name: "parent", label: "Parent Category", type: "select",
              // The current parent stays on offer even if it is no longer a
              // category, so opening the editor never changes it by itself.
              options: [NO_PARENT, ...Array.from(new Set([editCat.parent, ...parentOptions])).filter((p) => p && p !== editCat.name)],
              defaultValue: editCat.parent || NO_PARENT,
            },
            { name: "description", label: "Description", type: "textarea", defaultValue: editCat.description, full: true },
          ]}
          onClose={() => setEditCat(null)}
          onSubmit={(v) => {
            const name = (v.name ?? "").trim() || editCat.name;
            const code = ((v.code ?? "").trim() || name.replace(/[^A-Za-z0-9]/g, "").slice(0, 4)).toUpperCase();
            const parent = !v.parent || v.parent === NO_PARENT ? "" : v.parent;
            // An edited name is held to the same rule as a new one (BUG-266).
            const why = name === editCat.name ? null : nameProblem(name, "Category name", 60);
            if (why) { flash(why); return; }
            const codeWhy = code === editCat.code ? null : codeProblem(code);
            if (codeWhy) { flash(codeWhy); return; }
            if (nameTaken(name, editCat.id)) { flash("A category with that name already exists"); return; }
            if (parent && parent.toLowerCase() === name.toLowerCase()) { flash("A category cannot be its own parent"); return; }
            // Two levels: a category with subcategories of its own stays a main category (BUG-135).
            if (parent && parent !== editCat.parent && cats.some((c) => c.id !== editCat.id && c.parent.toLowerCase() === editCat.name.toLowerCase())) {
              flash(`${editCat.name} has subcategories, so it stays a main category`); return;
            }
            const target = editCat;
            setEditCat(null);
            void saveCat({ ...target, name, code, parent, description: (v.description ?? "").trim() })
              .then(() => flash("Category updated"), (e) => flash(e instanceof Error ? e.message : "Couldn't update the category"));
          }}
        />
      )}

      {pendingDelete && (
        <ConfirmModal
          title="Delete item"
          message={<>Are you sure you want to delete <span className="font-semibold text-ink-800">{pendingDelete.label}</span>? This action cannot be undone.</>}
          confirmLabel="Delete"
          confirmIcon={<Trash2 className="h-4 w-4" />}
          tone="danger"
          onClose={() => setPendingDelete(null)}
          onConfirm={() => { pendingDelete.onConfirm(); setPendingDelete(null); }}
        />
      )}

      {toast && <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-medium text-white shadow-lg">{toast}</div>}
    </>
  );
}

function Pager({ showing, total }: { showing: number; total: number }) {
  return (
    // Every row is on the page, so there is no pager — it used to show one whose
    // buttons did nothing.
    <div className="mt-4 text-sm text-slate-500">
      <span>Showing {showing} of {total} entries</span>
    </div>
  );
}

const UNIT_DESC_MAX = 200;

/** A setup list row's stored fields, without the id the list adds. */
function storedData(rows: { id: string }[], id: string): Record<string, unknown> {
  const row = rows.find((r) => r.id === id);
  return row ? Object.fromEntries(Object.entries(row).filter(([k]) => k !== "id")) : {};
}
const SUPPLIER_ADDRESS_MAX = 250;

type CategoryForm = { name: string; code: string; parent: string; description: string };
type UnitForm = { name: string; code: string; description: string; status: string };
type SupplierForm = { name: string; contact: string; email: string; address: string; gst: string; category: string; status: string };

function StatusPill({ active }: { active: boolean }) {
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{active ? "Active" : "Inactive"}</span>;
}

function RowActions({ name, onEdit, onRemove }: { name: string; onEdit: () => void; onRemove: () => void }) {
  return (
    <div className="flex items-center justify-end gap-1">
      <button data-feedback="off" onClick={onEdit} aria-label={`Edit ${name}`} className="grid h-8 w-8 place-items-center rounded-lg text-brand-500 transition hover:bg-brand-50" title="Edit"><Pencil className="h-4 w-4" /></button>
      <button data-feedback="off" onClick={onRemove} aria-label={`Delete ${name}`} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 transition hover:bg-red-50 hover:text-red-600" title="Delete"><Trash2 className="h-4 w-4" /></button>
    </div>
  );
}

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-xs font-medium text-slate-500">{children}{req && <span className="text-red-500"> *</span>}</label>;
}

/** The pop-up frame the three forms share: title, body, error line and the two buttons. */
function SetupModal({ title, desc, icon, submitLabel, onClose, onSubmit, children }: {
  title: string; desc: string; icon: React.ReactNode; submitLabel: string;
  onClose: () => void; onSubmit: () => Promise<void>; children: React.ReactNode;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      await onSubmit();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <form noValidate onSubmit={submit} onChange={() => error && setError("")} className="relative z-10 max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-50 text-brand-600">{icon}</span>
            <div><h2 className="text-lg font-bold text-ink-900">{title}</h2><p className="mt-0.5 text-sm text-slate-500">{desc}</p></div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 px-6 py-5">
          {children}
          {error && <p role="alert" className="text-sm font-medium text-red-600">{error}</p>}
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-6 py-4">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={busy} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"><Plus className="h-4 w-4" /> {submitLabel}</button>
        </div>
      </form>
    </div>
  );
}

/**
 * The one form for a category and a subcategory (sheet round 11, BUG-135):
 * Parent Category "No Parent" makes a main category; picking a main category
 * makes a subcategory of it.
 */
function CategoryModal({ parents, onClose, onSave }: { parents: string[]; onClose: () => void; onSave: (v: CategoryForm) => Promise<void> }) {
  const [v, setV] = useState<CategoryForm>({ name: "", code: "", parent: "", description: "" });
  const set = (k: keyof CategoryForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((p) => ({ ...p, [k]: e.target.value }));
  return (
    <SetupModal title={v.parent ? "Add Subcategory" : "Add Category"} desc="One form for both: choose a parent to make a subcategory." icon={<Layers className="h-5 w-5" />}
      submitLabel={v.parent ? "Add Subcategory" : "Add Category"} onClose={onClose}
      onSubmit={() => { if (!v.name.trim()) throw new Error("Category name is required."); return onSave(v); }}>
      <div>
        <Lbl req>Category Name</Lbl>
        <input autoFocus value={v.name} maxLength={60} onChange={set("name")} placeholder="e.g. Cleaning Supplies" className={inp} />
      </div>
      <div>
        <Lbl>Parent Category</Lbl>
        <select value={v.parent} onChange={set("parent")} aria-label="Parent Category" className={inp}>
          <option value="">{NO_PARENT}</option>
          {parents.map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
        <p className="mt-1.5 text-xs text-slate-500">
          {v.parent ? `Creates a subcategory under ${v.parent}.` : parents.length ? "Creates a main category. Pick a main category above to create a subcategory under it." : "Creates a main category. Subcategories go under main categories once you have one."}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <div><Lbl>Code</Lbl><input value={v.code} maxLength={10} onChange={(e) => setV((p) => ({ ...p, code: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") }))} placeholder="e.g. CLN" className={inp} /></div>
        <div><Lbl>Description</Lbl><input value={v.description} maxLength={250} onChange={set("description")} placeholder="Short description" className={inp} /></div>
      </div>
    </SetupModal>
  );
}

/** Add or edit a unit: name, code, description and Active / Inactive (sheet round 11, BUG-137). */
function UnitModal({ initial, onClose, onSave }: { initial: Unit | null; onClose: () => void; onSave: (v: UnitForm) => Promise<void> }) {
  const [v, setV] = useState<UnitForm>(() => initial
    ? { name: initial.name, code: initial.code, description: initial.description, status: initial.active ? "Active" : "Inactive" }
    : { name: "", code: "", description: "", status: "Active" });
  const set = (k: keyof UnitForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((p) => ({ ...p, [k]: e.target.value }));
  return (
    <SetupModal title={initial ? "Edit Unit" : "Add Unit"} desc={initial ? `Update details for ${initial.name}.` : "A unit Manage Product can measure a product in."} icon={<Ruler className="h-5 w-5" />}
      submitLabel={initial ? "Save Changes" : "Add Unit"} onClose={onClose}
      onSubmit={() => {
        if (!v.name.trim()) throw new Error("Unit name is required.");
        if (!v.code.trim()) throw new Error("Unit code is required.");
        return onSave(v);
      }}>
      <div className="grid grid-cols-2 gap-4">
        <div><Lbl req>Unit Name</Lbl><input autoFocus value={v.name} maxLength={30} onChange={set("name")} placeholder="e.g. Packet" className={inp} /></div>
        <div><Lbl req>Code</Lbl><input value={v.code} maxLength={10} onChange={set("code")} placeholder="e.g. PKT" className={inp} /></div>
      </div>
      <div><Lbl>Description</Lbl><textarea rows={2} value={v.description} maxLength={UNIT_DESC_MAX} onChange={set("description")} placeholder="e.g. A sealed packet of 10" className={inp} /></div>
      <div>
        <Lbl req>Status</Lbl>
        <select value={v.status} onChange={set("status")} aria-label="Status" className={inp}>{SETUP_STATUSES.map((x) => <option key={x}>{x}</option>)}</select>
        <p className="mt-1.5 text-xs text-slate-500">An inactive unit is not offered for new products; products already in it keep it.</p>
      </div>
    </SetupModal>
  );
}

/**
 * Add or edit a supplier (sheet round 11, BUG-138/139): a mobile number that
 * takes digits only, 10 to 12 of them; optional email, address and GST
 * number; and a status that starts at Active.
 */
function SupplierModal({ initial, categories, onClose, onSave }: { initial: Supplier | null; categories: string[]; onClose: () => void; onSave: (v: SupplierForm) => Promise<void> }) {
  const [v, setV] = useState<SupplierForm>(() => initial
    ? { name: initial.name, contact: initial.contact.replace(/\D/g, ""), email: initial.email, address: initial.address, gst: initial.gst, category: initial.category, status: initial.active ? "Active" : "Inactive" }
    : { name: "", contact: "", email: "", address: "", gst: "", category: "", status: "Active" });
  const set = (k: keyof SupplierForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setV((p) => ({ ...p, [k]: e.target.value }));
  const categoryOptions = v.category && !categories.includes(v.category) ? [...categories, v.category] : categories;
  return (
    <SetupModal title={initial ? "Edit Supplier" : "Add Supplier"} desc={initial ? `Update details for ${initial.name}.` : "A vendor purchase orders can be raised against."} icon={<Boxes className="h-5 w-5" />}
      submitLabel={initial ? "Save Changes" : "Add Supplier"} onClose={onClose}
      onSubmit={() => { if (!v.name.trim()) throw new Error("Supplier name is required."); return onSave(v); }}>
      <div><Lbl req>Supplier Name</Lbl><input autoFocus value={v.name} maxLength={80} onChange={set("name")} placeholder="e.g. City Stationers" className={inp} /></div>
      <div className="grid grid-cols-2 gap-4">
        <div>
          <Lbl req>Mobile Number</Lbl>
          {/* Digits only, however it is typed or pasted (BUG-138). */}
          <input value={v.contact} inputMode="numeric" maxLength={SUPPLIER_CONTACT_MAX} aria-label="Mobile Number"
            onChange={(e) => setV((p) => ({ ...p, contact: e.target.value.replace(/\D/g, "").slice(0, SUPPLIER_CONTACT_MAX) }))}
            placeholder="10 to 12 digits" className={inp} />
        </div>
        <div><Lbl>Email Address</Lbl><input type="email" value={v.email} maxLength={120} onChange={set("email")} placeholder="e.g. sales@citystationers.in" className={inp} /></div>
      </div>
      <div><Lbl>Address</Lbl><textarea rows={2} value={v.address} maxLength={SUPPLIER_ADDRESS_MAX} onChange={set("address")} placeholder="Shop, street, city" className={inp} /></div>
      <div className="grid grid-cols-2 gap-4">
        <div><Lbl>GST Number</Lbl><input value={v.gst} maxLength={15} aria-label="GST Number" onChange={(e) => setV((p) => ({ ...p, gst: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") }))} placeholder="e.g. 27AAPFU0939F1ZV" className={inp} /></div>
        <div><Lbl req>Status</Lbl><select value={v.status} onChange={set("status")} aria-label="Status" className={inp}>{SETUP_STATUSES.map((x) => <option key={x}>{x}</option>)}</select></div>
      </div>
      <div><Lbl>Category</Lbl><select value={v.category} onChange={set("category")} aria-label="Category" className={inp}><option value="">{categoryOptions.length ? "No category" : "No categories yet"}</option>{categoryOptions.map((x) => <option key={x}>{x}</option>)}</select></div>
    </SetupModal>
  );
}
