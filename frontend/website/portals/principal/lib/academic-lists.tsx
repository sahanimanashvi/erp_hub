"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, apiFetch, fetchAllPages, type ExamRecord, type Page } from "@skolar/api";
import type { FilterOption } from "@skolar/ui";

/**
 * Pieces the academic lists (homework, materials, exams, online classes,
 * student records) share on top of the @skolar/ui filter bar.
 */

const control =
  "h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** One end of a date range ("Due from" / "Due to"), as YYYY-MM-DD. */
export function DateFilter({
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

/** True when `d` (an ISO date or datetime) falls inside [from, to]; open ends pass, a missing date fails a set range. */
export function inDateRange(d: string | null | undefined, from: string, to: string): boolean {
  if (!from && !to) return true;
  const day = (d ?? "").slice(0, 10);
  if (!day) return false;
  return (!from || day >= from) && (!to || day <= to);
}

/**
 * Every row of a paged list endpoint with these query params, all pages.
 *
 * The typed list helpers in @skolar/api stop at one page of 100; a filter that
 * is applied in the browser on top of them, or a delete of "all matching",
 * needs the whole filtered list, not its first page.
 */
export function fetchAll<T>(path: string, params: Record<string, string | undefined>): Promise<Page<T>> {
  return fetchAllPages<T>((limit, offset) => {
    const p = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
    return apiFetch<Page<T>>(`${path}?${p.toString()}`);
  });
}

/**
 * Section id → its class and that class's session, for every section in the
 * school. Rows that carry only a section id (homework, materials, exams) are
 * put under Session and Class through this; several of them store no session
 * of their own.
 */
export function useSectionIndex() {
  const classesQ = useQuery({ queryKey: ["classes", "all"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const index = useMemo(() => {
    const classById = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c] as const));
    const map = new Map<string, { classId: string; className: string; sectionName: string; yearId: string }>();
    for (const s of sectionsQ.data?.items ?? []) {
      const c = classById.get(s.class_id);
      map.set(s.id, { classId: s.class_id, className: c?.name ?? "", sectionName: s.name, yearId: c?.academic_year_id ?? "" });
    }
    return map;
  }, [classesQ.data, sectionsQ.data]);
  const classById = useMemo(
    () => new Map((classesQ.data?.items ?? []).map((c) => [c.id, c] as const)),
    [classesQ.data],
  );
  return {
    index,
    classById,
    loading: classesQ.isLoading || sectionsQ.isLoading,
    /** "Class 6 - A", or "" when the section is unknown. */
    label: (sectionId: string | null | undefined) => {
      const s = sectionId ? index.get(sectionId) : undefined;
      return s ? `${s.className}${s.sectionName ? ` - ${s.sectionName}` : ""}` : "";
    },
  };
}

/**
 * Subjects a class can have: its own plus the school-wide ones (a subject with
 * no class or session set belongs to every class). Empty until a class is picked.
 */
export function useClassSubjects(yearId: string, classId: string) {
  const subjectsQ = useQuery({ queryKey: ["subjects", "all"], queryFn: () => api.subjects() });
  const all = useMemo(() => subjectsQ.data?.items ?? [], [subjectsQ.data]);
  const options: FilterOption[] = useMemo(() => {
    if (!classId) return [];
    return all
      .filter((s) => (!s.class_id || s.class_id === classId) && (!s.academic_year_id || !yearId || s.academic_year_id === yearId))
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ({ value: s.id, label: s.name }));
  }, [all, classId, yearId]);
  const name = useMemo(() => new Map(all.map((s) => [s.id, s.name] as const)), [all]);
  return { options, name, loading: subjectsQ.isLoading };
}

/** What deleting an exam really does (exams.py delete_exam): the row goes, and
 *  its datesheet papers and every mark entered against them go with it through
 *  ON DELETE CASCADE. Nothing refuses an exam with marks or published results. */
export function examDeleteConsequence(rows: ExamRecord[]): string {
  const n = rows.length;
  const has = (k: number) => (n === 1 ? "This exam has" : `${k} of them ${k === 1 ? "has" : "have"}`);
  const marked = rows.filter((e) => e.marks_status === "in_progress" || e.marks_status === "completed").length;
  const published = rows.filter((e) => e.result_status === "published").length;
  const notes = [
    marked ? `${has(marked)} marks entered.` : "",
    published ? `${has(published)} results already published.` : "",
  ].filter(Boolean).join(" ");
  return `Each exam is deleted permanently together with its datesheet and every mark entered against it; nothing blocks this, even after results are published.${notes ? ` ${notes}` : ""} This cannot be undone.`;
}
