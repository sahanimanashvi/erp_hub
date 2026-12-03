"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type CourseMaterial } from "@skolar/api";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import {
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileImage,
  FileText,
  HardDrive,
  LayoutGrid,
  Lightbulb,
  List,
  Loader2,
  Paperclip,
  Pencil,
  Presentation,
  RefreshCw,
  Trash2,
  Upload,
  X,
  Users,
} from "lucide-react";
import { Card, EmptyState, ErrorState, Spinner } from "@staff/components/ui";
import { ConfirmModal, Toast, useToast } from "@staff/components/actions";
import { bulkMessage, deleteEach } from "@staff/lib/bulk";
import { MaterialPlaceSelects, useMaterialPlaceFilters } from "@staff/lib/material-filters";
import { ACCEPT_ATTR, rejectUpload } from "@staff/lib/uploads";
import { useMyClasses } from "@staff/lib/my-classes";
import { MaterialClassModal } from "@staff/components/MaterialClassModal";

const inp = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-ink-800 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100";
const btnGhost = "inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50";
const btnPrimary = "inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60";
const menuItem = "flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink-700 transition hover:bg-slate-50";

const MAX_BYTES = 10 * 1024 * 1024; // backend caps ~10 MB

const typeOptions = ["All Types", "PDF", "Images", "Documents"];

