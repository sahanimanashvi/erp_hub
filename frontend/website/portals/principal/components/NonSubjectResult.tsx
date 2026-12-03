"use client";

/**
 * Co-scholastic ("non-subject") results — the graded areas that sit beside the
 * subject marks on an Indian report card: work education, art, health and
 * physical education, discipline, values.
 *
 * They are not marks out of a maximum and they have no papers, so they do not
 * belong in `exam_marks`. They are a small, per-section-per-term grid, so they
 * live in one school settings document (`nonsubject_results`) keyed by
 * `<sectionId>::<term>` — the same store Report Card Remarks already uses, and
 * no new table for it.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type StudentRecord } from "@skolar/api";
import { Download, Loader2, Printer, Save } from "lucide-react";
import { Toast, downloadCsv, useToast } from "@principal/components/actions";
import { printIsolated } from "@principal/lib/print";

const inp =
  "w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** The areas a school grades outside the subject list. */
export const NONSUBJECT_AREAS = [
  "Work Education",
  "Art Education",
  "Health & Physical Education",
  "Discipline",
  "Attitude & Values",
];

/** Co-scholastic grades are a short ladder, not a percentage: the school's own
 *  from Setup Exam Grading when it has one, else this. */
export const NONSUBJECT_GRADES = ["A+", "A", "B", "C", "D"];

/**
 * The grades offered: those of the school's grading scheme (one named for
 * co-scholastic / non-subject areas first, else the default one), highest
 * first. The list was fixed, so a scheme with an F never offered it
 * (Principal BUG-106).
 */
function useNonSubjectGrades(): string[] {
  const q = useQuery({ queryKey: ["grading-schemes"], queryFn: () => api.gradingSchemes() });
  return useMemo(() => {
    const on = (q.data ?? []).filter((s) => s.is_enabled !== false && s.bands.length);
    const scheme = on.find((s) => /co-?scholastic|non-?subject/i.test(s.name)) ?? on.find((s) => s.is_default) ?? on[0];
    if (!scheme) return NONSUBJECT_GRADES;
    return [...scheme.bands].sort((a, b) => b.min_pct - a.min_pct).map((b) => b.grade);
  }, [q.data]);
}

export const NONSUBJECT_SETTING_KEY = "nonsubject_results";

/** `{ byGroup: { "<sectionId>::<term>": { "<studentId>": { "<area>": grade } } } }` */
export type NonSubjectDoc = {
  byGroup?: Record<string, Record<string, Record<string, string>>>;
};

export const groupKey = (sectionId: string, term: string) => `${sectionId}::${term}`;

const fullName = (s: StudentRecord) => `${s.first_name} ${s.last_name ?? ""}`.trim();

function sortStudents(list: StudentRecord[], by: string): StudentRecord[] {
  const arr = [...list];
  const num = { numeric: true } as const;
  if (by === "Roll No") arr.sort((a, b) => (a.roll_no ?? "").localeCompare(b.roll_no ?? "", undefined, num));
  else if (by === "Admission No") arr.sort((a, b) => (a.admission_no ?? "").localeCompare(b.admission_no ?? "", undefined, num));
  else arr.sort((a, b) => fullName(a).localeCompare(fullName(b)));
  return arr;
}

export function useNonSubjectDoc() {
  return useQuery({
    queryKey: ["setting", NONSUBJECT_SETTING_KEY],
    queryFn: () => api.getSetting<NonSubjectDoc>(NONSUBJECT_SETTING_KEY),
  });
}

