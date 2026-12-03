"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";

/** Stand-ins until the school has saved its own masters. They lived in
 *  AddTeacherForm (which still exports them under their old names); they are
 *  here so the form can read the masters without the two files importing each
 *  other. */
export const DEFAULT_DEPARTMENTS = ["Mathematics", "Science", "English", "Social Studies", "Computer Science", "Hindi", "Administration", "Library", "Accounts", "Sports", "Arts"];
export const DEFAULT_DESIGNATIONS = ["Teacher", "Senior Teacher", "Head of Department", "Vice Principal", "Coordinator", "Lab Assistant", "Librarian", "Accountant", "Clerk"];

/**
 * The Designation and Department masters the Employee module manages.
 *
 * Employee → Designation saves its list to the `designation_privileges` setting
 * and Employee → Department to the `departments` records module; the Add
 * Employee form (and every other designation/department picker) reads the SAME
 * lists here, so a designation added on its page is selectable straight away
 * and the two screens can never disagree. The built-in defaults only stand in
 * until the school has saved its own.
 */
export function useDesignationNames(): string[] {
  const q = useQuery({ queryKey: ["setting", "designation_privileges"], queryFn: () => api.getSetting("designation_privileges") });
  return useMemo(() => {
    // As for departments below: no stand-in list while the school's is loading.
    if (q.isPending) return [];
    const saved = (q.data?.value as { designations?: { name: string }[] } | undefined)?.designations;
    const names = (saved ?? []).map((d) => d.name.trim()).filter(Boolean);
    return names.length ? Array.from(new Set(names)) : DEFAULT_DESIGNATIONS;
  }, [q.data, q.isPending]);
}

export function useDepartmentNames(): string[] {
  const q = useQuery({ queryKey: ["records", "departments"], queryFn: () => api.moduleRecords("departments") });
  return useMemo(() => {
    // Nothing until the school's list has loaded. The built-in list used to
    // stand in while the request was in flight, so a dropdown opened at once
    // offered Mathematics, Science… instead of the departments the school had
    // added (sheet Pushkar BUG-165). The defaults are for a school that has
    // saved none, or when the list cannot be read at all.
    if (q.isPending) return [];
    const rows = (q.data as { data: Record<string, unknown> }[] | undefined) ?? [];
    const names = rows
      .filter((r) => r.data.enabled !== "Disabled")
      .map((r) => String(r.data.name ?? "").trim())
      .filter(Boolean);
    return names.length ? Array.from(new Set(names)) : DEFAULT_DEPARTMENTS;
  }, [q.data, q.isPending]);
}
