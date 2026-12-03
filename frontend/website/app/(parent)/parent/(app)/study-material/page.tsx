"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type CourseMaterial } from "@skolar/api";
import { Download, FileText, FolderOpen, Loader2, NotebookPen, Search, StickyNote } from "lucide-react";
import { Card, PageHeader } from "@parent/components/ui";
import { useDates } from "@parent/lib/preferences";
import { useChildren } from "@parent/lib/children";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** The teacher files uploads under one of these; anything else lands in Resources. */
const TABS = [
  { key: "", label: "All" },
  { key: "note", label: "Notes" },
  { key: "lesson_plan", label: "Lesson Plans" },
  { key: "resource", label: "Resources" },
] as const;

function sizeOf(bytes: number) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}


export default function ChildStudyMaterialPage() {
  const dates = useDates();
  const fmtDate = (iso: string) => dates.day(iso, {}, "");
  const [failed, setFailed] = useState<string | null>(null);
  const [tab, setTab] = useState<string>("");
  const [q, setQ] = useState("");
  const [subject, setSubject] = useState("");

  // The child comes from the portal's switcher in the top bar, like the rest of
  // this portal. This page kept its own copy and defaulted it to children[0],
  // so a parent of two was shown the first child's class notes while the header
  // above said they were viewing the other one. Its own child chips were
  // labelled with first_name alone, which for siblings whose whole name the
  // school typed into one box read identically, so there was no telling them
  // apart either. The top bar names them in full and its choice is persisted.
  const { activeChild } = useChildren();
  const active = activeChild?.id ?? "";
  const listQ = useQuery({
    queryKey: ["child-materials", active, tab],
    queryFn: () => api.childCourseMaterials(active, tab || undefined),
    enabled: !!active,
  });

  const subjects = useMemo(
    () => [...new Set((listQ.data ?? []).map((m) => m.subject_name).filter((s): s is string => !!s))].sort(),
    [listQ.data],
  );
  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (listQ.data ?? []).filter(
      (m) => (!subject || m.subject_name === subject)
        && (!needle || [m.title, m.file_name, m.subject_name].some((x) => (x ?? "").toLowerCase().includes(needle))),
    );
  }, [listQ.data, q, subject]);

  /** The file arrives base64 from the API; hand it to the browser as a data URL. */
  async function download(m: CourseMaterial) {
    try {
      const f = await api.courseMaterialFile(m.id);
      setFailed(null);
      const a = document.createElement("a");
      // Stored in object storage, the file is a link; on the server's own disk
      // it arrives as base64.
      a.href = f.file_data.startsWith("http") ? f.file_data : `data:${f.file_type};base64,${f.file_data}`;
      a.download = f.file_name || m.file_name || m.title;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      setFailed(m.id);
    }
  }

  return (
    <>
      <PageHeader
        title="Study Material"
        subtitle="Lesson plans and resources your child's teachers have shared with their class."
      />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`rounded-full px-4 py-2 text-sm font-semibold transition ${
              tab === t.key ? "bg-brand-600 text-white shadow-sm" : "bg-white text-ink-700 ring-1 ring-slate-200 hover:bg-slate-50"
            }`}
          >
            {t.label}
          </button>
        ))}
        {subjects.length > 0 && (
          <select value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Subject" className="ml-auto h-10 rounded-xl border border-slate-200 bg-white px-3 text-sm text-ink-800 outline-none focus:border-brand-500">
            <option value="">All subjects</option>
            {subjects.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}
        <div className={`relative ${subjects.length > 0 ? "" : "ml-auto"}`}>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search material…" className={`${inp} w-64 pl-9`} />
        </div>
      </div>

      {listQ.isLoading ? (
        <Card><p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p></Card>
      ) : listQ.isError ? (
        <Card><p className="py-10 text-center text-sm text-slate-500">Couldn&apos;t load your study material just now.</p></Card>
      ) : items.length === 0 ? (
        <Card>
          <p className="py-12 text-center text-sm text-slate-500">
            {q ? "Nothing matches that search." : "No material has been shared with this class yet."}
          </p>
        </Card>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((m) => (
            // min-w-0: a grid item will not shrink below its content's
            // min-content width by default, so a long file name pushed the whole
            // page sideways on a phone.
            <Card key={m.id} className="flex min-w-0 flex-col">
              <div className="flex items-start gap-3">
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${
                  m.category === "lesson_plan" ? "bg-brand-50 text-brand-600" : m.category === "note" ? "bg-amber-50 text-amber-600" : "bg-emerald-50 text-emerald-600"
                }`}>
                  {m.category === "lesson_plan" ? <NotebookPen className="h-5 w-5" /> : m.category === "note" ? <StickyNote className="h-5 w-5" /> : <FolderOpen className="h-5 w-5" />}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-semibold text-ink-900">{m.title}</p>
                  <p className="truncate text-xs font-semibold text-brand-700">{m.subject_name ?? "General"}</p>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {m.category === "lesson_plan" ? "Lesson plan" : m.category === "note" ? "Teacher's notes" : "Resource"} · {fmtDate(m.created_at)}
                  </p>
                </div>
              </div>

              <p className="mt-3 flex items-center gap-1.5 truncate text-xs text-slate-500">
                <FileText className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{m.file_name}</span>
                {m.file_size > 0 && <span className="shrink-0">· {sizeOf(m.file_size)}</span>}
              </p>

              <button
                onClick={() => download(m)}
                className="mt-4 inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"
              >
                <Download className="h-4 w-4" /> Download
              </button>
              {failed === m.id && (
                <p className="mt-2 text-xs font-medium text-rose-600">Couldn&apos;t download that file — try again.</p>
              )}
            </Card>
          ))}
        </div>
      )}

    </>
  );
}
