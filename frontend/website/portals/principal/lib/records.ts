"use client";

import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";

/**
 * Persistence for the simple master-data screens (drivers, vehicles, stoppages,
 * heads, categories…).
 *
 * Those screens shipped with a `SEED` array in `useState`: Submit validated the
 * form and pushed a row into local state, so it looked like it saved and was
 * gone on refresh. This backs them with `/api/erp/records/<module>`, the generic
 * tenant-scoped JSONB store the ERP already exposes, so a row survives a reload
 * and is visible to every user of the school.
 *
 * `data` is free-form per module — the screen owns its own shape. Anything that
 * grows real relationships or reporting should graduate to its own table.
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
  const bulkDeleteMut = useMutation({
    mutationFn: (ids: string[]) => api.bulkDeleteModuleRecords(module, ids),
    onSuccess: invalidate,
  });

  // Newest first — these screens all list most-recently-added at the top. The id
  // breaks ties: two rows saved in the same millisecond would otherwise have no
  // defined order, so paging through the list could repeat or skip one of them.
  const rows = useMemo(
    () => ((q.data ?? []) as ModuleRow<T>[]).slice().sort((a, b) =>
      (b.created_at ?? "").localeCompare(a.created_at ?? "") || b.id.localeCompare(a.id)),
    [q.data],
  );

  return {
    rows,
    isLoading: q.isLoading,
    isError: q.isError,
    create: createMut.mutateAsync,
    update: updateMut.mutateAsync,
    remove: deleteMut.mutateAsync,
    /** Delete many at once; resolves to how many went and how many were refused. */
    removeMany: bulkDeleteMut.mutateAsync,
    removingMany: bulkDeleteMut.isPending,
    saving: createMut.isPending || updateMut.isPending || deleteMut.isPending || bulkDeleteMut.isPending,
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
