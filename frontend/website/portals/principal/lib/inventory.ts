"use client";

import { useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useModuleRecords } from "@principal/lib/records";

/**
 * The Product Inventory module's single source of truth.
 *
 * Categories, products, custom fields and the two stock movement books each live
 * in the generic per-school record store (`/api/erp/records/<module>`). Before
 * this, Product Inventory In / Out pushed rows into `useState` and Product Stock
 * printed five invented balances, so a receipt never changed a stock figure and
 * nothing could tell whether a product had any copies at all.
 *
 * `stockOf` is the only definition of "how many are on the shelf": opening (the
 * product's own opening quantity) + every IN − every OUT. Product Inventory Out
 * refuses to take more than that, which is what keeps stock from going negative.
 */
export const INV_CATEGORY_MODULE = "inv-category";
export const INV_PRODUCT_MODULE = "inv-product";
export const INV_FIELD_MODULE = "inv-field";
export const INV_STOCK_IN_MODULE = "inv-stock-in";
export const INV_STOCK_OUT_MODULE = "inv-stock-out";

export type CategoryData = { name: string; parent: string; description?: string; enabled: boolean };
export type ProductData = {
  name: string; code: string; category: string; parentCategory?: string;
  mrp: number; rate: number; opening?: number; unit?: string; brand?: string;
  barcode?: string; description?: string; enabled: boolean;
  /** A small image as a data URL, from PhotoPicker. */
  image?: string;
  /** Values captured for the custom fields defined under Product Additional Fields. */
  extra?: Record<string, string>;
};
export type FieldData = { label: string; type: string; dataType: string; category: string; required: boolean; tabIndex?: string; enabled: boolean; visibleAdd?: boolean; visibleView?: boolean; options?: string[] };
export type MovementData = { product: string; category: string; qty: number; mode: string; orderId?: string; description?: string; date: string;
  /** Set by the server when the product was deleted. */
  retired?: boolean };

/** "2026-09-15T10:04:00Z" / "2026-09-15" → "15 Sep, 2026". */
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function fmtInvDate(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? "");
  if (!m) return iso || "—";
  return `${m[3]} ${MONTHS[Number(m[2]) - 1] ?? ""}, ${m[1]}`;
}
export function nowIso(): string {
  return new Date().toISOString();
}

export type Category = { id: string; name: string; parent: string; enabled: boolean };
export type Product = { id: string; name: string; code: string; category: string; parentCategory: string; mrp: number; rate: number; opening: number; enabled: boolean; data: ProductData };

/** Categories defined by the school (enabled ones first in `names`). */
export function useProductCategories() {
  const store = useModuleRecords<CategoryData>(INV_CATEGORY_MODULE);
  const categories = useMemo<Category[]>(
    () => store.rows.map((r) => ({
      id: r.id, name: String(r.data.name ?? ""), parent: String(r.data.parent ?? ""), enabled: r.data.enabled !== false,
    })).filter((c) => c.name),
    [store.rows],
  );
  const names = useMemo(() => Array.from(new Set(categories.filter((c) => c.enabled).map((c) => c.name))), [categories]);
  return { ...store, categories, names };
}

/** A category in the one category master, with where it sits. */
export type MasterCategory = Category & { code: string; description: string; isMain: boolean };

/**
 * THE category master (sheet round 11, BUG-135/141/154): the `inv-category`
 * rows kept under Inventory Setup → Categories. Product Creation, the
 * Inventory register, Additional Fields and Purchase Orders all pick from
 * here; there is no second category list.
 *
 * A category with no parent is a main category; one whose parent is another
 * category is a subcategory of it. A row whose parent names no category any
 * more (an older row) counts as a main category, so it is never lost.
 *
 * - `names`: every enabled category, main ones first, each followed by its subcategories.
 * - `mainNames`: enabled main categories.
 * - `subcategoriesOf(main)`: enabled subcategories of that main category.
 * - `mainOf(name)`: the main category a category files under ("" when unknown).
 */
