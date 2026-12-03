"use client";

import { useMemo, useRef, useState } from "react";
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
  Loader2,
  Check,
} from "lucide-react";
import { api } from "@skolar/api";
import { useSectionLabel } from "@principal/lib/plan-modules";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const errCls = "border-rose-400 focus:border-rose-500 focus:ring-rose-100";

const DOC_TYPES = ["Text", "Image And PDF", "Youtube Link"] as const;
type DocType = (typeof DOC_TYPES)[number];
type Opt = { id: string; name: string };

// Study documents are course materials (category "resource") for one section —
// the same rows the student portal's Study Material page reads for its class.
const MAX_BYTES = 10 * 1024 * 1024;

function Sel({ value, onChange, options, placeholder, disabled, invalid }: { value: string; onChange: (v: string) => void; options: Opt[]; placeholder: string; disabled?: boolean; invalid?: boolean }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} aria-invalid={invalid} className={`${inp} appearance-none pr-9 disabled:bg-slate-50 disabled:text-slate-400 ${value ? "" : "text-slate-400"} ${invalid ? errCls : ""}`}>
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
function Err({ msg }: { msg?: string }) {
  return msg ? <p role="alert" className="mt-1 text-xs font-medium text-rose-600">{msg}</p> : null;
}
function Radio({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-full border-2 transition ${checked ? "border-emerald-500" : "border-slate-300"}`}>
        {checked && <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />}
      </span>
      <input type="radio" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

/** UTF-8 text → base64 (btoa alone chokes on non-Latin-1 characters). */
function textToB64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin);
}
function fileToB64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => { const res = String(reader.result ?? ""); const i = res.indexOf(","); resolve(i >= 0 ? res.slice(i + 1) : res); };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
const slug = (s: string) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "document";

/**
 * The Create Study Document form. It is a pop-up on View Study Document now
 * (sheet round 9, BUG-25); /study-documents/create still shows it as a page for
 * any old link to it.
 */
export function StudyDocumentForm({ notify, onCreated }: { notify: (message: string) => void; onCreated?: () => void }) {
  const sectionLabel = useSectionLabel();
  const qc = useQueryClient();
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const subjectsQ = useQuery({ queryKey: ["subjects"], queryFn: () => api.subjects() });

  const [session, setSession] = useState("");
  const [klass, setKlass] = useState("");
  const [section, setSection] = useState("");
  const [subject, setSubject] = useState("");
  const [title, setTitle] = useState("");
  const [docType, setDocType] = useState<DocType>("Text");
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [youtube, setYoutube] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});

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

  // The editor keeps its own history (sheet round 9, BUG-26). The browser's
  // undo, which Undo / Redo called, knows nothing of what the toolbar writes
  // into the box, so it undid the wrong thing or nothing. Typing is grouped
  // into one step per pause; each toolbar action is a step of its own.
  const past = useRef<string[]>([]);
  const future = useRef<string[]>([]);
  const lastTyped = useRef(0);
  function edit(next: string, typing = false) {
    const now = Date.now();
    if (!typing || now - lastTyped.current > 800) {
      past.current.push(text);
      if (past.current.length > 200) past.current.shift();
    }
    lastTyped.current = typing ? now : 0;
    future.current = [];
    setText(next);
  }
  function undo() {
    const prev = past.current.pop();
    if (prev === undefined) return;
    future.current.push(text);
    setText(prev);
    lastTyped.current = 0;
    bodyRef.current?.focus();
  }
  function redo() {
    const next = future.current.pop();
    if (next === undefined) return;
    past.current.push(text);
    setText(next);
    lastTyped.current = 0;
    bodyRef.current?.focus();
  }

  /** The current line(s) as a bulleted or numbered list. A line that is already
   *  in a list changes to this kind rather than gaining a second marker, and
   *  the same button on a list of its own kind takes the list away (BUG-27). */
  function listLines(kind: "bullet" | "number") {
    const el = bodyRef.current;
    if (!el) return;
    const { selectionStart: a, selectionEnd: b } = el;
    const lineStart = text.slice(0, a).lastIndexOf("\n") + 1;
    const nl = text.indexOf("\n", b);
    const lineEnd = nl === -1 ? text.length : nl;
    const lines = text.slice(lineStart, lineEnd).split("\n");
    const MARK = /^(\s*)(?:•\s+|\d+[.)]\s+)/;
    const same = kind === "bullet" ? /^\s*•\s+/ : /^\s*\d+[.)]\s+/;
    const off = lines.every((l) => same.test(l));
    const next = lines.map((l, i) => {
      const bare = l.replace(MARK, "$1");
      return off ? bare : (kind === "bullet" ? "• " : `${i + 1}. `) + bare;
    }).join("\n");
    edit(text.slice(0, lineStart) + next + text.slice(lineEnd));
    el.focus();
  }
  /** Quote: the selection - or the line the cursor is on - in quotation marks. */
  function quote() {
    const el = bodyRef.current;
    if (!el) return;
    let { selectionStart: a, selectionEnd: b } = el;
    if (a === b) {
      a = text.slice(0, a).lastIndexOf("\n") + 1;
      const nl = text.indexOf("\n", b);
      b = nl === -1 ? text.length : nl;
    }
    const chunk = text.slice(a, b);
    const quoted = /^“[\s\S]*”$/.test(chunk) ? chunk.slice(1, -1) : `“${chunk}”`;
    edit(text.slice(0, a) + quoted + text.slice(b));
    el.focus();
  }

  function validate(): Record<string, string> {
    const e: Record<string, string> = {};
    if (!session) e.session = "Please select a session.";
    if (!klass) e.klass = "Please select a class.";
    if (!section) e.section = "Please select the section.";
    if (!subject) e.subject = "Please select a subject.";
    if (!title.trim()) e.title = "Please enter a document title.";
    else if (title.trim().length > 200) e.title = "The title can be at most 200 characters.";
    if (docType === "Text" && !text.trim()) e.text = "Please enter the study document text.";
    if (docType === "Youtube Link") {
      if (!youtube.trim()) e.youtube = "Please enter a YouTube link.";
      else if (!/^(https?:\/\/)?(www\.)?(youtube\.com|youtu\.be)\//i.test(youtube.trim())) e.youtube = "Please enter a valid YouTube link.";
    }
    if (docType === "Image And PDF") {
      if (!file) e.file = "Please upload an image or PDF.";
      else if (file.size > MAX_BYTES) e.file = "The file must be 10 MB or smaller.";
      else if (!(file.type.startsWith("image/") || file.type === "application/pdf")) e.file = "Only images and PDF files are accepted.";
    }
    return e;
  }

  const createMut = useMutation({
    mutationFn: async () => {
      const t = title.trim();
      let body: { file_name: string; file_type: string; file_size: number; file_data: string };
      if (docType === "Text") {
        body = { file_name: `${slug(t)}.txt`, file_type: "text/plain", file_size: new TextEncoder().encode(text).length, file_data: textToB64(text) };
      } else if (docType === "Youtube Link") {
        const url = youtube.trim();
        body = { file_name: `${slug(t)}.url`, file_type: "text/uri-list", file_size: url.length, file_data: textToB64(url) };
      } else {
        const f = file as File;
        body = { file_name: f.name, file_type: f.type || "application/octet-stream", file_size: f.size, file_data: await fileToB64(f) };
      }
      return api.createCourseMaterial({ section_id: section, subject_id: subject, title: t, category: "resource", ...body });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["course-materials"] });
      notify("Study document published to the class ✓");
      setTitle(""); setText(""); setFile(null); setYoutube(""); setErrors({});
      past.current = []; future.current = [];
      onCreated?.();
    },
    onError: (e) => notify(e instanceof Error && e.message ? e.message : "Couldn't save — try again."),
  });

  function submit() {
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) { notify("Please fix the highlighted fields."); return; }
    createMut.mutate();
  }

  const saving = createMut.isPending;

  return (
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Study Document Content</h2>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div><Lbl req>Session</Lbl><Sel value={session} onChange={setSession} options={years} placeholder="Select…" invalid={!!errors.session} /><Err msg={errors.session} /></div>
          <div><Lbl req>Class</Lbl><Sel value={klass} onChange={(v) => { setKlass(v); setSection(""); setSubject(""); }} options={classes} placeholder="Select…" invalid={!!errors.klass} /><Err msg={errors.klass} /></div>
          <div><Lbl req>{sectionLabel}</Lbl><Sel value={section} onChange={setSection} options={sections} placeholder={klass ? "Select…" : "Select a class first"} disabled={!klass} invalid={!!errors.section} /><Err msg={errors.section} /></div>
          <div><Lbl req>Subject</Lbl><Sel value={subject} onChange={setSubject} options={subjects} placeholder="Select…" invalid={!!errors.subject} /><Err msg={errors.subject} /></div>
        </div>

        <div className="mt-4">
          <Lbl req>Document Title</Lbl>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Enter Title" maxLength={200} aria-invalid={!!errors.title} className={`${inp} ${errors.title ? errCls : ""}`} />
          <Err msg={errors.title} />
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-8">
          {DOC_TYPES.map((t) => (
            <Radio key={t} label={t} checked={docType === t} onChange={() => setDocType(t)} />
          ))}
        </div>

        {docType === "Text" && (
          <div className="mt-5 rounded-2xl border border-slate-100 bg-white p-4 shadow-sm sm:p-5">
            <h3 className="mb-3 text-sm font-bold text-ink-900">Study Document Text <span className="text-rose-500">*</span></h3>
            <div className="flex flex-wrap items-center gap-1 rounded-t-xl border border-slate-200 bg-slate-50 px-2 py-2">
              {[
                { Icon: Undo2, label: "Undo", run: undo },
                { Icon: Redo2, label: "Redo", run: redo },
                { Icon: List, label: "Bulleted list", run: () => listLines("bullet") },
                { Icon: ListOrdered, label: "Numbered list", run: () => listLines("number") },
                { Icon: Quote, label: "Quote", run: quote },
                { Icon: Minus, label: "Horizontal rule", run: () => edit(`${text}${text.endsWith("\n") || !text ? "" : "\n"}————————\n`) },
              ].map(({ Icon, label, run }) => (
                <button key={label} type="button" title={label} aria-label={label} onClick={run} className="grid h-8 w-8 place-items-center rounded-lg text-slate-500 transition hover:bg-white hover:text-ink-800">
                  <Icon className="h-4 w-4" />
                </button>
              ))}
            </div>
            <textarea
              ref={bodyRef}
              value={text}
              onChange={(e) => edit(e.target.value, true)}
              onKeyDown={(e) => {
                const mod = e.metaKey || e.ctrlKey;
                if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
                else if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); redo(); }
              }}
              placeholder="Type something"
              aria-invalid={!!errors.text}
              className={`min-h-[300px] w-full rounded-b-xl border border-t-0 border-slate-200 px-3.5 py-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 ${errors.text ? errCls : ""}`}
            />
            <Err msg={errors.text} />
          </div>
        )}

        {docType === "Image And PDF" && (
          <div className="mt-5">
            <Lbl req>Upload File</Lbl>
            <label className={`flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed bg-slate-50/50 px-6 py-12 text-center transition hover:border-brand-400 hover:bg-brand-50/40 ${errors.file ? "border-rose-400" : "border-slate-300"}`}>
              <UploadCloud className="h-8 w-8 text-slate-400" />
              <span className="text-sm font-semibold text-ink-700">Click to upload image or PDF</span>
              <span className="text-xs text-slate-400">Up to 10 MB</span>
              {file && <span className="text-xs font-medium text-brand-700">{file.name}</span>}
              <input
                type="file"
                accept="image/*,application/pdf"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                className="hidden"
              />
            </label>
            <Err msg={errors.file} />
          </div>
        )}

        {docType === "Youtube Link" && (
          <div className="mt-5 max-w-xl">
            <Lbl req>Youtube Link</Lbl>
            <input value={youtube} onChange={(e) => setYoutube(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" aria-invalid={!!errors.youtube} className={`${inp} ${errors.youtube ? errCls : ""}`} />
            <Err msg={errors.youtube} />
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          {Object.keys(errors).length > 0 && <span role="alert" className="text-sm font-medium text-rose-600">Please fix the {Object.keys(errors).length} highlighted field{Object.keys(errors).length === 1 ? "" : "s"}.</span>}
          <button onClick={submit} disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Submit
          </button>
        </div>
      </section>
  );
}
