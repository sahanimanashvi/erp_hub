"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, ApiClientError } from "@skolar/api";

/**
 * Shared helpers for the Fees Management + Payments screens.
 *
 * Money on the wire is a string ("2500.00"); every screen parses it once here.
 * What a class pays is set on Fee Structure (the fee engine); its fee heads are
 * the names a one-off fee is raised under.
 */

export const inr = (n: number) => `₹${(Math.round(n * 100) / 100).toLocaleString("en-IN")}`;
export const num = (v: string | number | null | undefined) => Number(v) || 0;

/** The module-records stores behind Transport Fee Type / Transport Fee Manage. */
export const TRANSPORT_FEE_TYPE_MODULE = "fee-transport-fee-type";
export const TRANSPORT_FEE_MODULE = "fee-transport-fee";

/** The school's fee heads (Fee Structure > fee heads), active ones, in their order. */
export function useFeeHeads() {
  const q = useQuery({ queryKey: ["fee-components"], queryFn: () => api.feeComponents() });
  const names = useMemo(
    () => (q.data ?? []).filter((c) => c.is_active).sort((x, y) => x.display_order - y.display_order).map((c) => c.name),
    [q.data],
  );
  return { names, isLoading: q.isLoading, isError: q.isError };
}

/** The most one invoice or payment can hold: the API stores money as numeric(10, 2)
 *  and refuses more (sheet round 9, BUG-41). */
export const MAX_AMOUNT = 99999999.99;

/** Validate a money field typed by a person. Returns the parsed value or the message to show. */
export function parseAmount(raw: string, opts: { max?: number; label?: string } = {}): { ok: true; value: number } | { ok: false; error: string } {
  const label = opts.label ?? "Amount";
  const t = raw.trim().replace(/[₹,\s]/g, "");
  if (!t) return { ok: false, error: `${label} is required` };
  if (!/^\d+(\.\d{1,2})?$/.test(t)) {
    return { ok: false, error: /^-/.test(t) ? `${label} cannot be negative` : `${label} must be a number (digits only)` };
  }
  const v = Number(t);
  if (!(v > 0)) return { ok: false, error: `${label} must be greater than zero` };
  if (opts.max != null && v > opts.max) return { ok: false, error: `${label} cannot exceed ${inr(opts.max)}` };
  return { ok: true, value: v };
}

/** The message a failed API call should show — a 422's field error, a 400/409's reason, else the fallback. */
export function apiErrorMessage(e: unknown, fallback = "Something went wrong. Please try again."): string {
  if (e instanceof ApiClientError) {
    const errs = (e.error.details as { errors?: { loc?: unknown[]; msg?: string }[] } | undefined)?.errors;
    if (Array.isArray(errs) && errs.length > 0) {
      const first = errs[0]!;
      const field = Array.isArray(first.loc) ? String(first.loc[first.loc.length - 1] ?? "") : "";
      const msg = first.msg ?? "is invalid";
      return field ? `${field.charAt(0).toUpperCase()}${field.slice(1)}: ${msg}` : msg;
    }
    if (e.error.message && e.error.code !== "unknown") return e.error.message;
  }
  if (e instanceof Error && e.message) return e.message;
  return fallback;
}

/** The fee head of an invoice — the part of the title before " — ". */
export const invoiceHead = (title: string) => (title.split(" — ")[0] ?? title).trim();

// ---- receipts ---------------------------------------------------------------

/** The receipt number a payment is known by: the one the server issued (the
 *  school's REC… series), else the derived RCP/<id> older receipts carry. The
 *  same answer the counter slip, the receipt list, the day book and the audit
 *  log give, because the server decides it. */
export const receiptNo = (p: { id: string; receipt_no?: string | null }) =>
  p.receipt_no || `RCP/${p.id.slice(0, 8).toUpperCase()}`;

// One implementation for every portal and the printed invoice (shared-ui).
export { amountInWords } from "@skolar/ui";

/** Payment modes a cashier can pick, with the reference each one captures. */
export const PAYMENT_MODES: { value: string; label: string; refLabel: string | null; refPlaceholder?: string }[] = [
  { value: "cash", label: "Cash", refLabel: null },
  { value: "cheque", label: "Cheque", refLabel: "Cheque No. / Bank", refPlaceholder: "e.g. 123456 · HDFC Bank" },
  { value: "upi", label: "UPI / Online", refLabel: "Transaction ID (UTR)", refPlaceholder: "e.g. 4152XXXXXX9021" },
  { value: "card", label: "Card", refLabel: "Card (last 4) / Approval code", refPlaceholder: "e.g. **** 4321 · A1B2C3" },
  { value: "bank", label: "Bank Transfer", refLabel: "Bank Reference / UTR", refPlaceholder: "e.g. NEFT UTR" },
];
export const modeLabel = (v: string) => PAYMENT_MODES.find((m) => m.value === v)?.label ?? (v === "online" ? "Online" : v);

// ---- fee plans (Setup → Fee Structure) --------------------------------------

export const DEFAULT_FEE_PLANS = ["REGULAR", "CONCESSION"];

/** Plan names saved on Setup → Fee Structure, merged with the built-in defaults. */
export function useFeePlanNames(): string[] {
  const q = useQuery({ queryKey: ["setting", "fee_setup_config"], queryFn: () => api.getSetting("fee_setup_config") });
  return useMemo(() => {
    const v = q.data?.value as { plans?: { name?: string }[] } | undefined;
    const own = (v?.plans ?? []).map((p) => String(p.name ?? "").trim()).filter(Boolean);
    return Array.from(new Set([...own, ...DEFAULT_FEE_PLANS]));
  }, [q.data]);
}

// ---- what an invoice is worth, and what to call it --------------------------

/**
 * The invoices that count as money, i.e. everything the school has not voided.
 *
 * A cancelled invoice stays in the list - it is part of the record - but out of
 * every sum. Screens that reduced over the raw list told the same story twice
 * with different numbers: the student profile's Fees card read ₹900 more than
 * the invoice register for a student whose transport invoice had been cancelled
 * (STU-077), the same way the pupil's own Dashboard did (SP-118).
 */
export const liveInvoices = <T extends { status: string }>(invoices: T[]): T[] =>
  invoices.filter((i) => i.status !== "cancelled");

/**
 * What the invoice register calls an invoice.
 *
 * "pending" is the stored status of anything unpaid, so a screen showing it raw
 * called an invoice pending while the register called it Overdue. Overdue is
 * worked out from the due date, never stored.
 */
export function deriveInvoiceStatus(inv: { status: string; due_date?: string | null }): string {
  if (inv.status === "cancelled") return "Cancelled";
  if (inv.status === "paid") return "Paid";
  if (inv.status === "partial") return "Partial";
  return inv.due_date && new Date(inv.due_date) < new Date() ? "Overdue" : "Pending";
}
