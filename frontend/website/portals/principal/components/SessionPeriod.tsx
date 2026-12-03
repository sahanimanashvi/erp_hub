"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type AcademicYear } from "@skolar/api";
import { Select } from "@principal/lib/ledger-ui";

const todayIso = () => new Date().toLocaleDateString("en-CA");

/** A session as a date range, ending today at the latest: there is no data from the future. */
export function sessionRange(y: Pick<AcademicYear, "start_date" | "end_date">): { from: string; to: string } | null {
  if (!y.start_date) return null;
  const t = todayIso();
  const from = y.start_date.slice(0, 10);
  if (from > t) return null;
  const end = (y.end_date ?? t).slice(0, 10);
  return { from, to: end < t ? end : t };
}

/**
 * "Session" for a report's date range: picking one fills From and To with that session's dates (to today for the
 * running one). The current session says "(current)"; a session that has not started yet is not offered.
 * Shows "Custom dates" when the range typed is not a session's (sheet round 9, BUG-65, BUG-69).
 */
export function SessionPeriod({ from, to, onPick, className = "w-56" }: { from: string; to: string; onPick: (r: { from: string; to: string; session: string }) => void; className?: string }) {
  const q = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const years = useMemo(
    () =>
      (q.data?.items ?? [])
        .map((y) => ({ y, r: sessionRange(y) }))
        .filter((x): x is { y: AcademicYear; r: { from: string; to: string } } => !!x.r)
        .sort((a, b) => b.r.from.localeCompare(a.r.from)),
    [q.data],
  );
  const hit = years.find((x) => x.r.from === from && x.r.to === to);
  return (
    <Select
      value={hit?.y.id ?? ""}
      onChange={(id) => {
        const x = years.find((v) => v.y.id === id);
        if (x) onPick({ ...x.r, session: x.y.name });
      }}
      className={className}
    >
      <option value="">{q.isLoading ? "Loading sessions…" : years.length ? "Custom dates" : "No session dates set"}</option>
      {years.map(({ y }) => (
        <option key={y.id} value={y.id}>
          {y.name}
          {y.is_current ? " (current)" : ""}
        </option>
      ))}
    </Select>
  );
}
