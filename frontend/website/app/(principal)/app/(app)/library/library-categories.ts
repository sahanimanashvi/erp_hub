import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";

/**
 * The book categories the school made in Setup > Library Setup, the only ones
 * a book form offers (Principal TEST 2 BUG-046 / BUG-048).
 *
 * The Book Catalog offered a built-in list (Textbook, Fiction, Magazine ...)
 * and never these, and the Library page fell back to another built-in list
 * when the school had made none. Both lists are gone; the API holds a new or
 * changed category to the school's list as well.
 *
 * Same query key as Library Setup, so a category saved there shows here at once.
 */
export type LibrarySettingsDoc = { cats?: Array<{ name?: string }>; loanDays?: string | number; members?: Array<{ type?: string; maxDays?: number }> };

export function categoryNames(doc?: LibrarySettingsDoc | null): string[] {
  const names = (Array.isArray(doc?.cats) ? doc.cats : [])
    .map((c) => (typeof c?.name === "string" ? c.name.trim() : ""))
    .filter(Boolean);
  return Array.from(new Set(names));
}

export function useLibrarySettings() {
  return useQuery({
    queryKey: ["setting", "library_settings"],
    queryFn: () => api.getLibrary<LibrarySettingsDoc>("library_settings"),
    retry: false,
  });
}

export function useLibraryCategories(): { names: string[]; loading: boolean } {
  const q = useLibrarySettings();
  const names = useMemo(() => categoryNames(q.data?.value), [q.data]);
  return { names, loading: q.isLoading };
}

/** A book's own category stays on offer while it is being edited, even if the school no longer lists it. */
export function withCurrent(names: string[], current?: string | null): string[] {
  const c = (current ?? "").trim();
  return c && !names.some((n) => n.toLowerCase() === c.toLowerCase()) ? [...names, c] : names;
}

export const NO_CATEGORIES_HINT = "No categories yet: add them under Setup > Library Setup.";
