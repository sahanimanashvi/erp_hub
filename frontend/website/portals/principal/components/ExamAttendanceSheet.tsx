"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ExamAttendanceSheet as Sheet } from "@skolar/api";
import { Check, Loader2, Save, X } from "lucide-react";
import { Card, ErrorState } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";

type Status = "present" | "absent";
/** paper_id -> student_id -> status. Absent from the map means "not taken". */
type Draft = Record<string, Record<string, Status>>;

function fmtDate(d: string | null) {
  if (!d) return null;
  return new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/**
 * The hall register for one exam: the roster down the side, the datesheet across
 * the top, present/absent in each cell.
 *
 * Attendance and marks share a store, so a candidate marked absent here is absent
 * on the mark sheet too — the two screens can't drift apart.
 */
export function ExamAttendanceSheetView({ examId, sectionId, readOnly = false }: { examId: string; sectionId?: string; readOnly?: boolean }) {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [draft, setDraft] = useState<Draft>({});

  const sheetQ = useQuery({
    queryKey: ["exam-attendance", examId],
    queryFn: () => api.examAttendance(examId),
    enabled: !!examId,
  });
  // A class-year exam's register covers every section of the class; the
  // screen picked one section, so show only its candidates.
  const rosterQ = useQuery({
    queryKey: ["roster", sectionId],
    queryFn: () => api.students(sectionId),
    enabled: !!sectionId,
  });

  // Seed from what's stored, so saving never overwrites a paper nobody touched.
  useEffect(() => {
    if (!sheetQ.data) return;
    const next: Draft = {};
    for (const p of sheetQ.data.papers) next[p.id] = {};
    for (const r of sheetQ.data.rows) {
      for (const [paperId, status] of Object.entries(r.attendance)) {
        (next[paperId] ??= {})[r.student_id] = status;
      }
    }
    setDraft(next);
  }, [sheetQ.data]);

  const sheet: Sheet | undefined = sheetQ.data;
  const papers = useMemo(() => sheet?.papers ?? [], [sheet]);
  const rows = useMemo(() => {
    const all = sheet?.rows ?? [];
    if (!sectionId || !rosterQ.data) return all;
    const ids = new Set(rosterQ.data.items.map((s) => s.id));
    return all.filter((r) => ids.has(r.student_id));
  }, [sheet, sectionId, rosterQ.data]);

  const saveMut = useMutation({
    mutationFn: () => {
      const entries: Array<{ paper_id: string; student_id: string; status: Status }> = [];
      for (const p of papers) {
        for (const r of rows) {
          const status = draft[p.id]?.[r.student_id];
          if (status) entries.push({ paper_id: p.id, student_id: r.student_id, status });
        }
      }
      return api.saveExamAttendance(examId, entries);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["exam-attendance", examId] });
      qc.invalidateQueries({ queryKey: ["exams"] });
      notify("Attendance saved ✓");
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't save the attendance"),
  });

  function set(paperId: string, studentId: string, status: Status) {
    setDraft((d) => ({ ...d, [paperId]: { ...(d[paperId] ?? {}), [studentId]: status } }));
  }
  function markPaper(paperId: string, status: Status) {
    setDraft((d) => ({
      ...d,
      [paperId]: Object.fromEntries(rows.map((r) => [r.student_id, status])) as Record<string, Status>,
    }));
  }

  /** Per-paper tallies read off the draft, so the header moves as you click. */
  const tally = useMemo(() => {
    const t: Record<string, { present: number; absent: number }> = {};
    for (const p of papers) {
      const marks = Object.values(draft[p.id] ?? {});
      t[p.id] = {
        present: marks.filter((m) => m === "present").length,
        absent: marks.filter((m) => m === "absent").length,
      };
    }
    return t;
  }, [draft, papers]);

  const taken = useMemo(
    () => papers.reduce((n, p) => n + (tally[p.id]?.present ?? 0) + (tally[p.id]?.absent ?? 0), 0),
    [papers, tally],
  );
  const expected = papers.length * rows.length;

  if (!examId) return null;

  if (sheetQ.isLoading) {
    return (
      <Card>
        <p className="flex items-center justify-center gap-2 py-12 text-slate-400">
          <Loader2 className="h-5 w-5 animate-spin" /> Loading the hall register…
        </p>
      </Card>
    );
  }
  if (sheetQ.isError) {
    return (
      <Card>
        <ErrorState message="Couldn't load attendance for this exam. If the exam module was just deployed, the backend may still be running the previous build." />
      </Card>
    );
  }
  if (papers.length === 0) {
    return (
      <Card>
        <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
          This exam has no datesheet yet, so there is nothing to take attendance for. Add its papers
          under <span className="font-semibold">Exams &amp; Results → Date Sheet</span> first.
        </p>
      </Card>
    );
  }
  if (rows.length === 0) {
    return (
      <Card>
        <p className="py-12 text-center text-sm text-slate-400">No students are enrolled in this exam&apos;s section.</p>
      </Card>
    );
  }

  return (
    <>
      <Card className="p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <h2 className="font-semibold text-ink-900">
            {sheet?.exam}
            <span className="ml-2 text-sm font-normal text-slate-400">
              {rows.length} candidates · {papers.length} {papers.length === 1 ? "paper" : "papers"}
            </span>
          </h2>
          <span className="text-sm text-slate-500">{taken}/{expected} recorded</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-5 py-3">#</th>
                <th className="px-5 py-3">Student</th>
                <th className="px-5 py-3">Roll No</th>
                {papers.map((p) => (
                  <th key={p.id} className="px-5 py-3">
                    <div className="text-ink-700">{p.subject_name || "—"}</div>
                    <div className="mt-0.5 font-normal normal-case tracking-normal text-slate-400">
                      {fmtDate(p.paper_date) ?? "No date"} · {tally[p.id]?.present ?? 0}P / {tally[p.id]?.absent ?? 0}A
                    </div>
                    {!readOnly && (
                      <div className="mt-1 flex gap-2 font-normal normal-case tracking-normal">
                        <button onClick={() => markPaper(p.id, "present")} className="text-emerald-600 hover:underline">All present</button>
                        <button onClick={() => markPaper(p.id, "absent")} className="text-rose-600 hover:underline">All absent</button>
                      </div>
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {rows.map((r, i) => (
                <tr key={r.student_id} className="hover:bg-slate-50/50">
                  <td className="px-5 py-2.5 text-slate-500">{i + 1}</td>
                  <td className="px-5 py-2.5 font-medium text-ink-800">{r.student_name ?? "—"}</td>
                  <td className="px-5 py-2.5 text-ink-700">{r.roll_no ?? r.admission_no ?? "—"}</td>
                  {papers.map((p) => {
                    const status = draft[p.id]?.[r.student_id];
                    if (readOnly) {
                      return (
                        <td key={p.id} className="px-5 py-2.5">
                          {status === "present" ? (
                            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">Present</span>
                          ) : status === "absent" ? (
                            <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700">Absent</span>
                          ) : (
                            <span className="text-xs text-slate-400">Not taken</span>
                          )}
                        </td>
                      );
                    }
                    return (
                      <td key={p.id} className="px-5 py-2.5">
                        <div className="inline-flex overflow-hidden rounded-lg border border-slate-200">
                          <button
                            onClick={() => set(p.id, r.student_id, "present")}
                            title="Present"
                            className={`grid h-8 w-9 place-items-center transition ${status === "present" ? "bg-emerald-500 text-white" : "text-slate-400 hover:bg-slate-50"}`}
                          >
                            <Check className="h-4 w-4" />
                          </button>
                          <button
                            onClick={() => set(p.id, r.student_id, "absent")}
                            title="Absent"
                            className={`grid h-8 w-9 place-items-center border-l border-slate-200 transition ${status === "absent" ? "bg-rose-500 text-white" : "text-slate-400 hover:bg-slate-50"}`}
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {!readOnly && (
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 p-5">
            <p className="mr-auto text-xs text-slate-400">
              Marking a candidate absent clears any mark already entered against that paper — absent is a state, not a zero.
            </p>
            <button
              onClick={() => saveMut.mutate()}
              disabled={saveMut.isPending || taken === 0}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
            >
              {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save attendance
            </button>
          </div>
        )}
      </Card>

      <Toast message={toast} />
    </>
  );
}