function fmtSize(bytes: number): string {
  if (!bytes && bytes !== 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function fmtDate(iso: string): { date: string; day: string } {
  try {
    const d = new Date(iso);
    return {
      date: d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
      day: d.toLocaleDateString("en-US", { weekday: "short" }),
    };
  } catch {
    return { date: iso, day: "" };
  }
}

function typeMeta(m: CourseMaterial): { icon: ReactNode; tile: string; label: string } {
  const t = (m.file_type || "").toLowerCase();
  const ext = (m.file_name.split(".").pop() || "").toUpperCase();
  if (t.includes("pdf")) return { icon: <FileText className="h-4 w-4" />, tile: "bg-rose-100 text-rose-600", label: "PDF" };
  if (t.startsWith("image/")) return { icon: <FileImage className="h-4 w-4" />, tile: "bg-emerald-100 text-emerald-600", label: ext || "IMG" };
  if (t.includes("presentation") || t.includes("powerpoint") || ext === "PPT" || ext === "PPTX")
    return { icon: <Presentation className="h-4 w-4" />, tile: "bg-orange-100 text-orange-600", label: ext || "PPT" };
  if (t.includes("word") || t.includes("document") || ext === "DOC" || ext === "DOCX")
    return { icon: <FileText className="h-4 w-4" />, tile: "bg-blue-100 text-blue-600", label: ext || "DOC" };
  return { icon: <FileText className="h-4 w-4" />, tile: "bg-slate-100 text-ink-700", label: ext || "FILE" };
}

function matchesType(m: CourseMaterial, filter: string): boolean {
  const t = (m.file_type || "").toLowerCase();
  if (filter === "PDF") return t.includes("pdf");
  if (filter === "Images") return t.startsWith("image/");
  if (filter === "Documents") return !t.includes("pdf") && !t.startsWith("image/");
  return true;
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function Dropdown({ value, options, onSelect, align = "left" }: { value: string; options: string[]; onSelect: (v: string) => void; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button onClick={() => setOpen((o) => !o)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm text-ink-700 hover:bg-slate-50">
        <span className="font-medium text-slate-700">{value}</span>
        <ChevronDown className="h-4 w-4 text-slate-400" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className={`absolute top-12 z-20 min-w-[160px] rounded-xl border border-slate-100 bg-white py-1 shadow-lg ${align === "right" ? "right-0" : "left-0"}`}>
            {options.map((o) => (
              <button key={o} onClick={() => { onSelect(o); setOpen(false); }} className={`${menuItem} ${o === value ? "font-semibold text-brand-600" : ""}`}>{o}</button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

export default function LessonPlansPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  const listQ = useQuery({ queryKey: ["lesson-plans"], queryFn: () => api.courseMaterials({ category: "lesson_plan", mineOnly: true }) });
  const items = useMemo(() => listQ.data ?? [], [listQ.data]);
  const place = useMaterialPlaceFilters(items);

  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("All Types");
  const [sharing, setSharing] = useState("");
  const [classOf, setClassOf] = useState<CourseMaterial | null>(null);
  const [bySize, setBySize] = useState(false);
  const [view, setView] = useState<"list" | "grid">("list");
  const [pageSize, setPageSize] = useState(5);
  const [page, setPage] = useState(1);
  function resetToPage1() { setPage(1); }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items
      .filter((m) => matchesType(m, typeFilter))
      .filter(place.matches)
      .filter((m) => !sharing || (sharing === "unshared" ? !m.section_id : !!m.section_id))
      .filter((m) => !q || m.title.toLowerCase().includes(q) || m.file_name.toLowerCase().includes(q));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [items, search, typeFilter, place.key, sharing]);

  // Newest first, wherever we show the list — or largest first when the Total
  // Size tile is on, which is how you find what is eating the quota.
  const sorted = useMemo(
    () => [...filtered].sort((a, b) => (bySize
      ? (b.file_size || 0) - (a.file_size || 0)
      : (a.created_at < b.created_at ? 1 : -1))),
    [filtered, bySize],
  );

  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const rows = sorted.slice(start, start + pageSize);

  // ---- Bulk delete: the ticked rows, or every row matching the filters ----
  const filterKey = [search, typeFilter, place.key, sharing].join("|");
  const selection = useBulkSelection(rows.map((m) => m.id), filterKey);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  async function runBulkDelete() {
    const ids = selection.allMatching ? sorted.map((m) => m.id) : selection.ids;
    setBulkBusy(true);
    const r = await deleteEach(ids, (id) => api.deleteCourseMaterial(id));
    setBulkBusy(false); setBulkOpen(false); selection.clear();
    qc.invalidateQueries({ queryKey: ["lesson-plans"] });
    notify(bulkMessage(r.done === 1 ? "lesson plan" : "lesson plans", r));
  }
  const activeFilters = [search, typeFilter !== "All Types" ? typeFilter : "", sharing].filter(Boolean).length + place.active;
  function clearFilters() { setSearch(""); setTypeFilter("All Types"); setSharing(""); place.reset(); resetToPage1(); }

  const recent = useMemo(() => [...items].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 5), [items]);

  /** Counted with `matchesType` — the same predicate the list is filtered by,
   *  rather than a second copy of the rule. The tile's number and the rows it
   *  reveals are then the same question asked twice, and cannot drift.
   *
   *  Total Size is the odd one out: bytes, not a count of files, so there is no
   *  set of rows it could reveal. It sorts by size instead. */
  const kpis = useMemo(() => {
    const size = items.reduce((n, m) => n + (m.file_size || 0), 0);
    return [
      { key: "All Types", label: "Total Lesson Plans", value: String(items.length), icon: <BookOpen className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600", ring: "ring-brand-400" },
      { key: "PDF", label: "PDF Files", value: String(items.filter((m) => matchesType(m, "PDF")).length), icon: <FileText className="h-6 w-6" />, tile: "bg-rose-50 text-rose-600", ring: "ring-rose-400" },
      { key: "Images", label: "Images", value: String(items.filter((m) => matchesType(m, "Images")).length), icon: <FileImage className="h-6 w-6" />, tile: "bg-emerald-50 text-emerald-600", ring: "ring-emerald-400" },
      { key: "__size", label: "Total Size", value: fmtSize(size), icon: <HardDrive className="h-6 w-6" />, tile: "bg-blue-50 text-blue-600", ring: "ring-blue-400" },
    ];
  }, [items]);

  // ---- Upload ----
  const [modalOpen, setModalOpen] = useState(false);
  const [fTitle, setFTitle] = useState("");
  const myClasses = useMyClasses();
  const [shareSection, setShareSection] = useState("");
  const [file, setFile] = useState<File | null>(null);

  function openUpload() { setFTitle(""); setFile(null); setShareSection(""); setModalOpen(true); }
  function pickFile(f: File | null) {
    if (!f) return;
    // Says why. The input had no `accept`, so a .exe was accepted into the form
    // ready to send, and an 11 MB file was dropped with no message at all.
    const reason = rejectUpload(f);
    if (reason) { notify(reason); return; }
    setFile(f);
    if (!fTitle.trim()) setFTitle(f.name.replace(/\.[^.]+$/, ""));
  }

  const uploadMut = useMutation({
    mutationFn: async () => {
      const f = file!;
      const file_data = await readAsBase64(f);
      return api.createCourseMaterial({
        title: fTitle.trim(),
        file_name: f.name,
        file_type: f.type || "application/octet-stream",
        file_size: f.size,
        file_data,
        category: "lesson_plan",
        section_id: shareSection || null,
        visible_to_students: !!shareSection,
      });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["lesson-plans"] });
      setModalOpen(false);
      setFile(null);
      setFTitle("");
      resetToPage1();
      notify("Lesson plan uploaded ✓");
    },
    onError: () => notify("Upload failed — try again."),
  });

  function submitUpload() {
    if (!fTitle.trim()) return notify("Title is required.");
    if (!file) return notify("Choose a file to upload.");
    uploadMut.mutate();
  }

  // ---- Download ----
  const [busyId, setBusyId] = useState<string | null>(null);
  async function download(m: CourseMaterial) {
    setBusyId(m.id);
    try {
      const f = await api.courseMaterialFile(m.id);
      const a = document.createElement("a");
      a.href = `data:${f.file_type || "application/octet-stream"};base64,${f.file_data}`;
      a.download = f.file_name || m.file_name || m.title;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      notify("Download failed — try again.");
    } finally {
      setBusyId(null);
    }
  }

  /* ---- Rename ----
   *  The row offered Download and Delete and nothing else, so a mistyped title
   *  was permanent: the only way to fix one was to delete the file and upload
   *  it again. The API had no PATCH either — it does now. */
  const [renaming, setRenaming] = useState<CourseMaterial | null>(null);
  const [renameTo, setRenameTo] = useState("");
  const renameMut = useMutation({
    mutationFn: () => api.updateCourseMaterial(renaming!.id, { title: renameTo.trim() }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["lesson-plans"] });
      setRenaming(null);
      notify("Renamed ✓");
    },
    onError: (e: Error) => notify(e.message || "Couldn't rename — try again."),
  });

  // ---- Delete ----
  const [delId, setDelId] = useState<string | null>(null);
  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteCourseMaterial(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["lesson-plans"] }); setDelId(null); notify("Lesson plan deleted"); },
    onError: () => { setDelId(null); notify("Couldn't delete — try again."); },
  });

  function RowActions({ m }: { m: CourseMaterial }) {
    return (
      <div className="flex items-center gap-1 text-slate-400">
        <button onClick={() => download(m)} disabled={busyId === m.id} title="Download" className="grid h-8 w-8 place-items-center rounded-lg hover:bg-slate-100 hover:text-brand-600 disabled:opacity-50">
          {busyId === m.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
        </button>
        <button onClick={() => { setRenaming(m); setRenameTo(m.title); }} title="Rename" className="grid h-8 w-8 place-items-center rounded-lg hover:bg-slate-100 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
        <button onClick={() => setClassOf(m)} title={m.section_id ? "Change the class that sees it" : "Not shared with a class yet: choose one"} className={`grid h-8 w-8 place-items-center rounded-lg hover:bg-slate-100 hover:text-brand-600 ${m.section_id ? "" : "text-amber-500"}`}><Users className="h-4 w-4" /></button>
        <button onClick={() => setDelId(m.id)} title="Delete" className="grid h-8 w-8 place-items-center rounded-lg hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
      </div>
    );
  }

  return (
    <>
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">Lesson Plans</h1>
          <p className="mt-1 text-sm text-slate-500">Upload lesson-plan files, organize your materials, and download them anytime.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button onClick={() => listQ.refetch()} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
            <RefreshCw className={`h-4 w-4 ${listQ.isFetching ? "animate-spin" : ""}`} /> Refresh
          </button>
          <button onClick={openUpload} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Upload className="h-4 w-4" /> Upload Lesson Plan</button>
        </div>
      </div>

      {/* KPIs — all from the real list */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {kpis.map((k) => {
          const on = k.key === "__size" ? bySize : typeFilter === k.key;
          return (
            <button
              key={k.label}
              type="button"
              // Clicking the tile that is already on clears it, so every tile is
              // its own undo.
              onClick={() => {
                setPage(1);
                if (k.key === "__size") return setBySize((v) => !v);
                setTypeFilter((cur) => (cur === k.key && k.key !== "All Types" ? "All Types" : k.key));
              }}
              aria-pressed={on}
              title={k.key === "__size" ? "Sort by file size, largest first" : `Show ${k.label.toLowerCase()}`}
              className="text-left"
            >
              <Card className={`flex items-center gap-4 transition hover:shadow-md ${on ? `ring-2 ${k.ring}` : ""}`}>
                <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${k.tile}`}>{k.icon}</span>
                <div className="min-w-0">
                  <p className="text-xs font-medium text-slate-500">{k.label}</p>
                  <p className="text-2xl font-bold text-ink-900">{k.value}</p>
                </div>
              </Card>
            </button>
          );
        })}
      </div>

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        {/* Left column */}
        {/* min-w-0: a grid item defaults to min-width:auto, so the 720px table
            below stretched this column — and with it the whole document — to
            738px at a 375px viewport, and the overflow-x-auto inside it never
            got the chance to scroll. */}
        <div className="min-w-0 space-y-6 xl:col-span-2">
          {/* Filter bar */}
          <Card>
            <FilterBar active={activeFilters} onClear={clearFilters}>
              <FilterSearch value={search} onChange={(v) => { setSearch(v); resetToPage1(); }} placeholder="Search by title or file name" />
              <MaterialPlaceSelects f={place} />
              <FilterSelect
                label="Type"
                value={typeFilter === "All Types" ? "" : typeFilter}
                onChange={(v) => { setTypeFilter(v || "All Types"); resetToPage1(); }}
                options={typeOptions.filter((t) => t !== "All Types").map((t) => ({ value: t, label: t }))}
              />
              {/* Find files not yet shared with any class, to set one (Student BUG-003). */}
              <FilterSelect
                label="Sharing"
                value={sharing}
                onChange={(v) => { setSharing(v); resetToPage1(); }}
                options={[{ value: "unshared", label: "Not shared with a class yet" }, { value: "shared", label: "Shared with a class" }]}
              />
            </FilterBar>
          </Card>

          {/* Lesson Plans table */}
          <Card className="p-0">
            <div className="flex items-center justify-between p-5 pb-3">
              <div className="flex items-center gap-3">
                {rows.length > 0 && <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every lesson plan on this page" />}
                <h2 className="font-semibold text-ink-900">Lesson Plans</h2>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => setView("list")} title="List view" className={`grid h-8 w-8 place-items-center rounded-lg ${view === "list" ? "bg-brand-50 text-brand-600" : "text-slate-400 hover:bg-slate-50"}`}><List className="h-4 w-4" /></button>
                <button onClick={() => setView("grid")} title="Grid view" className={`grid h-8 w-8 place-items-center rounded-lg ${view === "grid" ? "bg-brand-50 text-brand-600" : "text-slate-400 hover:bg-slate-50"}`}><LayoutGrid className="h-4 w-4" /></button>
              </div>
            </div>

            <div className="px-5 pb-3 empty:hidden">
              <BulkActionBar selection={selection} total={sorted.length} noun="lesson plans">
                <BulkDeleteButton onClick={() => setBulkOpen(true)} />
              </BulkActionBar>
            </div>
            {listQ.isLoading ? (
              <Spinner />
            ) : listQ.isError ? (
              <div className="p-5"><ErrorState message="Couldn't load lesson plans. Please try again." /></div>
            ) : items.length === 0 ? (
              <div className="p-5"><EmptyState title="No lesson plans yet" hint="Click Upload Lesson Plan to add your first file." /></div>
            ) : rows.length === 0 ? (
              <p className="px-5 py-12 text-center text-sm text-slate-400">No lesson plans match your search.</p>
            ) : view === "list" ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead>
                    <tr className="border-y border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <th className="w-10 py-2.5 pl-5"><span className="sr-only">Select</span></th>
                      <th className="py-2.5 pr-4">Title</th>
                      <th className="py-2.5 pr-4">File</th>
                      <th className="py-2.5 pr-4">Type</th>
                      <th className="py-2.5 pr-4">Size</th>
                      <th className="py-2.5 pr-4">Uploaded</th>
                      <th className="py-2.5 pr-5">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((m) => {
                      const meta = typeMeta(m);
                      const when = fmtDate(m.created_at);
                      return (
                        <tr key={m.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/50">
                          <td className="py-3.5 pl-5">
                            <SelectCheckbox checked={selection.isSelected(m.id)} onChange={() => selection.toggle(m.id)} label={`Select ${m.title}`} />
                          </td>
                          <td className="py-3.5 pr-4">
                            <div className="flex items-center gap-2.5">
                              <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${meta.tile}`}>{meta.icon}</span>
                              <p className="font-semibold text-ink-800">{m.title}</p>
                            </div>
                          </td>
                          <td className="py-3.5 pr-4"><span className="block max-w-[200px] truncate text-ink-700">{m.file_name}</span></td>
                          <td className="py-3.5 pr-4"><span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${meta.tile}`}>{meta.label}</span></td>
                          <td className="py-3.5 pr-4 text-ink-700">{fmtSize(m.file_size)}</td>
                          <td className="py-3.5 pr-4">
                            <p className="text-slate-700">{when.date}</p>
                            <p className="text-xs text-slate-400">{when.day}</p>
                          </td>
                          <td className="py-3.5 pr-5"><RowActions m={m} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="grid gap-3 border-t border-slate-100 p-5 sm:grid-cols-2">
                {rows.map((m) => {
                  const meta = typeMeta(m);
                  const when = fmtDate(m.created_at);
                  return (
                    <div key={m.id} className="rounded-xl border border-slate-100 p-4 hover:bg-slate-50/50">
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <SelectCheckbox checked={selection.isSelected(m.id)} onChange={() => selection.toggle(m.id)} label={`Select ${m.title}`} />
                          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${meta.tile}`}>{meta.icon}</span>
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-ink-800">{m.title}</p>
                            <p className="truncate text-xs text-slate-400">{m.file_name}</p>
                          </div>
                        </div>
                        <span className={`inline-flex shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold ${meta.tile}`}>{meta.label}</span>
                      </div>
                      <div className="mt-3 flex items-center justify-between">
                        <p className="text-xs text-slate-400">{fmtSize(m.file_size)} · {when.date}</p>
                        <RowActions m={m} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {!listQ.isLoading && !listQ.isError && sorted.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 p-5 pt-4">
                <p className="text-sm text-slate-500">Showing {start + 1} to {Math.min(start + pageSize, sorted.length)} of {sorted.length} lesson plans</p>
                <div className="flex items-center gap-1.5">
                  <button onClick={() => setPage((n) => Math.max(1, n - 1))} disabled={safePage === 1} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-400 hover:bg-slate-50 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
                  {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
                    <button key={n} onClick={() => setPage(n)} className={`grid h-8 w-8 place-items-center rounded-lg text-sm font-medium ${n === safePage ? "bg-gradient-to-r from-accent-400 to-accent-500 font-semibold text-white" : "border border-slate-200 text-ink-700 hover:bg-slate-50"}`}>{n}</button>
                  ))}
                  <button onClick={() => setPage((n) => Math.min(pageCount, n + 1))} disabled={safePage === pageCount} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-400 hover:bg-slate-50 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
                  <div className="ml-2"><Dropdown value={`${pageSize} / page`} options={["5 / page", "10 / page", "20 / page"]} onSelect={(v) => { setPageSize(Number(v.split(" ")[0])); resetToPage1(); }} align="right" /></div>
                </div>
              </div>
            )}
          </Card>

          {/* Bottom banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-brand-100 bg-brand-50/50 px-5 py-4">
            <div className="flex items-center gap-3">
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600"><Lightbulb className="h-4 w-4" /></span>
              <p className="text-sm font-medium text-brand-700">Keep a clear title on every file so you can find your lesson plans fast. Files up to 10 MB are supported.</p>
            </div>
          </div>
        </div>

        {/* Right column */}
        <div className="space-y-6">
          {/* Recent Uploads — from the real list */}
          <Card>
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-semibold text-ink-900">Recent Uploads</h2>
              <span className="text-sm text-slate-400">{items.length}</span>
            </div>
            {recent.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400">Nothing uploaded yet.</p>
            ) : (
              <div className="space-y-3">
                {recent.map((m) => {
                  const meta = typeMeta(m);
                  return (
                    <div key={m.id} className="flex items-center gap-3">
                      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${meta.tile}`}>{meta.icon}</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-ink-800">{m.title}</p>
                        <p className="truncate text-xs text-slate-400">{meta.label} · {fmtSize(m.file_size)} · {fmtDate(m.created_at).date}</p>
                      </div>
                      <button onClick={() => download(m)} disabled={busyId === m.id} title="Download" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-brand-600 disabled:opacity-50">
                        {busyId === m.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* No Quick Actions card: Upload Lesson Plan and Refresh are both header buttons. */}
        </div>
      </div>

      {/* Upload modal */}
      {classOf && <MaterialClassModal material={classOf} onClose={() => setClassOf(null)} onSaved={(msg) => { qc.invalidateQueries({ queryKey: ["lesson-plans"] }); notify(msg); }} />}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setModalOpen(false)}>
          <div className="w-full max-w-md rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 className="text-base font-bold text-ink-900">Upload Lesson Plan</h3>
              <button onClick={() => setModalOpen(false)} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-4 px-5 py-5">
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Title</label>
                <input value={fTitle} onChange={(e) => setFTitle(e.target.value)} placeholder="e.g. Algebra — Chapter 4 Plan" className={inp} />
              </div>
              {/* Which class sees it. Lesson plans and resources were saved with
                  no class, so no student ever saw one (Student BUG-003). */}
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">Class</label>
                <select value={shareSection} onChange={(e) => setShareSection(e.target.value)} className={inp}>
                  <option value="">Only me (not shared with a class)</option>
                  {myClasses.options.map((c) => <option key={c.sectionId} value={c.sectionId}>{c.label}</option>)}
                </select>
                <p className="mt-1 text-xs text-slate-400">{shareSection ? "Students of this class see it under Study Material." : "Kept for you; no student sees it."}</p>
              </div>
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">File <span className="font-normal text-slate-400">— up to 10 MB</span></label>
                <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 px-4 py-4 text-sm font-medium text-slate-500 transition hover:border-brand-400 hover:bg-brand-50/50">
                  <Paperclip className="h-4 w-4" /> {file ? "Choose a different file" : "Click to choose a file"}
                  <input type="file" accept={ACCEPT_ATTR} className="hidden" onChange={(e) => { pickFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
                </label>
                {file && (
                  <div className="mt-2 flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-sm">
                    <FileText className="h-4 w-4 shrink-0 text-brand-500" />
                    <span className="min-w-0 flex-1 truncate text-slate-700">{file.name}</span>
                    <span className="shrink-0 text-xs text-slate-400">{fmtSize(file.size)}</span>
                    <button onClick={() => setFile(null)} className="text-slate-400 hover:text-rose-600" title="Remove"><X className="h-4 w-4" /></button>
                  </div>
                )}
              </div>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
              <button onClick={() => setModalOpen(false)} className={btnGhost}>Cancel</button>
              <button onClick={submitUpload} disabled={uploadMut.isPending} className={btnPrimary}>
                {uploadMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Upload
              </button>
            </div>
          </div>
        </div>
      )}

      {delId != null && (
        <ConfirmModal
          title="Delete lesson plan"
          message="Remove this lesson plan file? This cannot be undone."
          confirmLabel="Delete"
          tone="danger"
          onClose={() => setDelId(null)}
          onConfirm={() => delMut.mutate(delId)}
        />
      )}

      {renaming && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" onClick={() => setRenaming(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <h3 className="text-base font-bold text-ink-900">Rename lesson plan</h3>
              <button onClick={() => setRenaming(null)} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100"><X className="h-4 w-4" /></button>
            </div>
            <div className="px-5 py-5">
              <label className="mb-1.5 block text-sm font-semibold text-slate-700">Title</label>
              <input
                autoFocus
                value={renameTo}
                onChange={(e) => setRenameTo(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && renameTo.trim()) renameMut.mutate(); }}
                className="h-11 w-full rounded-xl border border-slate-200 px-3.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              />
              <p className="mt-1.5 text-xs text-slate-400">The file itself stays as it is — {renaming.file_name}.</p>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
              <button onClick={() => setRenaming(null)} className="inline-flex h-10 items-center rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button
                onClick={() => renameMut.mutate()}
                disabled={!renameTo.trim() || renameMut.isPending}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-50"
              >
                {renameMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save
              </button>
            </div>
          </div>
        </div>
      )}

      {bulkOpen && (
        <BulkDeleteDialog
          count={selection.count(sorted.length)}
          noun={selection.count(sorted.length) === 1 ? "lesson plan" : "lesson plans"}
          consequence="Each file is deleted for good. A class it was filed under loses it too, and the AI tools stop reading it. This cannot be undone."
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
