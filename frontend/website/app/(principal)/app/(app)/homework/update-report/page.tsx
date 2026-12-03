"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type StudentRecord } from "@skolar/api";
import { ChevronDown, ClipboardList, Download, Loader2, Save } from "lucide-react";
import { Toast, downloadCsv, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useSectionLabel } from "@principal/lib/plan-modules";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** What the teacher can record against a student for one task. "Completed" and
 *  "Late" both write a submission row; "Not Submitted" removes it. */
const STATUS_OPTS = ["Completed", "Late", "Not Submitted"] as const;
type Status = (typeof STATUS_OPTS)[number];

type Opt = { id: string; name: string };
type RowState = { status: Status; grade: string; remark: string };

function Sel({ value, onChange, options, placeholder, disabled }: { value: string; onChange: (v: string) => void; options: Opt[]; placeholder: string; disabled?: boolean }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={`${inp} appearance-none pr-9 disabled:bg-slate-50 disabled:text-slate-400 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.id} value={o.id} className="text-ink-800">{o.name}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function fmtDay(d: string | null | undefined): string {
  if (!d) return "";
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? "" : t.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "report";
const REPORT_HEAD = ["#", "Student", "Roll No", "Admission No", "Status", "Submitted On", "Grade", "Remarks"];

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}

export default function UpdateHomeworkReportPage() {
  const sectionLabel = useSectionLabel();
  const [toast, notify] = useToast();
  const qc = useQueryClient();

  const [session, setSession] = useState("");
  const [klass, setKlass] = useState("");
  const [section, setSection] = useState("");
  const [subject, setSubject] = useState("");
  const [homework, setHomework] = useState("");
  // The title is kept with the choice: looked up from the homework list, the
  // header went blank as soon as a filter above it changed (sheet round 9, BUG-31).
  const [applied, setApplied] = useState<{ section: string; task: string; title: string } | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [edits, setEdits] = useState<Record<string, RowState>>({});

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });

  const years: Opt[] = useMemo(() => (yearsQ.data?.items ?? []).map((y) => ({ id: y.id, name: y.is_current ? `${y.name} (current)` : y.name })), [yearsQ.data]);
  const classes: Opt[] = useMemo(() => (classesQ.data?.items ?? []).map((c) => ({ id: c.id, name: c.name })), [classesQ.data]);
  const sections: Opt[] = useMemo(
    () => (sectionsQ.data?.items ?? []).filter((s) => !klass || s.class_id === klass).map((s) => ({ id: s.id, name: s.name })),
    [sectionsQ.data, klass],
  );
  // As with sections: the chosen class's own subjects, plus any kept school-wide.
  const subjects: Opt[] = useMemo(
    () => (subjectsQ.data?.items ?? []).filter((s) => !s.class_id || s.class_id === klass).map((s) => ({ id: s.id, name: s.name })),
    [subjectsQ.data, klass],
  );

  // The tasks that actually exist for the chosen section — the old screen listed
  // four hard-coded titles that matched nothing in the database.
  const tasksQ = useQuery({
    queryKey: ["homework", section, subject, session],
    queryFn: () => api.homework({ section_id: section, subject_id: subject || undefined, academic_year_id: session || undefined }),
    enabled: !!section,
  });
  const tasks: Opt[] = useMemo(() => (tasksQ.data?.items ?? []).map((t) => ({ id: t.id, name: t.title })), [tasksQ.data]);
  const task = useMemo(() => (tasksQ.data?.items ?? []).find((t) => t.id === applied?.task), [tasksQ.data, applied]);

  const rosterQ = useQuery({ queryKey: ["roster", applied?.section], queryFn: () => api.students(applied!.section), enabled: !!applied?.section });
  const subsQ = useQuery({ queryKey: ["hw-submissions", applied?.task], queryFn: () => api.homeworkSubmissions(applied!.task), enabled: !!applied?.task });

  const students = useMemo(() => (rosterQ.data?.items ?? []) as StudentRecord[], [rosterQ.data]);
  const byStudent = useMemo(() => new Map((subsQ.data ?? []).map((s) => [s.student_id, s] as const)), [subsQ.data]);

  // Seed the grid from what is already recorded, so a save doesn't wipe it.
  useEffect(() => {
    if (!applied || !subsQ.data || !rosterQ.data) return;
    const next: Record<string, RowState> = {};
    for (const s of (rosterQ.data.items ?? []) as StudentRecord[]) {
      const sub = byStudent.get(s.id);
      next[s.id] = {
        status: !sub ? "Not Submitted" : sub.is_late ? "Late" : "Completed",
        grade: sub?.grade ?? "",
        remark: sub?.feedback ?? "",
      };
    }
    setEdits(next);
  }, [applied, subsQ.data, rosterQ.data, byStudent]);

  const saveMut = useMutation({
    mutationFn: async () => {
      const taskId = applied!.task;
      // One call per student whose row differs from what is stored.
      const jobs = students.map((s) => {
        const e = edits[s.id];
        if (!e) return null;
        const sub = byStudent.get(s.id);
        const wantSubmitted = e.status !== "Not Submitted";
        const unchanged =
          (!sub && !wantSubmitted) ||
          (!!sub && wantSubmitted && (sub.is_late ? "Late" : "Completed") === e.status &&
            (sub.grade ?? "") === e.grade && (sub.feedback ?? "") === e.remark);
        if (unchanged) return null;
        return api.recordHomeworkSubmission(taskId, s.id, {
          submitted: wantSubmitted,
          is_late: e.status === "Late",
          grade: e.grade || undefined,
          feedback: e.remark || undefined,
        });
      }).filter(Boolean) as Promise<unknown>[];
      await Promise.all(jobs);
      return jobs.length;
    },
    onSuccess: (n) => {
      qc.invalidateQueries({ queryKey: ["hw-submissions", applied?.task] });
      qc.invalidateQueries({ queryKey: ["homework"] });
      notify(n === 0 ? "Nothing to update" : `Homework report updated for ${n} student${n === 1 ? "" : "s"} ✓`);
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't save the report"),
  });

  function submit() {
    if (!klass) return notify("Please select a class");
    if (!section) return notify(`Please select a ${sectionLabel.toLowerCase()}`);
    if (!homework) return notify("Please select a homework");
    setApplied({ section, task: homework, title: tasks.find((t) => t.id === homework)?.name ?? "" });
  }

  // Downloads live here: Download Homework Report was a page of its own that
  // did only this (sheet round 9, BUG-33). One homework's report, or every
  // homework of the section (with the subject and session chosen) in one file.
  function downloadOne() {
    if (!applied) return;
    downloadCsv(
      `homework-report-${slug(applied.title)}`,
      REPORT_HEAD,
      students.map((s, i) => {
        const sub = byStudent.get(s.id);
        return [i + 1, `${s.first_name} ${s.last_name ?? ""}`.trim(), s.roll_no ?? "", s.admission_no,
          !sub ? "Not Submitted" : sub.is_late ? "Late" : "Completed", fmtDay(sub?.submitted_at), sub?.grade ?? "", sub?.feedback ?? ""];
      }),
    );
  }
  async function downloadAll() {
    const all = tasksQ.data?.items ?? [];
    if (!section || all.length === 0) return notify("Pick a section that has homework first");
    setDownloading(true);
    try {
      const roster = ((await api.students(section)).items ?? []) as StudentRecord[];
      const rows: (string | number)[][] = [];
      for (const t of all) {
        const subs = new Map((await api.homeworkSubmissions(t.id)).map((x) => [x.student_id, x] as const));
        roster.forEach((s, i) => {
          const sub = subs.get(s.id);
          rows.push([t.title, fmtDay(t.due_date), i + 1, `${s.first_name} ${s.last_name ?? ""}`.trim(), s.roll_no ?? "", s.admission_no,
            !sub ? "Not Submitted" : sub.is_late ? "Late" : "Completed", fmtDay(sub?.submitted_at), sub?.grade ?? "", sub?.feedback ?? ""]);
        });
      }
      const sec = sections.find((x) => x.id === section)?.name ?? "";
      const cls = classes.find((x) => x.id === klass)?.name ?? "";
      downloadCsv(`homework-reports-${slug(`${cls} ${sec}`)}`, ["Homework", "Due", ...REPORT_HEAD], rows);
      notify(`${all.length} homework report${all.length === 1 ? "" : "s"} downloaded ✓`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't download the reports");
    } finally {
      setDownloading(false);
    }
  }

  const loading = rosterQ.isLoading || subsQ.isLoading;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Homework Status"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Get Homework Report For Student</h2>
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div><Lbl>Session</Lbl><Sel value={session} onChange={(v) => { setSession(v); setHomework(""); }} options={years} placeholder="All sessions" /></div>
          <div><Lbl req>Class</Lbl><Sel value={klass} onChange={(v) => { setKlass(v); setSection(""); setSubject(""); setHomework(""); }} options={classes} placeholder="Select…" /></div>
          <div><Lbl req>{sectionLabel}</Lbl><Sel value={section} onChange={(v) => { setSection(v); setHomework(""); }} options={sections} placeholder={klass ? "Select…" : "Select a class first"} disabled={!klass} /></div>
          <div><Lbl>Subject</Lbl><Sel value={subject} onChange={(v) => { setSubject(v); setHomework(""); }} options={subjects} placeholder="All subjects" /></div>
        </div>
        <div className="mt-4">
          <Lbl req>Homework</Lbl>
          <Sel value={homework} onChange={setHomework} options={tasks} placeholder={section ? (tasksQ.isLoading ? "Loading…" : tasks.length ? "Select…" : "No homework for this section") : "Select a section first"} disabled={!section || !tasks.length} />
        </div>
        <div className="mt-4 flex flex-wrap justify-end gap-3">
          <button type="button" onClick={() => void downloadAll()} disabled={!section || !tasks.length || downloading} title={section ? "Every homework of this section in one file" : "Select a section first"} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
            {downloading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download all homework
          </button>
          <button onClick={submit} className="inline-flex h-11 items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-8 text-sm font-semibold text-white transition hover:brightness-95">Submit</button>
        </div>
      </section>

      {applied !== null && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
            <ClipboardList className="h-4 w-4 text-brand-600" /> Homework Report
            <span className="font-normal text-slate-400">· {applied.title || task?.title || ""}</span>
            {task && <span className="ml-auto text-sm font-normal text-slate-500">{task.submissions_count}/{task.total_students} submitted</span>}
          </h2>
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3">#</th><th className="px-4 py-3">Student</th><th className="px-4 py-3">Roll No</th><th className="px-4 py-3">Admission No</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Grade</th><th className="px-4 py-3">Remarks</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
                ) : students.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">No students in this section</td></tr>
                ) : students.map((s, i) => {
                  const name = `${s.first_name} ${s.last_name ?? ""}`.trim();
                  const e = edits[s.id] ?? { status: "Not Submitted" as Status, grade: "", remark: "" };
                  const uploaded = (byStudent.get(s.id)?.attachments ?? []).length > 0;
                  return (
                    <tr key={s.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="px-4 py-3 text-slate-500">{i + 1}</td>
                      <td className="px-4 py-3 font-medium text-ink-800">
                        {name}
                        {uploaded && <span className="ml-2 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700">uploaded</span>}
                      </td>
                      <td className="px-4 py-3 text-ink-700">{s.roll_no ?? ""}</td>
                      <td className="px-4 py-3 text-ink-700">{s.admission_no}</td>
                      <td className="px-4 py-3">
                        <div className="relative">
                          <select
                            value={e.status}
                            onChange={(ev) => setEdits((m) => ({ ...m, [s.id]: { ...e, status: ev.target.value as Status } }))}
                            className={`${inp} appearance-none pr-9`}
                          >
                            {STATUS_OPTS.map((o) => <option key={o} value={o}>{o}</option>)}
                          </select>
                          <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <input
                          value={e.grade}
                          onChange={(ev) => setEdits((m) => ({ ...m, [s.id]: { ...e, grade: ev.target.value } }))}
                          placeholder="—"
                          maxLength={32}
                          disabled={e.status === "Not Submitted"}
                          className={`${inp} w-24 disabled:bg-slate-50`}
                        />
                      </td>
                      <td className="px-4 py-3">
                        <input
                          value={e.remark}
                          onChange={(ev) => setEdits((m) => ({ ...m, [s.id]: { ...e, remark: ev.target.value } }))}
                          placeholder="Add remark…"
                          disabled={e.status === "Not Submitted"}
                          className={`${inp} disabled:bg-slate-50`}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {students.length > 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
              <p className="mr-auto text-xs text-slate-400">A grade or remark also marks the work reviewed — the student sees both on their portal.</p>
              <button type="button" onClick={downloadOne} disabled={loading} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
                <Download className="h-4 w-4" /> Download this report
              </button>
              <button onClick={() => saveMut.mutate()} disabled={saveMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-8 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
                {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save Report
              </button>
            </div>
          )}
        </section>
      )}

      <Toast message={toast} />
    </div>
  );
}
