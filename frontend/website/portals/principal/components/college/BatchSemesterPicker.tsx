"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type CollegeBatch } from "@skolar/api";
import { Field, inp } from "@principal/lib/ledger-ui";

/**
 * Choose a batch and one of its semesters (the current one by default).
 *
 * Running batches only, unless the page passes `allowGraduated`: marks, results
 * and attainment still have work to do for a graduated batch (a final-year
 * student's supplementary marks, re-processed results, NAAC attainment), so
 * those pages offer a "Graduated batches too" switch and every semester of the
 * programme.
 */
export function BatchSemesterPicker({ batchId, semester, onChange, allowGraduated = false }: {
  batchId: string;
  semester: number | null;
  onChange: (batchId: string, semester: number | null, batch?: CollegeBatch) => void;
  allowGraduated?: boolean;
}) {
  const [withClosed, setWithClosed] = useState(false);
  const includeClosed = allowGraduated && withClosed;
  const q = useQuery({ queryKey: ["college", "batches", "", includeClosed], queryFn: () => api.collegeBatches({ includeClosed }) });
  const batches = q.data ?? [];
  const b = batches.find((x) => x.id === batchId);
  const lastSemester = (x: CollegeBatch) => (x.status === "active" ? x.current_semester : Math.max(x.current_semester, x.total_semesters ?? 0));
  useEffect(() => {
    if (!batchId && batches.length) onChange(batches[0]!.id, batches[0]!.current_semester, batches[0]);
  }, [batchId, batches, onChange]);
  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <Field label="Batch">
          <select value={batchId} onChange={(e) => { const nb = batches.find((x) => x.id === e.target.value); onChange(e.target.value, nb?.current_semester ?? null, nb); }} className={inp}>
            {!batches.length && <option value="">{q.isLoading ? "Loading…" : q.isError ? "Couldn't load the batches" : "No batches yet"}</option>}
            {batches.map((x) => <option key={x.id} value={x.id}>{x.name} · {x.programme}{x.status !== "active" ? ` (${x.status})` : ""}</option>)}
          </select>
        </Field>
        <Field label="Semester">
          <select value={semester ?? ""} onChange={(e) => onChange(batchId, Number(e.target.value) || null, b)} className={inp} disabled={!b}>
            {b && Array.from({ length: lastSemester(b) }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>Semester {n}{b.status === "active" && n === b.current_semester ? " (current)" : ""}</option>
            ))}
          </select>
        </Field>
      </div>
      {allowGraduated && (
        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600">
          <input type="checkbox" checked={withClosed} onChange={(e) => setWithClosed(e.target.checked)} />
          Graduated batches too
        </label>
      )}
    </div>
  );
}
