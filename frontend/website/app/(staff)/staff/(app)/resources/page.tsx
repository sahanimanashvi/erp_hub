"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type CourseMaterial } from "@skolar/api";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  CloudUpload,
  Download,
  FileArchive,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Files,
  HardDrive,
  Loader2,
  Pencil,
  Trash2,
  X,
  Users,
} from "lucide-react";
import { Card, EmptyState, ErrorState, Spinner } from "@staff/components/ui";
import { ConfirmModal, Toast, useToast } from "@staff/components/actions";
import { useMyClasses } from "@staff/lib/my-classes";
import { MaterialClassModal } from "@staff/components/MaterialClassModal";
import { inlineType } from "@/lib/safe-file";
import { ACCEPT_ATTR, rejectUpload } from "@staff/lib/uploads";
import { bulkMessage, deleteEach } from "@staff/lib/bulk";
import { MaterialPlaceSelects, useMaterialPlaceFilters } from "@staff/lib/material-filters";

const MAX_BYTES = 10 * 1024 * 1024; // backend caps ~10MB

const typeStyles: Record<string, string> = {
  PDF: "bg-rose-100 text-rose-700",
  DOC: "bg-blue-100 text-blue-700",
  DOCX: "bg-blue-100 text-blue-700",
  PPT: "bg-orange-100 text-orange-700",
  PPTX: "bg-orange-100 text-orange-700",
  XLS: "bg-emerald-100 text-emerald-700",
  XLSX: "bg-emerald-100 text-emerald-700",
  CSV: "bg-emerald-100 text-emerald-700",
  PNG: "bg-brand-100 text-brand-700",
  JPG: "bg-brand-100 text-brand-700",
  JPEG: "bg-brand-100 text-brand-700",
  GIF: "bg-brand-100 text-brand-700",
  MP4: "bg-fuchsia-100 text-fuchsia-700",
  ZIP: "bg-amber-100 text-amber-700",
};

const fileIcon: Record<string, { icon: ReactNode; tile: string }> = {
  PDF: { icon: <FileText className="h-4 w-4" />, tile: "bg-rose-50 text-rose-600" },
  DOC: { icon: <FileText className="h-4 w-4" />, tile: "bg-blue-50 text-blue-600" },
  DOCX: { icon: <FileText className="h-4 w-4" />, tile: "bg-blue-50 text-blue-600" },
  PPT: { icon: <FileImage className="h-4 w-4" />, tile: "bg-orange-50 text-orange-600" },
  PPTX: { icon: <FileImage className="h-4 w-4" />, tile: "bg-orange-50 text-orange-600" },
  XLS: { icon: <FileSpreadsheet className="h-4 w-4" />, tile: "bg-emerald-50 text-emerald-600" },
  XLSX: { icon: <FileSpreadsheet className="h-4 w-4" />, tile: "bg-emerald-50 text-emerald-600" },
  CSV: { icon: <FileSpreadsheet className="h-4 w-4" />, tile: "bg-emerald-50 text-emerald-600" },
  PNG: { icon: <FileImage className="h-4 w-4" />, tile: "bg-brand-50 text-brand-600" },
  JPG: { icon: <FileImage className="h-4 w-4" />, tile: "bg-brand-50 text-brand-600" },
  JPEG: { icon: <FileImage className="h-4 w-4" />, tile: "bg-brand-50 text-brand-600" },
  GIF: { icon: <FileImage className="h-4 w-4" />, tile: "bg-brand-50 text-brand-600" },
  MP4: { icon: <FileVideo className="h-4 w-4" />, tile: "bg-fuchsia-50 text-fuchsia-600" },
  ZIP: { icon: <FileArchive className="h-4 w-4" />, tile: "bg-amber-50 text-amber-600" },
};
const fallbackIcon = { icon: <FileText className="h-4 w-4" />, tile: "bg-slate-50 text-ink-700" };

const DONUT_COLORS = ["#6d5efb", "#f43f5e", "#f59e0b", "#10b981", "#0ea5e9", "#cbd5e1"];

function extOf(m: { file_name?: string | null; file_type?: string | null }): string {
  const name = m.file_name ?? "";
  if (name.includes(".")) return name.split(".").pop()!.toUpperCase();
  const t = (m.file_type ?? "").toLowerCase();
  if (t.includes("pdf")) return "PDF";
  if (t.startsWith("image/")) return (t.split("/")[1] ?? "IMG").toUpperCase();
  if (t.includes("word")) return "DOC";
  if (t.includes("spreadsheet") || t.includes("excel")) return "XLSX";
  if (t.includes("presentation") || t.includes("powerpoint")) return "PPTX";
  if (t.startsWith("video/")) return "MP4";
  if (t.includes("zip")) return "ZIP";
  return "FILE";
}

