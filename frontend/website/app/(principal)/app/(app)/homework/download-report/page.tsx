"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type StudentRecord } from "@skolar/api";
import { ChevronDown, Download, Loader2 } from "lucide-react";
import { Toast, useToast, downloadCsv } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useSectionLabel } from "@principal/lib/plan-modules";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const STATUS_BADGE: Record<string, string> = {
  Completed: "bg-emerald-50 text-emerald-700",
  Late: "bg-amber-50 text-amber-700",
  "Not Submitted": "bg-rose-50 text-rose-700",
};

type Opt = { id: string; name: string };
type ReportRow = { id: string; name: string; roll: string; admission: string; status: string; submittedOn: string; grade: string; remark: string };

function fmt(d: string | null | undefined) {
  if (!d) return "—";
  try { return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }); } catch { return d; }
}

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
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}

export default function DownloadHomeworkReportPage() {
  const sectionLabel = useSectionLabel();
  const [toast, notify] = useToast();
  const [session, setSession] = useState("");
  const [klass, setKlass] = useState("");
  const [section, setSection] = useState("");
  const [subject, setSubject] = useState("");
  const [homework, setHomework] = useState("");
  const [applied, setApplied] = useState<{ section: string; task: string } | null>(null);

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

  const tasksQ = useQuery({
    queryKey: ["homework", section, subject, session],
    queryFn: () => api.homework({ section_id: section, subject_id: subject || undefined, academic_year_id: session || undefined }),
    enabled: !!section,
  });
  const tasks: Opt[] = useMemo(() => (tasksQ.data?.items ?? []).map((t) => ({ id: t.id, name: t.title })), [tasksQ.data]);
  const task = useMemo(() => (tasksQ.data?.items ?? []).find((t) => t.id === applied?.task), [tasksQ.data, applied]);

  const rosterQ = useQuery({ queryKey: ["roster", applied?.section], queryFn: () => api.students(applied!.section), enabled: !!applied?.section });
  const subsQ = useQuery({ queryKey: ["hw-submissions", applied?.task], queryFn: () => api.homeworkSubmissions(applied!.task), enabled: !!applied?.task });

  // The report is the roster left-joined onto what was actually handed in — the
  // status column used to be generated from the row index.
  const rows: ReportRow[] = useMemo(() => {
    if (!applied) return [];
    const byStudent = new Map((subsQ.data ?? []).map((s) => [s.student_id, s] as const));
    return ((rosterQ.data?.items ?? []) as StudentRecord[]).map((s) => {
      const sub = byStudent.get(s.id);
      return {
        id: s.id,
        name: `${s.first_name} ${s.last_name ?? ""}`.trim(),
        roll: s.roll_no ?? "",
        admission: s.admission_no,
        status: !sub ? "Not Submitted" : sub.is_late ? "Late" : "Completed",
        submittedOn: fmt(sub?.submitted_at),
        grade: sub?.grade ?? "",
        remark: sub?.feedback ?? "",
      };
    });
  }, [applied, rosterQ.data, subsQ.data]);

  function submit() {
    if (!klass) return notify("Please select a class");
    if (!section) return notify(`Please select a ${sectionLabel.toLowerCase()}`);
    if (!homework) return notify("Please select a homework");
    setApplied({ section, task: homework });
  }

  function exportCsv() {
    downloadCsv(
      `homework-report-${(task?.title ?? "report").toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      ["#", "Student", "Roll No", "Admission No", "Status", "Submitted On", "Grade", "Remarks"],
      rows.map((r, i) => [i + 1, r.name, r.roll, r.admission, r.status, r.submittedOn, r.grade, r.remark]),
    );
  }

  const loading = rosterQ.isLoading || subsQ.isLoading;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Download Student Homework Report"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Download Homework Report For Student</h2>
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
        <div className="mt-4 flex justify-end">
          <button onClick={submit} className="inline-flex h-11 items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-8 text-sm font-semibold text-white transition hover:brightness-95">Submit</button>
        </div>
      </section>

      {applied !== null && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-ink-900">Homework Report <span className="font-normal text-slate-400">· {task?.title ?? ""}</span></h2>
            <button onClick={exportCsv} disabled={rows.length === 0} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><Download className="h-4 w-4" /> Export CSV</button>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-3">#</th><th className="px-4 py-3">Student</th><th className="px-4 py-3">Roll No</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Submitted On</th><th className="px-4 py-3">Grade</th><th className="px-4 py-3">Remarks</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
                ) : rows.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">No data available in table</td></tr>
                ) : rows.map((r, i) => (
                  <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                    <td className="px-4 py-3 text-slate-500">{i + 1}</td>
                    <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                    <td className="px-4 py-3 text-ink-700">{r.roll}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE[r.status] ?? "bg-slate-100 text-ink-700"}`}>{r.status}</span>
                    </td>
                    <td className="px-4 py-3 text-ink-700">{r.submittedOn}</td>
                    <td className="px-4 py-3 text-ink-700">{r.grade || "—"}</td>
                    <td className="px-4 py-3 text-ink-700">{r.remark || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <Toast message={toast} />
    </div>
  );
}
