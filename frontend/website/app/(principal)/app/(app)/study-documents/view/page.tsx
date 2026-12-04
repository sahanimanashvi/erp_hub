"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, Eye, FileText, Loader2, Plus, Trash2, Youtube } from "lucide-react";
import { api, type CourseMaterial } from "@skolar/api";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, Pager, SelectCheckbox, useBulkSelection,
} from "@skolar/ui";
import { ModalShell, Toast, useToast } from "@principal/components/actions";
import { StudyDocumentForm } from "@principal/components/StudyDocumentForm";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useAcademicCascade } from "@principal/lib/filters";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { useClassSubjects, useSectionIndex } from "@principal/lib/academic-lists";
import { inlineType, webLink } from "@/lib/safe-file";

type DocKind = "Text" | "PDF" | "Image" | "Youtube" | "File";
const TYPE_BADGE: Record<DocKind, string> = {
  Text: "bg-slate-100 text-ink-700",
  PDF: "bg-rose-50 text-rose-700",
  Image: "bg-emerald-50 text-emerald-700",
  Youtube: "bg-red-50 text-red-700",
  File: "bg-sky-50 text-sky-700",
};
function kindOf(m: CourseMaterial): DocKind {
  if (m.file_type === "text/uri-list") return "Youtube";
  if (m.file_type === "application/pdf") return "PDF";
  if (m.file_type.startsWith("image/")) return "Image";
  if (m.file_type.startsWith("text/")) return "Text";
  return "File";
}
function b64ToBlob(b64: string, type: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: type || "application/octet-stream" });
}
function b64ToText(b64: string): string {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
function fmt(d: string | null | undefined) {
  if (!d) return "—";
  try { return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }); } catch { return d; }
}


const PER = 25;
const KIND_OPTIONS = (Object.keys(TYPE_BADGE) as DocKind[]).map((k) => ({ value: k, label: k === "Youtube" ? "YouTube link" : k }));

/** Every study document (course material, category "resource") published to a
 *  class section — the same rows the students of that section see. */
