"use client";

import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";

/**
 * Which dashboard widgets this school has switched on.
 *
 * Configuration > Dashboard Configuration listed four invented rows in
 * `useState` and named items ("Admission Data", "SMS Balance") that matched
 * nothing on the dashboard — so Submit changed neither the list nor the
 * dashboard, and the screen was decoration. The rows are saved under the
 * `dashboard-config` setting now, and this is the half the dashboard reads.
 *
 * A widget nobody has configured is ON: a school that never opens the screen
 * keeps the dashboard it already had.
 */
export const DASHBOARD_WIDGETS = [
  // KPI tiles across the top.
  "Students",
  "Teachers",
  "Classes",
  "Staff",
  "Exam Avg",
  "Fee Collected",
  // Panels.
  "Attendance Overview",
  "Fee Collection",
  "Exam Performance",
  "At-Risk Students",
  // No Quick Actions: the dashboard dropped that card. A saved row naming it
  // (or any widget no longer listed) is ignored below, not an error.
  "Recent Notices",
  "Upcoming Events",
  "Enrollment",
  "Communication Summary",
] as const;

export const DASHBOARD_SETTING_KEY = "dashboard-config";

export type DashboardConfigRow = {
  id: number;
  name: string;
  designation: string;
  employee: string;
  item: string;
  createDate: string;
  enabled: boolean;
};

export type DashboardConfigDoc = { rows: DashboardConfigRow[] };

export function useDashboardConfig() {
  const q = useQuery({
    queryKey: ["setting", DASHBOARD_SETTING_KEY],
    queryFn: () => api.getSetting<Partial<DashboardConfigDoc>>(DASHBOARD_SETTING_KEY),
  });
  // Only rows for widgets the dashboard still has: a row saved for one it has
  // since dropped is skipped here, so it neither shows on Configuration nor
  // survives that screen's next save.
  const rows = useMemo(
    () =>
      ((q.data?.value?.rows ?? []) as DashboardConfigRow[]).filter((r) =>
        (DASHBOARD_WIDGETS as readonly string[]).includes(r.item),
      ),
    [q.data],
  );

  /** Off only when a saved row names this widget and is disabled. */
  const show = useCallback(
    (widget: string) => !rows.some((r) => r.item === widget && !r.enabled),
    [rows],
  );

  return { rows, show, isLoading: q.isLoading };
}
