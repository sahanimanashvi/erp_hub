"use client";

/**
 * The school's online classes, whatever state each is in: status counts that
 * filter, the filters, and the list with its join links. Shown under the form
 * on Schedule Online Class, which passes Edit and Delete for each row - the two
 * pages were one list twice over (sheet round 9, BUG-29) - and on its own at
 * /online-class/all, read-only, for an old link.
 *
 * Status is derived from the clock rather than stored. A stored status would
 * need something to keep writing it — a job, or a save on every page load — and
 * would be wrong in between. Deriving it means a class becomes Ongoing at its
 * start time with nothing having to happen.
 */

import { useEffect, useMemo, useState } from "react";
import { Check, Copy, ExternalLink, Eye, Pencil, Trash2 } from "lucide-react";
import {
  ONLINE_CLASS_STATUS_BADGE, ONLINE_CLASS_STATUS_LABEL,
  classStatus, classWindow, fmtClassDate, fmtClassTime, linkNote, meetingLink,
  type ClassStatus, type OnlineClassRow,
} from "@skolar/api";
import { FilterBar, FilterSearch, FilterSelect, type FilterOption } from "@skolar/ui";
import { statGrid } from "@principal/components/ui";
import { useAcademicCascade } from "@principal/lib/filters";
import { DateFilter, inDateRange } from "@principal/lib/academic-lists";
import { OnlineClassDetail } from "@principal/components/OnlineClassDetail";
import { useOnlineClasses } from "@principal/lib/online-classes";

const FILTERS: { key: ClassStatus | "all"; label: string }[] = [
  { key: "all", label: "All" },
  { key: "ongoing", label: "Ongoing" },
  { key: "scheduled", label: "Scheduled" },
  { key: "completed", label: "Completed" },
];