export default function ViewStudyDocumentPage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();
  // Session -> Class -> Section -> Subject. Section and subject go to the
  // server; session and class are matched through the document's section.
  const cascade = useAcademicCascade();
  const sectionIx = useSectionIndex();
  const subjects = useClassSubjects(cascade.yearId, cascade.classId);
  const [subject, setSubject] = useState("");
  const [kind, setKind] = useState("");
  const [query, setQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  useEffect(() => { setSubject(""); }, [cascade.classId]);

  const listQ = useQuery({
    queryKey: ["course-materials", "resource", cascade.sectionId, subject],
    queryFn: () => api.courseMaterials({ sectionId: cascade.sectionId || undefined, subjectId: subject || undefined, category: "resource" }),
  });

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (listQ.data ?? []).filter((m) => {
      const s = m.section_id ? sectionIx.index.get(m.section_id) : undefined;
      // A document with no section is school-wide: it belongs to no one class,
      // so it shows only while no class is picked.
      if (cascade.classId && s?.classId !== cascade.classId) return false;
      if (cascade.yearId && s?.yearId && s.yearId !== cascade.yearId) return false;
      if (kind && kindOf(m) !== kind) return false;
      return !q || [m.title, m.file_name, m.subject_id ? subjects.name.get(m.subject_id) ?? "" : ""].some((x) => x.toLowerCase().includes(q));
    });
  }, [listQ.data, sectionIx.index, cascade.classId, cascade.yearId, kind, query, subjects.name]);

  const filterKey = [cascade.yearId, cascade.classId, cascade.sectionId, subject, kind, query].join("|");
  useEffect(() => setOffset(0), [filterKey]);
  const pageRows = rows.slice(offset, offset + PER);
  const selection = useBulkSelection(pageRows.map((m) => m.id), filterKey);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const bulkCount = selection.count(rows.length);
  const bulkMut = useMutation({
    mutationFn: () => deleteEach(selection.allMatching ? rows.map((m) => m.id) : selection.ids, api.deleteCourseMaterial),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["course-materials"] });
      setBulkOpen(false); selection.clear();
      notify(bulkMessage(r.done === 1 ? "document" : "documents", r));
    },
    onError: (e) => { setBulkOpen(false); notify(e instanceof Error ? e.message : "Couldn't delete"); },
  });

  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteCourseMaterial(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["course-materials"] }); notify("Study document deleted"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't delete"),
  });

  async function open(m: CourseMaterial, download: boolean) {
    setBusyId(m.id);
    try {
      const f = await api.courseMaterialFile(m.id);
      if (f.file_type === "text/uri-list") {
        // Only an http(s) address: the text is the uploader's, and a
        // javascript: one would run on this page (lib/safe-file.ts).
        const link = webLink(b64ToText(f.file_data));
        if (link) window.open(link, "_blank", "noopener");
        else notify("That link is not a web address, so it was not opened.");
        return;
      }
      // A blob: opened here is this portal's origin, so only a PDF or a photo
      // is shown; anything else is saved, never rendered (lib/safe-file.ts).
      const type = inlineType(f.file_type);
      const url = URL.createObjectURL(b64ToBlob(f.file_data, type ?? "application/octet-stream"));
      if (download || !type) {
        const a = document.createElement("a"); a.href = url; a.download = f.file_name || m.file_name; document.body.appendChild(a); a.click(); a.remove();
      } else {
        window.open(url, "_blank", "noopener");
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't fetch the file");
    } finally {
      setBusyId(null);
    }
  }

  const active = cascade.active + [subject, kind, query].filter(Boolean).length;
  function clearFilters() { cascade.reset(); setSubject(""); setKind(""); setQuery(""); }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Study Material"}</PageTitle>
      {/* Create is a button here with the form in a pop-up, not a menu item of
          its own (sheet round 9, BUG-25). */}
      <div className="flex justify-end">
        <button type="button" data-feedback="off" onClick={() => setCreating(true)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">
          <Plus className="h-4 w-4" /> Create Study Document
        </button>
      </div>
      {creating && (
        <ModalShell title="Create Study Document" subtitle="Text, an image or PDF, or a YouTube link for one class" onClose={() => setCreating(false)}>
          <div className="p-6">
            <StudyDocumentForm notify={notify} onCreated={() => setCreating(false)} />
          </div>
        </ModalShell>
      )}

      <section className="space-y-4 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <FilterBar active={active} onClear={clearFilters}>
          <FilterSelect label="Session" value={cascade.yearId} onChange={cascade.setYearId} options={cascade.yearOptions} allLabel="All sessions" loading={cascade.loading.years} />
          <FilterSelect label="Class" value={cascade.classId} onChange={cascade.setClassId} options={cascade.classOptions} allLabel="All classes" loading={cascade.loading.classes} />
          <FilterSelect label="Section" value={cascade.sectionId} onChange={cascade.setSectionId} options={cascade.sectionOptions} allLabel="All sections" dependsOn={{ label: "Class", value: cascade.classId }} loading={cascade.loading.sections} />
          <FilterSelect label="Subject" value={subject} onChange={setSubject} options={subjects.options} allLabel="All subjects" dependsOn={{ label: "Class", value: cascade.classId }} loading={subjects.loading} />
          <FilterSelect label="Type" value={kind} onChange={setKind} options={KIND_OPTIONS} allLabel="All types" />
          <FilterSearch value={query} onChange={setQuery} placeholder="Search title or file" />
        </FilterBar>

        <BulkActionBar selection={selection} total={rows.length} noun="documents">
          <BulkDeleteButton onClick={() => setBulkOpen(true)} />
        </BulkActionBar>

        <h2 className="text-base font-bold text-ink-900">Study Documents <span className="font-normal text-slate-400">· {rows.length}</span></h2>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="w-10 px-4 py-3">
                  <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every document on this page" />
                </th>
                <th className="px-4 py-3">Title</th><th className="px-4 py-3">Class</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Subject</th><th className="px-4 py-3">File</th><th className="px-4 py-3">Created</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {listQ.isLoading ? (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
              ) : listQ.isError ? (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-rose-600">Couldn&apos;t load study documents. <button onClick={() => listQ.refetch()} className="font-semibold underline">Try again</button></td></tr>
              ) : pageRows.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">{active ? "No study documents match these filters." : "No study documents have been published yet."}</td></tr>
              ) : pageRows.map((m) => {
                const k = kindOf(m);
                return (
                  <tr key={m.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                    <td className="px-4 py-3"><SelectCheckbox checked={selection.isSelected(m.id)} onChange={() => selection.toggle(m.id)} label={`Select ${m.title}`} /></td>
                    <td className="px-4 py-3 font-medium text-ink-800">{m.title}</td>
                    <td className="px-4 py-3 text-ink-700">{m.section_id ? sectionIx.label(m.section_id) || "—" : "Whole school"}</td>
                    <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${TYPE_BADGE[k]}`}>{k}</span></td>
                    <td className="px-4 py-3 text-ink-700">{m.subject_id ? subjects.name.get(m.subject_id) ?? "—" : "—"}</td>
                    <td className="px-4 py-3 text-xs text-slate-500">{m.file_name}</td>
                    <td className="px-4 py-3 text-ink-700">{fmt(m.created_at)}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1.5">
                        <button onClick={() => open(m, false)} disabled={busyId === m.id} title={k === "Youtube" ? "Open video" : "View"} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 transition hover:bg-brand-50 hover:text-brand-700 disabled:opacity-60">
                          {busyId === m.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : k === "Youtube" ? <Youtube className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />} {k === "Youtube" ? "Open" : "View"}
                        </button>
                        {k !== "Youtube" && (
                          <button onClick={() => open(m, true)} disabled={busyId === m.id} title="Download" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-60"><Download className="h-3.5 w-3.5" /> Download</button>
                        )}
                        <button onClick={() => { if (confirm(`Delete “${m.title}”? Students will no longer see it.`)) delMut.mutate(m.id); }} title="Delete" aria-label="Delete" className="inline-grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-rose-500 transition hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Pager offset={offset} limit={PER} total={rows.length} onOffset={setOffset} />
        <p className="flex items-center gap-1.5 text-xs text-slate-400"><FileText className="h-3.5 w-3.5" /> These documents appear on the Study Material page of every student in the section.</p>
      </section>

      {bulkOpen && (
        <BulkDeleteDialog
          count={bulkCount}
          noun={bulkCount === 1 ? "document" : "documents"}
          consequence="Each document is deleted permanently: students of its class no longer see it, and the AI tutor stops using it. This cannot be undone."
          allMatching={selection.allMatching}
          busy={bulkMut.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => bulkMut.mutate()}
        />
      )}
      <Toast message={toast} />
    </div>
  );
}
