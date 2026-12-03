"use client";

/**
 * Daily Diary, as the school writes it: pick the class, section and day, write
 * the diary, and keep it up to date. One component for the principal's screen
 * (any class) and the staff portal's (the teacher's own classes); each page
 * passes the classes its writer may pick.
 *
 * Sheet round 11: BUG-159 (the flow), BUG-160 (one diary per section per day:
 * the form says so before saving and offers to open the one on file, and the
 * server refuses a second one), BUG-161 (Edit and Delete on the list).
 */
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ChevronDown, Loader2, Pencil, Save, Trash2, X } from "lucide-react";
import { api, existingDiaryId, type DiaryEntry } from "@skolar/api";

export type DiaryClassOption = { id: string; name: string; sections: { id: string; name: string }[] };

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-50 disabled:text-slate-500";

export const DIARY_KEY = ["diary"] as const;

/** Today on this device's clock, as YYYY-MM-DD. */
function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function fmtDiaryDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
}

function Sel({ value, onChange, options, placeholder, disabled, label }: {
  value: string; onChange: (v: string) => void; options: { value: string; label: string }[];
  placeholder: string; disabled?: boolean; label: string;
}) {
  return (
    <div className="relative">
      <select aria-label={label} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}
        className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.value} value={o.value} className="text-ink-800">{o.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

export function DiaryWriter({
  classes,
  loadingClasses,
  sessionPicker,
  sessionName,
  emptyClassesNote,
  notify,
}: {
  /** The classes, each with its sections, this writer may write for. */
  classes: DiaryClassOption[];
  loadingClasses?: boolean;
  /** The principal's Session picker, shown before Class; it decides `classes`. */
  sessionPicker?: React.ReactNode;
  /** The session the picker is on: the entries list shows only its diaries. */
  sessionName?: string;
  /** Said when there is no class to pick (a teacher with no classes yet). */
  emptyClassesNote?: string;
  notify: (msg: string) => void;
}) {
  const qc = useQueryClient();
  const listQ = useQuery({ queryKey: DIARY_KEY, queryFn: () => api.diaryEntries() });
  const entries = useMemo(() => listQ.data ?? [], [listQ.data]);
  // The list follows the Session picker; an entry saved without a session shows under every one.
  const shown = useMemo(
    () => (sessionName ? entries.filter((e) => !e.session || e.session === sessionName) : entries),
    [entries, sessionName],
  );

  const [klass, setKlass] = useState("");
  const [section, setSection] = useState("");
  const [date, setDate] = useState(today());
  const [diary, setDiary] = useState("");
  const [editing, setEditing] = useState<DiaryEntry | null>(null);
  const [askDelete, setAskDelete] = useState<DiaryEntry | null>(null);
  const [error, setError] = useState("");

  // A class the picker no longer offers (the principal changed the session) is let go.
  useEffect(() => {
    if (!editing && klass && !classes.some((c) => c.id === klass)) { setKlass(""); setSection(""); }
  }, [classes, klass, editing]);

  const sections = useMemo(() => classes.find((c) => c.id === klass)?.sections ?? [], [classes, klass]);
  // The entry already on file for this section and day, other than the one open.
  const onFile = useMemo(
    () => (section && date ? entries.find((e) => e.section_id === section && e.date === date && e.id !== editing?.id) : undefined),
    [entries, section, date, editing],
  );
  const ready = Boolean(editing || (klass && section && date));

  const refresh = () => qc.invalidateQueries({ queryKey: DIARY_KEY });

  function clearError() {
    setError("");
    saveMut.reset();
  }

  function reset() {
    if (editing) { setKlass(""); setSection(""); }
    setEditing(null); setDiary(""); clearError();
  }

  function open(e: DiaryEntry) {
    // The class and section of an entry are fixed: its families have read it.
    setEditing(e);
    setDiary(e.diary);
    setDate(e.date);
    const c = classes.find((x) => x.sections.some((s) => s.id === e.section_id));
    setKlass(c?.id ?? "");
    setSection(e.section_id);
    clearError();
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  }

  const saveMut = useMutation({
    mutationFn: async () => {
      const text = diary.trim();
      if (editing) return { entry: await api.updateDiary(editing.id, { diary: text, date }), edited: true };
      return { entry: await api.createDiary({ section_id: section, date, diary: text }), edited: false };
    },
    onSuccess: ({ entry, edited }) => {
      refresh();
      notify(edited
        ? `Diary updated and sent again to ${entry.delivered} students and parents`
        : `Daily diary saved and sent to ${entry.delivered} students and parents`);
      reset();
    },
    onError: (e) => {
      // The server is the last word on "one per section per day": a diary
      // written meanwhile (another tab, another teacher) is offered, not lost.
      if (existingDiaryId(e)) refresh();
      setError(e instanceof Error ? e.message : "Couldn't save the diary");
    },
  });

  const delMut = useMutation({
    mutationFn: (e: DiaryEntry) => api.deleteDiary(e.id),
    onSuccess: (_v, e) => {
      refresh();
      if (editing?.id === e.id) reset();
      setAskDelete(null);
      notify("Diary entry deleted");
    },
    onError: (e) => { setAskDelete(null); notify(e instanceof Error ? e.message : "Couldn't delete the entry"); },
  });

  function save() {
    clearError();
    if (!diary.trim()) { setError("Please write the daily diary."); return; }
    if (onFile) { setError("This class already has a diary for that day. Open it to update it."); return; }
    saveMut.mutate();
  }

  const dupFromServer = existingDiaryId(saveMut.error);
  const dupEntry = onFile ?? (dupFromServer ? entries.find((e) => e.id === dupFromServer) : undefined);

  return (
    <>
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">{editing ? "Edit Daily Diary" : "Manage Daily Diary"}</h2>
          {editing && (
            <button type="button" onClick={reset} className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-600 transition hover:bg-slate-50">
              <X className="h-3.5 w-3.5" /> Cancel edit
            </button>
          )}
        </div>

        <div className={`grid gap-4 sm:grid-cols-2 ${sessionPicker ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
          {sessionPicker}
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Class<span className="text-rose-500">*</span>:</label>
            {editing ? <input aria-label="Class" value={editing.class_name} disabled className={inp} /> : <Sel label="Class" value={klass} onChange={(v) => { setKlass(v); setSection(""); clearError(); }}
              options={classes.map((c) => ({ value: c.id, label: c.name }))}
              placeholder={loadingClasses ? "Loading..." : classes.length ? "Select..." : "No classes"} />}
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Section<span className="text-rose-500">*</span>:</label>
            {editing ? <input aria-label="Section" value={`Section ${editing.section_name}`} disabled className={inp} /> : <Sel label="Section" value={section} onChange={(v) => { setSection(v); clearError(); }}
              options={sections.map((s) => ({ value: s.id, label: `Section ${s.name}` }))}
              placeholder={klass ? "Select..." : "Pick a class first"} />}
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Date of Daily Diary<span className="text-rose-500">*</span></label>
            <input type="date" aria-label="Date of Daily Diary" value={date} onChange={(e) => { setDate(e.target.value); clearError(); }} className={`${inp} ${date ? "" : "text-slate-400"}`} />
          </div>
        </div>
        {!loadingClasses && classes.length === 0 && emptyClassesNote && (
          <p className="mt-3 text-sm text-slate-500">{emptyClassesNote}</p>
        )}

        {dupEntry && !editing && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800" role="alert" data-testid="diary-duplicate">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {dupEntry.class_name} - Section {dupEntry.section_name} already has a diary for {fmtDiaryDate(dupEntry.date)}.
            </span>
            {dupEntry.can_edit ? (
              <button type="button" onClick={() => open(dupEntry)} className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-brand-700 shadow-sm ring-1 ring-amber-200 transition hover:bg-brand-50">
                <Pencil className="h-3.5 w-3.5" /> Open it to update
              </button>
            ) : (
              <span className="text-xs">Written by {dupEntry.author ?? "another teacher"}; only they or the principal can change it.</span>
            )}
          </div>
        )}
      </section>

      {ready && !(dupEntry && !editing) && (
        <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">
            Daily Diary{editing ? ` - ${editing.class_name} Section ${editing.section_name}` : ""}
          </h2>
          <textarea
            aria-label="Daily diary"
            value={diary}
            maxLength={5000}
            onChange={(e) => { setDiary(e.target.value); clearError(); }}
            placeholder="Write today's diary..."
            className="min-h-[200px] w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
          />
          {error && <p className="mt-2 text-sm font-semibold text-rose-600" role="alert">{error}</p>}
          <div className="mt-5 flex flex-wrap items-center justify-end gap-3">
            <p className="mr-auto text-xs text-slate-500">Saving sends it to this section&apos;s students and their parents, in their portals and on the bell.</p>
            <button onClick={save} disabled={saveMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">
              {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              {saveMut.isPending ? "Saving..." : editing ? "Update Diary" : "Save Diary"}
            </button>
          </div>
        </section>
      )}

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Diary Entries <span className="text-sm font-medium text-slate-400">· {shown.length}</span></h2>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[760px] text-sm" data-testid="diary-table">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Date</th><th className="px-4 py-3">Class</th><th className="px-4 py-3">Section</th>
                <th className="px-4 py-3">Diary</th><th className="px-4 py-3">Written by</th><th className="px-4 py-3">Sent to</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {shown.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">
                  {listQ.isLoading ? "Loading..." : listQ.isError ? "Couldn't load the diary. Refresh to try again." : sessionName && entries.length ? "No diary entries in this session" : "No diary entries yet"}
                </td></tr>
              ) : shown.map((r) => (
                <tr key={r.id} data-diary={r.id} className={`border-b border-slate-50 last:border-0 ${editing?.id === r.id ? "bg-brand-50/40" : "hover:bg-slate-50/60"}`}>
                  <td className="whitespace-nowrap px-4 py-3 text-ink-700">{fmtDiaryDate(r.date)}</td>
                  <td className="px-4 py-3 text-ink-700">{r.class_name}</td>
                  <td className="px-4 py-3 text-ink-700">{r.section_name}</td>
                  <td className="max-w-[16rem] truncate px-4 py-3 text-ink-700" title={r.diary}>{r.diary}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-ink-700">{r.author ?? "-"}</td>
                  <td className="px-4 py-3 text-ink-700">{r.delivered ?? 0} students &amp; parents</td>
                  <td className="px-4 py-3">
                    {r.can_edit ? (
                      <div className="flex items-center justify-end gap-1">
                        <button type="button" onClick={() => open(r)} aria-label={`Edit diary of ${r.class_name} ${r.section_name} on ${r.date}`} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-brand-700 transition hover:bg-brand-50">
                          <Pencil className="h-3.5 w-3.5" /> Edit
                        </button>
                        <button type="button" onClick={() => setAskDelete(r)} aria-label={`Delete diary of ${r.class_name} ${r.section_name} on ${r.date}`} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-rose-50 hover:text-rose-600">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    ) : (
                      <span className="block text-right text-xs text-slate-400">View only</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {askDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setAskDelete(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-ink-900">Delete this diary entry?</h3>
            <p className="mt-1 text-sm text-slate-500">
              {askDelete.class_name} - Section {askDelete.section_name}, {fmtDiaryDate(askDelete.date)}. It is removed from the students&apos; and parents&apos; portals too.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setAskDelete(null)} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button type="button" disabled={delMut.isPending} onClick={() => delMut.mutate(askDelete)} className="inline-flex h-10 items-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60">
                <Trash2 className="h-4 w-4" /> Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
