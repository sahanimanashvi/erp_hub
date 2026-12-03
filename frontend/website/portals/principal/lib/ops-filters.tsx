"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import type { FilterOption } from "@skolar/ui";

/**
 * Small pieces the operations lists (admissions, billing, library, transport…)
 * share on top of the @skolar/ui filter bar: a date box styled like the
 * FilterSelects beside it, and "the distinct values among these rows" for
 * client-side filters whose choices should only be values that exist.
 */

const control =
  "h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** One end of a date range ("From" / "To"), as YYYY-MM-DD. */
export function FilterDate({
  label, value, onChange, min, max,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  min?: string;
  max?: string;
}) {
  return (
    <div className="w-full min-w-[140px] sm:w-40">
      <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {label}
        <input
          type="date"
          value={value}
          min={min || undefined}
          max={max || undefined}
          onChange={(e) => onChange(e.target.value)}
          className={`${control} mt-1 font-normal normal-case tracking-normal`}
        />
      </label>
    </div>
  );
}

/** True when `d` (any ISO date or datetime) falls inside [from, to]; open ends pass. */
export function inRange(d: string | null | undefined, from: string, to: string): boolean {
  if (!from && !to) return true;
  const day = (d ?? "").slice(0, 10);
  if (!day) return false;
  return (!from || day >= from) && (!to || day <= to);
}

/** The distinct non-empty values of `pick` over `rows`, with how many rows carry each. */
export function distinctOptions<T>(
  rows: T[],
  pick: (r: T) => string | null | undefined,
  opts: { order?: (a: string, b: string) => number; label?: (v: string) => string; keep?: string } = {},
): FilterOption[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    const v = (pick(r) ?? "").trim();
    if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  // A value already picked stays offered, so the select never shows a blank.
  if (opts.keep && !counts.has(opts.keep)) counts.set(opts.keep, 0);
  return Array.from(counts.keys())
    .sort(opts.order ?? ((a, b) => a.localeCompare(b, undefined, { numeric: true })))
    .map((v) => ({ value: v, label: `${opts.label ? opts.label(v) : v} (${counts.get(v)})` }));
}

/** Clamp a page offset back into range after the list shrinks (a delete, a filter). */
export function useClampedOffset(total: number, per: number, resetKey: string) {
  const [offset, setOffset] = useState(0);
  useEffect(() => setOffset(0), [resetKey]);
  useEffect(() => {
    if (offset > 0 && offset >= total) setOffset(Math.max(0, Math.floor((total - 1) / per) * per));
  }, [offset, total, per]);
  return [offset, setOffset] as const;
}

/**
 * Where each student sits: section, class and session ids, for lists whose rows
 * carry only a student id (invoices, receipts, loans, transport assignments).
 * Loads the school's roll and its sections once; a page then filters with the
 * Session -> Class -> Section cascade by id, never by a display name.
 */
export function useStudentPlacement(enabled = true) {
  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students(), staleTime: 60_000, enabled });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections(), staleTime: 60_000, enabled });
  const byId = useMemo(() => {
    const classOf = new Map<string, string>();
    for (const s of sectionsQ.data?.items ?? []) classOf.set(s.id, s.class_id);
    const m = new Map<string, { sectionId: string; classId: string; yearId: string }>();
    for (const st of studentsQ.data?.items ?? []) {
      const sectionId = st.section_id ?? "";
      m.set(st.id, { sectionId, classId: classOf.get(sectionId) ?? "", yearId: st.academic_year_id ?? "" });
    }
    return m;
  }, [studentsQ.data, sectionsQ.data]);
  return { byId, loading: studentsQ.isLoading || sectionsQ.isLoading, error: studentsQ.isError || sectionsQ.isError };
}

/** Does a student's placement pass the cascade's class / section picks? */
export function placementPasses(
  p: { classId: string; sectionId: string } | undefined,
  classId: string,
  sectionId: string,
): boolean {
  if (sectionId) return p?.sectionId === sectionId;
  if (classId) return p?.classId === classId;
  return true;
}
