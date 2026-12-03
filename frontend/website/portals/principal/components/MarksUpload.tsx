"use client";

import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type MarksImportResult } from "@skolar/api";
import { Download, FileUp } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { downloadXlsx } from "@principal/lib/exports";
import { btnGhost, btnPrimary, errText, Panel } from "@principal/lib/ledger-ui";
import { readSheet } from "@principal/lib/sheet";

/**
 * Upload Marks from Excel, for the exam Manage All Exam Result has open (it
 * was a page of its own; Principal BUG-107): a whole exam's marks from a spreadsheet. Download the template (every student sitting the exam, one
 * column per subject, with any marks already entered), fill it in Excel, and upload it. The sheet is checked first;
 * nothing is saved while any cell is wrong. A number is the mark, AB is absent, and a blank leaves the mark as it is.
 */

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
type Parsed = { rows: Array<{ key: string; marks: Record<string, string> }>; matchedCols: string[]; ignoredCols: string[] };

export function MarksUpload({ examId, examName }: { examId: string; examName: string }) {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [check, setCheck] = useState<MarksImportResult | null>(null);
  const [err, setErr] = useState("");
  // Another exam picked above: drop the last sheet's check.
  useEffect(() => { setParsed(null); setCheck(null); setErr(""); }, [examId]);
  const papersQ = useQuery({ queryKey: ["exam-papers", examId], queryFn: () => api.examPapers(examId), enabled: !!examId });
  const papers = papersQ.data ?? [];

  const template = useMutation({
    mutationFn: async () => {
      const sheets = await Promise.all(papers.map((p) => api.paperMarks(p.id)));
      const roster = sheets[0]?.rows ?? [];
      const head = ["Admission No", "Roll No", "Student", ...papers.map((p) => `${p.subject_name} (out of ${p.max_marks})`)];
      const rows = roster.map((r) => [
        r.admission_no ?? "", r.roll_no ?? "", r.student_name ?? "",
        ...sheets.map((sh) => {
          const m = sh.rows.find((x) => x.student_id === r.student_id);
          return m?.is_absent ? "AB" : m?.marks_obtained ?? "";
        }),
      ]);
      downloadXlsx(`${examName || "exam"} marks.xlsx`.replace(/[\\/:*?"<>|]/g, " "), [head, ...rows], "Marks");
      return rows.length;
    },
    onSuccess: (n) => notify(`Template downloaded with ${n} students`),
    onError: (e) => notify(errText(e, "Could not build the template")),
  });

  async function pick(file: File | undefined) {
    setErr("");
    setCheck(null);
    setParsed(null);
    if (!file) return;
    try {
      const grid = await readSheet(file);
      const head = grid[0] ?? [];
      const keyCol = head.findIndex((h) => /admission|adm\.?\s*no/i.test(h));
      const rollCol = head.findIndex((h) => /roll/i.test(h));
      const col = keyCol >= 0 ? keyCol : rollCol;
      if (col < 0) throw new Error("The first row needs an 'Admission No' (or 'Roll No') column");
      const cols: Array<{ i: number; paper: string; name: string }> = [];
      const ignored: string[] = [];
      head.forEach((h, i) => {
        if (i === keyCol || i === rollCol || /student|name/i.test(h) || !h.trim()) return;
        const p = papers.find((x) => norm(h).startsWith(norm(x.subject_name)));
        if (p) cols.push({ i, paper: p.id, name: p.subject_name });
        else ignored.push(h);
      });
      if (!cols.length) throw new Error("No column in the sheet is named after one of this exam's subjects");
      const rows = grid.slice(1).filter((r) => (r[col] ?? "").trim()).map((r) => ({
        key: (r[col] ?? "").trim(),
        marks: Object.fromEntries(cols.map((c) => [c.paper, (r[c.i] ?? "").trim()])),
      }));
      setParsed({ rows, matchedCols: cols.map((c) => c.name), ignoredCols: ignored });
      setCheck(await api.importExamMarks(examId, rows, true));
    } catch (e) {
      setErr(e instanceof Error && !("error" in e) ? e.message : errText(e, "Could not read the sheet"));
    }
  }

  const save = useMutation({
    mutationFn: () => api.importExamMarks(examId, parsed!.rows, false),
    onSuccess: (r) => {
      setCheck(r);
      qc.invalidateQueries({ queryKey: ["exam-papers"] });
      qc.invalidateQueries({ queryKey: ["exam-results", examId] });
      qc.invalidateQueries({ queryKey: ["paper-marks"] });
      qc.invalidateQueries({ queryKey: ["exams"] });
      notify(r.saved ? `Saved ${r.marks} marks (${r.changes} changed)` : "Nothing was saved");
    },
    onError: (e) => notify(errText(e, "Could not save the marks")),
  });
  const ok = check && !check.errors.length && check.marks > 0 && !check.saved;

  return (
    <div className="space-y-5">
      <Panel>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold text-ink-900">Marks from Excel</p>
            <p className="text-xs text-slate-500">Download the template, fill it in, and upload it; the sheet is checked before anything is saved.</p>
          </div>
          <div className="flex items-end gap-2">
            <button type="button" disabled={!papers.length || template.isPending} onClick={() => template.mutate()} className={btnGhost}>
              <Download className="h-4 w-4" /> Download template
            </button>
            <label className={`${btnPrimary} cursor-pointer ${!papers.length ? "pointer-events-none opacity-50" : ""}`}>
              <FileUp className="h-4 w-4" /> Upload Excel
              <input type="file" accept=".xlsx,.csv" className="sr-only" disabled={!papers.length} onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
          </div>
        </div>
        {examId && !papersQ.isLoading && !papers.length && <p className="mt-3 text-sm text-amber-700">This exam has no subjects on its datesheet yet. Add them in Date Sheet first.</p>}
        {papers.length > 0 && (
          <p className="mt-3 text-xs text-slate-500">
            Columns: Admission No, then one per subject ({papers.map((p) => `${p.subject_name} out of ${p.max_marks}`).join(", ")}). Type AB for absent; leave a cell blank to keep the mark already there.
          </p>
        )}
        {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      </Panel>

      {check && parsed && (
        <Panel
          title={check.saved ? "Saved" : "Check before saving"}
          action={ok ? <button type="button" disabled={save.isPending} onClick={() => save.mutate()} className={btnPrimary}>Save {check.marks} marks</button> : undefined}
        >
          <div className="grid gap-3 sm:grid-cols-4">
            {[
              ["Students matched", `${check.matched} of ${check.rows}`],
              ["Marks in the sheet", String(check.marks)],
              ["Will change", String(check.changes)],
              ["Problems", String(check.errors.length + check.unknown.length)],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl bg-slate-50 p-3">
                <p className="text-xs text-slate-500">{k}</p>
                <p className="text-lg font-bold text-ink-900">{v}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-slate-500">
            Subjects read: {parsed.matchedCols.join(", ")}
            {parsed.ignoredCols.length > 0 && ` · columns ignored: ${parsed.ignoredCols.join(", ")}`}
            {check.missing.length > 0 && ` · not in the sheet: ${check.missing.length} student${check.missing.length === 1 ? "" : "s"}`}
          </p>
          {check.unknown.length > 0 && (
            <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">
              Not sitting this exam (or not found), left out: {check.unknown.slice(0, 12).join(", ")}{check.unknown.length > 12 ? "…" : ""}
            </p>
          )}
          {check.errors.length > 0 && (
            <div className="mt-3 overflow-x-auto">
              <p className="mb-2 text-sm font-semibold text-rose-700">Fix these in the sheet and upload it again; nothing has been saved.</p>
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                    <th className="rounded-l-xl px-3 py-2">Row</th><th className="px-3 py-2">Student</th><th className="px-3 py-2">Subject</th><th className="px-3 py-2">Value</th><th className="rounded-r-xl px-3 py-2">Problem</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {check.errors.slice(0, 100).map((e, i) => (
                    <tr key={i}>
                      <td className="px-3 py-2 tabular-nums">{e.row}</td><td className="px-3 py-2">{e.student}</td><td className="px-3 py-2">{e.subject}</td>
                      <td className="px-3 py-2 font-mono">{e.value}</td><td className="px-3 py-2 text-rose-700">{e.message}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
      )}
      <Toast message={toast} />
    </div>
  );
}
