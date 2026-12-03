"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { realClassNames, realSessionNames } from "@principal/lib/name-rules";
import { compareClasses } from "@principal/lib/class-order";

/**
 * The session / class / section lists every filter bar in the portal offers.
 *
 * These used to be hard-coded arrays repeated in ~30 files — "Nursery, LKG, UKG,
 * Class 1…" and "2026-2027, 2025/26" — which meant a school that named its
 * classes differently, or had a session the array didn't list, could not pick
 * its own data. These read the real records instead.
 *
 * They return display NAMES rather than ids so the screens that filter by name
 * keep working untouched. New screens should prefer ids (see `api.classes()`).
 * The queries share react-query keys with the rest of the portal, so a page that
 * already loaded classes pays nothing for this.
 */
export function useSessionNames(): string[] {
  const q = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  return useMemo(() => {
    const years = q.data?.items ?? [];
    // Current session first — it is what a filter should default to. A name
    // that is not a session's years ("20335-5003", saved before the rule) is
    // not offered (Principal BUG-258); the record itself is left alone.
    return realSessionNames([...years].sort((a, b) => Number(b.is_current) - Number(a.is_current)).map((y) => y.name));
  }, [q.data]);
}

/** "2026-27 (current)" for the school's current session, else the name alone
 *  (Principal sheet round 9, BUG-02: every session picker marks the running one).
 *  For a picker whose option VALUE is the session's name - the label changes,
 *  never what is stored or filtered on. */
export function sessionLabel(name: string, current: string | undefined): string {
  return current && name === current ? `${name} (current)` : name;
}

/** The labeller for this school's sessions (see sessionLabel). */
export function useSessionLabel(): (name: string) => string {
  const q = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const current = (q.data?.items ?? []).find((y) => y.is_current)?.name;
  return useMemo(() => (name: string) => sessionLabel(name, current), [current]);
}

/** useSessionNames as { value: name, label } options, the current one marked. */
export function useSessionOptions(): { value: string; label: string }[] {
  const names = useSessionNames();
  const label = useSessionLabel();
  return useMemo(() => names.map((n) => ({ value: n, label: label(n) })), [names, label]);
}

export function useClassNames(): string[] {
  const q = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  return useMemo(
    // Junk class names saved before the rule are not offered (Principal BUG-259);
    // teaching order comes from the name (BUG-018).
    () => realClassNames(Array.from(new Set([...(q.data?.items ?? [])].sort(compareClasses).map((c) => c.name)))),
    [q.data],
  );
}

/**
 * Subject names, optionally narrowed to one class by name.
 *
 * Same reason as the others: a school teaches the subjects it has entered, and
 * the arrays these replaced offered a fixed list — "English, Hindi, Maths…" —
 * on screens that then mapped a teacher, filed a document or assigned an
 * elective against a subject no subject record matched.
 */
export function useSubjectNames(className?: string): string[] {
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const classId = className
    ? (classesQ.data?.items ?? []).find((c) => c.name === className)?.id
    : undefined;
  const q = useQuery({
    queryKey: ["subjects", classId ?? "all"],
    queryFn: () => api.subjects(classId ? { class_id: classId } : undefined),
  });
  return useMemo(
    // Distinct: the same subject is entered once per class, so an unscoped list
    // repeats "Mathematics" once for every class that teaches it.
    () => Array.from(new Set((q.data?.items ?? []).map((s) => s.name))).sort(),
    [q.data],
  );
}

/** Section labels ("Section A"), optionally narrowed to one class by name. */
export function useSectionNames(className?: string): string[] {
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  return useMemo(() => {
    const classId = className
      ? (classesQ.data?.items ?? []).find((c) => c.name === className)?.id
      : undefined;
    const rows = (sectionsQ.data?.items ?? []).filter((s) => !classId || s.class_id === classId);
    // Distinct: two classes can both have a "Section A".
    return Array.from(new Set(rows.map((s) => `Section ${s.name}`))).sort();
  }, [classesQ.data, sectionsQ.data, className]);
}
