"use client";

import { useMemo } from "react";
import { useModuleRecords } from "@principal/lib/records";

/**
 * Income & Expense heads — one store (`fin-head` module records) shared by
 * Setup → Income & Expense Heads, Finance → Income And Expense Head, and the
 * head pickers on Record Finance Income / Expense. A head added in either
 * screen is selectable in the Finance module immediately.
 */
export const FIN_HEAD_MODULE = "fin-head";
export type FinanceHeadData = { name: string; type: string; code?: string; description?: string; enabled: boolean; createDate?: string };

/** Enabled head names of one type, merged (deduplicated) with a screen's built-in defaults. */
export function useFinanceHeadNames(type: "Income" | "Expense", defaults: string[] = []): string[] {
  const store = useModuleRecords<FinanceHeadData>(FIN_HEAD_MODULE);
  return useMemo(() => {
    const own = store.rows
      .filter((r) => (r.data.type ?? "").toLowerCase() === type.toLowerCase() && r.data.enabled !== false)
      .map((r) => r.data.name)
      .filter(Boolean);
    return Array.from(new Set([...own, ...defaults]));
  }, [store.rows, type, defaults]);
}
