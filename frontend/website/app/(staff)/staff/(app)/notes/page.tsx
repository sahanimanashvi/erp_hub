"use client";

import { useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type CourseMaterial } from "@skolar/api";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import {
  CloudUpload,
  Download,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import { Card, EmptyState, ErrorState, Spinner } from "@staff/components/ui";
import { ConfirmModal, ModalShell, Toast, useToast } from "@staff/components/actions";
import {
  AiStatusBadge,
  ClassSubjectPicker,
  Field,
  area,
  btnGhost,
  btnPrimary,
  inp,
  useMyNotes,
  useScopeNames,
  type Scope,
} from "@staff/components/ai-kit";
import { bulkMessage, deleteEach } from "@staff/lib/bulk";
import { MaterialPlaceSelects, useMaterialPlaceFilters } from "@staff/lib/material-filters";
import { ACCEPT_ATTR, rejectUpload } from "@staff/lib/uploads";
import { useMyClasses } from "@staff/lib/my-classes";
import { useAiAccess } from "@staff/lib/hooks";

type Picked = { file_name: string; file_type: string; file_size: number; file_data: string };

function fmtSize(bytes: number): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtDate(s: string): string {
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

/**
 * My Notes — a teacher's notes, per class and subject.
 *
 * A note does two jobs. Shared, it reaches the class's Study Material page (and
 * their guardians'). Either way its text is read into the AI, so the quiz
 * builder, the assignment writer, the assistant and the smart board can work
 * from what this teacher actually teaches rather than from general knowledge.
 */
export default function NotesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const mine = useMyClasses();
  const names = useScopeNames();
  // Notes are shared with the class whatever the plan; only the AI reading them is.
  const aiNotes = useAiAccess().allows("notes");

  // Every note of the teacher's, filtered here: Class narrows across several
  // sections, which the API's one section_id cannot express.
  const [search, setSearch] = useState("");
  const [fShared, setFShared] = useState("");
  const notesQ = useMyNotes();
  const all = useMemo(() => notesQ.data ?? [], [notesQ.data]);
  const place = useMaterialPlaceFilters(all);
  // New uploads start from the class and subject being looked at.
  const filter: Scope = { sectionId: place.sectionId, subjectId: place.subjectId };

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return all.filter(
      (n) => place.matches(n) &&
        (!fShared || (fShared === "shared") === !!n.visible_to_students) &&
        (!q || [n.title, n.file_name, n.description ?? ""].some((x) => x.toLowerCase().includes(q))),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, search, fShared, place.key]);

  const filterKey = [search, fShared, place.key].join("|");
  const selection = useBulkSelection(rows.map((n) => n.id), filterKey);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  async function runBulkDelete() {
    const ids = selection.allMatching ? rows.map((n) => n.id) : selection.ids;
    setBulkBusy(true);
    const r = await deleteEach(ids, (id) => api.deleteCourseMaterial(id));
    setBulkBusy(false); setBulkOpen(false); selection.clear();
    refresh();
    notify(bulkMessage(r.done === 1 ? "note" : "notes", r));
  }
  const activeFilters = [search, fShared].filter(Boolean).length + place.active;
  const clearFilters = () => { setSearch(""); setFShared(""); place.reset(); };

  const refresh = () => qc.invalidateQueries({ queryKey: ["my-notes"] });

  // ---- Upload ----
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<Scope>({ sectionId: "", subjectId: "" });
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [share, setShare] = useState(true);
  const [picked, setPicked] = useState<Picked | null>(null);

  function reset() {
    setOpen(false); setTitle(""); setDescription(""); setShare(true); setPicked(null);
  }

  function onPick(file: File | undefined) {
    if (!file) return;
    const reason = rejectUpload(file);
    if (reason) return notify(reason);
    const reader = new FileReader();
    reader.onload = () => {
      setPicked({
        file_name: file.name, file_type: file.type || "application/octet-stream",
        file_size: file.size, file_data: String(reader.result).split(",")[1] ?? "",
      });
      if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, ""));
    };
    reader.readAsDataURL(file);
  }

  const createMut = useMutation({
    mutationFn: () =>
      api.createCourseMaterial({
        section_id: scope.sectionId, subject_id: scope.subjectId || null, title: title.trim(),
        description: description.trim() || null, category: "note", visible_to_students: share,
        ...picked!,
      }),
    onSuccess: () => {
      refresh();
      reset();
      notify(share ? "Note uploaded and shared with the class." : "Note uploaded — not shared with the class.");
    },
    onError: (e: Error) => notify(e.message || "Couldn't upload the note — try again."),
  });

  function submit() {
    if (!scope.sectionId) return notify("Choose the class this note is for.");
    if (!scope.subjectId) return notify("Choose the subject.");
    if (!title.trim()) return notify("Give the note a title.");
    if (!picked) return notify("Choose a file.");
    createMut.mutate();
  }

  // ---- Row actions ----
  const shareMut = useMutation({
    mutationFn: (n: CourseMaterial) => api.updateCourseMaterial(n.id, { visible_to_students: !n.visible_to_students }),
    onSuccess: (n) => {
      refresh();
      notify(n.visible_to_students ? "Shared with the class." : "Hidden from the class.");
    },
    onError: (e: Error) => notify(e.message || "Couldn't change sharing."),
  });
  const reindexMut = useMutation({
    mutationFn: (id: string) => api.reindexCourseMaterial(id),
    onSuccess: () => { refresh(); notify("Sent to the AI again."); },
    onError: (e: Error) => notify(e.message || "Couldn't send it to the AI."),
  });
  const [delId, setDelId] = useState<string | null>(null);
  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteCourseMaterial(id),
    onSuccess: () => { refresh(); setDelId(null); notify("Note deleted."); },
    onError: (e: Error) => notify(e.message || "Couldn't delete the note."),
  });
  const [busy, setBusy] = useState<string | null>(null);

  async function fetchFile(n: CourseMaterial) {
    const f = await api.courseMaterialFile(n.id);
    const bin = atob(f.file_data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return { url: URL.createObjectURL(new Blob([bytes], { type: f.file_type })), name: f.file_name || n.file_name };
  }
  async function download(n: CourseMaterial) {
    setBusy(n.id);
    try {
      const { url, name } = await fetchFile(n);
      const a = document.createElement("a");
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch {
      notify("Couldn't download — try again.");
    } finally {
      setBusy(null);
    }
  }

  const counts = useMemo(() => {
    const all = notesQ.data ?? [];
    return {
      total: all.length,
      shared: all.filter((n) => n.visible_to_students).length,
      ready: all.filter((n) => n.ai_status === "indexed").length,
    };
  }, [notesQ.data]);

  return (
    <>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">My Notes</h1>
          <p className="mt-1 max-w-2xl text-sm text-slate-500">
            Your notes for each class and subject. Share them with the class, and the AI Quiz Builder,
            AI Assignments, the AI Assistant and the smart board will work from them.
          </p>
        </div>
        <button
          onClick={() => { setScope(filter); setOpen(true); }}
          className={btnPrimary}
          disabled={mine.notLinked}
        >
          <CloudUpload className="h-4 w-4" /> Upload Note
        </button>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        {[
          { label: "Notes", value: counts.total },
          { label: "Shared with students", value: counts.shared },
          { label: "Ready for the AI", value: counts.ready },
        ].map((k) => (
          <Card key={k.label} className="py-5">
            <p className="text-xs font-medium text-slate-500">{k.label}</p>
            <p className="mt-1 text-2xl font-bold text-ink-900">{k.value}</p>
          </Card>
        ))}
      </div>

      <Card className="mb-6 space-y-3">
        <FilterBar active={activeFilters} onClear={clearFilters}>
          <FilterSearch value={search} onChange={setSearch} placeholder="Title, file or description" />
          <MaterialPlaceSelects f={place} />
          <FilterSelect label="Shared" value={fShared} onChange={setFShared} options={[{ value: "shared", label: "Shared with class" }, { value: "private", label: "Not shared" }]} />
        </FilterBar>
        {rows.length > 0 && (
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every note shown" />
            <span>{rows.length} note{rows.length === 1 ? "" : "s"}</span>
          </div>
        )}
        <BulkActionBar selection={selection} total={rows.length} noun="notes">
          <BulkDeleteButton onClick={() => setBulkOpen(true)} />
        </BulkActionBar>
      </Card>

      {notesQ.isLoading ? (
        <Spinner />
      ) : notesQ.isError ? (
        <ErrorState message="Couldn't load your notes. Please refresh." />
      ) : rows.length === 0 ? (
        <EmptyState
          title={counts.total ? "No notes match" : "No notes yet"}
          hint={counts.total ? "Clear the filters to see all your notes." : "Upload your first note for a class and subject."}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {rows.map((n) => (
            <Card key={n.id} className="flex flex-col">
              <div className="flex items-start gap-3">
                <span className="pt-1"><SelectCheckbox checked={selection.isSelected(n.id)} onChange={() => selection.toggle(n.id)} label={`Select ${n.title}`} /></span>
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-amber-50 text-amber-600">
                  <StickyNote className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-ink-900" title={n.title}>{n.title}</p>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    {names.classLabel(n.section_id)}
                    {names.subjectName(n.subject_id) ? ` · ${names.subjectName(n.subject_id)}` : ""}
                  </p>
                </div>
              </div>
              {n.description && <p className="mt-3 line-clamp-2 text-sm text-slate-600">{n.description}</p>}
              <p className="mt-3 truncate text-xs text-slate-400">
                {n.file_name}{n.file_size ? ` · ${fmtSize(n.file_size)}` : ""} · {fmtDate(n.created_at)}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <AiStatusBadge note={n} />
                <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${n.visible_to_students ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-600"}`}>
                  {n.visible_to_students ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  {n.visible_to_students ? "Shared with class" : "Not shared"}
                </span>
              </div>
              {n.ai_error && n.ai_status !== "indexed" && (
                <p className="mt-2 text-xs text-amber-700">{n.ai_error}</p>
              )}
              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                <button
                  onClick={() => shareMut.mutate(n)}
                  disabled={shareMut.isPending && shareMut.variables?.id === n.id}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {n.visible_to_students ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {n.visible_to_students ? "Stop sharing" : "Share with class"}
                </button>
                <button
                  onClick={() => download(n)}
                  disabled={busy === n.id}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {busy === n.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} Download
                </button>
                {aiNotes && n.ai_status !== "indexed" && n.ai_status !== "pending" && n.ai_status !== "unsupported" && (
                  <button
                    onClick={() => reindexMut.mutate(n.id)}
                    disabled={reindexMut.isPending && reindexMut.variables === n.id}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Send to AI
                  </button>
                )}
                <button
                  onClick={() => setDelId(n.id)}
                  className="ml-auto inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  title="Delete"
                  aria-label="Delete note"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {open && (
        <ModalShell title="Upload a note" subtitle="For one class and subject." onClose={reset}>
          <div className="space-y-4 px-6 py-5">
            <ClassSubjectPicker onlyMine value={scope} onChange={setScope} />
            <Field label="Title">
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Chapter 3 — Photosynthesis" className={inp} />
            </Field>
            <Field label="What it covers (optional)" hint="Helps you find it later, and gives the AI context.">
              <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} className={area} />
            </Field>
            <Field label="File" hint="PDF, Word, PowerPoint and text are read by the AI directly; a photo of handwritten notes is transcribed.">
              <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 px-4 py-4 text-sm font-medium text-slate-500 transition hover:border-brand-400 hover:bg-brand-50/50">
                <CloudUpload className="h-4 w-4" /> {picked ? "Choose a different file" : "Click to choose a file (max 10 MB)"}
                <input type="file" accept={ACCEPT_ATTR} className="hidden" onChange={(e) => { onPick(e.target.files?.[0]); e.target.value = ""; }} />
              </label>
              {picked && (
                <div className="mt-2 flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-sm">
                  <span className="min-w-0 flex-1 truncate text-slate-700">{picked.file_name}</span>
                  <span className="shrink-0 text-xs text-slate-400">{fmtSize(picked.file_size)}</span>
                  <button onClick={() => setPicked(null)} className="text-slate-400 hover:text-rose-600" aria-label="Remove file"><X className="h-4 w-4" /></button>
                </div>
              )}
            </Field>
            <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-3">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-brand-600" checked={share} onChange={(e) => setShare(e.target.checked)} />
              <span className="text-sm">
                <span className="font-semibold text-ink-800">Share with students</span>
                <span className="block text-slate-500">It appears on the class&apos;s Study Material page and their parents&apos;. Off keeps it for you only: the class, their parents and the AI tutor don&apos;t see it.</span>
              </span>
            </label>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
            <button onClick={reset} className={btnGhost}>Cancel</button>
            <button onClick={submit} disabled={createMut.isPending} className={btnPrimary}>
              {createMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />} Upload
            </button>
          </div>
        </ModalShell>
      )}

      {delId && (
        <ConfirmModal
          title="Delete note"
          message="Delete this note? Students lose access to it and the AI stops using it."
          confirmLabel="Delete"
          tone="danger"
          onClose={() => setDelId(null)}
          onConfirm={() => delMut.mutate(delId)}
        />
      )}

      {bulkOpen && (
        <BulkDeleteDialog
          count={selection.count(rows.length)}
          noun={selection.count(rows.length) === 1 ? "note" : "notes"}
          consequence="Each note is deleted for good: students lose access to it and the AI tools stop using it. This cannot be undone."
          allMatching={selection.allMatching}
          busy={bulkBusy}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => void runBulkDelete()}
        />
      )}
      <Toast message={toast} />
    </>
  );
}
