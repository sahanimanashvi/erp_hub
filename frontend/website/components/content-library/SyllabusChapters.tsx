"use client";

/**
 * One subject's chapters, as the board publishes them.
 *
 * Pulled out of LibraryBrowser so the three places that show a syllabus show
 * the same thing: the teacher's Syllabus & Notes, a teacher's own subject under
 * My Subjects, and the student's Study Material.
 *
 * A chapter opens to its topics. Most chapters have none yet — the board's index
 * names one topic per chapter, which is the chapter again rather than the
 * concepts a chapter is taught in, so those were deliberately not imported and
 * the real ones are written per chapter. Both states have to read properly, so
 * a chapter with no topics opens straight to its notes instead of to an
 * apology.
 */

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  api,
  LIBRARY_KIND_LABEL,
  LIBRARY_SOURCE_LABEL,
  type LibraryChapter,
  type LibraryFile,
  type LibraryNote,
} from "@skolar/api";
import { ChevronDown, Download, FileText, Loader2, Search } from "lucide-react";

const card = "rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-200";
const quiet = "py-10 text-center text-sm text-slate-500";

function sizeOf(bytes: number) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Save a blob the browser already holds, so the bucket stays private. */
function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function FileRow({ file }: { file: LibraryFile }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  async function get() {
    setBusy(true);
    setFailed(false);
    try {
      saveBlob(await api.libraryFile(file.id), file.file_name || file.title);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-3 rounded-xl border border-slate-200 px-3.5 py-2.5">
      <FileText className="h-4 w-4 shrink-0 text-slate-400" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-ink-900">{file.title}</p>
        <p className="truncate text-xs text-slate-500">
          {LIBRARY_SOURCE_LABEL[file.source]} · {LIBRARY_KIND_LABEL[file.kind]}
          {file.size_bytes > 0 && ` · ${sizeOf(file.size_bytes)}`}
          {file.audience === "teacher" && " · teachers only"}
        </p>
      </div>
      <button
        onClick={get}
        disabled={busy}
        className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-slate-100 px-3 text-xs font-semibold text-ink-800 transition hover:bg-slate-200 disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
        {failed ? "Retry" : "Download"}
      </button>
    </div>
  );
}

/** A notes item: Markdown-lite, so only paragraphs and bold are honoured. */
function NoteBody({ note }: { note: LibraryNote }) {
  const b = note.body ?? {};
  return (
    <div className="space-y-3 text-sm leading-relaxed text-ink-800">
      {b.title && <p className="font-semibold text-ink-900">{b.title}</p>}
      {(b.sections ?? []).map((s, i) => (
        <div key={i}>
          <p className="font-medium text-ink-900">{s.heading}</p>
          {s.body.split("\n\n").map((para, j) => (
            <p key={j} className="mt-1 whitespace-pre-line text-slate-700">{para}</p>
          ))}
        </div>
      ))}
      {!!(b.key_points ?? []).length && (
        <ul className="list-disc space-y-1 pl-5 text-slate-700">
          {b.key_points!.map((k, i) => <li key={i}>{k}</li>)}
        </ul>
      )}
      {!!(b.formulas ?? []).length && (
        <div className="rounded-xl bg-slate-50 p-3">
          {b.formulas!.map((f, i) => (
            <p key={i} className="text-xs text-slate-700">
              <span className="font-medium text-ink-900">{f.name}: </span>
              <code className="font-mono">{f.latex}</code>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function Chapter({ chapter, offering }: { chapter: LibraryChapter; offering: string }) {
  const [open, setOpen] = useState(false);
  const contentQ = useQuery({
    queryKey: ["library-chapter", offering, chapter.id],
    queryFn: () => api.libraryNotes(offering, chapter.id),
    enabled: open,
  });
  const topics = chapter.topics ?? [];

  return (
    <div className="overflow-hidden rounded-2xl ring-1 ring-slate-200">
      <button
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 bg-white px-4 py-3 text-left transition hover:bg-slate-50"
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-xs font-bold text-brand-700">
          {chapter.position}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold text-ink-900">{chapter.title}</span>
          <span className="block truncate text-xs text-slate-500">
            {topics.length
              ? `${topics.length} topic${topics.length === 1 ? "" : "s"}`
              : "Chapter notes"}
            {chapter.weightage != null && ` · ${chapter.weightage} marks`}
            {chapter.periods != null && ` · ${chapter.periods} periods`}
          </span>
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div className="space-y-4 border-t border-slate-200 bg-slate-50/60 px-4 py-4">
          {chapter.summary && <p className="text-sm text-slate-600">{chapter.summary}</p>}

          {/* The topics inside the chapter — the level everything else hangs off. */}
          {!!topics.length && (
            <ol className="overflow-hidden rounded-xl bg-white ring-1 ring-slate-200">
              {topics.map((t, i) => (
                <li
                  key={t.code}
                  className={`flex items-start gap-3 px-3.5 py-2.5 ${i ? "border-t border-slate-100" : ""}`}
                >
                  <span className="mt-0.5 w-10 shrink-0 text-xs font-semibold tabular-nums text-slate-400">
                    {chapter.position}.{t.position}
                  </span>
                  <span className="text-sm text-ink-800">{t.title}</span>
                </li>
              ))}
            </ol>
          )}

          {contentQ.isLoading ? (
            <p className="flex items-center gap-2 py-4 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading…
            </p>
          ) : contentQ.isError ? (
            <p className="py-4 text-sm text-slate-500">Couldn&apos;t load this chapter just now.</p>
          ) : (
            <>
              {(contentQ.data?.notes ?? []).map((n) => (
                <div key={n.id} className="rounded-xl bg-white p-4 ring-1 ring-slate-200">
                  <NoteBody note={n} />
                </div>
              ))}
              {!!(contentQ.data?.files ?? []).length && (
                <div className="space-y-2">
                  {contentQ.data!.files.map((f) => <FileRow key={f.id} file={f} />)}
                </div>
              )}
              {!(contentQ.data?.notes ?? []).length && !(contentQ.data?.files ?? []).length && (
                <p className="py-3 text-sm text-slate-500">
                  {topics.length
                    ? "No notes have been published for this chapter yet."
                    : "The topics and notes for this chapter haven't been written yet."}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * One offering's chapters, with a search box over chapter and topic titles.
 * `header` is shown above the list when the syllabus loads, so a caller that
 * already names the subject can leave it off.
 */
export function SyllabusChapters({ offering, showSummary = true }: { offering: string; showSummary?: boolean }) {
  const [q, setQ] = useState("");
  const sylQ = useQuery({
    queryKey: ["library-syllabus", offering],
    queryFn: () => api.librarySyllabus(offering),
    enabled: !!offering,
  });

  const chapters = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (sylQ.data?.chapters ?? []).filter(
      (c) => !needle || c.title.toLowerCase().includes(needle) ||
        (c.topics ?? []).some((t) => t.title.toLowerCase().includes(needle)),
    );
  }, [sylQ.data, q]);

  if (sylQ.isLoading) {
    return (
      <div className={card}>
        <p className="flex items-center justify-center gap-2 py-12 text-slate-400">
          <Loader2 className="h-5 w-5 animate-spin" /> Loading the syllabus…
        </p>
      </div>
    );
  }
  if (sylQ.isError) {
    return <div className={card}><p className={quiet}>That subject isn&apos;t in the bank yet.</p></div>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        {showSummary && sylQ.data && (
          <p className="text-xs text-slate-500">
            {sylQ.data.board.name} · Class {sylQ.data.class_level} · {sylQ.data.subject} —{" "}
            {sylQ.data.chapters.length} chapters
          </p>
        )}
        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search chapters and topics…"
            className="w-72 max-w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          />
        </div>
      </div>

      {chapters.length === 0 ? (
        <div className={card}>
          <p className={quiet}>
            {q.trim() ? "Nothing matches that search." : "No chapters have been published for this subject yet."}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {chapters.map((c) => <Chapter key={c.id} chapter={c} offering={offering} />)}
        </div>
      )}
    </div>
  );
}