export function useCategoryMaster() {
  const store = useModuleRecords<CategoryData & { code?: string }>(INV_CATEGORY_MODULE);
  const categories = useMemo<MasterCategory[]>(() => {
    const raw = store.rows.map((r) => ({
      id: r.id, name: String(r.data.name ?? "").trim(), parent: String(r.data.parent ?? "").trim(),
      enabled: r.data.enabled !== false, code: String(r.data.code ?? "").toUpperCase(), description: String(r.data.description ?? ""),
    })).filter((c) => c.name);
    const known = new Set(raw.map((c) => c.name.toLowerCase()));
    return raw.map((c) => ({ ...c, isMain: !c.parent || !known.has(c.parent.toLowerCase()) || c.parent.toLowerCase() === c.name.toLowerCase() }));
  }, [store.rows]);
  const enabled = categories.filter((c) => c.enabled);
  const byName = (a: MasterCategory, b: MasterCategory) => a.name.localeCompare(b.name);
  const mains = enabled.filter((c) => c.isMain).sort(byName);
  const subsOf = (main: string) => enabled.filter((c) => !c.isMain && c.parent.toLowerCase() === main.trim().toLowerCase()).sort(byName);
  const names = Array.from(new Set([
    ...mains.flatMap((m) => [m.name, ...subsOf(m.name).map((x) => x.name)]),
    ...enabled.map((c) => c.name), // a subcategory under a disabled main still shows
  ]));
  const mainOf = (name: string) => {
    const c = categories.find((x) => x.name.toLowerCase() === name.trim().toLowerCase());
    if (!c) return "";
    return c.isMain ? c.name : (categories.find((x) => x.name.toLowerCase() === c.parent.toLowerCase())?.name ?? c.parent);
  };
  return {
    ...store, categories, names,
    mainNames: mains.map((c) => c.name),
    subcategoriesOf: (main: string) => subsOf(main).map((c) => c.name),
    mainOf,
  };
}

/**
 * Products plus the stock book. `stockOf(name)` is opening + IN − OUT, the
 * figure Product Stock shows and the one Product Inventory Out checks against.
 */
export function useInventory() {
  const categoriesQ = useProductCategories();
  const productsQ = useModuleRecords<ProductData>(INV_PRODUCT_MODULE);
  const stockInQ = useModuleRecords<MovementData>(INV_STOCK_IN_MODULE);
  const stockOutQ = useModuleRecords<MovementData>(INV_STOCK_OUT_MODULE);
  const qc = useQueryClient();

  // Deleting a product retires its movements on the server, so the copies held
  // here are out of date: without this a product re-created on the same page
  // read the old stock until a reload (INV-053).
  const removeProduct = async (id: string) => {
    const done = await productsQ.remove(id);
    await Promise.all([INV_STOCK_IN_MODULE, INV_STOCK_OUT_MODULE].map(
      (module) => qc.invalidateQueries({ queryKey: ["records", module] }),
    ));
    return done;
  };

  const products = useMemo<Product[]>(
    () => productsQ.rows.map((r) => ({
      id: r.id,
      name: String(r.data.name ?? ""),
      code: String(r.data.code ?? ""),
      category: String(r.data.category ?? ""),
      parentCategory: String(r.data.parentCategory ?? ""),
      mrp: Number(r.data.mrp) || 0,
      rate: Number(r.data.rate) || 0,
      opening: Number(r.data.opening) || 0,
      enabled: r.data.enabled !== false,
      data: r.data,
    })).filter((p) => p.name),
    [productsQ.rows],
  );
  const productNames = useMemo(() => products.filter((p) => p.enabled).map((p) => p.name), [products]);

  const totals = useMemo(() => {
    const inn = new Map<string, number>();
    const out = new Map<string, number>();
    // A movement of a deleted product stays in the register but counts for nothing:
    // a new product of the same name starts from its own opening quantity.
    for (const r of stockInQ.rows) {
      if (r.data.retired) continue;
      const k = String(r.data.product ?? "");
      inn.set(k, (inn.get(k) ?? 0) + (Number(r.data.qty) || 0));
    }
    for (const r of stockOutQ.rows) {
      if (r.data.retired) continue;
      const k = String(r.data.product ?? "");
      out.set(k, (out.get(k) ?? 0) + (Number(r.data.qty) || 0));
    }
    return { inn, out };
  }, [stockInQ.rows, stockOutQ.rows]);

  const openingOf = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products) m.set(p.name, (m.get(p.name) ?? 0) + p.opening);
    return (name: string) => m.get(name) ?? 0;
  }, [products]);

  const inOf = (name: string) => totals.inn.get(name) ?? 0;
  const outOf = (name: string) => totals.out.get(name) ?? 0;
  const stockOf = (name: string) => openingOf(name) + inOf(name) - outOf(name);
  const categoryOf = (name: string) => products.find((p) => p.name === name)?.category ?? "—";
  const unitOf = (name: string) => products.find((p) => p.name === name)?.data.unit ?? "";

  return {
    categories: categoriesQ,
    products, productNames,
    productStore: { ...productsQ, remove: removeProduct },
    stockIn: stockInQ,
    stockOut: stockOutQ,
    openingOf, inOf, outOf, stockOf, categoryOf, unitOf,
    isLoading: categoriesQ.isLoading || productsQ.isLoading || stockInQ.isLoading || stockOutQ.isLoading,
  };
}

