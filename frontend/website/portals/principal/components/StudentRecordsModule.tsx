"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Trash2, X, Loader2, Pencil, Paperclip, Upload } from "lucide-react";
import { api, type StudentRecord, type StudentRecordAttachment, type StudentRecordEntry } from "@skolar/api";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, Pager, SelectCheckbox, useBulkSelection,
  type FilterOption,
} from "@skolar/ui";
import { Card, PageHeader, Spinner, EmptyState, ErrorState, Badge, StatCard, StatsBar } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";
import { useAcademicCascade } from "@principal/lib/filters";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { DateFilter, inDateRange, useSectionIndex } from "@principal/lib/academic-lists";
import { errText } from "@principal/lib/ledger-ui";
import { todayIso } from "@principal/lib/finance-ledger";
import { openStoredFile } from "@principal/components/StudentDocumentVault";

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100";
const ACCEPT = "application/pdf,image/jpeg,image/png,image/webp,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

type RecordBody = {
  title: string; category?: string; points?: number; occurred_on: string; note?: string; attachments: StudentRecordAttachment[];
};
function fmtDate(d: string | null): string {
  if (!d) return "—";
  try { return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }); } catch { return d; }
}
/** A list's title as one of its entries: "Achievements" -> "Achievement",
 *  "Student Activities" -> "Student Activity" (plain -s alone gave "Activitie").
 *  Titles that are already singular — Behaviour, Discipline — are left alone. */
function singular(title: string): string {
  return /ies$/.test(title) ? title.replace(/ies$/, "y") : title.replace(/s$/, "");
}

/**
 * Per-student record module (discipline / behaviour / achievement / medical /
 * healthcare) over the existing /api/erp/student-records store — a dated entry
 * with a title, category, optional points and a note, attributed to a student.
 *
 * The endpoint filters by kind (and one student) only, and returns every entry
 * of the kind, so Session -> Class -> Section, Category and the date range are
 * matched here: an entry is placed under a class through its student's section.
 *
 * An entry is of something that has happened, so its date stops at today (the
 * API refuses a later one too). With `attachments`, an entry can carry papers —
 * a doctor's certificate, a vaccination card — each uploaded to the student's
 * Document Files as a medical document and listed on the entry.
 */
const PER = 25;

