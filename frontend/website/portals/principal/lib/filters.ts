"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import type { FilterOption } from "@skolar/ui";
import { compareClasses } from "@principal/lib/class-order";

/**
 * Session → Class → Section, the filter chain most lists need.
 *
 * Each level is loaded for the one above it (classes belong to a session,
 * sections to a class), and changing a level clears the levels under it, so a
 * Section can never be left pointing at a class that is no longer picked. The
 * session starts on the school's current one.
 */
export function useAcademicCascade() {
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const years = useMemo(() => yearsQ.data?.items ?? [], [yearsQ.data]);
  const currentYearId = years.find((y) => y.is_current)?.id ?? "";

  const [yearId, setYear] = useState<string | null>(null);
  const [classId, setClass] = useState("");
  const [sectionId, setSection] = useState("");
  // null until the user picks: follow the current session once it has loaded.
  const effectiveYear = yearId ?? currentYearId;

  const classesQ = useQuery({
    queryKey: ["classes", effectiveYear || "all"],
    queryFn: () => api.classes(effectiveYear || undefined),
    enabled: yearsQ.isSuccess,
  });
  const sectionsQ = useQuery({
    queryKey: ["sections", classId],
    queryFn: () => api.sections(classId),
    enabled: !!classId,
  });

  // A class picked under another session is not in this one's list: drop it.
  const classes = useMemo(
    // Teaching order from the name, not the stored level alone (Principal BUG-018).
    () => [...(classesQ.data?.items ?? [])].sort(compareClasses),
    [classesQ.data],
  );
  useEffect(() => {
    if (classId && classesQ.isSuccess && !classes.some((c) => c.id === classId)) {
      setClass("");
      setSection("");
    }
  }, [classes, classId, classesQ.isSuccess]);

  const yearOptions: FilterOption[] = years.map((y) => ({ value: y.id, label: y.is_current ? `${y.name} (current)` : y.name }));
  const classOptions: FilterOption[] = classes.map((c) => ({ value: c.id, label: c.name }));
  const sectionOptions: FilterOption[] = useMemo(
    () => [...(sectionsQ.data?.items ?? [])].sort((a, b) => a.name.localeCompare(b.name)).map((s) => ({ value: s.id, label: s.name })),
    [sectionsQ.data],
  );

  return {
    yearId: effectiveYear,
    classId,
    sectionId,
    setYearId: (v: string) => { setYear(v); setClass(""); setSection(""); },
    setClassId: (v: string) => { setClass(v); setSection(""); },
    setSectionId: setSection,
    /** Back to the current session, no class, no section. */
    reset: () => { setYear(null); setClass(""); setSection(""); },
    /** Filters set beyond the default (the current session). */
    active: (effectiveYear && effectiveYear !== currentYearId ? 1 : 0) + (classId ? 1 : 0) + (sectionId ? 1 : 0),
    yearOptions,
    classOptions,
    sectionOptions,
    loading: { years: yearsQ.isLoading, classes: classesQ.isLoading, sections: sectionsQ.isLoading },
    /** The selected names, for headings and export file names. */
    labels: {
      year: years.find((y) => y.id === effectiveYear)?.name ?? "",
      class: classes.find((c) => c.id === classId)?.name ?? "",
      section: (sectionsQ.data?.items ?? []).find((s) => s.id === sectionId)?.name ?? "",
    },
  };
}

export type AcademicCascade = ReturnType<typeof useAcademicCascade>;
