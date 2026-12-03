"use client";

/**
 * The Online Class module's data access.
 *
 * Wraps `/api/erp/online-classes`, the module's own endpoints. Scoping lives on
 * the server: a teacher's list comes back as their own classes, a principal's as
 * the whole school. Nothing here filters, and nothing here could be bypassed.
 *
 * Mirrors the other portal's copy — the two are separate Next apps with no
 * shared React layer, so a hook cannot cross between them. What they agree on,
 * the shape of a class, lives in @skolar/api.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type OnlineClassInput, type OnlineClassRow } from "@skolar/api";

export function useOnlineClasses() {
  const qc = useQueryClient();
  const key = ["online-classes"];

  const q = useQuery({ queryKey: key, queryFn: () => api.onlineClasses() });
  const invalidate = () => qc.invalidateQueries({ queryKey: key });

  const createMut = useMutation({
    mutationFn: (body: OnlineClassInput) => api.createOnlineClass(body),
    onSuccess: invalidate,
  });
  const updateMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Partial<OnlineClassInput> }) =>
      api.updateOnlineClass(id, body),
    onSuccess: invalidate,
  });
  const deleteMut = useMutation({
    mutationFn: (id: string) => api.deleteOnlineClass(id),
    onSuccess: invalidate,
  });

  return {
    rows: (q.data ?? []) as OnlineClassRow[],
    isLoading: q.isLoading,
    isError: q.isError,
    create: createMut.mutateAsync,
    update: updateMut.mutateAsync,
    remove: deleteMut.mutateAsync,
    saving: createMut.isPending || updateMut.isPending || deleteMut.isPending,
  };
}

/** Formats a stored timestamp the way these screens show "Created". */
export function fmtCreated(iso: string | null) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-GB", {
      day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
    });
  } catch { return iso; }
}
