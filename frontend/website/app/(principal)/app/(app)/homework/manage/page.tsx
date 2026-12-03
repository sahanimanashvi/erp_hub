"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, Eye, Loader2, Pencil, Plus, Send, Trash2, X, XCircle } from "lucide-react";
import Link from "@principal/link";
import { api, type HomeworkPublishStatus, type HomeworkTask } from "@skolar/api";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, SelectCheckbox, useBulkSelection,
} from "@skolar/ui";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useAcademicCascade } from "@principal/lib/filters";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { DateFilter, fetchAll, inDateRange, useClassSubjects, useSectionIndex } from "@principal/lib/academic-lists";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const STATUS_BADGE: Record<HomeworkPublishStatus, string> = {
  published: "bg-emerald-50 text-emerald-700",
  draft: "bg-slate-100 text-ink-700",
  closed: "bg-rose-50 text-rose-700",
};
const STATUS_LABEL: Record<HomeworkPublishStatus, string> = {
  published: "Published",
  draft: "Draft",
  closed: "Closed",
};

function fmt(d: string | null | undefined) {
  if (!d) return "—";
  try { return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }); } catch { return d; }
}

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}

/** The marking pile for one task: what the class handed in, and grading it. */
function SubmissionsPanel({ task, onClose, notify }: { task: HomeworkTask; onClose: () => void; notify: (m: string) => void }) {
  const qc = useQueryClient();
  const subsQ = useQuery({ queryKey: ["hw-submissions", task.id], queryFn: () => api.homeworkSubmissions(task.id) });
  const [grades, setGrades] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<Record<string, string>>({});

  const reviewMut = useMutation({
    mutationFn: (id: string) => api.reviewHomeworkSubmission(id, { grade: grades[id], feedback: feedback[id] }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["hw-submissions", task.id] });
      qc.invalidateQueries({ queryKey: ["homework"] });
      notify("Marked as reviewed ✓");
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't save the review"),
  });

  const subs = subsQ.data ?? [];

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/30" onClick={onClose}>
      <div className="flex h-full w-full flex-col bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 p-5">
          <div className="min-w-0">
            <h3 className="truncate text-lg font-bold text-ink-900">{task.title}</h3>
            <p className="mt-0.5 text-sm text-slate-500">
              {task.submissions_count}/{task.total_students} submitted
              {task.late_count > 0 && <span className="text-amber-600"> · {task.late_count} late</span>}
              {task.reviewed_count > 0 && <span className="text-emerald-600"> · {task.reviewed_count} reviewed</span>}
            </p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5" /></button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {task.description && (
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">Description</p>
              <p className="whitespace-pre-wrap rounded-xl bg-slate-50 p-3.5 text-sm text-slate-700">{task.description}</p>
            </div>
          )}
          {(task.attachments ?? []).length > 0 && (
            <div>
              <p className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400">Attached by the teacher</p>
              <ul className="space-y-1.5">
                {(task.attachments ?? []).map((f, i) => (
                  <li key={`${f.name}-${i}`}>
                    <a href={f.url} download={f.name} className="inline-flex items-center gap-2 text-sm font-medium text-brand-700 hover:underline">
                      <Download className="h-4 w-4" /> {f.name}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">Submissions</p>
            {subsQ.isLoading ? (
              <p className="flex items-center gap-2 py-8 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
            ) : subs.length === 0 ? (
              <p className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-sm text-slate-400">
                Nobody has handed this in yet.
              </p>
            ) : (
              <ul className="space-y-3">
                {subs.map((s) => (
                  <li key={s.id} className="rounded-xl border border-slate-100 p-3.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink-800">{s.student_name ?? "Student"}</span>
                      {s.admission_no && <span className="text-xs text-slate-400">#{s.admission_no}</span>}
                      {s.is_late && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-700">Late</span>}
                      {s.status === "reviewed" && <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Reviewed{s.grade ? ` · ${s.grade}` : ""}</span>}
                      <span className="ml-auto text-xs text-slate-400">{fmt(s.submitted_at)}</span>
                    </div>
                    {s.content && <p className="mt-2 whitespace-pre-wrap text-sm text-ink-700">{s.content}</p>}
                    {s.attachments.length > 0 && (
                      <ul className="mt-2 flex flex-wrap gap-3">
                        {s.attachments.map((f, i) => (
                          <li key={`${f.name}-${i}`}>
                            <a href={f.url} download={f.name} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
                              <Download className="h-4 w-4" /> {f.name}
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      <input
                        value={grades[s.id] ?? s.grade ?? ""}
                        onChange={(e) => setGrades((g) => ({ ...g, [s.id]: e.target.value }))}
                        placeholder="Grade"
                        maxLength={32}
                        className="h-9 w-24 rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-brand-500"
                      />
                      <input
                        value={feedback[s.id] ?? s.feedback ?? ""}
                        onChange={(e) => setFeedback((f) => ({ ...f, [s.id]: e.target.value }))}
                        placeholder="Feedback for the student"
                        className="h-9 flex-1 rounded-lg border border-slate-200 px-2.5 text-sm outline-none focus:border-brand-500"
                      />
                      <button
                        onClick={() => reviewMut.mutate(s.id)}
                        disabled={reviewMut.isPending}
                        className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
                      >
                        <CheckCircle2 className="h-4 w-4" /> {s.status === "reviewed" ? "Update" : "Mark reviewed"}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Edit the parts of a task a principal fixes after the fact — the title and
 *  the due date. Everything else is set at creation. */
function EditModal({ task, busy, onClose, onSave }: { task: HomeworkTask; busy: boolean; onClose: () => void; onSave: (title: string, due: string) => void }) {
  const [title, setTitle] = useState(task.title);
  const [due, setDue] = useState(task.due_date ?? "");
  const [err, setErr] = useState("");
  function save() {
    if (!title.trim()) return setErr("Title is required.");
    if (title.trim().length > 256) return setErr("Title can be at most 256 characters.");
    setErr("");
    onSave(title.trim(), due);
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={busy ? undefined : onClose} role="dialog" aria-label="Edit homework">
      <div className="w-full max-w-lg rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">Edit Homework</h3>
          <button onClick={onClose} disabled={busy} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-4 px-5 py-5">
          <div><Lbl req>Title</Lbl><input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={256} className={inp} /></div>
          <div><Lbl>Submission Date</Lbl><input type="date" value={due} onChange={(e) => setDue(e.target.value)} className={inp} /></div>
          {err && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">{err}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button onClick={onClose} disabled={busy} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
          <button onClick={save} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-60">{busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : "Save"}</button>
        </div>
      </div>
    </div>
  );
}

const PUBLISH_OPTIONS = (Object.keys(STATUS_LABEL) as HomeworkPublishStatus[]).map((v) => ({ value: v, label: STATUS_LABEL[v] }));
const TYPE_OPTIONS = [{ value: "homework", label: "Homework" }, { value: "assignment", label: "Assignment" }];

export default function ManageHomeworkPage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();

  // Session -> Class -> Section -> Subject, each narrowing the next. Section,
  // subject, status, type and search go to the server; session and class are
  // matched here through the task's section, because tasks set before sessions
  // were stored carry none of their own.
  const cascade = useAcademicCascade();
  const sectionIx = useSectionIndex();
  const subjects = useClassSubjects(cascade.yearId, cascade.classId);
  const [subject, setSubject] = useState("");
  const [publish, setPublish] = useState("");
  const [taskType, setTaskType] = useState("");
  const [q, setQ] = useState("");
  const [dueFrom, setDueFrom] = useState("");
  const [dueTo, setDueTo] = useState("");

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState<HomeworkTask | null>(null);
  const [edit, setEdit] = useState<HomeworkTask | null>(null);

  // A subject picked for one class is not offered under another: drop it.
  useEffect(() => { setSubject(""); }, [cascade.classId]);

  const listQ = useQuery({
    queryKey: ["homework", "manage", cascade.sectionId, subject, publish, taskType, q],
    queryFn: () => fetchAll<HomeworkTask>("/api/erp/homework", {
      section_id: cascade.sectionId || undefined,
      subject_id: subject || undefined,
      publish_status: publish || undefined,
      task_type: taskType || undefined,
      q: q || undefined,
    }),
  });

  const statusMut = useMutation({
    mutationFn: ({ id, publish_status }: { id: string; publish_status: HomeworkPublishStatus }) =>
      api.updateHomework(id, { publish_status }),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["homework"] });
      notify(v.publish_status === "published" ? "Published to the class ✓" : "Closed for submissions");
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't update"),
  });
  const editMut = useMutation({
    mutationFn: ({ id, title, due_date }: { id: string; title: string; due_date: string | null }) =>
      api.updateHomework(id, { title, due_date }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["homework"] }); setEdit(null); notify("Homework updated ✓"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't update"),
  });
  const deleteMut = useMutation({
    mutationFn: (id: string) => api.deleteHomework(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["homework"] }); notify("Homework deleted"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't delete"),
  });

  const rows = useMemo(() => listQ.data?.items ?? [], [listQ.data]);
  const filtered = useMemo(() => rows.filter((r) => {
    const s = sectionIx.index.get(r.section_id);
    const year = r.academic_year_id || s?.yearId || "";
    if (cascade.yearId && year && year !== cascade.yearId) return false;
    if (cascade.classId && s?.classId !== cascade.classId) return false;
    return inDateRange(r.due_date, dueFrom, dueTo);
  }), [rows, sectionIx.index, cascade.yearId, cascade.classId, dueFrom, dueTo]);

  const filterKey = [cascade.yearId, cascade.classId, cascade.sectionId, subject, publish, taskType, q, dueFrom, dueTo].join("|");
  useEffect(() => setPage(1), [filterKey]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  const selection = useBulkSelection(pageRows.map((r) => r.id), filterKey);
  const [bulkOpen, setBulkOpen] = useState(false);
  const bulkCount = selection.count(filtered.length);
  const bulkMut = useMutation({
    mutationFn: () => deleteEach(selection.allMatching ? filtered.map((r) => r.id) : selection.ids, api.deleteHomework),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["homework"] });
      setBulkOpen(false); selection.clear();
      notify(bulkMessage(r.done === 1 ? "task" : "tasks", r));
    },
    onError: (e) => { setBulkOpen(false); notify(e instanceof Error ? e.message : "Couldn't delete"); },
  });

  const active = cascade.active + [subject, publish, taskType, q, dueFrom, dueTo].filter(Boolean).length;
  function clearFilters() {
    cascade.reset(); setSubject(""); setPublish(""); setTaskType(""); setQ(""); setDueFrom(""); setDueTo("");
  }

  const createHref = (kind: "homework" | "assignment") => {
    const q = new URLSearchParams({
      ...(kind === "assignment" ? { type: "assignment" } : {}),
      ...(cascade.classId ? { class: cascade.classId } : {}),
      ...(cascade.sectionId ? { section: cascade.sectionId } : {}),
    });
    const qs = q.toString();
    return `/homework/create${qs ? `?${qs}` : ""}`;
  };

  return (
    <div className="w-full space-y-6">
      {/* The homework and assignments list, and where both are created from: the
          buttons open their forms (sheet round 9, BUG-23; Create Homework is no
          longer a menu item of its own). The class and section picked in the
          filters go with them. */}
      <PageTitle>{"Homework"}</PageTitle>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Link href={createHref("homework")} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> Create Homework</Link>
        <Link href={createHref("assignment")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><Plus className="h-4 w-4" /> Create Assignment</Link>
      </div>

      <section className="space-y-4 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <FilterBar active={active} onClear={clearFilters}>
          <FilterSelect label="Session" value={cascade.yearId} onChange={cascade.setYearId} options={cascade.yearOptions} allLabel="All sessions" loading={cascade.loading.years} />
          <FilterSelect label="Class" value={cascade.classId} onChange={cascade.setClassId} options={cascade.classOptions} allLabel="All classes" loading={cascade.loading.classes} />
          <FilterSelect label="Section" value={cascade.sectionId} onChange={cascade.setSectionId} options={cascade.sectionOptions} allLabel="All sections" dependsOn={{ label: "Class", value: cascade.classId }} loading={cascade.loading.sections} />
          <FilterSelect label="Subject" value={subject} onChange={setSubject} options={subjects.options} allLabel="All subjects" dependsOn={{ label: "Class", value: cascade.classId }} loading={subjects.loading} />
          <FilterSelect label="Status" value={publish} onChange={setPublish} options={PUBLISH_OPTIONS} />
          <FilterSelect label="Type" value={taskType} onChange={setTaskType} options={TYPE_OPTIONS} />
          <DateFilter label="Due from" value={dueFrom} onChange={setDueFrom} max={dueTo} />
          <DateFilter label="Due to" value={dueTo} onChange={setDueTo} min={dueFrom} />
          <FilterSearch value={q} onChange={setQ} placeholder="Search by title" />
        </FilterBar>

        <BulkActionBar selection={selection} total={filtered.length} noun="tasks">
          <BulkDeleteButton onClick={() => setBulkOpen(true)} />
        </BulkActionBar>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-ink-900">
            Homework List <span className="font-normal text-slate-400">· {filtered.length} {filtered.length === 1 ? "task" : "tasks"}</span>
          </h2>
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="w-10 px-4 py-3">
                  <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every task on this page" />
                </th>
                <th className="px-4 py-3">Title</th><th className="px-4 py-3">Class</th><th className="px-4 py-3">Subject</th><th className="px-4 py-3">Date of Homework</th><th className="px-4 py-3">Submission Date</th><th className="px-4 py-3">Submitted</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {listQ.isLoading ? (
                <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
              ) : listQ.isError ? (
                <tr><td colSpan={9} className="px-4 py-10 text-center text-rose-600">Couldn&apos;t load homework. <button onClick={() => listQ.refetch()} className="font-semibold underline">Try again</button></td></tr>
              ) : pageRows.length === 0 ? (
                <tr><td colSpan={9} className="px-4 py-10 text-center text-slate-400">{active ? "No homework matches these filters." : "No homework has been set yet."}</td></tr>
              ) : pageRows.map((r) => {
                const ps = (r.publish_status ?? "published") as HomeworkPublishStatus;
                return (
                  <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                    <td className="px-4 py-3"><SelectCheckbox checked={selection.isSelected(r.id)} onChange={() => selection.toggle(r.id)} label={`Select ${r.title}`} /></td>
                    <td className="px-4 py-3 font-medium text-ink-800">{r.title}{r.task_type === "assignment" && <span className="ml-1.5 rounded-full bg-brand-50 px-2 py-0.5 text-[11px] font-semibold text-brand-700">Assignment</span>}</td>
                    <td className="px-4 py-3 text-ink-700">{sectionIx.label(r.section_id) || "—"}</td>
                    <td className="px-4 py-3 text-ink-700">{r.subject_id ? subjects.name.get(r.subject_id) ?? "—" : "—"}</td>
                    <td className="px-4 py-3 text-ink-700">{fmt(r.assigned_date)}</td>
                    <td className="px-4 py-3 text-ink-700">{fmt(r.due_date)}</td>
                    <td className="px-4 py-3 text-ink-700">
                      {r.submissions_count}/{r.total_students}
                      {r.late_count > 0 && <span className="ml-1 text-xs text-amber-600">({r.late_count} late)</span>}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE[ps]}`}>{STATUS_LABEL[ps]}</span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <button onClick={() => setEdit(r)} title="Edit title / due date" aria-label="Edit" className="inline-grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-ink-800"><Pencil className="h-3.5 w-3.5" /></button>
                        <button onClick={() => setOpen(r)} title="View & mark submissions" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 transition hover:bg-brand-50 hover:text-brand-700"><Eye className="h-3.5 w-3.5" /> View</button>
                        {ps === "draft" ? (
                          <button onClick={() => statusMut.mutate({ id: r.id, publish_status: "published" })} title="Publish to the class" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-200 px-3 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-50"><Send className="h-3.5 w-3.5" /> Publish</button>
                        ) : ps === "published" ? (
                          <button onClick={() => statusMut.mutate({ id: r.id, publish_status: "closed" })} title="Stop accepting submissions" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 transition hover:bg-slate-50"><XCircle className="h-3.5 w-3.5" /> Close</button>
                        ) : null}
                        <button
                          onClick={() => { if (confirm(`Delete “${r.title}”? Submissions for it are deleted too.`)) deleteMut.mutate(r.id); }}
                          title="Delete"
                          aria-label="Delete"
                          className="inline-grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-rose-500 transition hover:bg-rose-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <span>Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage === 1} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Previous</button>
            {Array.from({ length: pageCount }, (_, i) => i + 1).slice(Math.max(0, safePage - 3), safePage + 2).map((n) => (
              <button key={n} onClick={() => setPage(n)} className={n === safePage ? "rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white" : "rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50"}>{n}</button>
            ))}
            <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage === pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Next</button>
          </div>
        </div>
      </section>

      {bulkOpen && (
        <BulkDeleteDialog
          count={bulkCount}
          noun={bulkCount === 1 ? "task" : "tasks"}
          consequence="Each task is deleted permanently, together with every submission, grade and feedback filed against it. This cannot be undone."
          allMatching={selection.allMatching}
          busy={bulkMut.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => bulkMut.mutate()}
        />
      )}
      {open && <SubmissionsPanel task={open} onClose={() => setOpen(null)} notify={notify} />}
      {edit && <EditModal task={edit} busy={editMut.isPending} onClose={() => setEdit(null)} onSave={(title, due) => editMut.mutate({ id: edit.id, title, due_date: due || null })} />}
      <Toast message={toast} />
    </div>
  );
}