/** base64 -> a blob: URL the browser will render inline.
 *
 *  Not a data: URL. Chrome and Firefox both refuse to display a
 *  `data:application/pdf` in an iframe (it is treated as a top-level navigation
 *  to an untrusted scheme), so a data URL previews as a blank pane — which is
 *  exactly the failure that looks like "the file is broken". A blob: URL is
 *  same-origin and renders.
 *
 *  The caller owns the returned URL and must revokeObjectURL it, or the bytes
 *  stay in memory for the life of the tab. */
function blobUrlFrom(base64: string, mime: string): string {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

/** How to show a file, from its MIME type and extension.
 *
 *  Anything not on this list is offered as a download rather than rendered:
 *  a .docx in an iframe is a download prompt or a page of mojibake, and both
 *  read as the viewer being broken.
 *
 *  The frame and the <img> get a blob only of a type inlineType allows. A blob:
 *  URL is this portal's origin, and this used to frame any type that merely
 *  contained "pdf", or any file named .PDF, as it came — so an upload typed
 *  text/html ran its script in the viewer's session (lib/safe-file.ts). Text
 *  is shown as text, inside <pre>, and never parsed. */
function previewKind(mime: string, ext: string): "pdf" | "image" | "text" | "none" {
  const t = (mime || "").toLowerCase();
  const inline = inlineType(mime);
  if (inline === "application/pdf") return "pdf";
  if (inline) return "image";
  if (t.startsWith("text/") || ["TXT", "CSV", "MD", "JSON", "LOG"].includes(ext)) return "text";
  return "none";
}

/** What the four tiles filter by. Separate from the extension dropdown —
 *  see KIND_MATCHES. */
type Kind = "all" | "pdf" | "images";

function fmtSize(bytes: number): string {
  if (!bytes) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtDate(s: string): string {
  try {
    return new Date(s).toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
  } catch {
    return s;
  }
}

const inp =
  "h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-ink-800 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100";
const btnGhost =
  "inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50";
const btnPrimary =
  "inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white transition hover:bg-brand-700 disabled:opacity-60";
const menuItem = "flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-ink-700 transition hover:bg-slate-50";

function Dropdown({
  value,
  options,
  onSelect,
  align = "left",
}: {
  value: string;
  options: string[];
  onSelect: (v: string) => void;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm text-ink-700 hover:bg-slate-50"
      >
        <span className="font-medium text-slate-700">{value}</span>
        <ChevronDown className="h-4 w-4 text-slate-400" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div
            className={`absolute top-12 z-20 min-w-[160px] rounded-xl border border-slate-100 bg-white py-1 shadow-lg ${align === "right" ? "right-0" : "left-0"}`}
          >
            {options.map((o) => (
              <button
                key={o}
                onClick={() => {
                  onSelect(o);
                  setOpen(false);
                }}
                className={`${menuItem} ${o === value ? "font-semibold text-brand-600" : ""}`}
              >
                {o}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function Modal({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">{title}</h3>
          <button
            onClick={onClose}
            className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-4 px-5 py-5">{children}</div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">{footer}</div>
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <label className="mb-1.5 block text-sm font-semibold text-slate-700">{label}</label>
      {children}
    </div>
  );
}

type Picked = { file_name: string; file_type: string; file_size: number; file_data: string };

export default function ResourcesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  const [sharing, setSharing] = useState("");
  const [classOf, setClassOf] = useState<CourseMaterial | null>(null);
  const resQ = useQuery({ queryKey: ["resources"], queryFn: () => api.courseMaterials({ category: "resource", mineOnly: true }) });
  const list = useMemo(() => resQ.data ?? [], [resQ.data]);
  const place = useMaterialPlaceFilters(list);

  // ---- Filters + pagination (over real data) ----
  const [search, setSearch] = useState("");
  const [type, setType] = useState("All Types");
  const [kind, setKind] = useState<Kind>("all");
  const [bySize, setBySize] = useState(false);
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  function resetToPage1() {
    setPage(1);
  }

  /** The tiles' own dimension, separate from the `type` dropdown.
   *
   *  The dropdown filters by file EXTENSION ("PDF", "TXT", "PNG"). "Images" is
   *  not an extension — it is image/png, image/jpeg, image/gif and the rest —
   *  so the Images tile cannot be expressed as a dropdown value and needs a
   *  predicate of its own. Both tiles and their counts run through this map, so
   *  a tile's number and the rows it reveals are one rule, not two copies. */
  const KIND_MATCHES: Record<Kind, (m: CourseMaterial) => boolean> = {
    all: () => true,
    pdf: (m) => extOf(m) === "PDF",
    images: (m) => (m.file_type ?? "").toLowerCase().startsWith("image/"),
  };

  const typeOptions = useMemo(() => {
    const set = new Set(list.map(extOf));
    return ["All Types", ...Array.from(set).sort()];
  }, [list]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return list.filter((m) => {
      const e = extOf(m);
      return (
        (type === "All Types" || e === type) &&
        KIND_MATCHES[kind](m) &&
        place.matches(m) &&
        (!sharing || (sharing === "unshared" ? !m.section_id : !!m.section_id)) &&
        (!q || [m.title, m.file_name, e].some((x) => (x ?? "").toLowerCase().includes(q)))
      );
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, search, type, kind, place.key, sharing]);

  // Newest first — or largest first while the Storage tile is on, which is how
  // you find what is actually taking the space.
  const sortedFiltered = useMemo(
    () => [...filtered].sort((a, b) => (bySize
      ? (b.file_size ?? 0) - (a.file_size ?? 0)
      : (a.created_at < b.created_at ? 1 : -1))),
    [filtered, bySize],
  );

  const pageCount = Math.max(1, Math.ceil(sortedFiltered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const rows = sortedFiltered.slice(start, start + pageSize);

  // ---- Bulk delete: the ticked rows, or every row matching the filters ----
  const filterKey = [search, type, kind, place.key, sharing].join("|");
  const selection = useBulkSelection(rows.map((m) => m.id), filterKey);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  async function runBulkDelete() {
    const ids = selection.allMatching ? sortedFiltered.map((m) => m.id) : selection.ids;
    setBulkBusy(true);
    const r = await deleteEach(ids, (id) => api.deleteCourseMaterial(id));
    setBulkBusy(false); setBulkOpen(false); selection.clear();
    qc.invalidateQueries({ queryKey: ["resources"] });
    notify(bulkMessage(r.done === 1 ? "resource" : "resources", r));
  }
  const activeFilters = [search, type !== "All Types" ? type : "", kind !== "all" ? kind : "", sharing].filter(Boolean).length + place.active;
  function clearFilters() { setSearch(""); setType("All Types"); setKind("all"); setSharing(""); place.reset(); resetToPage1(); }

  // ---- KPIs derived from the real list ----
  const kpiData = useMemo(() => ({
    total: list.length,
    pdfs: list.filter(KIND_MATCHES.pdf).length,
    images: list.filter(KIND_MATCHES.images).length,
    totalSize: list.reduce((n, m) => n + (m.file_size ?? 0), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [list]);

  const kpis: Array<{ key: Kind | "__size"; label: string; value: string; note: string; icon: ReactNode; tile: string; ring: string }> = [
    { key: "all", label: "Total Resources", value: String(kpiData.total), note: "In your library", icon: <Files className="h-6 w-6" />, tile: "bg-brand-50 text-brand-600", ring: "ring-brand-400" },
    { key: "pdf", label: "PDFs", value: String(kpiData.pdfs), note: kpiData.total ? `${Math.round((kpiData.pdfs / kpiData.total) * 100)}% of files` : "—", icon: <FileText className="h-6 w-6" />, tile: "bg-rose-50 text-rose-600", ring: "ring-rose-400" },
    { key: "images", label: "Images", value: String(kpiData.images), note: kpiData.total ? `${Math.round((kpiData.images / kpiData.total) * 100)}% of files` : "—", icon: <FileImage className="h-6 w-6" />, tile: "bg-emerald-50 text-emerald-600", ring: "ring-emerald-400" },
    { key: "__size", label: "Storage Used", value: fmtSize(kpiData.totalSize), note: `${kpiData.total} file${kpiData.total === 1 ? "" : "s"}`, icon: <HardDrive className="h-6 w-6" />, tile: "bg-blue-50 text-blue-600", ring: "ring-blue-400" },
  ];

  // ---- By-type breakdown (real) for the donut ----
  const typeBreakdown = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const m of list) {
      const e = extOf(m);
      counts[e] = (counts[e] ?? 0) + 1;
    }
    const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    const top = entries.slice(0, 5);
    const restCount = entries.slice(5).reduce((n, [, c]) => n + c, 0);
    if (restCount) top.push(["Others", restCount]);
    const total = list.length || 1;
    return top.map(([label, count], i) => ({
      label,
      count,
      pct: Math.round((count / total) * 100),
      color: DONUT_COLORS[i % DONUT_COLORS.length]!,
    }));
  }, [list]);

  const recent = useMemo(
    () => [...list].sort((a, b) => (a.created_at < b.created_at ? 1 : -1)).slice(0, 5),
    [list],
  );

  // ---- Upload ----
  const [modalOpen, setModalOpen] = useState(false);
  const [title, setTitle] = useState("");
  const myClasses = useMyClasses();
  const [shareSection, setShareSection] = useState("");
  const [picked, setPicked] = useState<Picked | null>(null);

  function onPickFile(file: File | undefined) {
    if (!file) return;
    // Says why, and covers type as well as size. The input had no `accept`, so
    // a .exe was accepted into the form ready to send, and an 11 MB file was
    // dropped with no message at all.
    const reason = rejectUpload(file);
    if (reason) {
      notify(reason);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      const file_data = result.split(",")[1] ?? "";
      setPicked({ file_name: file.name, file_type: file.type || "application/octet-stream", file_size: file.size, file_data });
      if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, ""));
    };
    reader.readAsDataURL(file);
  }

  function resetUpload() {
    setModalOpen(false);
    setShareSection("");
    setTitle("");
    setPicked(null);
  }

  const createMut = useMutation({
    mutationFn: () =>
      api.createCourseMaterial({
        title: title.trim(),
        file_name: picked!.file_name,
        file_type: picked!.file_type,
        file_size: picked!.file_size,
        file_data: picked!.file_data,
        category: "resource",
        section_id: shareSection || null,
        visible_to_students: !!shareSection,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["resources"] });
      resetUpload();
      resetToPage1();
      notify("Resource uploaded ✓");
    },
    onError: () => notify("Couldn't upload — try again."),
  });

  function submitUpload() {
    if (!title.trim()) return notify("Enter a title.");
    if (!picked) return notify("Choose a file to upload.");
    createMut.mutate();
  }

  // ---- Preview ----
  type Preview = {
    m: CourseMaterial;
    kind: "pdf" | "image" | "text" | "none";
    url: string | null;   // blob: URL for pdf/image — revoked on close
    text: string | null;  // decoded body for text files
    fileName: string;
  };
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);

  // One live blob URL at a time, revoked whenever it is replaced or the page
  // goes away. Without this every file opened leaks its bytes until reload.
  const urlRef = useRef<string | null>(null);
  const setBlobUrl = (u: string | null) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    urlRef.current = u;
  };
  useEffect(() => () => setBlobUrl(null), []);

  // Escape closes the viewer. A full-screen overlay that only closes by mouse
  // is a trap for anyone working from the keyboard.
  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") closePreview(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview]);

  async function openPreview(m: CourseMaterial) {
    setPreviewing(m.id);
    try {
      const f = await api.courseMaterialFile(m.id);
      const kind = previewKind(f.file_type, extOf(m));
      const fileName = f.file_name || m.file_name || m.title;
      if (kind === "text") {
        setBlobUrl(null);
        // decodeURIComponent(escape(atob(...))) mangles anything non-ASCII;
        // TextDecoder reads the UTF-8 the file was actually written in.
        const bin = atob(f.file_data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        setPreview({ m, kind, url: null, text: new TextDecoder().decode(bytes), fileName });
      } else if (kind === "none") {
        setBlobUrl(null);
        setPreview({ m, kind, url: null, text: null, fileName });
      } else {
        // previewKind said pdf or image, so inlineType has a type to give.
        const url = blobUrlFrom(f.file_data, inlineType(f.file_type) ?? "application/octet-stream");
        setBlobUrl(url);
        setPreview({ m, kind, url, text: null, fileName });
      }
    } catch {
      notify("Couldn't open that file — try again.");
    } finally {
      setPreviewing(null);
    }
  }

  function closePreview() {
    setBlobUrl(null);
    setPreview(null);
  }

  // ---- Download ----
  async function download(m: CourseMaterial) {
    try {
      const f = await api.courseMaterialFile(m.id);
      const a = document.createElement("a");
      a.href = `data:${f.file_type};base64,${f.file_data}`;
      a.download = f.file_name || m.file_name || m.title;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      notify("Couldn't download — try again.");
    }
  }

  /* ---- Rename ----
   *  Same gap as Lesson Plans: Download and Delete and nothing else, so a
   *  mistyped resource title could only be fixed by deleting the file and
   *  uploading it again. */
  const [renaming, setRenaming] = useState<CourseMaterial | null>(null);
  const [renameTo, setRenameTo] = useState("");
  const renameMut = useMutation({
    mutationFn: () => api.updateCourseMaterial(renaming!.id, { title: renameTo.trim() }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["resources"] });
      setRenaming(null);
      notify("Renamed ✓");
    },
    onError: (e: Error) => notify(e.message || "Couldn't rename — try again."),
  });

  // ---- Delete ----
  const [delId, setDelId] = useState<string | null>(null);
  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteCourseMaterial(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["resources"] });
      setDelId(null);
      notify("Resource deleted");
    },
    onError: () => notify("Couldn't delete — try again."),
  });

  let acc = 0;

  return (
    <>
      {/* Header */}
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">Resources</h1>
          {/* "and share" promised a control that exists nowhere on this screen
              — the row offers Download and Delete, and the word appears nowhere
              else in the page. A resource reaches a class by being uploaded
              against it, which is what this now says. */}
          <p className="mt-1 text-sm text-slate-500">Your library of study files — upload, rename and download.</p>
        </div>
        <button
          onClick={() => setModalOpen(true)}
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"
        >
          <CloudUpload className="h-4 w-4" /> Upload Resource
        </button>
      </div>

      {resQ.isLoading ? (
        <Spinner />
      ) : resQ.isError ? (
        <ErrorState message="Couldn't load resources. Please refresh." />
      ) : (
        <>
          {/* KPIs */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {kpis.map((k) => {
              const on = k.key === "__size" ? bySize : kind === k.key && k.key !== "all";
              const isAllOn = k.key === "all" && kind === "all" && type === "All Types" && !bySize;
              return (
                <button
                  key={k.label}
                  type="button"
                  // Clicking the tile that is already on clears it. "Total"
                  // clears everything, including the extension dropdown — it is
                  // the way back to the whole library.
                  onClick={() => {
                    setPage(1);
                    if (k.key === "__size") return setBySize((v) => !v);
                    if (k.key === "all") { setKind("all"); setType("All Types"); setBySize(false); return; }
                    setKind((cur) => (cur === k.key ? "all" : (k.key as Kind)));
                  }}
                  aria-pressed={on || isAllOn}
                  title={k.key === "__size" ? "Sort by size, largest first" : `Show ${k.label.toLowerCase()}`}
                  className="text-left"
                >
                  <Card className={`flex items-center gap-4 transition hover:shadow-md ${on || isAllOn ? `ring-2 ${k.ring}` : ""}`}>
                    <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-xl ${k.tile}`}>{k.icon}</span>
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-slate-500">{k.label}</p>
                      <p className="text-2xl font-bold text-ink-900">{k.value}</p>
                      <p className="truncate text-xs text-slate-400">{k.note}</p>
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
                  <FilterSearch value={search} onChange={(v) => { setSearch(v); resetToPage1(); }} placeholder="Search by title, file name or type" />
                  <MaterialPlaceSelects f={place} />
                  <FilterSelect
                    label="Type"
                    value={type === "All Types" ? "" : type}
                    onChange={(v) => { setType(v || "All Types"); resetToPage1(); }}
                    options={typeOptions.filter((t) => t !== "All Types").map((t) => ({ value: t, label: t }))}
                  />
                  {/* Find files not yet shared with any class (Student BUG-003). */}
                  <FilterSelect
                    label="Sharing"
                    value={sharing}
                    onChange={(v) => { setSharing(v); resetToPage1(); }}
                    options={[{ value: "unshared", label: "Not shared with a class yet" }, { value: "shared", label: "Shared with a class" }]}
                  />
                </FilterBar>
              </Card>

              {/* Resources table */}
              <Card className="p-0">
                <div className="space-y-3 border-b border-slate-100 px-5 py-4">
                  <h2 className="font-semibold text-ink-900">All Resources</h2>
                  <BulkActionBar selection={selection} total={sortedFiltered.length} noun="resources">
                    <BulkDeleteButton onClick={() => setBulkOpen(true)} />
                  </BulkActionBar>
                </div>

                {list.length === 0 ? (
                  <div className="p-6">
                    <EmptyState title="No resources yet" hint="Upload a study file to get started." />
                  </div>
                ) : rows.length === 0 ? (
                  <p className="px-5 py-12 text-center text-sm text-slate-400">No resources match your filters.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[720px] text-sm">
                      <thead>
                        <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                          <th className="w-10 py-3 pl-5">
                            <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every resource on this page" />
                          </th>
                          <th className="py-3 pr-4">Resource Name</th>
                          <th className="py-3 pr-4">Type</th>
                          <th className="py-3 pr-4">Size</th>
                          <th className="py-3 pr-4">Uploaded</th>
                          <th className="py-3 pr-5 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((m) => {
                          const e = extOf(m);
                          const meta = fileIcon[e] ?? fallbackIcon;
                          return (
                            <tr key={m.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/50">
                              <td className="py-3.5 pl-5">
                                <SelectCheckbox checked={selection.isSelected(m.id)} onChange={() => selection.toggle(m.id)} label={`Select ${m.title}`} />
                              </td>
                              <td className="py-3.5 pr-4">
                                <div className="flex items-center gap-2.5">
                                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${meta.tile}`}>{meta.icon}</span>
                                  {/* The name opens the file; the row's icons
                                      still download and delete it. */}
                                  <button
                                    onClick={() => openPreview(m)}
                                    disabled={previewing === m.id}
                                    title={`Open ${m.title}`}
                                    className="min-w-0 text-left"
                                  >
                                    <p className="flex items-center gap-1.5 truncate font-semibold text-ink-800 transition hover:text-brand-700 hover:underline">
                                      {m.title}
                                      {previewing === m.id && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}
                                    </p>
                                    <p className="truncate text-xs text-slate-400">{m.file_name}</p>
                                  </button>
                                </div>
                              </td>
                              <td className="py-3.5 pr-4">
                                <span className={`inline-flex rounded-md px-2 py-1 text-xs font-semibold ${typeStyles[e] ?? "bg-slate-100 text-slate-700"}`}>{e}</span>
                              </td>
                              <td className="py-3.5 pr-4 text-ink-700">{fmtSize(m.file_size)}</td>
                              <td className="py-3.5 pr-4 text-ink-700">{fmtDate(m.created_at)}</td>
                              <td className="py-3.5 pr-5">
                                <div className="flex items-center justify-end gap-1 text-slate-400">
                                  <button
                                    onClick={() => download(m)}
                                    title="Download"
                                    className="grid h-8 w-8 place-items-center rounded-lg hover:bg-slate-100 hover:text-brand-600"
                                  >
                                    <Download className="h-4 w-4" />
                                  </button>
                                  <button
                                    onClick={() => { setRenaming(m); setRenameTo(m.title); }}
                                    title="Rename"
                                    className="grid h-8 w-8 place-items-center rounded-lg hover:bg-slate-100 hover:text-brand-600"
                                  >
                                    <Pencil className="h-4 w-4" />
                                  </button>
                                  <button
                                    onClick={() => setClassOf(m)}
                                    title={m.section_id ? "Change the class that sees it" : "Not shared with a class yet: choose one"}
                                    className={`grid h-8 w-8 place-items-center rounded-lg hover:bg-slate-100 hover:text-brand-600 ${m.section_id ? "" : "text-amber-500"}`}
                                  >
                                    <Users className="h-4 w-4" />
                                  </button>
                                  <button
                                    onClick={() => setDelId(m.id)}
                                    title="Delete"
                                    className="grid h-8 w-8 place-items-center rounded-lg hover:bg-rose-50 hover:text-rose-600"
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}

                {list.length > 0 && rows.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-3 p-5 pt-4">
                    <p className="text-sm text-slate-500">
                      Showing {start + 1} to {Math.min(start + pageSize, sortedFiltered.length)} of {sortedFiltered.length} resources
                    </p>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => setPage((n) => Math.max(1, n - 1))}
                        disabled={safePage === 1}
                        className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-400 hover:bg-slate-50 disabled:opacity-40"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      {Array.from({ length: pageCount }, (_, i) => i + 1).map((n) => (
                        <button
                          key={n}
                          onClick={() => setPage(n)}
                          className={`grid h-8 w-8 place-items-center rounded-lg text-sm font-medium ${n === safePage ? "bg-gradient-to-r from-accent-400 to-accent-500 font-semibold text-white" : "border border-slate-200 text-ink-700 hover:bg-slate-50"}`}
                        >
                          {n}
                        </button>
                      ))}
                      <button
                        onClick={() => setPage((n) => Math.min(pageCount, n + 1))}
                        disabled={safePage === pageCount}
                        className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-400 hover:bg-slate-50 disabled:opacity-40"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                      <div className="ml-2">
                        <Dropdown
                          value={`${pageSize} / page`}
                          options={["5 / page", "10 / page", "20 / page"]}
                          onSelect={(v) => {
                            setPageSize(Number(v.split(" ")[0]));
                            resetToPage1();
                          }}
                          align="right"
                        />
                      </div>
                    </div>
                  </div>
                )}
              </Card>
            </div>

            {/* Right column */}
            <div className="space-y-6">
              {/* Recent Uploads */}
              <Card>
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="font-semibold text-ink-900">Recent Uploads</h2>
                </div>
                {recent.length === 0 ? (
                  <p className="py-6 text-center text-sm text-slate-400">Nothing uploaded yet.</p>
                ) : (
                  <div className="space-y-3">
                    {recent.map((m) => {
                      const meta = fileIcon[extOf(m)] ?? fallbackIcon;
                      return (
                        <button
                          key={m.id}
                          onClick={() => download(m)}
                          className="flex w-full items-center gap-3 rounded-lg text-left transition hover:bg-slate-50"
                        >
                          <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${meta.tile}`}>{meta.icon}</span>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold text-ink-800">{m.title}</p>
                            <p className="flex items-center gap-3 text-xs text-slate-400">
                              <span className="flex items-center gap-1">
                                <Clock className="h-3 w-3" /> {fmtDate(m.created_at)}
                              </span>
                              <span>{fmtSize(m.file_size)}</span>
                            </p>
                          </div>
                          <Download className="h-4 w-4 shrink-0 text-slate-300" />
                        </button>
                      );
                    })}
                  </div>
                )}
              </Card>

              {/* Resources by Type */}
              <Card>
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="font-semibold text-ink-900">Resources by Type</h2>
                </div>
                {typeBreakdown.length === 0 ? (
                  <p className="py-6 text-center text-sm text-slate-400">No files to summarise.</p>
                ) : (
                  <div className="flex items-center gap-5">
                    <div className="relative grid h-32 w-32 shrink-0 place-items-center">
                      <svg viewBox="0 0 36 36" className="h-32 w-32 -rotate-90">
                        {typeBreakdown.map((s) => {
                          const seg = (
                            <circle
                              key={s.label}
                              cx="18"
                              cy="18"
                              r="15.9"
                              fill="none"
                              stroke={s.color}
                              strokeWidth="4"
                              strokeDasharray={`${s.pct} ${100 - s.pct}`}
                              strokeDashoffset={-acc}
                            />
                          );
                          acc += s.pct;
                          return seg;
                        })}
                      </svg>
                      <div className="absolute text-center leading-none">
                        <p className="text-xl font-bold text-ink-900">{kpiData.total}</p>
                        <p className="text-[10px] text-slate-400">Total</p>
                      </div>
                    </div>
                    <div className="min-w-0 flex-1 space-y-1.5">
                      {typeBreakdown.map((s) => (
                        <div key={s.label} className="flex items-center gap-2 text-xs">
                          <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: s.color }} />
                          <span className="flex-1 truncate text-left text-ink-700">{s.label}</span>
                          <span className="font-semibold text-ink-800">{s.pct}%</span>
                          <span className="w-8 text-right text-slate-400">({s.count})</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </Card>

              {/* Storage */}
              <Card>
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="font-semibold text-ink-900">Storage</h2>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="text-ink-700">Total size of your resources</span>
                  <span className="font-bold text-ink-900">{fmtSize(kpiData.totalSize)}</span>
                </div>
                <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
                  <span>Total files: {kpiData.total}</span>
                  <span>PDFs: {kpiData.pdfs}</span>
                </div>
              </Card>
            </div>
          </div>
        </>
      )}

      {/* Upload modal */}
      {classOf && <MaterialClassModal material={classOf} onClose={() => setClassOf(null)} onSaved={(msg) => { qc.invalidateQueries({ queryKey: ["resources"] }); notify(msg); }} />}
      {modalOpen && (
        <Modal
          title="Upload Resource"
          onClose={resetUpload}
          footer={
            <>
              <button onClick={resetUpload} className={btnGhost}>
                Cancel
              </button>
              <button onClick={submitUpload} disabled={createMut.isPending} className={btnPrimary}>
                {createMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CloudUpload className="h-4 w-4" />} Upload
              </button>
            </>
          }
        >
          <Field label="Title">
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Chapter 1 — Life Processes Notes" className={inp} />
          </Field>
          {/* Which class sees it (Student BUG-003): with no class, no student saw it. */}
          <Field label="Class">
            <select value={shareSection} onChange={(e) => setShareSection(e.target.value)} className={inp}>
              <option value="">Only me (not shared with a class)</option>
              {myClasses.options.map((c) => <option key={c.sectionId} value={c.sectionId}>{c.label}</option>)}
            </select>
          </Field>
          <Field label="File">
            <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 px-4 py-4 text-sm font-medium text-slate-500 transition hover:border-brand-400 hover:bg-brand-50/50">
              <CloudUpload className="h-4 w-4" /> {picked ? "Choose a different file" : "Click to choose a file (max 10 MB)"}
              <input
                type="file"
                accept={ACCEPT_ATTR}
                className="hidden"
                onChange={(e) => {
                  onPickFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
            </label>
            {picked && (
              <div className="mt-2 flex items-center gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-2 text-sm">
                {(() => {
                  const meta = fileIcon[extOf(picked)] ?? fallbackIcon;
                  return <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${meta.tile}`}>{meta.icon}</span>;
                })()}
                <span className="min-w-0 flex-1 truncate text-slate-700">{picked.file_name}</span>
                <span className="shrink-0 text-xs text-slate-400">{fmtSize(picked.file_size)}</span>
                <button onClick={() => setPicked(null)} className="text-slate-400 hover:text-rose-600" title="Remove">
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}
          </Field>
        </Modal>
      )}

      {delId != null && (
        <ConfirmModal
          title="Delete resource"
          message="Remove this resource? This cannot be undone."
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
              <h3 className="text-base font-bold text-ink-900">Rename resource</h3>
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

      {/* ---- Viewer ---- */}
      {preview && (
        <div
          className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex flex-col bg-slate-900/60"
          onClick={closePreview}
          role="dialog"
          aria-modal="true"
          aria-label={preview.m.title}
        >
          <div
            className="flex h-full w-full flex-col overflow-hidden bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex shrink-0 items-center justify-between gap-4 border-b border-slate-100 px-5 py-3.5">
              <div className="min-w-0">
                <h3 className="truncate font-bold text-ink-900">{preview.m.title}</h3>
                <p className="truncate text-xs text-slate-400">
                  {preview.fileName} · {fmtSize(preview.m.file_size)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  onClick={() => download(preview.m)}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 transition hover:bg-slate-50"
                >
                  <Download className="h-3.5 w-3.5" /> Download
                </button>
                <button
                  onClick={closePreview}
                  aria-label="Close"
                  className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* min-h-0 so this pane can actually shrink and scroll inside the
                flex column rather than pushing the header off. */}
            <div className="min-h-0 flex-1 overflow-auto bg-slate-50">
              {preview.kind === "pdf" && preview.url && (
                <iframe src={preview.url} title={preview.m.title} className="h-full min-h-[70vh] w-full border-0" />
              )}
              {preview.kind === "image" && preview.url && (
                <div className="grid min-h-[50vh] place-items-center p-4">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={preview.url} alt={preview.m.title} className="max-h-full max-w-full rounded-lg object-contain" />
                </div>
              )}
              {preview.kind === "text" && (
                <pre className="whitespace-pre-wrap break-words p-5 font-mono text-xs leading-relaxed text-ink-800">
                  {preview.text}
                </pre>
              )}
              {preview.kind === "none" && (
                <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
                  <span className="grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-slate-500">
                    <FileText className="h-6 w-6" />
                  </span>
                  <p className="text-sm font-semibold text-slate-700">This file can&apos;t be shown here</p>
                  <p className="max-w-sm text-sm text-slate-500">
                    Only PDFs, images and text files preview in the browser. Download it to open in its own app.
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {bulkOpen && (
        <BulkDeleteDialog
          count={selection.count(sortedFiltered.length)}
          noun={selection.count(sortedFiltered.length) === 1 ? "resource" : "resources"}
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
