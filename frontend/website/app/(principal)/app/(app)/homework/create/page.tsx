"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "@principal/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  List,
  ListOrdered,
  Quote,
  Minus,
  Undo2,
  Redo2,
  UploadCloud,
  Plus,
  Eye,
  Download,
  Trash2,
  Check,
  Loader2,
  X,
  CalendarDays,
  Paperclip,
} from "lucide-react";
import { api, type HomeworkAttachment, type HomeworkPublishStatus } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useSectionLabel } from "@principal/lib/plan-modules";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const STATUSES: { value: HomeworkPublishStatus; label: string }[] = [
  { value: "draft", label: "Draft" },
  { value: "published", label: "Published" },
  { value: "closed", label: "Closed" },
];

// jpg/png/pdf up to 2MB each, as the attachment panel promises. Files ride along
// as data: URLs in the task's `attachments` JSON — the same shape the teacher
// portal sends — so there is no object store in the path.
const MAX_BYTES = 2 * 1024 * 1024;
const ACCEPTED = ["image/jpeg", "image/png", "application/pdf"];

type Opt = { id: string; name: string };
type DescriptionStep = { text: string; start: number; end: number };

function Sel({ value, onChange, options, placeholder, disabled }: { value: string; onChange: (v: string) => void; options: Opt[]; placeholder: string; disabled?: boolean }) {
  return (
    <div className="relative">
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        className={`${inp} appearance-none pr-9 disabled:bg-slate-50 disabled:text-slate-400 ${value ? "" : "text-slate-400"}`}
      >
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
function CheckBox({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: () => void; hint?: string }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700" title={hint}>
      <span className={`grid h-5 w-5 place-items-center rounded-md border-2 transition ${checked ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300"}`}>
        {checked && <Check className="h-3.5 w-3.5" />}
      </span>
      <input type="checkbox" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

/**
 * Create Homework, and Create Assignment at ?type=assignment (sheet round 9,
 * BUG-22/23): the buttons on Homework & Assignments and on Courses open this
 * form rather than a smaller pop-up of their own. The two differ only in the
 * task type saved and the words on the page.
 */
export default function CreateHomeworkPage() {
  // useSearchParams needs a Suspense boundary for the production build.
  return (
    <Suspense fallback={null}>
      <CreateTaskRoute />
    </Suspense>
  );
}

function CreateTaskRoute() {
  const params = useSearchParams();
  const kind = params.get("type") === "assignment" ? "assignment" : "homework";
  // Opened from Courses: its class and section are picked already.
  return <CreateTaskForm key={kind} kind={kind} initialClass={params.get("class") ?? ""} initialSection={params.get("section") ?? ""} />;
}

function CreateTaskForm({ kind, initialClass = "", initialSection = "" }: { kind: "homework" | "assignment"; initialClass?: string; initialSection?: string }) {
  const noun = kind === "assignment" ? "Assignment" : "Homework";
  const sectionLabel = useSectionLabel();
  const [toast, notify] = useToast();
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });

  const [session, setSession] = useState("");
  const [klass, setKlass] = useState(initialClass);
  const [section, setSection] = useState(initialSection);
  const [title, setTitle] = useState("");
  const [dateHomework, setDateHomework] = useState("");
  const [dateSubmission, setDateSubmission] = useState("");
  const [subject, setSubject] = useState("");
  const [status, setStatus] = useState<HomeworkPublishStatus | "">("");
  const [sendNotification, setSendNotification] = useState(true);
  const [studentUpload, setStudentUpload] = useState(true);
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState<HomeworkAttachment[]>([]);
  const [preview, setPreview] = useState(false);
  // Local calendar date; the submission date cannot be before today.
  const today = new Date().toLocaleDateString("en-CA");
  const pastDue = !!dateSubmission && dateSubmission < today;
  // Nor before the day the homework is set (Principal BUG-56; the API refuses it too).
  const beforeSet = !!dateSubmission && !!dateHomework && dateSubmission < dateHomework;

  const years: Opt[] = useMemo(() => (yearsQ.data?.items ?? []).map((y) => ({ id: y.id, name: y.is_current ? `${y.name} (current)` : y.name })), [yearsQ.data]);
  const classes: Opt[] = useMemo(() => (classesQ.data?.items ?? []).map((c) => ({ id: c.id, name: c.name })), [classesQ.data]);
  // Sections belong to a class, so the second select narrows to the chosen one.
  const sections: Opt[] = useMemo(
    () => (sectionsQ.data?.items ?? []).filter((s) => !klass || s.class_id === klass).map((s) => ({ id: s.id, name: s.name })),
    [sectionsQ.data, klass],
  );
  // As with sections: the chosen class's own subjects, plus any kept school-wide.
  const subjects: Opt[] = useMemo(
    () => (subjectsQ.data?.items ?? []).filter((s) => !s.class_id || s.class_id === klass).map((s) => ({ id: s.id, name: s.name })),
    [subjectsQ.data, klass],
  );

  // The roster size is what "12/40 submitted" is counted against.
  const rosterQ = useQuery({ queryKey: ["roster", section], queryFn: () => api.students(section), enabled: !!section });

  function onPickFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    for (const f of picked) {
      if (!ACCEPTED.includes(f.type)) { notify(`${f.name}: only jpg, png and pdf are accepted`); continue; }
      if (f.size > MAX_BYTES) { notify(`${f.name} is larger than 2MB`); continue; }
      const reader = new FileReader();
      reader.onload = () => setFiles((prev) => [...prev, { name: f.name, type: f.type, url: String(reader.result) }]);
      reader.readAsDataURL(f);
    }
  }
  function removeFile(idx: number) {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
  }

  /** Prefix the current line(s) — the plain-text equivalents of the toolbar. */
  // The toolbar writes the textarea's value from code, which the browser's own undo
  // cannot see, so Undo and Redo keep their own history. A run of typing is one step.
  const undoSteps = useRef<DescriptionStep[]>([]);
  const redoSteps = useRef<DescriptionStep[]>([]);
  const typing = useRef(false);
  const restoreSelection = useRef<[number, number] | null>(null);

  useEffect(() => {
    if (!restoreSelection.current) return;
    bodyRef.current?.setSelectionRange(...restoreSelection.current);
    restoreSelection.current = null;
  }, [description]);

  function currentStep(): DescriptionStep {
    const el = bodyRef.current;
    return { text: description, start: el?.selectionStart ?? 0, end: el?.selectionEnd ?? 0 };
  }

  function rememberStep() {
    undoSteps.current.push(currentStep());
    redoSteps.current = [];
    typing.current = false;
  }

  function moveStep(from: { current: DescriptionStep[] }, to: { current: DescriptionStep[] }) {
    const step = from.current.pop();
    if (!step) return;
    to.current.push(currentStep());
    typing.current = false;
    restoreSelection.current = [step.start, step.end];
    setDescription(step.text);
    bodyRef.current?.focus();
  }

  function prefixLines(marker: string | ((n: number) => string)) {
    const el = bodyRef.current;
    if (!el) return;
    rememberStep();
    const { selectionStart: a, selectionEnd: b } = el;
    const before = description.slice(0, a);
    const lineStart = before.lastIndexOf("\n") + 1;
    const chunk = description.slice(lineStart, b) || "";
    const next = chunk.split("\n").map((l, i) => (typeof marker === "string" ? marker : marker(i + 1)) + l).join("\n");
    setDescription(description.slice(0, lineStart) + next + description.slice(b));
    el.focus();
  }

  function reset() {
    setSession(""); setKlass(""); setSection(""); setTitle("");
    setDateHomework(""); setDateSubmission(""); setSubject(""); setStatus("");
    setSendNotification(true); setStudentUpload(true); setDescription(""); setFiles([]);
    undoSteps.current = []; redoSteps.current = []; typing.current = false;
  }

  const createMut = useMutation({
    mutationFn: () => api.createHomework({
      section_id: section,
      academic_year_id: session || undefined,
      title: title.trim(),
      description,
      task_type: kind,
      publish_status: (status || "published") as HomeworkPublishStatus,
      allow_upload: studentUpload,
      notify: sendNotification,
      subject_id: subject || undefined,
      assigned_date: dateHomework || undefined,
      due_date: dateSubmission || undefined,
      total_students: rosterQ.data?.meta.total ?? 0,
      attachments: files,
    }),
    onSuccess: (task) => {
      qc.invalidateQueries({ queryKey: ["homework"] });
      notify(
        task.publish_status === "draft" ? "Saved as draft ✓"
          : task.publish_status === "closed" ? "Saved as closed ✓ — it is not open for submissions"
            : `${noun} published to the class ✓`,
      );
      reset();
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't save — try again."),
  });

  function submit() {
    if (!klass) return notify("Please select a class");
    if (!section) return notify(`Please select a ${sectionLabel.toLowerCase()}`);
    if (!title.trim()) return notify("Please enter a title");
    if (!dateHomework) return notify(`Please select the date of ${noun.toLowerCase()}`);
    if (!dateSubmission) return notify("Please select the date of submission");
    if (dateSubmission < dateHomework) return notify(`The submission date can't be before the ${noun.toLowerCase()} date`);
    if (dateHomework && dateHomework < today) return notify(`The date of ${noun.toLowerCase()} can't be in the past`);
    if (pastDue) return notify("The submission date can't be in the past");
    if (beforeSet) return notify(`The submission date can't be before the date of ${noun.toLowerCase()}`);
    if (!subject) return notify("Please select a subject");
    if (!status) return notify(`Please select a ${noun.toLowerCase()} status`);
    createMut.mutate();
  }

  const saving = createMut.isPending;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{`Create ${noun}`}</PageTitle>
      <div className="flex items-center justify-end gap-4">
        <div className="flex items-center gap-2">
        <button type="button" onClick={() => setPreview(true)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
          <Eye className="h-4 w-4" /> Preview
        </button>
        <button onClick={submit} disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          Create New {noun}
        </button>
        </div>
      </div>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">{noun} Content</h2>

        <div className="grid gap-4 lg:grid-cols-3">
          <div><Lbl>Session</Lbl><Sel value={session} onChange={setSession} options={years} placeholder="Select…" /></div>
          <div><Lbl req>Class</Lbl><Sel value={klass} onChange={(v) => { setKlass(v); setSection(""); setSubject(""); }} options={classes} placeholder="Select…" /></div>
          <div><Lbl req>{sectionLabel}</Lbl><Sel value={section} onChange={setSection} options={sections} placeholder={klass ? "Select…" : "Select a class first"} disabled={!klass} /></div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Title</Lbl><input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Enter Title" maxLength={256} className={inp} /></div>
          <div><Lbl req>Date of {noun}</Lbl><input type="date" value={dateHomework} min={today} onChange={(e) => setDateHomework(e.target.value)} className={`${inp} ${dateHomework ? "" : "text-slate-400"}`} /></div>
          <div>
            <Lbl req>Date of Submission</Lbl>
            <input type="date" value={dateSubmission} min={dateHomework && dateHomework > today ? dateHomework : today} onChange={(e) => setDateSubmission(e.target.value)} aria-invalid={pastDue} className={`${inp} ${dateSubmission ? "" : "text-slate-400"} ${pastDue ? "border-rose-400 focus:border-rose-500 focus:ring-rose-100" : ""}`} />
            {pastDue && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">The submission date can&apos;t be in the past.</p>}
            {!pastDue && beforeSet && <p role="alert" className="mt-1 text-xs font-medium text-rose-600">The submission date can&apos;t be before the date of homework.</p>}
          </div>
        </div>

        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Subject</Lbl><Sel value={subject} onChange={setSubject} options={subjects} placeholder="Select…" /></div>
          <div>
            <Lbl req>{noun} Status</Lbl>
            <div className="relative">
              <select value={status} onChange={(e) => setStatus(e.target.value as HomeworkPublishStatus)} className={`${inp} appearance-none pr-9 ${status ? "" : "text-slate-400"}`}>
                <option value="">Select…</option>
                {STATUSES.map((s) => <option key={s.value} value={s.value} className="text-ink-800">{s.label}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            </div>
          </div>
          <div className="flex items-end">
            <div className="flex flex-wrap items-center gap-6 pb-2.5">
              <CheckBox label="Send Notification" checked={sendNotification} onChange={() => setSendNotification((v) => !v)} hint="Ring the bell for every student and parent in the section when this is published" />
              <CheckBox label="Student Upload Allowed" checked={studentUpload} onChange={() => setStudentUpload((v) => !v)} hint="Let students hand their work in from their portal" />
            </div>
          </div>
        </div>

        {status === "draft" && (
          <p className="mt-3 rounded-xl bg-slate-50 px-3.5 py-2.5 text-sm text-ink-700">
            A draft is only visible here — students and parents won&apos;t see it, and no notification goes out until you publish it.
          </p>
        )}

        <div className="mt-5">
          <Lbl>{noun} Description</Lbl>
          {/* The description is stored as plain text, so the toolbar carries only the
              marks that survive as plain text — a Bold button that produced nothing
              a student could see would be decoration. */}
          <div className="flex flex-wrap items-center gap-1 rounded-t-xl border border-slate-200 bg-slate-50 px-2 py-2">
            {[
              { Icon: Undo2, label: "Undo", run: () => moveStep(undoSteps, redoSteps) },
              { Icon: Redo2, label: "Redo", run: () => moveStep(redoSteps, undoSteps) },
              { Icon: List, label: "Bulleted list", run: () => prefixLines("• ") },
              { Icon: ListOrdered, label: "Numbered list", run: () => prefixLines((n) => `${n}. `) },
              { Icon: Quote, label: "Quote", run: () => prefixLines("> ") },
              { Icon: Minus, label: "Horizontal rule", run: () => { rememberStep(); setDescription((d) => `${d}${d.endsWith("\n") || !d ? "" : "\n"}————————\n`); } },
            ].map(({ Icon, label, run }) => (
              <button key={label} type="button" title={label} aria-label={label} onClick={run} className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 transition hover:bg-white hover:text-ink-800">
                <Icon className="h-4 w-4" />
              </button>
            ))}
          </div>
          <textarea
            ref={bodyRef}
            value={description}
            onChange={(e) => {
              if (!typing.current) { rememberStep(); typing.current = true; }
              setDescription(e.target.value);
            }}
            placeholder="What should the class do? This is what the student reads on their portal."
            className="min-h-[360px] w-full rounded-b-xl border border-t-0 border-slate-200 px-3.5 py-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          />
        </div>
      </section>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">
            {noun} File Attachment
            <span className="ml-2 text-xs font-medium text-slate-400">[jpg, png, pdf file accepted and Max 2MB each]</span>
          </h2>
          <button onClick={() => fileRef.current?.click()} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">
            <UploadCloud className="h-4 w-4" />
            Upload Files
          </button>
          <input ref={fileRef} type="file" accept="image/jpeg,image/png,application/pdf" multiple onChange={onPickFiles} className="hidden" />
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2.5">File Name</th>
                <th className="px-3 py-2.5">Status</th>
                <th className="px-3 py-2.5">Preview</th>
                <th className="px-3 py-2.5">Download/View</th>
                <th className="px-3 py-2.5 text-right">Remove</th>
              </tr>
            </thead>
            <tbody>
              {files.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-3 py-8 text-center text-sm text-slate-400">No files attached</td>
                </tr>
              ) : (
                files.map((f, i) => (
                  <tr key={`${f.name}-${i}`} className="border-b border-slate-50">
                    <td className="px-3 py-3 font-medium text-ink-800">{f.name}</td>
                    <td className="px-3 py-3">
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                        Ready
                      </span>
                    </td>
                    <td className="px-3 py-3">
                      {f.type.startsWith("image/") ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={f.url} alt={f.name} className="h-9 w-9 rounded-lg object-cover ring-1 ring-slate-200" />
                      ) : (
                        <a href={f.url} target="_blank" rel="noreferrer" title="Preview" aria-label="Preview" className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-ink-800">
                          <Eye className="h-4 w-4" />
                        </a>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <a href={f.url} download={f.name} title="Download/View" aria-label="Download/View" className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-ink-800">
                        <Download className="h-4 w-4" />
                      </a>
                    </td>
                    <td className="px-3 py-3 text-right">
                      <button type="button" onClick={() => removeFile(i)} title="Remove" aria-label="Remove" className="inline-grid h-9 w-9 place-items-center rounded-lg text-rose-500 transition hover:bg-rose-50 hover:text-rose-600">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* The form is long enough that the header button is off-screen by the time
          it is filled in, so the save lives at the end of it too. */}
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 rounded-2xl border border-slate-100 bg-white/95 p-4 shadow-sm backdrop-blur">
        <span className="mr-auto text-sm text-slate-500">
          {section ? `${rosterQ.data?.meta.total ?? 0} students in this section` : "Pick a class and section to assign this to"}
        </span>
        <button onClick={reset} disabled={saving} className="inline-flex h-11 items-center rounded-xl border border-slate-200 px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60">
          Reset
        </button>
        <button type="button" onClick={() => setPreview(true)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
          <Eye className="h-4 w-4" /> Preview
        </button>
        <button onClick={submit} disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          {status === "draft" ? "Save Draft" : "Save & Assign"}
        </button>
      </div>

      {preview && (
        <HomeworkPreview
          onClose={() => setPreview(false)}
          title={title.trim() || "Untitled homework"}
          subject={subjects.find((s) => s.id === subject)?.name ?? ""}
          klass={[classes.find((c) => c.id === klass)?.name, sections.find((s) => s.id === section)?.name].filter(Boolean).join(" · ")}
          assigned={dateHomework}
          due={dateSubmission}
          description={description}
          files={files}
          allowUpload={studentUpload}
          status={status}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}

const fmtDate = (d: string) => (d ? new Date(d + "T00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");

/** The homework as a student will see it on their portal: the same card the
 *  student assignments page draws — title, subject, due date, the description
 *  as typed (line breaks kept) and the attachments as download links. */
function HomeworkPreview({ onClose, title, subject, klass, assigned, due, description, files, allowUpload, status }: {
  onClose: () => void; title: string; subject: string; klass: string; assigned: string; due: string;
  description: string; files: HomeworkAttachment[]; allowUpload: boolean; status: HomeworkPublishStatus | "";
}) {
  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50" onClick={onClose} role="dialog" aria-label="Homework preview">
      {/* The panel fills the content area, so "outside" is the white space around the card. */}
      <div className="h-full w-full overflow-y-auto bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4" onClick={(e) => e.stopPropagation()}>
          <div>
            <h3 className="text-base font-bold text-ink-900">Preview</h3>
            <p className="text-xs text-slate-500">This is how the homework appears on the student portal{klass ? ` for ${klass}` : ""}.</p>
          </div>
          <button onClick={onClose} aria-label="Close preview" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
        </div>
        <div className="p-5">
          <article data-testid="homework-preview" className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm" onClick={(e) => e.stopPropagation()}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h4 className="text-lg font-bold text-ink-900">{title}</h4>
                <p className="mt-0.5 text-sm text-slate-500">{subject || "Subject"}{klass ? ` · ${klass}` : ""}</p>
              </div>
              <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${status === "draft" ? "bg-slate-100 text-ink-700" : "bg-emerald-50 text-emerald-700"}`}>{status === "draft" ? "Draft — not visible to students" : "Homework"}</span>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-4 text-sm text-slate-600">
              <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4 text-slate-400" /> Assigned {fmtDate(assigned)}</span>
              <span className="inline-flex items-center gap-1.5 font-semibold text-rose-700"><CalendarDays className="h-4 w-4" /> Due {fmtDate(due)}</span>
            </div>
            <p className="mt-4 whitespace-pre-wrap text-sm leading-6 text-ink-800">{description || <span className="text-slate-400">No description yet.</span>}</p>
            {files.length > 0 && (
              <ul className="mt-4 space-y-1.5">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`}>
                    <a href={f.url} download={f.name} className="inline-flex items-center gap-2 text-sm font-medium text-brand-700 hover:underline"><Paperclip className="h-4 w-4" /> {f.name}</a>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-5 border-t border-slate-100 pt-4 text-xs text-slate-500">
              {allowUpload ? "Students can hand their work in from their portal." : "Students cannot upload work for this homework."}
            </div>
          </article>
        </div>
      </div>
    </div>
  );
}
