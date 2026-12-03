"use client";

/**
 * Syllabus Bank — which of the shared bank each of this school's subjects is.
 *
 * The bank is keyed board / class / subject ("cbse.10.math"); a school's
 * subjects are free text ("Maths", "गणित") and nothing else connects the two.
 * Matching them here is what makes the chapter list appear for every teacher
 * and student, instead of each school typing its own syllabus in every year.
 *
 * The server suggests; this screen confirms. A suggestion the bank matched by
 * name ("exact") is safe to accept in bulk. A near miss is shown as a guess and
 * is never pre-applied — a wrong match shows a class another subject's
 * syllabus, which is worse than the click it would have saved.
 */

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type SubjectMapping, type SuggestedSubject } from "@skolar/api";
import { AlertTriangle, CheckCircle2, Loader2, Sparkles } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "@principal/components/ui";

const errText = (e: unknown, fallback: string) =>
  (e as { error?: { message?: string } })?.error?.message ?? (e instanceof Error && e.message ? e.message : fallback);

const sel =
  "w-full min-w-[180px] rounded-lg border border-slate-200 bg-white py-1.5 pl-2.5 pr-7 text-xs text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:opacity-60";
const label = "mb-1.5 block text-sm font-semibold text-slate-700";

/** What the pickers offer: the bank's own subjects, per class and overall. */
type Choice = { offering: string; subject: string; title: string; chapters: number };