export function StudentRecordsModule({
  kind, title, categories, showPoints, titleLabel = "Title", pointsLabel = "Points", attachments = false,
}: {
  kind: string;
  title: string;
  categories?: string[];
  showPoints?: boolean;
  titleLabel?: string;
  pointsLabel?: string;
  attachments?: boolean;
}) {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [open, setOpen] = useState(false); // the Add form
  const [editing, setEditing] = useState<StudentRecordEntry | null>(null);
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [offset, setOffset] = useState(0);
  // The local day, not UTC's: just after midnight in India, UTC is still on
  // yesterday and would make today unpickable.
  const today = todayIso();
  const pickFrom = (v: string) => {
    const cap = to && to < today ? to : today;
    setFrom(v && v > cap ? cap : v);
  };
  const pickTo = (v: string) => {
    const capped = v && v > today ? today : v;
    setTo(capped && from && capped < from ? from : capped);
  };
  const [delId, setDelId] = useState<string | null>(null);
  const cascade = useAcademicCascade();
  const sectionIx = useSectionIndex();

  const listQ = useQuery({ queryKey: ["student-records", kind], queryFn: () => api.studentRecords(kind) });
  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const rows = useMemo(() => listQ.data ?? [], [listQ.data]);
  const students: StudentRecord[] = useMemo(() => studentsQ.data?.items ?? [], [studentsQ.data]);
  const sectionOf = useMemo(() => new Map(students.map((s) => [s.id, s.section_id ?? ""] as const)), [students]);

  // Every filter but Category, so Category can offer what is left under them.
  const scoped = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) => {
      const sec = sectionOf.get(r.student_id) ?? "";
      const info = sec ? sectionIx.index.get(sec) : undefined;
      // A student not yet placed in a class has no session either: they stay
      // in view until a class is picked, rather than vanishing under the default.
      if (cascade.yearId && info?.yearId && info.yearId !== cascade.yearId) return false;
      if (cascade.classId && info?.classId !== cascade.classId) return false;
      if (cascade.sectionId && sec !== cascade.sectionId) return false;
      if (!inDateRange(r.occurred_on, from, to)) return false;
      return !s || [r.student_name, r.title, r.category, r.note].some((v) => String(v ?? "").toLowerCase().includes(s));
    });
  }, [rows, sectionOf, sectionIx.index, cascade.yearId, cascade.classId, cascade.sectionId, from, to, q]);
  const categoryOptions: FilterOption[] = useMemo(() => {
    const present = new Set(scoped.map((r) => r.category).filter((c): c is string => !!c));
    const all = [...(categories ?? []), ...[...present].filter((c) => !(categories ?? []).includes(c)).sort()];
    if (category && !all.includes(category)) all.push(category);
    return all.map((c) => ({ value: c, label: c }));
  }, [scoped, categories, category]);
  const filtered = useMemo(() => (category ? scoped.filter((r) => r.category === category) : scoped), [scoped, category]);

  const filterKey = [cascade.yearId, cascade.classId, cascade.sectionId, category, from, to, q].join("|");
  useEffect(() => setOffset(0), [filterKey]);
  const pageRows = filtered.slice(offset, offset + PER);
  const selection = useBulkSelection(pageRows.map((r) => r.id), filterKey);
  const [bulkOpen, setBulkOpen] = useState(false);
  const bulkCount = selection.count(filtered.length);

  const create = useMutation({
    mutationFn: (body: RecordBody & { student_id: string }) => api.createStudentRecord({ ...body, kind }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["student-records", kind] }); setOpen(false); notify("Entry saved"); },
  });
  const update = useMutation({
    // A cleared optional field is sent as null, so the edit really clears it.
    mutationFn: ({ id, body }: { id: string; body: RecordBody }) =>
      api.updateStudentRecord(id, { ...body, category: body.category ?? null, points: body.points ?? null, note: body.note ?? null }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["student-records", kind] }); setEditing(null); notify("Entry updated"); },
  });
  const openFile = useMutation({
    mutationFn: (a: StudentRecordAttachment) => api.studentDocumentFile(a.document_id),
    onSuccess: openStoredFile,
    onError: (e) => notify(errText(e, "Could not open the file")),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.deleteStudentRecord(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["student-records", kind] }); setDelId(null); },
  });
  const bulkDel = useMutation({
    mutationFn: () => deleteEach(selection.allMatching ? filtered.map((r) => r.id) : selection.ids, api.deleteStudentRecord),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["student-records", kind] });
      setBulkOpen(false); selection.clear();
      notify(bulkMessage(r.done === 1 ? "entry" : "entries", r));
    },
    onError: (e) => { setBulkOpen(false); notify(e instanceof Error ? e.message : "Could not delete the entries"); },
  });

  if (listQ.isLoading) return <Spinner />;
  if (listQ.isError) return <ErrorState message={`Could not load ${title}.`} />;

  const totalPoints = rows.reduce((s, r) => s + (Number(r.points) || 0), 0);
  const active = cascade.active + [category, from, to, q].filter(Boolean).length;
  // A search alone has no filters to clear, so the empty list says what will help.
  const searchOnly = !!q.trim() && active === 1;
  function clearFilters() { cascade.reset(); setCategory(""); setFrom(""); setTo(""); setQ(""); }

  return (
    <>
      <PageHeader title={title} />
      {/* The cards count every entry, as RecordsModule's do; the list heading
          below counts what the filters leave (WEL-013, 028, 040, 052, 067). */}
      <StatsBar
        actions={
          <button onClick={() => setOpen(true)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">
            <Plus className="h-4 w-4" /> Add Entry
          </button>
        }
      >
        <StatCard label="Total Entries" value={rows.length} />
        <StatCard label="Students" value={new Set(rows.map((r) => r.student_id)).size} />
        {showPoints && <StatCard label={`Total ${pointsLabel}`} value={totalPoints} />}
      </StatsBar>

      <Card className="mt-6 space-y-4">
        <FilterBar active={active} onClear={clearFilters}>
          <FilterSelect label="Session" value={cascade.yearId} onChange={cascade.setYearId} options={cascade.yearOptions} allLabel="All sessions" loading={cascade.loading.years} />
          <FilterSelect label="Class" value={cascade.classId} onChange={cascade.setClassId} options={cascade.classOptions} allLabel="All classes" loading={cascade.loading.classes} />
          <FilterSelect label="Section" value={cascade.sectionId} onChange={cascade.setSectionId} options={cascade.sectionOptions} allLabel="All sections" dependsOn={{ label: "Class", value: cascade.classId }} loading={cascade.loading.sections} />
          <FilterSelect label="Category" value={category} onChange={setCategory} options={categoryOptions} allLabel="All categories" />
          {/* Entries never lie in the future (the form and the API refuse one),
              so neither does the range searched for them: both stop at today,
              From stops at To, and a date typed past either is pulled back. */}
          <DateFilter label="From" value={from} onChange={pickFrom} max={to || today} />
          <DateFilter label="To" value={to} onChange={pickTo} min={from} max={today} />
          <FilterSearch value={q} onChange={setQ} placeholder="Search student, title or note" />
        </FilterBar>
      </Card>

      <Card className="mt-6 p-0">
        <div className="space-y-3 border-b border-slate-100 px-5 py-3">
          <h2 className="font-semibold text-ink-900">{title} <span className="font-normal text-slate-400">· {filtered.length}</span></h2>
          <BulkActionBar selection={selection} total={filtered.length} noun="entries">
            <BulkDeleteButton onClick={() => setBulkOpen(true)} />
          </BulkActionBar>
        </div>
        {filtered.length === 0 ? (
          <EmptyState title={rows.length === 0 ? `No ${title.toLowerCase()} yet` : "No matches"} hint={rows.length === 0 ? "Click “Add Entry” to log the first one." : searchOnly ? "Try a different search." : "Try different filters."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="w-10 py-3 pl-5">
                    <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every entry on this page" />
                  </th>
                  <th className="px-3 py-3 font-semibold">Student</th>
                  <th className="px-3 py-3 font-semibold">Class</th>
                  <th className="px-3 py-3 font-semibold">{titleLabel}</th>
                  <th className="px-3 py-3 font-semibold">Category</th>
                  {showPoints && <th className="px-3 py-3 font-semibold">{pointsLabel}</th>}
                  <th className="px-3 py-3 font-semibold">Date</th>
                  <th className="px-5 py-3"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageRows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/50">
                    <td className="py-3 pl-5"><SelectCheckbox checked={selection.isSelected(r.id)} onChange={() => selection.toggle(r.id)} label={`Select ${r.title}`} /></td>
                    <td className="px-3 py-3 font-semibold text-ink-800">{r.student_name ?? "—"}</td>
                    <td className="px-3 py-3 text-slate-600">{sectionIx.label(sectionOf.get(r.student_id)) || "—"}</td>
                    <td className="px-3 py-3 text-slate-700">
                      {r.title}
                      {r.note ? <span className="block text-xs text-slate-400">{r.note}</span> : null}
                      {(r.attachments ?? []).length > 0 && (
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          {(r.attachments ?? []).map((a) => (
                            <button key={a.document_id} type="button" onClick={() => openFile.mutate(a)} disabled={openFile.isPending}
                              className="inline-flex max-w-[220px] items-center gap-1 rounded-md bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 hover:bg-brand-100 disabled:opacity-60">
                              <Paperclip className="h-3 w-3 shrink-0" /><span className="truncate">{a.file_name}</span>
                            </button>
                          ))}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3">{r.category ? <Badge tone="slate">{r.category}</Badge> : "—"}</td>
                    {showPoints && <td className="px-3 py-3 font-medium text-slate-700">{r.points ?? "—"}</td>}
                    <td className="px-3 py-3 text-slate-500">{fmtDate(r.occurred_on)}</td>
                    <td className="whitespace-nowrap px-5 py-3 text-right">
                      <button onClick={() => { update.reset(); setEditing(r); }} aria-label={`Edit ${r.title}`} title="Edit" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => setDelId(r.id)} aria-label={`Delete ${r.title}`} title="Delete" className="rounded-lg p-1.5 text-slate-300 transition hover:bg-rose-50 hover:text-rose-500"><Trash2 className="h-4 w-4" /></button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager offset={offset} limit={PER} total={filtered.length} onOffset={setOffset} />
      </Card>

      {open && (
        <RecordModal
          title={title} students={students} categories={categories} showPoints={showPoints} titleLabel={titleLabel} pointsLabel={pointsLabel}
          attachments={attachments} busy={create.isPending} error={create.isError ? errText(create.error, "Could not save. Please try again.") : ""}
          onClose={() => { setOpen(false); create.reset(); }} onSubmit={(studentId, b) => create.mutate({ ...b, student_id: studentId })}
        />
      )}
      {editing && (
        <RecordModal
          record={editing}
          title={title} students={students} categories={categories} showPoints={showPoints} titleLabel={titleLabel} pointsLabel={pointsLabel}
          attachments={attachments} busy={update.isPending} error={update.isError ? errText(update.error, "Could not save. Please try again.") : ""}
          onClose={() => { setEditing(null); update.reset(); }} onSubmit={(_s, b) => update.mutate({ id: editing.id, body: b })}
        />
      )}
      {delId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setDelId(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-ink-900">Delete entry?</h3>
            <p className="mt-1 text-sm text-slate-500">This removes the record permanently.</p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setDelId(null)} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button onClick={() => del.mutate(delId)} disabled={del.isPending} className="inline-flex h-10 items-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60">{del.isPending ? "Deleting…" : "Delete"}</button>
            </div>
          </div>
        </div>
      )}
      {bulkOpen && (
        <BulkDeleteDialog
          count={bulkCount}
          noun={bulkCount === 1 ? "entry" : "entries"}
          consequence={`Each entry is removed permanently from the student's ${title.toLowerCase()} record${showPoints ? `, and its ${pointsLabel.toLowerCase()} no longer count` : ""}. This cannot be undone.`}
          allMatching={selection.allMatching}
          busy={bulkDel.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => bulkDel.mutate()}
        />
      )}
      <Toast message={toast} />
    </>
  );
}

/** The Add and Edit form. Editing keeps the student: an entry logged against the
 *  wrong child is deleted and logged again. */
function RecordModal({ record, title, students, categories, showPoints, titleLabel, pointsLabel, attachments, busy, error, onClose, onSubmit }: {
  record?: StudentRecordEntry;
  title: string; students: StudentRecord[]; categories?: string[]; showPoints?: boolean; titleLabel: string; pointsLabel: string;
  attachments: boolean; busy: boolean; error: string;
  onClose: () => void; onSubmit: (studentId: string, b: RecordBody) => void;
}) {
  const today = todayIso();
  const [studentId, setStudentId] = useState(record?.student_id ?? "");
  const [t, setT] = useState(record?.title ?? "");
  const [category, setCategory] = useState(record?.category ?? "");
  const [points, setPoints] = useState(record?.points != null ? String(record.points) : "");
  const [date, setDate] = useState(record?.occurred_on?.slice(0, 10) ?? today);
  const [note, setNote] = useState(record?.note ?? "");
  const [files, setFiles] = useState<StudentRecordAttachment[]>(record?.attachments ?? []);
  const [problem, setProblem] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const editing = !!record;
  // A category no longer on the list still shows on an old entry being edited.
  const categoryChoices = categories && category && !categories.includes(category) ? [...categories, category] : categories;

  const upload = useMutation({
    mutationFn: async (picked: File) => {
      if (picked.size > 10 * 1024 * 1024) throw new Error("That file is larger than 10 MB");
      const data = await new Promise<string>((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(String(r.result));
        r.onerror = () => rej(new Error("Could not read the file"));
        r.readAsDataURL(picked);
      });
      return api.uploadStudentDocument(studentId, {
        doc_type: "medical",
        title: `${singular(title)}: ${t.trim() || picked.name}`.slice(0, 200),
        file_name: picked.name, content_type: picked.type, file_data: data,
      });
    },
    onSuccess: (d) => { setProblem(""); setFiles((fs) => [...fs, { document_id: d.id, file_name: d.file_name, content_type: d.content_type }]); },
    onError: (e) => setProblem(e instanceof Error && !("error" in e) ? e.message : errText(e, "Could not upload the file")),
  });

  function submit() {
    if (!studentId || !t.trim()) { setProblem(`Pick a student and enter the ${titleLabel.toLowerCase()}.`); return; }
    if (!date) { setProblem("Enter the date."); return; }
    if (date > today) { setProblem("The date cannot be in the future."); return; }
    setProblem("");
    onSubmit(studentId, {
      title: t.trim(), category: category || undefined, points: points ? Number(points) : undefined, occurred_on: date,
      note: note.trim() || undefined, attachments: files,
    });
  }

  const message = problem || error;
  const working = busy || upload.isPending;

  return (
    // role="dialog" is what the shell's ModalKeyboard looks for, so Escape closes it
    // and Tab stays inside. A centred panel, like RecordsModule's short forms, leaves
    // the dark backdrop around it to click (WEL-012); a full-screen one left none.
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" role="dialog" aria-modal="true" aria-label={`${editing ? "Edit" : "New"} ${singular(title)}`} onClick={working ? undefined : onClose}>
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">{editing ? "Edit" : "New"} {singular(title)}</h3>
          <button onClick={onClose} disabled={working} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"><X className="h-4 w-4" /></button>
        </div>
        <div className="grid gap-4 px-5 py-5 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Student <span className="text-rose-500">*</span></label>
            {editing ? (
              <p className="rounded-xl border border-slate-100 bg-slate-50 px-3 py-2.5 text-sm font-medium text-ink-800">{record?.student_name ?? "—"}</p>
            ) : (
              <select value={studentId} onChange={(e) => { setStudentId(e.target.value); setFiles([]); }} disabled={files.length > 0} className={inputCls}>
                <option value="">Select a student…</option>
                {students.map((s) => <option key={s.id} value={s.id}>{s.first_name} {s.last_name ?? ""} {s.admission_no ? `· ${s.admission_no}` : ""}</option>)}
              </select>
            )}
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-slate-500">{titleLabel} <span className="text-rose-500">*</span></label>
            <input value={t} onChange={(e) => setT(e.target.value)} maxLength={200} className={inputCls} />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Category</label>
            {categoryChoices ? (
              <select value={category} onChange={(e) => setCategory(e.target.value)} className={inputCls}><option value="">Select…</option>{categoryChoices.map((c) => <option key={c} value={c}>{c}</option>)}</select>
            ) : <input value={category} onChange={(e) => setCategory(e.target.value)} maxLength={64} className={inputCls} />}
          </div>
          {showPoints && (
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">{pointsLabel}</label>
              <input type="number" value={points} onChange={(e) => setPoints(e.target.value)} className={inputCls} />
            </div>
          )}
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Date <span className="text-rose-500">*</span></label>
            <input type="date" value={date} max={today} onChange={(e) => setDate(e.target.value)} className={inputCls} />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Note</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className={inputCls} />
          </div>
          {attachments && (
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Documents</label>
              {files.length > 0 && (
                <ul className="mb-2 space-y-1.5">
                  {files.map((f) => (
                    <li key={f.document_id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50 px-3 py-1.5 text-sm text-ink-800">
                      <span className="flex min-w-0 items-center gap-1.5"><Paperclip className="h-3.5 w-3.5 shrink-0 text-slate-400" /><span className="truncate">{f.file_name}</span></span>
                      <button type="button" onClick={() => setFiles((fs) => fs.filter((x) => x.document_id !== f.document_id))} aria-label={`Remove ${f.file_name}`} className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-500"><X className="h-3.5 w-3.5" /></button>
                    </li>
                  ))}
                </ul>
              )}
              <input ref={fileRef} type="file" accept={ACCEPT} className="hidden"
                onChange={(e) => { const p = e.target.files?.[0]; e.target.value = ""; if (p) upload.mutate(p); }} />
              <button type="button" onClick={() => fileRef.current?.click()} disabled={!studentId || working || files.length >= 10}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50">
                {upload.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} {upload.isPending ? "Uploading…" : "Upload document"}
              </button>
              <p className="mt-1 text-xs text-slate-400">
                {studentId ? "PDF, photo or Word file, up to 10 MB. It is also kept in the student's Document Files." : "Pick the student first."}
              </p>
            </div>
          )}
          {message && <p className="sm:col-span-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600" role="alert">{message}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button onClick={onClose} disabled={working} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button onClick={submit} disabled={working} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-60">{busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : editing ? "Save changes" : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
