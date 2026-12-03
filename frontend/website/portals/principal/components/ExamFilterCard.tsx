"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { api } from "@skolar/api";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { compareClasses } from "@principal/lib/class-order";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/**
 * Which endpoint fills a select. Sessions, classes, sections and exams are real
 * records; `sections` narrows to the chosen class and `exams` to the chosen
 * section, so the three cascade the way the screens read.
 *
 * `subjects` follows the exam where one is chosen — an exam-subject screen should
 * offer the subjects that exam actually sits, not the school's whole catalogue —
 * and falls back to the class's subjects otherwise. `halls` and `hallPlans` read
 * the rooms and plans the school has entered, and `terms` lists the terms its
 * exams are actually filed under.
 *
 * A field with no source keeps whatever `options` the page passes — that's for
 * genuinely static choices (sort order, rows per page), not for data.
 */
export type OptionSource =
  | "sessions"
  | "classes"
  | "sections"
  | "exams"
  | "subjects"
  | "halls"
  | "hallPlans"
  | "terms";

export type Option = { id: string; name: string };

export type Field =
  | {
      kind: "select";
      key: string;
      label: string;
      /** Fetch the options. Omit and pass `options` for static lists. */
      source?: OptionSource;
      options?: string[];
      required?: boolean;
      placeholder?: string;
      default?: string;
    }
  | { kind: "check"; key: string; label: string; default?: boolean };

/** Static lists that are genuinely static — everything else now comes from the API. */
export const SORT_BY = ["Name", "Roll No", "Admission No"];
export const PAGE_ROWS = ["5", "7", "9", "10"];
/**
 * The terms an Indian school year is divided into. Always offered, because a
 * screen that files something BY term — co-scholastic results, a report card —
 * has to be able to pick one before any exam has been filed under it.
 */
export const STANDARD_TERMS = ["Term 1", "Term 2", "Term 3", "Annual"];

