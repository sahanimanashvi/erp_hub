"use client";

import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type ExamRecord } from "@skolar/api";
import { CalendarDays, CheckCircle2, Download, Loader2, Send, Undo2 } from "lucide-react";
import { Card, ErrorState } from "@principal/components/ui";
import { Toast, downloadCsv, useToast } from "@principal/components/actions";

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

function fmtDate(d: string | null) {
  if (!d) return "—";
  try { return new Date(d).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric" }); } catch { return d; }
}
function fmtStamp(d: string | null | undefined) {
  if (!d) return "";
  try { return new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return d; }
}
function fmtTime(t: string | null) {
  if (!t) return "—";
  const [h, m] = t.split(":");
  const hh = Number(h);
  return `${((hh + 11) % 12) + 1}:${m} ${hh < 12 ? "AM" : "PM"}`;
}

/**
 * An exam's datesheet with its publish switch. Manage Exam opens it from an
 * exam's row (Principal BUG-82); View Exam Schedule and Publish Exam Schedule
 * are no longer menu entries of their own, their addresses open Manage Exam,
 * so the datesheet's CSV export (View Exam Schedule's one extra) lives here.
 *
 * An exam is a draft until this releases it: `/api/erp/exams/mine` and the
 * guardian's child-exams read skip exams whose `schedule_published_at` is
 * null, so what the office is still typing never reaches a family's phone.
 */
export function ExamSchedulePanel({ examId, exam }: { examId: string; exam: ExamRecord | undefined }) {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  const papersQ = useQuery({ queryKey: ["exam-papers", examId], queryFn: () => api.examPapers(examId), enabled: !!examId });
  const papers = useMemo(
    () => [...(papersQ.data ?? [])].sort((a, b) =>
      `${a.paper_date ?? "9999"} ${a.start_time ?? "99"}`.localeCompare(`${b.paper_date ?? "9999"} ${b.start_time ?? "99"}`)),
    [papersQ.data],
  );

  const refresh = () => { qc.invalidateQueries({ queryKey: ["exams"] }); qc.invalidateQueries({ queryKey: ["exams-summary"] }); };
  const publishMut = useMutation({
    mutationFn: () => api.publishExamSchedule(examId),
    onSuccess: () => { refresh(); notify("Schedule published ✓ — students and parents can see it now"); },
    onError: (e) => notify(errMsg(e)),
  });
  const unpublishMut = useMutation({
    mutationFn: () => api.unpublishExamSchedule(examId),
    onSuccess: () => { refresh(); notify("Schedule withdrawn — back in draft"); },
    onError: (e) => notify(errMsg(e)),
  });

  function exportCsv() {
    downloadCsv(
      `datesheet-${(exam?.name ?? "exam").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      ["#", "Subject", "Date", "From", "To", "Room", "Max Marks", "Pass Marks"],
      papers.map((p, i) => [i + 1, p.subject_name, p.paper_date ?? "", p.start_time ?? "", p.end_time ?? "", p.room ?? "", p.max_marks, p.pass_marks]),
    );
    notify("Datesheet exported");
  }

  if (!examId) return null;
  const published = Boolean(exam?.schedule_published_at);
  const busy = publishMut.isPending || unpublishMut.isPending;

  return (
    <>
      <Card className="p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <div className="flex items-center gap-2">
            <CalendarDays className="h-5 w-5 text-brand-600" />
            <h2 className="font-semibold text-ink-900">{exam?.name ?? "Datesheet"}</h2>
            {exam && (
              <span
                data-testid="schedule-status"
                className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${published ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}
              >
                {published ? `Published · ${fmtStamp(exam.schedule_published_at)}` : "Draft · not visible to students and parents"}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={exportCsv}
              disabled={papers.length === 0}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              <Download className="h-4 w-4" /> Export CSV
            </button>
            {published ? (
              <button
                onClick={() => unpublishMut.mutate()}
                disabled={busy || exam?.result_status === "published"}
                title={exam?.result_status === "published" ? "Results are out — the schedule stays public" : undefined}
                className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
              >
                {unpublishMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />} Unpublish
              </button>
            ) : (
              <button
                onClick={() => publishMut.mutate()}
                disabled={busy || papers.length === 0}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
              >
                {publishMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Publish Schedule
              </button>
            )}
          </div>
        </div>

        {papersQ.isError ? (
          <div className="p-5"><ErrorState message="Couldn't load this datesheet. If the exam module was just deployed, the backend may still be running the previous build." /></div>
        ) : papersQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 px-5 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : papers.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-slate-400">
            No papers on this datesheet yet — add them under Date Sheet before publishing.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-5 py-3">#</th>
                  <th className="px-5 py-3">Subject</th>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3">Time</th>
                  <th className="px-5 py-3">Room</th>
                  <th className="px-5 py-3 text-right">Max / Pass</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {papers.map((p, i) => (
                  <tr key={p.id} className="hover:bg-slate-50/50">
                    <td className="px-5 py-3 text-slate-500">{i + 1}</td>
                    <td className="px-5 py-3 font-semibold text-ink-800">{p.subject_name || "—"}</td>
                    <td className="px-5 py-3 text-ink-700">{fmtDate(p.paper_date)}</td>
                    <td className="px-5 py-3 text-ink-700">{fmtTime(p.start_time)} – {fmtTime(p.end_time)}</td>
                    <td className="px-5 py-3 text-ink-700">{p.room ?? "—"}</td>
                    <td className="px-5 py-3 text-right text-ink-700">{p.max_marks} / {p.pass_marks}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="flex items-start gap-2 border-t border-slate-100 px-5 py-3 text-xs text-slate-500">
          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
          <span>
            Publishing releases this datesheet to every student of the section and their parents (their portals list only
            published schedules) and notifies them. Unpublishing takes it back into draft until results are out.
          </span>
        </div>
      </Card>
      <Toast message={toast} />
    </>
  );
}