export function NonSubjectResultCard({
  sectionId,
  term,
  sortBy = "Name",
  mode,
}: {
  sectionId: string;
  term: string;
  sortBy?: string;
  mode: "manage" | "view";
}) {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [grid, setGrid] = useState<Record<string, Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const grades = useNonSubjectGrades();

  const docQ = useNonSubjectDoc();
  const studentsQ = useQuery({
    queryKey: ["students", sectionId],
    queryFn: () => api.students(sectionId),
    enabled: !!sectionId,
  });
  const roster = useMemo(
    () => sortStudents((studentsQ.data?.items ?? []) as StudentRecord[], sortBy),
    [studentsQ.data, sortBy],
  );

  const gk = groupKey(sectionId, term);
  const saved = docQ.data?.value?.byGroup?.[gk];

  // Re-seed whenever the group or the stored document changes, so switching
  // section or term never leaves the previous group's grades on screen.
  const seededFor = useRef("");
  useEffect(() => {
    if (docQ.isLoading) return;
    const stamp = `${gk}:${docQ.dataUpdatedAt}`;
    if (seededFor.current === stamp) return;
    seededFor.current = stamp;
    setGrid(saved ? JSON.parse(JSON.stringify(saved)) : {});
  }, [gk, saved, docQ.isLoading, docQ.dataUpdatedAt]);

  async function save() {
    // Nothing picked is nothing to save: it used to answer "saved" for an
    // untouched grid (Principal BUG-106). Clearing grades saved before is fine.
    const picked = Object.values(grid).reduce((n, a) => n + Object.values(a).filter(Boolean).length, 0);
    if (!picked && !saved) return notify("Pick a grade for at least one student first");
    setBusy(true);
    try {
      const doc = docQ.data?.value ?? {};
      const byGroup = { ...(doc.byGroup ?? {}) };
      // Drop empty cells so an untouched student never persists as a blank row.
      const clean: Record<string, Record<string, string>> = {};
      for (const [sid, areas] of Object.entries(grid)) {
        const kept = Object.fromEntries(Object.entries(areas).filter(([, v]) => v));
        if (Object.keys(kept).length) clean[sid] = kept;
      }
      byGroup[gk] = clean;
      await api.putSetting<NonSubjectDoc>(NONSUBJECT_SETTING_KEY, { ...doc, byGroup });
      await qc.invalidateQueries({ queryKey: ["setting", NONSUBJECT_SETTING_KEY] });
      const blank = roster.length * NONSUBJECT_AREAS.length - picked;
      notify(!picked ? "Grades cleared for this section and term" : blank ? `Saved. ${blank} grade${blank === 1 ? " is" : "s are"} still blank` : "Non-subject results saved");
    } catch {
      notify("Couldn't save the non-subject results. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  const filled = Object.values(grid).filter((a) => Object.values(a).some(Boolean)).length;
  // A grade saved from an older ladder still shows in its select.
  const optionsFor = (v: string) => (v && !grades.includes(v) ? [...grades, v] : grades);

  // The grades as a sheet (Principal BUG-108, BUG-109: there was no way to take them away).
  function exportCsv() {
    downloadCsv(
      `co-scholastic-${term.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      ["#", "Student", "Roll No", "Admission No", ...NONSUBJECT_AREAS],
      roster.map((s, i) => [i + 1, fullName(s), s.roll_no ?? "", s.admission_no ?? "", ...NONSUBJECT_AREAS.map((a) => grid[s.id]?.[a] ?? "")]),
    );
    notify("Grades exported");
  }

  if (studentsQ.isLoading || docQ.isLoading) {
    return (
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
      </section>
    );
  }

  return (
    <section className="print-root rounded-2xl border border-slate-100 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
        <h2 className="font-semibold text-ink-900">
          Co-scholastic areas<span className="ml-2 text-sm font-normal text-slate-400">{term}</span>
        </h2>
        <div className="flex items-center gap-2">
          <span className="text-sm text-slate-500">{filled}/{roster.length} graded</span>
          <button type="button" onClick={exportCsv} disabled={!filled} title={filled ? undefined : "No grades recorded yet"} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 print:hidden"><Download className="h-4 w-4" /> Export</button>
          <button type="button" onClick={() => printIsolated()} disabled={!filled} className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 print:hidden"><Printer className="h-4 w-4" /> Print</button>
        </div>
      </div>

      {roster.length === 0 ? (
        <p className="px-5 py-12 text-center text-sm text-slate-400">No students in this section.</p>
      ) : mode === "view" && filled === 0 ? (
        <p className="px-5 py-12 text-center text-sm text-slate-400">
          No non-subject results recorded for this section and term yet.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" style={{ minWidth: 420 + NONSUBJECT_AREAS.length * 150 }}>
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">#</th>
                <th className="px-4 py-3">Student</th>
                <th className="px-4 py-3">Roll No</th>
                {NONSUBJECT_AREAS.map((a) => <th key={a} className="px-3 py-3 text-center">{a}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {roster.map((s, i) => (
                <tr key={s.id} className="hover:bg-slate-50/50">
                  <td className="px-4 py-2.5 text-slate-500">{i + 1}</td>
                  <td className="px-4 py-2.5 font-medium text-ink-800">{fullName(s)}</td>
                  <td className="px-4 py-2.5 text-ink-700">{s.roll_no ?? s.admission_no ?? "—"}</td>
                  {NONSUBJECT_AREAS.map((area) => {
                    const v = grid[s.id]?.[area] ?? "";
                    return (
                      <td key={area} className="px-3 py-2.5 text-center">
                        {mode === "view" ? (
                          v ? <span className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-700">{v}</span> : <span className="text-slate-300">—</span>
                        ) : (
                          <select
                            aria-label={`${fullName(s)} — ${area}`}
                            value={v}
                            onChange={(e) =>
                              setGrid((g) => ({ ...g, [s.id]: { ...(g[s.id] ?? {}), [area]: e.target.value } }))
                            }
                            className={inp}
                          >
                            <option value="">—</option>
                            {optionsFor(v).map((g) => <option key={g} value={g}>{g}</option>)}
                          </select>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {mode === "manage" && roster.length > 0 && (
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 p-5 print:hidden">
          <button
            onClick={save}
            disabled={busy}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save non-subject results
          </button>
        </div>
      )}
      <Toast message={toast} />
    </section>
  );
}