function Sel({ value, onChange, options, placeholder, disabled }: {
  value: string; onChange: (v: string) => void; options: Option[]; placeholder: string; disabled?: boolean;
}) {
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
function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex h-11 cursor-pointer items-center gap-2 self-end text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-md border transition ${checked ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300 bg-white"}`}>
        {checked && <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor"><path d="M8 13.5l-3.5-3.5 1.4-1.4L8 10.7l6.1-6.1 1.4 1.4z" /></svg>}
      </span>
      <input type="checkbox" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

export function ExamFilterCard({ heading, cardTitle, note, fields, emptyText, children }: {
  heading: string; cardTitle: string; note?: string; fields: Field[]; emptyText?: string;
  /**
   * What the screen shows under the filters. Called with the current selection
   * and whether every required field is answered, so the page owns its results
   * while the card keeps owning the cascade.
   */
  children?: (state: { values: Record<string, string | boolean>; ready: boolean }) => ReactNode;
}) {
  const [values, setValues] = useState<Record<string, string | boolean>>(() => {
    const init: Record<string, string | boolean> = {};
    for (const f of fields) {
      if (f.kind === "check") init[f.key] = f.default ?? false;
      else if (f.default) init[f.key] = f.default;
    }
    return init;
  });

  // Which field holds the class / section, so the dependent lists know what to
  // narrow to. Keyed by source rather than by name, so a page is free to call
  // the field whatever it likes.
  const keyFor = (src: OptionSource) =>
    fields.find((f) => f.kind === "select" && f.source === src)?.key;
  const classId = (values[keyFor("classes") ?? ""] as string) ?? "";
  const sectionId = (values[keyFor("sections") ?? ""] as string) ?? "";
  const sessionId = (values[keyFor("sessions") ?? ""] as string) ?? "";
  const examId = (values[keyFor("exams") ?? ""] as string) ?? "";

  const wants = (src: OptionSource) => fields.some((f) => f.kind === "select" && f.source === src);

  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears(), enabled: wants("sessions") });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes(), enabled: wants("classes") || wants("sections") });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections(), enabled: wants("sections") });
  const examsQ = useQuery({
    queryKey: ["exams", sectionId, sessionId],
    queryFn: () => api.formalExams({ section_id: sectionId, academic_year_id: sessionId || undefined }),
    enabled: wants("exams") && !!sectionId,
  });

  // Subjects follow the exam when there is one: the papers on its datesheet are
  // exactly the subjects that exam is marked for.
  const papersQ = useQuery({
    queryKey: ["exam-papers", examId],
    queryFn: () => api.examPapers(examId),
    enabled: wants("subjects") && !!examId,
  });
  const subjectsQ = useQuery({
    queryKey: ["subjects", classId],
    queryFn: () => api.subjects(classId ? { class_id: classId } : undefined),
    enabled: wants("subjects") && !examId,
  });
  const hallsQ = useQuery({
    queryKey: ["records", "exam-hall-detail"],
    queryFn: () => api.moduleRecords("exam-hall-detail"),
    enabled: wants("halls"),
  });
  const plansQ = useQuery({
    queryKey: ["records", "exam-hall-plan"],
    queryFn: () => api.moduleRecords("exam-hall-plan"),
    enabled: wants("hallPlans"),
  });
  // Terms come from the exams themselves, so the list can't offer a term the
  // school never files anything under.
  const termsQ = useQuery({
    queryKey: ["exam-terms"],
    queryFn: () => api.formalExams({ limit: 100 }),
    enabled: wants("terms"),
  });

  // Session starts on the school's current one, and sessions that have ended
  // stay out of the list until asked for (Principal BUG-90): picking last year's
  // session by mistake filed work under it. The one chosen is always listed.
  const [showPast, setShowPast] = useState(false);
  const today = new Date().toLocaleDateString("en-CA");
  const isPast = (y: { is_current?: boolean; end_date: string | null }) => !y.is_current && !!y.end_date && y.end_date < today;
  const pastCount = (yearsQ.data?.items ?? []).filter(isPast).length;
  const sessionKey = keyFor("sessions");
  const currentYear = (yearsQ.data?.items ?? []).find((y) => y.is_current)?.id;
  useEffect(() => {
    if (sessionKey && currentYear && values[sessionKey] === undefined) setValues((p) => ({ ...p, [sessionKey]: currentYear }));
  }, [sessionKey, currentYear, values]);

  const lists: Record<OptionSource, Option[]> = useMemo(() => ({
    sessions: (yearsQ.data?.items ?? [])
      .filter((y) => showPast || !isPast(y) || y.id === sessionId)
      .map((y) => ({ id: y.id, name: y.is_current ? `${y.name} (current)` : y.name })),
    // A class belongs to a session: only the chosen session's classes are offered.
    classes: [...(classesQ.data?.items ?? [])]
      .filter((c) => !sessionId || !c.academic_year_id || c.academic_year_id === sessionId)
      .sort(compareClasses).map((c) => ({ id: c.id, name: c.name })),
    sections: (sectionsQ.data?.items ?? [])
      .filter((s) => !classId || s.class_id === classId)
      .map((s) => ({ id: s.id, name: `Section ${s.name}` })),
    exams: (examsQ.data?.items ?? []).map((e) => ({ id: e.id, name: e.name })),
    subjects: examId
      ? (papersQ.data ?? [])
          .filter((p) => p.subject_name)
          .map((p) => ({ id: p.subject_id ?? p.id, name: p.subject_name }))
      : // The catalogue carries one row per class a subject is taught in, so an
        // unscoped list repeats names ("Accountancy" twice). Keep the first id
        // per name — the field is choosing a subject, not a class's copy of one.
        [...new Map((subjectsQ.data?.items ?? []).map((s) => [s.name, { id: s.id, name: s.name }])).values()],
    halls: (hallsQ.data ?? [])
      .map((r) => ({ id: r.id, name: String(r.data?.name ?? "Untitled") }))
      .filter((o) => o.name !== "Untitled"),
    hallPlans: (plansQ.data ?? [])
      .map((r) => ({ id: r.id, name: String(r.data?.name ?? "Untitled") }))
      .filter((o) => o.name !== "Untitled"),
    terms: [
      ...STANDARD_TERMS,
      ...[...new Set((termsQ.data?.items ?? []).map((e) => e.exam_term).filter(Boolean))]
        .filter((t) => !STANDARD_TERMS.includes(t as string))
        .sort(),
    ].map((t) => ({ id: t as string, name: t as string })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [yearsQ.data, classesQ.data, sectionsQ.data, examsQ.data, papersQ.data, subjectsQ.data, hallsQ.data, plansQ.data, termsQ.data, classId, examId, sessionId, showPast, today]);

  function set(k: string, v: string | boolean) {
    setValues((p) => {
      const next = { ...p, [k]: v };
      // Changing a class invalidates the section under it, and either
      // invalidates the exam — otherwise the screen keeps a selection that no
      // longer belongs to what is on screen.
      // A session holds its own classes, so a new session starts the class over.
      if (k === keyFor("sessions")) {
        const cls = keyFor("classes"); if (cls) next[cls] = "";
        const sec = keyFor("sections"); if (sec) next[sec] = "";
      }
      if (k === keyFor("classes")) {
        // A class with a single section has nothing to choose: it is filled in
        // (Principal BUG-91). Two or more still have to be picked.
        const sec = keyFor("sections");
        if (sec) {
          const own = (sectionsQ.data?.items ?? []).filter((s) => s.class_id === v);
          next[sec] = v && own.length === 1 ? own[0]!.id : "";
        }
        const ex = keyFor("exams"); if (ex) next[ex] = "";
      }
      if (k === keyFor("sections") || k === keyFor("sessions")) {
        const ex = keyFor("exams"); if (ex) next[ex] = "";
      }
      // A subject chosen from one exam's datesheet is not on the next one's.
      if (keyFor("exams") && [keyFor("classes"), keyFor("sections"), keyFor("sessions"), keyFor("exams")].includes(k)) {
        const sub = keyFor("subjects"); if (sub) next[sub] = "";
      }
      return next;
    });
  }

  /** The query behind a source, so a field can report and retry its own load. */
  function queryFor(src: OptionSource) {
    return {
      sessions: yearsQ, classes: classesQ, sections: sectionsQ, exams: examsQ,
      subjects: examId ? papersQ : subjectsQ,
      halls: hallsQ, hallPlans: plansQ, terms: termsQ,
    }[src];
  }

  /** What a select says when it has nothing to offer, and why. */
  function placeholderFor(f: Extract<Field, { kind: "select" }>) {
    if (!f.source) return f.placeholder ?? "Select…";
    const q = queryFor(f.source);
    if (f.source === "sections" && !classId) return "Pick a class first";
    if (f.source === "exams" && !sectionId) return "Pick a section first";
    if (q.isLoading) return "Loading…";
    if (q.isError) return "Couldn't load — use Retry";
    if (lists[f.source].length === 0) {
      return {
        sessions: "No sessions configured",
        classes: "No classes configured",
        sections: "No sections in this class",
        exams: "No exams for this selection",
        subjects: examId ? "This exam has no datesheet yet" : "No subjects configured",
        halls: "No exam halls added yet",
        hallPlans: "No hall plans added yet",
        terms: "No terms in use yet",
      }[f.source];
    }
    return f.placeholder ?? "Select…";
  }

  const ready = useMemo(
    () => fields.every((f) => (f.kind === "select" && f.required ? Boolean(values[f.key]) : true)),
    [fields, values],
  );

  return (
    <div className="w-full space-y-6">
      <PageTitle>{heading}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 flex flex-wrap items-baseline gap-2 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
          {cardTitle}{note && <span className="text-sm font-normal text-slate-400">{note}</span>}
        </h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {fields.map((f) =>
            f.kind === "select" ? (
              <div key={f.key}>
                <label className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-slate-700">
                  <span>{f.label}{f.required && <span className="text-rose-500">*</span>}</span>
                  {/* A load can fail transiently (a backend restart is enough).
                      react-query then holds the error until something refetches,
                      so the field has to offer the retry its message promises. */}
                  {f.source && queryFor(f.source).isError && (
                    <button
                      type="button"
                      onClick={() => queryFor(f.source!).refetch()}
                      className="text-xs font-semibold text-brand-600 underline-offset-2 hover:underline"
                    >
                      Retry
                    </button>
                  )}
                  {f.source === "sessions" && pastCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowPast((s) => !s)}
                      className="ml-auto text-xs font-semibold text-brand-600 underline-offset-2 hover:underline"
                    >
                      {showPast ? "Hide past sessions" : "Show past sessions"}
                    </button>
                  )}
                </label>
                <Sel
                  value={(values[f.key] as string) ?? ""}
                  onChange={(v) => set(f.key, v)}
                  options={f.source ? lists[f.source] : (f.options ?? []).map((o) => ({ id: o, name: o }))}
                  placeholder={placeholderFor(f)}
                  disabled={(f.source === "sections" && !classId) || (f.source === "exams" && !sectionId)}
                />
              </div>
            ) : (
              <Check key={f.key} label={f.label} checked={Boolean(values[f.key])} onChange={() => set(f.key, !values[f.key])} />
            ),
          )}
        </div>
      </section>

      {children?.({ values, ready })}

      {emptyText && ready && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <div className="px-4 py-10 text-center text-sm text-slate-400">{emptyText}</div>
          </div>
        </section>
      )}
    </div>
  );
}