/** Custom product fields defined under Product Additional Fields. */
export function useProductFields() {
  const store = useModuleRecords<FieldData>(INV_FIELD_MODULE);
  const fields = useMemo(
    () => store.rows
      .filter((r) => r.data.enabled !== false && String(r.data.label ?? "").trim())
      .map((r) => ({ id: r.id, ...r.data })),
    [store.rows],
  );
  return { ...store, fields };
}

/** The field types a person picks an answer from, so they need choices to offer. */
export const CHOICE_FIELD_TYPES = ["Dropdown", "Radio"];

/** "Hard, Soft, hard" -> ["Hard", "Soft"]: one entry per choice, however it was typed. */
export function parseFieldChoices(text: string): string[] {
  const seen = new Set<string>();
  return text.split(",").map((c) => c.trim()).filter((c) => {
    const key = c.toLowerCase();
    if (!c || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * A simple named list on Setup → Inventory (units, suppliers), backed by the
 * record store. The page kept these in `useState` seeded with constants, so
 * "Add" and "Remove" looked like they worked and were undone by a reload.
 */
export function useSetupList<T extends Record<string, unknown>>(module: string) {
  const store = useModuleRecords<T>(module);
  const rows = useMemo(() => store.rows.map((r) => ({ id: r.id, ...r.data })), [store.rows]);
  return { ...store, rows };
}
export const INV_UNIT_MODULE = "inv-unit";
export const INV_SUPPLIER_MODULE = "inv-supplier";

/** `status` "Inactive" takes a unit off the pickers; blank (older rows) is Active (sheet round 11, BUG-137). */
export type UnitData = { name: string; code: string; description?: string; status?: string };
/**
 * `contact` is the mobile number (10 to 12 digits). Email, address and GST
 * number are optional; `status` "Inactive" takes the supplier off the purchase
 * order picker, blank (older rows) is Active (sheet round 11, BUG-138/139).
 */
export type SupplierData = { name: string; contact: string; category: string; email?: string; address?: string; gst?: string; status?: string };

/** Active / Inactive, as a unit or supplier row stores it; anything but "Inactive" is active. */
export const SETUP_STATUSES = ["Active", "Inactive"];
export const isActiveStatus = (status: unknown) => String(status ?? "").trim() !== "Inactive";

/** A supplier's mobile: digits only, 10 to 12 of them (with a 91 prefix), as the API holds it (BUG-138). */
export const SUPPLIER_CONTACT_MIN = 10;
export const SUPPLIER_CONTACT_MAX = 12;
export function supplierContactProblem(contact: string): string | null {
  const v = contact.trim();
  if (!v) return "The supplier's mobile number is required.";
  if (!/^\d+$/.test(v)) return "The mobile number takes digits only.";
  if (v.length < SUPPLIER_CONTACT_MIN || v.length > SUPPLIER_CONTACT_MAX) return `The mobile number is ${SUPPLIER_CONTACT_MIN} to ${SUPPLIER_CONTACT_MAX} digits.`;
  return null;
}
/** Optional: blank is fine, anything else is a real address (BUG-139). */
export function supplierEmailProblem(email: string): string | null {
  const v = email.trim();
  return v && !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]{2,}$/.test(v) ? "Enter the email as name@example.com, or leave it blank." : null;
}
/** Optional: blank is fine, anything else is a 15-character GSTIN like 27AAPFU0939F1ZV (BUG-139). */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
export function supplierGstProblem(gst: string): string | null {
  const v = gst.trim().toUpperCase();
  return v && !GSTIN_PATTERN.test(v) ? "A GST number is 15 characters, like 27AAPFU0939F1ZV." : null;
}

/**
 * The parents a category can be filed under — the one list both Setup →
 * Inventory and Product Inventory → Product Category offer: the school's own
 * categories, and nothing else.
 * Four built-in names (BOOK, UNIFORM, CLOTH, STATIONERY) were offered beside an
 * empty Categories list, as if they existed (Principal BUG-264). `keep`: a
 * parent already on the record being edited stays on offer.
 */
export function parentCategoryOptions(names: string[], keep?: string): string[] {
  return Array.from(new Set([...names, ...(keep ? [keep] : [])])).filter(Boolean);
}

/**
 * Whether a unit can hold part of itself. Half a kilo is a quantity; half a Piece or
 * half a Packet is not. A school's own units are counted unless they name a measure.
 */
const MEASURE_UNIT = /^(kg|kgs|kilogram|kilo|g|gm|gram|l|ltr|litre|liter|ml|m|mtr|metre|meter)s?$/i;
export const wholeUnitsOnly = (unit: string) => !MEASURE_UNIT.test(unit.trim());

/** Offered by Manage Product only while the school has defined no units. */
export const BUILT_IN_UNITS = ["Piece", "Box", "Set", "Pair", "Dozen", "Kg", "Litre"];

/**
 * The units a product can be measured in: the school's own (Setup → Inventory →
 * Units), or the built-in list when it has defined none — `builtIn` says which,
 * so the picker can tell the user where their own units come from.
 */
export function useInventoryUnits() {
  const store = useModuleRecords<UnitData>(INV_UNIT_MODULE);
  const named = useMemo(() => store.rows.filter((r) => String(r.data.name ?? "").trim()), [store.rows]);
  // An Inactive unit is not offered for new entries (BUG-137); a record that
  // already uses it keeps it, as each picker keeps the value being edited.
  const own = useMemo(
    () => Array.from(new Set(named.filter((r) => isActiveStatus(r.data.status)).map((r) => String(r.data.name ?? "").trim()))),
    [named],
  );
  const builtIn = named.length === 0;
  return { names: builtIn ? BUILT_IN_UNITS : own, builtIn, isLoading: store.isLoading };
}

/**
 * Supplier names defined under Setup → Inventory → Suppliers. `names` is the
 * active ones, what a new purchase order offers; `all` is every supplier row,
 * Inactive ones included (BUG-139).
 */
export function useSuppliers() {
  const store = useModuleRecords<SupplierData>(INV_SUPPLIER_MODULE);
  const all = useMemo(
    () => store.rows.map((r) => ({ id: r.id, ...r.data, name: String(r.data.name ?? "").trim(), active: isActiveStatus(r.data.status) })).filter((r) => r.name),
    [store.rows],
  );
  const names = useMemo(() => Array.from(new Set(all.filter((r) => r.active).map((r) => r.name))), [all]);
  return { names, all, isLoading: store.isLoading, isError: store.isError };
}
