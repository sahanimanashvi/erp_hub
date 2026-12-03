"use client";

/**
 * The shared content library, as a student or a teacher reads it.
 *
 * One bank serves every school: the syllabus index (chapters and topics) and
 * the notes come from the platform, so no school types a chapter list or
 * uploads the NCERT book itself. What a school's *own* teachers upload is
 * course material and is shown separately — this is deliberately not that.
 *
 * Portal-agnostic on purpose: the student and staff pages wrap it in their own
 * page furniture, so it keeps to plain Tailwind and imports no portal's `ui`.
 *
 * The chapters themselves are SyllabusChapters, shared with a teacher's own
 * subject page.
 */

import { useEffect, useMemo, useState } from "react";
import { useQueries, useQuery } from "@tanstack/react-query";
import { api, type ContextSubject } from "@skolar/api";
import { BookOpen, Loader2 } from "lucide-react";

import { SyllabusChapters } from "./SyllabusChapters";

const card = "rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200";

export function LibraryBrowser() {
  const [offering, setOffering] = useState<string>("");

  const ctxQ = useQuery({ queryKey: ["content-context"], queryFn: () => api.contentContext() });
  const board = ctxQ.data?.board ?? null;

  /** The grades the caller's classes are, which is what the bank is keyed on. */
  const levels = useMemo(() => {
    const out = new Set<number>();
    for (const c of ctxQ.data?.classes ?? []) {
      const level = c.class_level ?? null;
      if (level) out.add(level);
    }
    return [...out];
  }, [ctxQ.data]);

  // Which offerings the bank actually has chapters for. A subject can be mapped
  // correctly and still have nothing behind it — the board's index doesn't
  // cover Sanskrit or Art & Craft — and offering a subject that opens on "not
  // in the bank yet" is worse than not offering it.
  const servedQ = useQueries({
    queries: levels.map((level) => ({
      queryKey: ["library-subjects", board, level],
      queryFn: () => api.librarySubjects(board!, level),
      enabled: !!board,
      staleTime: 5 * 60 * 1000,
    })),
  });
  const served = useMemo(() => {
    const out = new Set<string>();
    for (const q of servedQ) for (const s of q.data?.subjects ?? []) out.add(s.offering);
    return out;
  }, [servedQ]);
  const checking = !!board && servedQ.some((q) => q.isLoading);

  /** Every mapped subject the caller's classes have, deduplicated by offering. */
  const mapped = useMemo(() => {
    const out = new Map<string, { offering: string; label: string }>();
    for (const c of ctxQ.data?.classes ?? []) {
      for (const s of c.subjects as ContextSubject[]) {
        if (!s.offering || out.has(s.offering)) continue;
        if (served.size && !served.has(s.offering)) continue;
        out.set(s.offering, { offering: s.offering, label: `${c.name} · ${s.name}` });
      }
    }
    return [...out.values()];
  }, [ctxQ.data, served]);

  useEffect(() => {
    const first = mapped[0];
    if (first && !mapped.some((m) => m.offering === offering)) setOffering(first.offering);
  }, [mapped, offering]);

  if (ctxQ.isLoading || checking) {
    return (
      <div className={card}>
        <p className="flex items-center justify-center gap-2 py-12 text-slate-400">
          <Loader2 className="h-5 w-5 animate-spin" /> Loading…
        </p>
      </div>
    );
  }

  // Nothing is mapped: say which of the three steps is missing, because the fix
  // belongs to the school and nobody can act on "no content".
  if (!mapped.length) {
    const noBoard = !board;
    const nothingMapped = (ctxQ.data?.classes ?? []).every(
      (c) => c.subjects.every((s) => !s.offering));
    return (
      <div className={card}>
        <div className="flex flex-col items-center gap-2 py-10 text-center">
          <BookOpen className="h-8 w-8 text-slate-300" />
          <p className="text-sm font-medium text-ink-900">The shared library isn&apos;t set up yet</p>
          <p className="max-w-md text-sm text-slate-500">
            {noBoard
              ? "Your school hasn't said which board it follows, so there is no syllabus to show. A principal can set it in Academics."
              : nothingMapped
                ? "None of your subjects has been matched to the syllabus bank yet. A principal can match them in Academics."
                : "The syllabus for your subjects hasn't been published to the bank yet. It will appear here once it has."}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {mapped.length > 1 && (
        <select
          value={offering}
          onChange={(e) => setOffering(e.target.value)}
          className="rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
        >
          {mapped.map((m) => <option key={m.offering} value={m.offering}>{m.label}</option>)}
        </select>
      )}
      {offering && <SyllabusChapters offering={offering} />}
    </div>
  );
}
