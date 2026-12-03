"use client";

import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";

/**
 * Read/write access to `/api/erp/records/<module>`, the generic tenant-scoped
 * JSONB store the ERP exposes for screens that have no table of their own.
 *
 * The staff portal uses it for Online Class, whose rows the principal portal
 * writes through the same endpoint — one store, both portals. `data` is
 * free-form per module: the screens own the shape (see `OnlineClassData` in
 * @skolar/api). Anything that grows real relationships or reporting should
 * graduate to a table.
 *
 * Mirrors the principal portal's copy. The two portals are separate Next apps
 * with no shared React layer, so a hook cannot live in one and be imported by
 * the other; the shape they agree on lives in @skolar/api instead.
 */
export type ModuleRow<T> = { id: string; data: T; created_at: string | null };

export function useModuleRecords<T extends Record<string, unknown>>(module: string) {
  const qc = useQueryClient();
  const key = ["records", module];

  const q = useQuery({ queryKey: key, queryFn: () => api.moduleRecords(module) });
  const invalidate = () => qc.invalidateQueries({ queryKey: key });

  const createMut = useMutation({
    mutationFn: (data: T) => api.createModuleRecord(module, data),
    onSuccess: invalidate,
  });
  const updateMut = useMutation({
    mutationFn: ({ id, data }: { id: string; data: T }) => api.updateModuleRecord(module, id, data),
    onSuccess: invalidate,
  });
  const deleteMut = useMutation({
    mutationFn: (id: string) => api.deleteModuleRecord(module, id),
    onSuccess: invalidate,
  });

  // Newest first — these screens all list most-recently-added at the top.
  const rows = useMemo(
    () => ((q.data ?? []) as ModuleRow<T>[]).slice().sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? "")),
    [q.data],
  );

  return {
    rows,
    isLoading: q.isLoading,
    isError: q.isError,
    create: createMut.mutateAsync,
    update: updateMut.mutateAsync,
    remove: deleteMut.mutateAsync,
    saving: createMut.isPending || updateMut.isPending || deleteMut.isPending,
  };
}

/** Formats a stored timestamp the way these lists show "Created". */
export function fmtCreated(iso: string | null) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-GB", {
      day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
    });
  } catch { return iso; }
}
