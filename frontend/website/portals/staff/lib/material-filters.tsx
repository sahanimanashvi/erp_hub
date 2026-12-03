"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type CourseMaterial } from "@skolar/api";
import { FilterSelect } from "@skolar/ui";
import { useMyClasses } from "@staff/lib/my-classes";

/**
 * Class → Section → Subject filters for a teacher's course materials
 * (resources, lesson plans, notes).
 *
 * Every choice is the teacher's OWN (lib/my-classes), and only the ones some
 * file is actually filed under: a class with nothing in it would only empty
 * the list. Section and Subject wait for a Class, and changing a level clears
 * the ones below it.
 */
export function useMaterialPlaceFilters(list: CourseMaterial[]) {
  const my = useMyClasses();
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });
  const subjectName = useMemo(
    () => new Map((subjectsQ.data?.items ?? []).map((s) => [s.id, s.name] as const)),
    [subjectsQ.data],
  );
  const [classId, setClass] = useState("");
  const [sectionId, setSection] = useState("");
  const [subjectId, setSubject] = useState("");

  const classOfSection = useMemo(() => new Map(my.options.map((o) => [o.sectionId, o.classId] as const)), [my.options]);
  const inClass = (m: CourseMaterial) => !classId || (!!m.section_id && classOfSection.get(m.section_id) === classId);
  const inSection = (m: CourseMaterial) => !sectionId || m.section_id === sectionId;

  const classOptions = useMemo(
    () => my.classes
      .filter((c) => list.some((m) => m.section_id && classOfSection.get(m.section_id) === c.id))
      .map((c) => ({ value: c.id, label: c.name })),
    [my.classes, list, classOfSection],
  );
  const sectionOptions = useMemo(
    () => my.sectionsOf(classId)
      .filter((o) => list.some((m) => m.section_id === o.sectionId))
      .map((o) => ({ value: o.sectionId, label: o.sectionName })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [my.options, classId, list],
  );
  const subjectOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const m of list) if (m.subject_id && inClass(m) && inSection(m)) ids.add(m.subject_id);
    return [...ids]
      .map((id) => ({ value: id, label: subjectName.get(id) ?? "Subject" }))
      .sort((a, b) => a.label.localeCompare(b.label));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, classId, sectionId, classOfSection, subjectName]);

  /** Whether any file is filed under a class at all; without one the filters would offer nothing. */
  const hasPlaces = list.some((m) => !!m.section_id) || !!classId;

  return {
    classId, sectionId, subjectId,
    pickClass: (v: string) => { setClass(v); setSection(""); setSubject(""); },
    pickSection: (v: string) => { setSection(v); setSubject(""); },
    setSubject,
    reset: () => { setClass(""); setSection(""); setSubject(""); },
    active: [classId, sectionId, subjectId].filter(Boolean).length,
    key: [classId, sectionId, subjectId].join("|"),
    matches: (m: CourseMaterial) => inClass(m) && inSection(m) && (!subjectId || m.subject_id === subjectId),
    classOptions, sectionOptions, subjectOptions, hasPlaces,
    loading: my.isLoading,
  };
}

export type MaterialPlaceFilters = ReturnType<typeof useMaterialPlaceFilters>;

/** The three selects, for a FilterBar. Nothing renders while no file is filed under a class. */
export function MaterialPlaceSelects({ f }: { f: MaterialPlaceFilters }) {
  if (!f.hasPlaces) return null;
  return (
    <>
      <FilterSelect label="Class" value={f.classId} onChange={f.pickClass} options={f.classOptions} loading={f.loading} />
      <FilterSelect label="Section" value={f.sectionId} onChange={f.pickSection} options={f.sectionOptions} dependsOn={{ label: "Class", value: f.classId }} />
      <FilterSelect label="Subject" value={f.subjectId} onChange={f.setSubject} options={f.subjectOptions} dependsOn={{ label: "Class", value: f.classId }} />
    </>
  );
}