export function OnlineClassesList({ notify, onEdit, onDelete }: {
  notify: (message: string) => void;
  /** With these, each row has Edit and Delete (Schedule Online Class). */
  onEdit?: (row: OnlineClassRow) => void;
  onDelete?: (row: OnlineClassRow) => void;
}) {
  const store = useOnlineClasses();
  const editable = !!(onEdit || onDelete);

  // A ticking clock, so a class flips to Ongoing while the page is open rather
  // than only on a reload. Thirty seconds is finer than any class boundary
  // matters and costs one re-render a minute.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  // Ongoing first, then what is coming soonest, then the most recent of what is
  // done — the order a principal reads this list in.
  const ordered = useMemo(() => {
    const rank: Record<ClassStatus, number> = { ongoing: 0, scheduled: 1, completed: 2 };
    return [...store.rows]
      .map((r) => ({ row: r, status: classStatus(r, now), at: classWindow(r)?.start?.getTime() ?? 0 }))
      .sort((a, b) => {
        if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
        return a.status === "completed" ? b.at - a.at : a.at - b.at;
      });
  }, [store.rows, now]);

  // Session -> Class -> Section, Teacher and a date range, all matched here on
  // the loaded rows (the endpoint takes no filters). Teacher offers only the
  // teachers who have a class under the other filters.
  const cascade = useAcademicCascade();
  const [teacher, setTeacher] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const teacherKey = (r: OnlineClassRow) => r.teacher_id || (r.teacher_name ? `name:${r.teacher_name}` : "");
  const scoped = useMemo(() => ordered.filter(({ row }) => {
    if (cascade.yearId && row.academic_year_id && row.academic_year_id !== cascade.yearId) return false;
    if (cascade.classId && row.class_id !== cascade.classId) return false;
    if (cascade.sectionId && row.section_id !== cascade.sectionId) return false;
    return inDateRange(row.class_date, from, to);
  }), [ordered, cascade.yearId, cascade.classId, cascade.sectionId, from, to]);
  const teacherOptions: FilterOption[] = useMemo(() => {
    const names = new Map<string, string>();
    scoped.forEach(({ row }) => { const k = teacherKey(row); if (k) names.set(k, row.teacher_name || "Unnamed teacher"); });
    if (teacher && !names.has(teacher)) names.set(teacher, ordered.find(({ row }) => teacherKey(row) === teacher)?.row.teacher_name || "Teacher");
    return [...names].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  }, [scoped, ordered, teacher]);
  const byTeacher = useMemo(() => (teacher ? scoped.filter(({ row }) => teacherKey(row) === teacher) : scoped), [scoped, teacher]);

  const counts = useMemo(() => {
    const c: Record<ClassStatus, number> = { scheduled: 0, ongoing: 0, completed: 0 };
    byTeacher.forEach((o) => { c[o.status]++; });
    return c;
  }, [byTeacher]);

  const [filter, setFilter] = useState<ClassStatus | "all">("all");
  const [query, setQuery] = useState("");
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [viewRow, setViewRow] = useState<OnlineClassRow | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return byTeacher.filter(({ row, status }) => {
      if (filter !== "all" && status !== filter) return false;
      if (!q) return true;
      return [row.title, row.session_name, row.class_name, row.section_name, row.teacher_name, row.subject_name, fmtClassDate(row.class_date)]
        .some((x) => (x ?? "").toLowerCase().includes(q));
    });
  }, [byTeacher, filter, query]);
  const filterKey = [cascade.yearId, cascade.classId, cascade.sectionId, teacher, from, to, filter, query].join("|");
  useEffect(() => setPage(1), [filterKey]);
  const active = cascade.active + [teacher, from, to, query].filter(Boolean).length + (filter !== "all" ? 1 : 0);
  function clearFilters() { cascade.reset(); setTeacher(""); setFrom(""); setTo(""); setQuery(""); setFilter("all"); }

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  async function copyLink(rowId: string, url: string) {
    if (!url) return notify("This class has no meeting link");
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(rowId);
      setTimeout(() => setCopiedId((c) => (c === rowId ? null : c)), 1600);
    } catch {
      // clipboard is blocked outside a secure context (plain http on a LAN IP
      // is enough to trip it), so say what happened instead of failing silently.
      notify("Couldn't copy — select the link and copy it manually");
    }
  }

  return (
    <div className="space-y-6">

      {/* Counts double as the filter: a number you can press beats a number you
          read and then have to find a dropdown for. */}
      <div className={statGrid}>
        {FILTERS.map((f) => {
          const value = f.key === "all" ? byTeacher.length : counts[f.key];
          const active = filter === f.key;
          return (
            <button
              key={f.key}
              onClick={() => { setFilter(f.key); setPage(1); }}
              aria-pressed={active}
              className={`min-w-0 rounded-xl border border-brand-100 bg-brand-50 px-4 py-3 text-left transition ${
                active ? "ring-2 ring-brand-500" : ""
              }`}
            >
              <p className={`truncate text-xl font-bold leading-tight ${
                f.key === "ongoing" && value > 0 ? "text-emerald-600" : "text-ink-900"
              }`}>{value}</p>
              <p className="mt-0.5 truncate text-xs text-slate-500">{f.label}</p>
            </button>
          );
        })}
      </div>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <FilterBar active={active} onClear={clearFilters} className="mb-4">
          <FilterSelect label="Session" value={cascade.yearId} onChange={cascade.setYearId} options={cascade.yearOptions} allLabel="All sessions" loading={cascade.loading.years} />
          <FilterSelect label="Class" value={cascade.classId} onChange={cascade.setClassId} options={cascade.classOptions} allLabel="All classes" loading={cascade.loading.classes} />
          <FilterSelect label="Section" value={cascade.sectionId} onChange={cascade.setSectionId} options={cascade.sectionOptions} allLabel="All sections" dependsOn={{ label: "Class", value: cascade.classId }} loading={cascade.loading.sections} />
          <FilterSelect label="Teacher" value={teacher} onChange={setTeacher} options={teacherOptions} allLabel="All teachers" />
          <DateFilter label="From" value={from} onChange={setFrom} max={to} />
          <DateFilter label="To" value={to} onChange={setTo} min={from} />
          <FilterSearch value={query} onChange={setQuery} placeholder="Search title, class, teacher, subject" />
        </FilterBar>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select
              value={pageSize}
              onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
              className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm"
            >
              {[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}
            </select> entries
          </label>
        </div>

        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[820px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Meeting Title</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Details</th>
                <th className="px-4 py-3">Meeting Link</th>
                {editable && <th className="px-4 py-3 text-right">Action</th>}
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={editable ? 5 : 4} className="px-4 py-10 text-center text-slate-400">
                  {store.isLoading ? "Loading…"
                    : store.isError ? "Couldn't load online classes."
                    : store.rows.length === 0 ? "No online classes scheduled yet"
                    : "No classes match this filter"}
                </td></tr>
              ) : pageRows.map(({ row: r, status }) => {
                const url = meetingLink(r);
                return (
                  <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                    <td className="px-4 py-3">
                      <p className="font-medium text-slate-800">{r.title || "—"}</p>
                      <p className="mt-0.5 text-xs text-slate-400">
                        {[r.class_name, r.section_name, r.subject_name].filter(Boolean).join(" · ")}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${ONLINE_CLASS_STATUS_BADGE[status]}`}>
                        {status === "ongoing" && <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />}
                        {ONLINE_CLASS_STATUS_LABEL[status]}
                      </span>
                      <p className="mt-1 text-xs text-slate-400">
                        {fmtClassDate(r.class_date)} · {fmtClassTime(r.start_time)} – {fmtClassTime(r.end_time)}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => setViewRow(r)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700"
                      >
                        <Eye className="h-3.5 w-3.5" /> View Details
                      </button>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                          <a
                            href={url} target="_blank" rel="noreferrer" title={`${url} — ${linkNote(r)}`}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-brand-200 px-2.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-50"
                          >
                            <ExternalLink className="h-3.5 w-3.5" /> Join
                          </a>
                          <button
                            onClick={() => copyLink(r.id, url)}
                            title={`Copy ${url}`}
                            aria-label={`Copy meeting link for ${r.title || "this class"}`}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
                          >
                            {copiedId === r.id
                              ? <><Check className="h-3.5 w-3.5 text-emerald-600" /> Copied</>
                              : <><Copy className="h-3.5 w-3.5" /> Copy link</>}
                          </button>
                      </div>
                    </td>
                    {editable && (
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          {onEdit && (
                            <button onClick={() => onEdit(r)} title="Edit" aria-label={`Edit ${r.title || "this online class"}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-600">
                              <Pencil className="h-4 w-4" />
                            </button>
                          )}
                          {onDelete && (
                            <button onClick={() => onDelete(r)} title="Delete" aria-label={`Delete ${r.title || "this online class"}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600">
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <span>Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage === 1} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Previous</button>
            {Array.from({ length: pageCount }, (_, i) => i + 1).slice(Math.max(0, safePage - 3), safePage + 2).map((n) => (
              <button key={n} onClick={() => setPage(n)} className={n === safePage ? "rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white" : "rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50"}>{n}</button>
            ))}
            <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage === pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Next</button>
          </div>
        </div>
      </section>

      {viewRow && (
        <OnlineClassDetail
          row={viewRow}
          copied={copiedId === viewRow.id}
          onClose={() => setViewRow(null)}
          onCopy={(url) => copyLink(viewRow.id, url)}
          {...(onEdit ? { onEdit: () => { onEdit(viewRow); setViewRow(null); } } : {})}
        />
      )}
    </div>
  );
}
