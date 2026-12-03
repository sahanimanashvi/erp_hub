"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, fetchAllPages, type Invoice, type StudentRecord } from "@skolar/api";

export const fullName = (s: Pick<StudentRecord, "first_name" | "last_name">) =>
  `${s.first_name} ${s.last_name ?? ""}`.trim();
export const fmtDate = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : "");

/**
 * The lookups every report needs: the WHOLE roster (page-walked — the API caps a
 * page at 100), classes, sections, sessions and fee heads, plus resolvers from a
 * student to its class / section label and from a session name to its id.
 * Shares react-query keys with the rest of the portal where the shape matches.
 */
export function useReportBase() {
  const studentsQ = useQuery({ queryKey: ["rep-students"], queryFn: () => fetchAllPages((l, o) => api.studentsPage(l, o)) });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const feeItemsQ = useQuery({ queryKey: ["fee-items"], queryFn: () => api.feeItems() });

  const students = useMemo(() => (studentsQ.data?.items ?? []) as StudentRecord[], [studentsQ.data]);
  const classes = useMemo(() => classesQ.data?.items ?? [], [classesQ.data]);
  const sections = useMemo(() => sectionsQ.data?.items ?? [], [sectionsQ.data]);
  const years = useMemo(() => yearsQ.data?.items ?? [], [yearsQ.data]);
  const feeItems = useMemo(() => feeItemsQ.data?.items ?? [], [feeItemsQ.data]);

  const classById = useMemo(() => new Map(classes.map((c) => [c.id, c] as const)), [classes]);
  const sectionById = useMemo(() => new Map(sections.map((s) => [s.id, s] as const)), [sections]);
  const studentById = useMemo(() => new Map(students.map((s) => [s.id, s] as const)), [students]);
  const yearByName = useMemo(() => new Map(years.map((y) => [y.name, y] as const)), [years]);
  const feeItemByName = useMemo(() => new Map(feeItems.map((f) => [f.name, f] as const)), [feeItems]);

  const classNameOf = (s: StudentRecord | undefined | null): string => {
    const sec = s?.section_id ? sectionById.get(s.section_id) : undefined;
    return sec ? classById.get(sec.class_id)?.name ?? "" : "";
  };
  const sectionLabelOf = (s: StudentRecord | undefined | null): string => {
    const sec = s?.section_id ? sectionById.get(s.section_id) : undefined;
    if (!sec) return "";
    const cls = classById.get(sec.class_id)?.name ?? "";
    return `${cls} ${sec.name}`.trim();
  };

  return {
    loading: studentsQ.isLoading || classesQ.isLoading || sectionsQ.isLoading || yearsQ.isLoading,
    students, classes, sections, years, feeItems,
    studentById, yearByName, feeItemByName,
    classNameOf, sectionLabelOf,
  };
}

/**
 * Every invoice in the school, once, shared by the reports that read them.
 *
 * The due-payment reports already page-walked this on Submit; it is a query now
 * so the fee-head filter above the form can be built from it as well, and so
 * the walk happens once rather than per report run.
 */
export function useAllInvoices() {
  const q = useQuery({
    queryKey: ["rep-invoices"],
    queryFn: async () => (await fetchAllPages((l, o) => api.invoicesPage(l, o))).items as Invoice[],
  });
  return { invoices: useMemo(() => q.data ?? [], [q.data]), loading: q.isLoading, query: q };
}

/**
 * The fee heads a school can actually filter a report by, and the test for
 * whether an invoice is one of them.
 *
 * The dropdown used to be the `fee-items` catalogue alone, and the match was
 * `invoice.fee_item_id`. Both are optional: `Invoice.fee_item_id` is nullable
 * and a school that raises its invoices without building a catalogue first has
 * no fee items at all. On QA Test School — which has Tuition, Annual, Bus and
 * Exam invoices — the dropdown offered nothing but "All fee heads", so the
 * report could not be filtered by fee at all (#520).
 *
 * So the list is the catalogue's names AND the titles actually on the
 * invoices, and a chosen head matches either way. Schools that do keep a
 * catalogue lose nothing: their names are still offered and still match by id,
 * which is what makes two fee items sharing a title behave as before.
 */
export function useFeeHeads(
  feeItems: { id: string; name: string }[],
  invoices: Pick<Invoice, "title" | "fee_item_id">[],
) {
  const names = useMemo(() => {
    const seen = new Set<string>();
    for (const f of feeItems) if (f.name) seen.add(f.name);
    for (const inv of invoices) if (inv.title) seen.add(inv.title);
    return [...seen].sort((a, b) => a.localeCompare(b));
  }, [feeItems, invoices]);

  const idsByName = useMemo(() => {
    const m = new Map<string, Set<string>>();
    for (const f of feeItems) {
      if (!f.name) continue;
      (m.get(f.name) ?? m.set(f.name, new Set()).get(f.name)!).add(f.id);
    }
    return m;
  }, [feeItems]);

  /** Does this invoice belong to the chosen head? True for every invoice when
   *  nothing is chosen, so a caller can apply it unconditionally. */
  const matches = useMemo(
    () => (inv: Pick<Invoice, "title" | "fee_item_id">, head: string) => {
      if (!head) return true;
      if (inv.title === head) return true;
      const ids = idsByName.get(head);
      return !!(ids && inv.fee_item_id && ids.has(inv.fee_item_id));
    },
    [idsByName],
  );

  return { names, matches };
}
