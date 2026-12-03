"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ExamRecord } from "@skolar/api";
import { CheckCircle2, Loader2, Lock, LockOpen, Send, Undo2 } from "lucide-react";
import { Card, PageHeader } from "@principal/components/ui";
import Link from "@principal/link";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { compareClasses } from "@principal/lib/class-order";

const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const RESULT_STYLE: Record<string, { label: string; badge: string }> = {
  published: { label: "Published", badge: "bg-emerald-50 text-emerald-700" },
  not_published: { label: "Ready to publish", badge: "bg-amber-50 text-amber-700" },
  draft: { label: "Draft", badge: "bg-slate-100 text-ink-700" },
  upcoming: { label: "No marks yet", badge: "bg-blue-50 text-blue-700" },
};
const MARKS_LABEL: Record<string, string> = {
  scheduled: "Not started",
  in_progress: "Partly entered",
  completed: "All papers marked",
  pending: "Pending",
};

function fmt(d: string | null | undefined) {
  if (!d) return "—";
  try { return new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }); } catch { return d; }
}

export default function PublishExamResultPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");

  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const classes = useMemo(() => [...(classesQ.data?.items ?? [])].sort(compareClasses), [classesQ.data]);
  const sections = useMemo(() => (sectionsQ.data?.items ?? []).filter((s) => !classId || s.class_id === classId), [sectionsQ.data, classId]);

  const examsQ = useQuery({
    queryKey: ["exams", sectionId],
    queryFn: () => api.formalExams({ section_id: sectionId }),
    enabled: !!sectionId,
  });
  const exams = useMemo(() => examsQ.data?.items ?? [], [examsQ.data]);

  const invalidate = () => qc.invalidateQueries({ queryKey: ["exams"] });
  const errText = (e: unknown, fallback: string) =>
    (e as { error?: { message?: string } })?.error?.message ?? (e instanceof Error && e.message ? e.message : fallback);

  // Publishing notifies every family of the section, and holding back takes a
  // result away from them: both ask first, saying so.
  const [confirm, setConfirm] = useState<{ kind: "publish" | "hold" | "all"; exam?: ExamRecord } | null>(null);

  // Marks lock (F7): locked before publishing, so nobody changes a mark while
  // the results are being checked. Publishing locks too; only the principal
  // unlocks, and not while results are out.
  const lockMut = useMutation({
    mutationFn: async ({ id, lock }: { id: string; lock: boolean }): Promise<void> => { if (lock) await api.lockExamMarks(id); else await api.unlockExamMarks(id); },
    onSuccess: (_d, v) => { invalidate(); notify(v.lock ? "Marks locked — no one can change them now" : "Marks unlocked for correction"); },
    onError: (e) => notify(errText(e, "Couldn't change the lock")),
  });

  const setStatusMut = useMutation({
    mutationFn: ({ id, result_status }: { id: string; result_status: string }) => api.updateFormalExam(id, { result_status }),
    onSuccess: (_d, v) => {
      invalidate();
      setConfirm(null);
      notify(v.result_status === "published"
        ? "Results published — the class and their parents have been notified"
        : "Results held back — students can no longer see them");
    },
    onError: (e) => notify(errText(e, "Couldn't update")),
  });

  const publishAllMut = useMutation({
    mutationFn: () => api.publishExamResults(sectionId),
    onSuccess: (r) => {
      invalidate();
      setConfirm(null);
      const done = r.published ? `Published ${r.published} result${r.published === 1 ? "" : "s"}` : "";
      // Naming what was passed over matters: silently publishing fewer exams
      // than the button implied is how an unmarked exam goes unnoticed.
      const held = r.skipped
        ? `${done ? " · " : ""}${r.skipped} skipped — no marks entered yet${r.skipped_names?.length ? `: ${r.skipped_names.slice(0, 3).join(", ")}${r.skipped > 3 ? "…" : ""}` : ""}`
        : "";
      notify(done || held ? `${done}${held}` : "Nothing was waiting to be published");
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't publish"),
  });

  const waiting = exams.filter((e) => e.result_status === "not_published" || e.result_status === "draft").length;
  // Why "Publish all waiting" is off, said beside it: a bare (0) looked broken (Principal BUG-111).
  const waitingHint = !sectionId || waiting || examsQ.isLoading ? ""
    : exams.length === 0 ? "No exams for this section yet."
    : exams.every((e) => e.result_status === "published") ? "Every result here is already published."
    : "No exam is ready: enter marks first, then lock them to check before publishing.";

  function canPublish(e: ExamRecord) {
    return e.marks_status !== "scheduled";
  }

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Publish Results"
      />
      {/* The first of the two releases, said so (Principal BUG-110). */}
      <p className="-mt-3 text-sm text-slate-500">
        Step 1 of 2: release each exam&apos;s results here. Then write remarks and release the term&apos;s report cards under{" "}
        <Link href="/result-management/generate-report-card" className="font-semibold text-brand-700 hover:underline">Report Cards</Link>.
      </p>

      <Card className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-500">Class <span className="text-rose-500">*</span></label>
            <select value={classId} onChange={(e) => { setClassId(e.target.value); setSectionId(""); }} className={inp}>
              <option value="">Select class…</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-500">Section <span className="text-rose-500">*</span></label>
            <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} disabled={!classId} className={inp}>
              <option value="">{classId ? "Select section…" : "Pick a class first"}</option>
              {sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}
            </select>
          </div>
          <div className="flex flex-col justify-end gap-1">
            <button
              onClick={() => setConfirm({ kind: "all" })}
              title={waitingHint || undefined}
              disabled={!sectionId || !waiting || publishAllMut.isPending}
              className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
            >
              {publishAllMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              Publish all waiting ({waiting})
            </button>
            {waitingHint && <p className="text-xs text-slate-500" data-testid="publish-hint">{waitingHint}</p>}
          </div>
        </div>
      </Card>

      <Card className="p-0">
        <div className="border-b border-slate-100 px-5 py-3">
          <h2 className="font-semibold text-ink-900">Exam results</h2>
        </div>
        {!sectionId ? (
          <p className="px-5 py-12 text-center text-sm text-slate-400">Select a class &amp; section to see its results.</p>
        ) : examsQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 px-5 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : exams.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-slate-400">No exams for this section yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-5 py-3">Exam</th>
                  <th className="px-5 py-3">Marks entry</th>
                  <th className="px-5 py-3">Marks lock</th>
                  <th className="px-5 py-3" title="Share of the section's students who passed every paper; a student not yet marked in every paper is not counted as passed">Passed every paper</th>
                  <th className="px-5 py-3">Result</th>
                  <th className="px-5 py-3">Published</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {exams.map((e) => {
                  const style = RESULT_STYLE[e.result_status] ?? RESULT_STYLE.upcoming!;
                  const published = e.result_status === "published";
                  return (
                    <tr key={e.id} className="hover:bg-slate-50/50">
                      <td className="px-5 py-3">
                        <p className="font-semibold text-ink-800">{e.name}</p>
                        <p className="text-xs capitalize text-slate-400">{e.exam_type.replace(/_/g, " ")} · {e.paper_count ?? 0} paper{(e.paper_count ?? 0) === 1 ? "" : "s"}</p>
                      </td>
                      <td className="px-5 py-3 text-ink-700">{MARKS_LABEL[e.marks_status] ?? e.marks_status}</td>
                      <td className="px-5 py-3">
                        {e.marks_locked_at || published ? (
                          <span className="inline-flex items-center gap-2">
                            <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-600"><Lock className="h-3 w-3" /> Locked</span>
                            {!published && (
                              <button onClick={() => lockMut.mutate({ id: e.id, lock: false })} disabled={lockMut.isPending} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:underline disabled:opacity-50">
                                <LockOpen className="h-3 w-3" /> Unlock
                              </button>
                            )}
                          </span>
                        ) : e.marks_status === "scheduled" ? (
                          // No marks yet: nothing to lock (Principal BUG-112); the API refuses it too.
                          <span title="Enter marks first; there is nothing to lock yet" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-100 px-3 text-xs font-semibold text-slate-300">
                            <Lock className="h-3.5 w-3.5" /> Lock marks
                          </span>
                        ) : (
                          <button onClick={() => lockMut.mutate({ id: e.id, lock: true })} disabled={lockMut.isPending} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50">
                            <Lock className="h-3.5 w-3.5" /> Lock marks
                          </button>
                        )}
                      </td>
                      <td className="px-5 py-3 text-ink-700">
                        {/* The figure is students who passed every paper, out of the section, not the pass mark (Principal BUG-112). */}
                        {e.pass_pct === null || e.marks_status === "scheduled" ? "—" : (
                          <>{e.pass_pct}% of students{e.marks_status !== "completed" && <span className="block text-xs text-amber-700">marks still coming</span>}</>
                        )}
                      </td>
                      <td className="px-5 py-3"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${style.badge}`}>{style.label}</span></td>
                      <td className="px-5 py-3 text-slate-500">{published ? fmt(e.published_at) : "—"}</td>
                      <td className="px-5 py-3 text-right">
                        {published ? (
                          <button
                            onClick={() => setConfirm({ kind: "hold", exam: e })}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 transition hover:bg-slate-50"
                          >
                            <Undo2 className="h-3.5 w-3.5" /> Hold back
                          </button>
                        ) : canPublish(e) ? (
                          <button
                            onClick={() => setConfirm({ kind: "publish", exam: e })}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-200 px-3 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" /> Publish
                          </button>
                        ) : (
                          <span className="inline-flex flex-col items-end text-xs">
                            <span className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-100 px-3 font-semibold text-slate-300"><CheckCircle2 className="h-3.5 w-3.5" /> Publish</span>
                            <span className="mt-0.5 text-slate-400">Enter marks first</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {confirm && (
        <ConfirmModal
          title={confirm.kind === "hold" ? "Hold back these results?" : "Publish results?"}
          tone={confirm.kind === "hold" ? "danger" : "brand"}
          confirmLabel={confirm.kind === "hold" ? "Hold back" : "Publish and notify"}
          busy={setStatusMut.isPending || publishAllMut.isPending}
          message={
            confirm.kind === "all" ? (
              <>Publish the {waiting} waiting result{waiting === 1 ? "" : "s"} of this section? Every student and parent of the section is notified, and the marks lock.</>
            ) : confirm.kind === "publish" ? (
              <>Publish the results of <b>{confirm.exam?.name}</b>? Every student who sat it and their parents are notified, and its marks lock.</>
            ) : (
              <>Hold back the results of <b>{confirm.exam?.name}</b>? Students and parents stop seeing them. The marks stay locked until you unlock them.</>
            )
          }
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            if (confirm.kind === "all") publishAllMut.mutate();
            else if (confirm.exam) setStatusMut.mutate({ id: confirm.exam.id, result_status: confirm.kind === "publish" ? "published" : "not_published" });
          }}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