export default function SyllabusBankPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  /** Edits not yet saved: subject id -> offering or bank subject code. */
  const [draft, setDraft] = useState<Record<string, string>>({});

  const boardsQ = useQuery({ queryKey: ["library-boards"], queryFn: () => api.libraryBoards() });
  const sugQ = useQuery({ queryKey: ["content-suggestions"], queryFn: () => api.contentSuggestions() });
  const board = sugQ.data?.board ?? null;
  const bankUp = sugQ.data?.bank.available ?? false;

  const levels = useMemo(
    () => [...new Set((sugQ.data?.classes ?? []).map((c) => c.class_level).filter(Boolean))] as number[],
    [sugQ.data]);

  const choicesQ = useQueries({
    queries: levels.map((level) => ({
      queryKey: ["library-subjects", board, level],
      queryFn: () => api.librarySubjects(board!, level),
      enabled: !!board,
      staleTime: 5 * 60 * 1000,
    })),
  });
  /** class level -> what the bank teaches that class. */
  const byLevel = useMemo(() => {
    const out = new Map<number, Choice[]>();
    levels.forEach((level, i) => {
      out.set(level, (choicesQ[i]?.data?.subjects ?? []).map((s) => ({
        offering: s.offering, subject: s.subject, title: s.title, chapters: s.chapters,
      })));
    });
    return out;
  }, [levels, choicesQ]);
  /** Every bank subject this board teaches anywhere — what a school-wide row picks from. */
  const anySubject = useMemo(() => {
    const out = new Map<string, string>();
    for (const list of byLevel.values()) for (const c of list) out.set(c.subject, c.title);
    return [...out].map(([subject, title]) => ({ subject, title })).sort((a, b) => a.title.localeCompare(b.title));
  }, [byLevel]);

  const setBoard = useMutation({
    mutationFn: (code: string) => api.setSchoolBoard(code || null),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["content-suggestions"] });
      qc.invalidateQueries({ queryKey: ["content-context"] });
      notify("Board saved");
    },
    onError: (e) => notify(errText(e, "Couldn't save the board")),
  });

  const save = useMutation({
    mutationFn: (mappings: SubjectMapping[]) => api.mapSubjectOfferings(mappings),
    onSuccess: (r) => {
      setDraft({});
      qc.invalidateQueries({ queryKey: ["content-suggestions"] });
      qc.invalidateQueries({ queryKey: ["content-context"] });
      notify(`${r.mapped} subject${r.mapped === 1 ? "" : "s"} matched`);
    },
    onError: (e) => notify(errText(e, "Couldn't save those matches — nothing was changed")),
  });

  /** A row's current value: an unsaved edit, else what is stored. */
  const valueOf = (s: SuggestedSubject, schoolWide: boolean) =>
    draft[s.id] ?? (schoolWide ? s.subject ?? "" : s.offering ?? "");

  const pending = useMemo(() => Object.entries(draft).map(([subject_id, v]) => {
    const wide = (sugQ.data?.school_wide ?? []).some((s) => s.id === subject_id);
    return wide ? { subject_id, subject: v } : { subject_id, offering: v };
  }), [draft, sugQ.data]);

  /** Every exact suggestion that isn't already stored — the "accept all" set. */
  const acceptable = useMemo(() => {
    const out: SubjectMapping[] = [];
    for (const s of sugQ.data?.school_wide ?? []) {
      if (s.suggested?.confidence === "exact" && s.suggested.subject && s.subject !== s.suggested.subject) {
        out.push({ subject_id: s.id, subject: s.suggested.subject });
      }
    }
    for (const c of sugQ.data?.classes ?? []) {
      for (const s of c.subjects) {
        if (s.suggested?.confidence === "exact" && s.suggested.offering && s.offering !== s.suggested.offering) {
          out.push({ subject_id: s.id, offering: s.suggested.offering });
        }
      }
    }
    return out;
  }, [sugQ.data]);

  // Clear a stale draft when the data underneath it changes.
  useEffect(() => { setDraft({}); }, [sugQ.dataUpdatedAt]);

  const counts = sugQ.data?.counts;

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Syllabus Bank"
        subtitle="Match your subjects to the published syllabus, so every teacher and student sees the chapter list without anyone typing it in."
      />

      {sugQ.isLoading ? (
        <Spinner />
      ) : sugQ.isError ? (
        <ErrorState message="Couldn't load your subjects." />
      ) : (
        <>
          <Card className="space-y-4">
            <div className="max-w-sm">
              <label className={label}>Which board does your school follow?</label>
              <select
                value={board ?? ""}
                disabled={setBoard.isPending}
                onChange={(e) => setBoard.mutate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 pr-9 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:opacity-60"
              >
                <option value="">Not set</option>
                {(boardsQ.data?.boards ?? []).map((b) => (
                  <option key={b.code} value={b.code}>{b.name}</option>
                ))}
              </select>
            </div>

            {!board ? (
              <p className="text-sm text-slate-500">
                Pick your board first. Nothing can be matched until the school has one.
              </p>
            ) : !bankUp ? (
              <p className="flex items-start gap-2 rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                The shared syllabus bank isn&apos;t available on this server, so there is nothing to
                match subjects to yet. Your board is still saved.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-sm text-slate-600">
                  <span className="font-semibold text-ink-900">{counts?.mapped ?? 0}</span> of{" "}
                  {counts?.subjects ?? 0} subjects matched.
                </p>
                {!!acceptable.length && (
                  <button
                    onClick={() => save.mutate(acceptable)}
                    disabled={save.isPending}
                    className="inline-flex h-9 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-3.5 text-xs font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
                  >
                    {save.isPending
                      ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      : <Sparkles className="h-3.5 w-3.5" />}
                    Accept {acceptable.length} suggested match{acceptable.length === 1 ? "" : "es"}
                  </button>
                )}
                {!!pending.length && (
                  <button
                    onClick={() => save.mutate(pending)}
                    disabled={save.isPending}
                    className="inline-flex h-9 items-center gap-2 rounded-xl bg-ink-900 px-3.5 text-xs font-semibold text-white transition hover:bg-ink-800 disabled:opacity-60"
                  >
                    {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Save {pending.length} change{pending.length === 1 ? "" : "s"}
                  </button>
                )}
              </div>
            )}
          </Card>

          {board && bankUp && (
            <>
              {!!(sugQ.data?.school_wide ?? []).length && (
                <Section
                  title="Subjects for the whole school"
                  hint="One row shared by every class, so it carries the subject and the class comes from whoever is asking."
                >
                  {sugQ.data!.school_wide.map((s) => (
                    <Row key={s.id} subject={s} suggestionLabel={s.suggested?.title ?? null}>
                      <select
                        className={sel}
                        value={valueOf(s, true)}
                        disabled={save.isPending}
                        onChange={(e) => setDraft((d) => ({ ...d, [s.id]: e.target.value }))}
                      >
                        <option value="">Not matched</option>
                        {anySubject.map((c) => (
                          <option key={c.subject} value={c.subject}>{c.title}</option>
                        ))}
                      </select>
                    </Row>
                  ))}
                </Section>
              )}

              {(sugQ.data?.classes ?? []).filter((c) => c.subjects.length).map((c) => (
                <Section
                  key={c.id}
                  title={c.name}
                  hint={c.class_level
                    ? `Matched against class ${c.class_level} of the board's syllabus.`
                    : "This class's name doesn't say a grade, so it can't be matched to the bank."}
                >
                  {c.subjects.map((s) => (
                    <Row key={s.id} subject={s} suggestionLabel={s.suggested?.title ?? null}>
                      <select
                        className={sel}
                        value={valueOf(s, false)}
                        disabled={save.isPending || !c.class_level}
                        onChange={(e) => setDraft((d) => ({ ...d, [s.id]: e.target.value }))}
                      >
                        <option value="">Not matched</option>
                        {(byLevel.get(c.class_level ?? -1) ?? []).map((choice) => (
                          <option key={choice.offering} value={choice.offering}>
                            {choice.title} ({choice.chapters} chapters)
                          </option>
                        ))}
                      </select>
                    </Row>
                  ))}
                </Section>
              ))}

              {!(sugQ.data?.school_wide ?? []).length
                && !(sugQ.data?.classes ?? []).some((c) => c.subjects.length) && (
                <EmptyState
                  title="No subjects to match yet"
                  hint="Add your classes and subjects in Academics first, then come back here."
                />
              )}
            </>
          )}
        </>
      )}

      <Toast message={toast} />
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint: string; children: React.ReactNode }) {
  return (
    <Card className="p-0">
      <div className="border-b border-slate-100 px-5 py-3.5">
        <h3 className="text-sm font-bold text-ink-900">{title}</h3>
        <p className="text-xs text-slate-500">{hint}</p>
      </div>
      <div className="divide-y divide-slate-100">{children}</div>
    </Card>
  );
}

function Row({ subject, suggestionLabel, children }: {
  subject: SuggestedSubject;
  suggestionLabel: string | null;
  children: React.ReactNode;
}) {
  const fuzzy = subject.suggested?.confidence === "fuzzy";
  return (
    <div className="flex flex-wrap items-center gap-3 px-5 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ink-900">{subject.name}</p>
        <p className="truncate text-xs text-slate-500">
          {subject.stale ? (
            <span className="text-amber-700">
              Matched to something the bank no longer has — pick another.
            </span>
          ) : fuzzy ? (
            <span className="text-amber-700">Looks like {suggestionLabel} — check this one</span>
          ) : subject.resolved ? (
            <span className="inline-flex items-center gap-1 text-emerald-700">
              <CheckCircle2 className="h-3 w-3" /> {subject.resolved}
            </span>
          ) : subject.reason === "not_offered" ? (
            "The board doesn't publish this subject for this class"
          ) : subject.reason === "unknown_subject" ? (
            "Not a subject the bank covers"
          ) : (
            "Not matched yet"
          )}
        </p>
      </div>
      {children}
    </div>
  );
}
