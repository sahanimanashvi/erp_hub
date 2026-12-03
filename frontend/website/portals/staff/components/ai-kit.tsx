"use client";

/**
 * Pieces shared by the teacher's AI pages (My Notes, AI Quiz Builder, AI
 * Assignments, AI Check, AI Assistant) — the class/subject picker every one of
 * them starts from, the notes picker that grounds a generation in the teacher's
 * own material, and the small status badges.
 */

import { useMemo, type ReactNode } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api, type CourseMaterial } from "@skolar/api";
import { AlertTriangle, CheckCircle2, Loader2, Sparkles } from "lucide-react";
import { useMyClasses, useSectionSubjects, type MyClassOption } from "@staff/lib/my-classes";

export const inp =
  "h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-ink-800 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-50 disabled:text-slate-400";
export const area =
  "w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100";
export const btnPrimary =
  "inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50";
export const btnGhost =
  "inline-flex h-11 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50";

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</label>
      {children}
      {hint && <p className="mt-1 text-xs text-slate-400">{hint}</p>}
    </div>
  );
}

/** Which class and subject a note, quiz or assignment is for. */
export type Scope = { sectionId: string; subjectId: string };

/**
 * The teacher's own classes and their subjects. Controlled: the page owns the
 * scope. Subjects the teacher has periods of come first.
 */
export function ClassSubjectPicker({
  value,
  onChange,
  requireSubject = true,
  onlyMine = false,
}: {
  value: Scope;
  onChange: (next: Scope) => void;
  requireSubject?: boolean;
  /** Only the subjects this teacher teaches in the class (Teacher BUG-002). */
  onlyMine?: boolean;
}) {
  const mine = useMyClasses();
  const option = mine.options.find((o) => o.sectionId === value.sectionId);
  const { subjects, isLoading } = useSectionSubjects(option, mine.subjectIdsBySection.get(value.sectionId));

  if (mine.notLinked) {
    return (
      <p className="rounded-xl border border-amber-100 bg-amber-50 p-3 text-sm text-amber-800">
        Your login is not linked to a staff record yet, so there are no classes to choose from. Ask the office to link it.
      </p>
    );
  }
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Class">
        <select
          className={inp}
          value={value.sectionId}
          disabled={mine.isLoading}
          onChange={(e) => onChange({ sectionId: e.target.value, subjectId: "" })}
        >
          <option value="">{mine.isLoading ? "Loading your classes…" : "Choose a class"}</option>
          {mine.options.map((o) => (
            <option key={o.sectionId} value={o.sectionId}>{o.label}</option>
          ))}
        </select>
      </Field>
      <Field label={requireSubject ? "Subject" : "Subject (optional)"}>
        <select
          className={inp}
          value={value.subjectId}
          disabled={!value.sectionId || isLoading}
          onChange={(e) => onChange({ ...value, subjectId: e.target.value })}
        >
          <option value="">{!value.sectionId ? "Choose a class first" : isLoading ? "Loading…" : "Choose a subject"}</option>
          {subjects.filter((s) => !onlyMine || s.mine).map((s) => (
            <option key={s.id} value={s.id}>{s.name}{s.mine ? "" : " (not on your timetable)"}</option>
          ))}
        </select>
      </Field>
    </div>
  );
}

/** Names for the class labels and subjects shown in lists. */
export function useScopeNames() {
  const mine = useMyClasses();
  const classIds = useMemo(() => [...new Set(mine.options.map((o) => o.classId))], [mine.options]);
  const subjectQs = useQueries({
    queries: classIds.map((id) => ({
      queryKey: ["class-subjects", id],
      queryFn: () => api.subjects({ class_id: id }),
    })),
  });
  const subjectName = useMemo(() => {
    const m = new Map<string, string>();
    for (const q of subjectQs) for (const s of q.data?.items ?? []) m.set(s.id, s.name);
    return m;
  }, [subjectQs]);
  const classLabel = useMemo(
    () => new Map(mine.options.map((o) => [o.sectionId, o.label] as const)),
    [mine.options],
  );
  return {
    classLabel: (sectionId?: string | null) => (sectionId ? classLabel.get(sectionId) ?? "Another class" : "All classes"),
    subjectName: (subjectId?: string | null) => (subjectId ? subjectName.get(subjectId) ?? "" : ""),
    option: (sectionId: string): MyClassOption | undefined => mine.options.find((o) => o.sectionId === sectionId),
  };
}

/** The teacher's notes for one class (and subject), for grounding a generation. */
export function useMyNotes(scope?: Partial<Scope>) {
  return useQuery({
    queryKey: ["my-notes", scope?.sectionId ?? "", scope?.subjectId ?? ""],
    queryFn: () => api.courseMaterials({
      category: "note", mineOnly: true,
      sectionId: scope?.sectionId || undefined, subjectId: scope?.subjectId || undefined,
    }),
    // Keep polling while any note is still being read, so its badge settles
    // without the teacher refreshing.
    refetchInterval: (q) => ((q.state.data ?? []).some((n) => n.ai_status === "pending") ? 4000 : false),
  });
}

/**
 * Tick the notes a generation should draw on. Only notes the AI could read are
 * offered: an unread note would be silently ignored, which reads as the AI not
 * listening.
 */
export function NotesPicker({
  scope,
  selected,
  onChange,
}: {
  scope: Scope;
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const notesQ = useMyNotes(scope);
  const notes = notesQ.data ?? [];
  const usable = notes.filter((n) => n.ai_status === "indexed");
  if (!scope.sectionId) return null;
  return (
    <Field
      label="Ground it in your notes (optional)"
      hint="Pick notes and the AI writes from them. Leave empty to write from the topic alone."
    >
      {notesQ.isLoading ? (
        <p className="text-sm text-slate-400">Loading your notes…</p>
      ) : usable.length === 0 ? (
        <p className="rounded-xl border border-dashed border-slate-200 px-3 py-3 text-sm text-slate-500">
          {notes.length
            ? "None of your notes for this class are readable by the AI yet."
            : "You have no notes for this class and subject. Upload them under My Notes."}
        </p>
      ) : (
        <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
          {usable.map((n) => (
            <label key={n.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-slate-50">
              <input
                type="checkbox"
                className="h-4 w-4 accent-brand-600"
                checked={selected.includes(n.id)}
                onChange={(e) =>
                  onChange(e.target.checked ? [...selected, n.id] : selected.filter((x) => x !== n.id))
                }
              />
              <span className="min-w-0 flex-1 truncate text-ink-800">{n.title}</span>
              <span className="shrink-0 text-xs text-slate-400">{n.file_name.split(".").pop()?.toUpperCase()}</span>
            </label>
          ))}
        </div>
      )}
    </Field>
  );
}

/** How far a note got into the AI's knowledge. */
export function AiStatusBadge({ note }: { note: Pick<CourseMaterial, "ai_status" | "ai_error"> }) {
  const s = note.ai_status;
  if (s === "indexed")
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
        <CheckCircle2 className="h-3.5 w-3.5" /> AI ready
      </span>
    );
  if (s === "pending")
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> Reading…
      </span>
    );
  if (!s)
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">
        <Sparkles className="h-3.5 w-3.5" /> Not sent to AI
      </span>
    );
  return (
    <span
      title={note.ai_error ?? undefined}
      className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-700"
    >
      <AlertTriangle className="h-3.5 w-3.5" />
      {s === "unsupported" ? "AI can't read this type" : s === "empty" ? "No text found" : "AI read failed"}
    </span>
  );
}

/** The reason an AI request failed, in the words the server gave. */
export function aiErrorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : "";
  return msg || "The AI could not complete that. Try again.";
}
