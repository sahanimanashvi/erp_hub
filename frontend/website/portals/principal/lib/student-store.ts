"use client";

import { useMemo } from "react";
import { useModuleRecords } from "@principal/lib/records";

/**
 * The Student Store (sheet round 11, BUG-152): what the school sells students
 * - uniforms, diaries, books - with a stock book of its own, kept apart from
 * School Inventory (Product, Product Inventory In / Out, Purchase Orders).
 *
 * Products: Store Products. Stock on the shelf is opening + every IN - every
 * OUT, as School Inventory counts it. An order delivered to a student is an
 * OUT of mode ORDER, and one taken back from Delivered an IN of mode RETURN;
 * erp-service writes both in the same transaction as the order and refuses a
 * delivery the shelf cannot cover (records.py, STORE_BOOK).
 */
export const STORE_PRODUCT_MODULE = "inv-store-product";
export const STORE_STOCK_IN_MODULE = "inv-store-stock-in";
export const STORE_STOCK_OUT_MODULE = "inv-store-stock-out";
export const STORE_ORDER_MODULE = "orders";

export type StoreProductData = {
  name: string; code?: string; category?: string; unit?: string;
  /** What a student pays for one. */
  price: number;
  /** What the store pays for one. */
  cost?: number;
  opening?: number;
  /** At or below this the product reads Low. */
  reorder?: number;
  status?: "Active" | "Inactive";
};
export type StoreMovementData = {
  product: string; category?: string; qty: number; mode: string; orderId?: string; storeOrderId?: string;
  description?: string; date: string; retired?: boolean;
};

export const STORE_ORDER_STATUSES = ["Pending", "Paid", "Delivered", "Cancelled"] as const;

export type StoreProduct = {
  id: string; name: string; code: string; category: string; unit: string;
  price: number; cost: number; opening: number; reorder: number; active: boolean;
};

export function useStudentStore() {
  const productsQ = useModuleRecords<StoreProductData>(STORE_PRODUCT_MODULE);
  const stockInQ = useModuleRecords<StoreMovementData>(STORE_STOCK_IN_MODULE);
  const stockOutQ = useModuleRecords<StoreMovementData>(STORE_STOCK_OUT_MODULE);

  const products = useMemo<StoreProduct[]>(
    () => productsQ.rows.map((r) => ({
      id: r.id,
      name: String(r.data.name ?? "").trim(),
      code: String(r.data.code ?? ""),
      category: String(r.data.category ?? ""),
      unit: String(r.data.unit ?? ""),
      price: Number(r.data.price) || 0,
      cost: Number(r.data.cost) || 0,
      opening: Number(r.data.opening) || 0,
      reorder: Number(r.data.reorder) || 0,
      active: r.data.status !== "Inactive",
    })).filter((p) => p.name),
    [productsQ.rows],
  );
  const productNames = useMemo(() => products.filter((p) => p.active).map((p) => p.name), [products]);

  const totals = useMemo(() => {
    const inn = new Map<string, number>();
    const out = new Map<string, number>();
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

  const productOf = (name: string) => products.find((p) => p.name === name);
  const openingOf = (name: string) => products.filter((p) => p.name === name).reduce((s, p) => s + p.opening, 0);
  const inOf = (name: string) => totals.inn.get(name) ?? 0;
  const outOf = (name: string) => totals.out.get(name) ?? 0;
  const stockOf = (name: string) => openingOf(name) + inOf(name) - outOf(name);

  return {
    products, productNames, productStore: productsQ,
    stockIn: stockInQ, stockOut: stockOutQ,
    productOf, openingOf, inOf, outOf, stockOf,
    isLoading: productsQ.isLoading || stockInQ.isLoading || stockOutQ.isLoading,
    isError: productsQ.isError || stockInQ.isError || stockOutQ.isError,
  };
}

/** A phone on a student's record as the 10-digit mobile an order keeps, or "". */
export function mobileOf(raw: string | null | undefined): string {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : "";
}
