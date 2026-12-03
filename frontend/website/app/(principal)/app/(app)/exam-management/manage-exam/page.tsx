"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ExamRecord, type MarksStatus } from "@skolar/api";
import { CalendarDays, Check, ChevronDown, ChevronUp, Download, Loader2, Pencil, Plus, Send, Trash2, Undo2, X } from "lucide-react";
import Link from "@principal/link";
import { ExamSchedulePanel } from "@principal/components/ExamSchedulePanel";
import { Card, ErrorState, PageHeader } from "@principal/components/ui";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, SelectCheckbox, useBulkSelection,
} from "@skolar/ui";
import { ModalShell, Toast, downloadCsv, useToast } from "@principal/components/actions";
import { useAcademicCascade } from "@principal/lib/filters";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { examDeleteConsequence, fetchAll, useSectionIndex } from "@principal/lib/academic-lists";
import { staffName } from "@principal/lib/people-filters";
import { laterOf, sessionDateProblem } from "@principal/lib/exam-session";

const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** The three types this screen offers. */
const EXAM_TYPES: { value: string; label: string }[] = [
  { value: "test", label: "Test" },
  { value: "internal", label: "Internal" },
  { value: "term_final", label: "Term Final" },
];
/** Labels for every stored value, including the longer list the other exam
 *  screens write, so an exam created elsewhere still reads properly here. */
const TYPE_LABEL: Record<string, string> = {
  test: "Test", internal: "Internal", term_final: "Term Final",
  unit_test: "Unit Test", mid_term: "Mid Term", quarterly: "Quarterly",
  half_yearly: "Half Yearly", final: "Final", pre_board: "Pre-Board",
  practical: "Practical", other: "Other",
};
/** The types the class-year's `max_internal_exam` cap applies to. */
const INTERNAL = ["internal", "unit_test", "mid_term", "practical"];
const TERMS = ["Term 1", "Term 2", "Term 3", "Annual"];

type SortKey = "name" | "created_at" | "exam_type" | "exam_term" | "start_date" | "end_date" | "marks_include" | "is_enabled";

/** A sortable column header, in the style of the list it replaces. */
function Th({
  label, sortKey, sort, onSort, className,
}: {
  label: string; sortKey: SortKey;
  sort: { key: SortKey; dir: 1 | -1 };
  onSort: (k: SortKey) => void;
  className?: string;
}) {
  const active = sort.key === sortKey;
  return (
    <th className={`px-3 py-3 ${className ?? ""}`}>
      <button onClick={() => onSort(sortKey)} className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wide text-ink-700 transition hover:text-brand-700">
        {label}
        <span className="flex flex-col leading-[0.5]">
          <ChevronUp className={`h-3 w-3 ${active && sort.dir === 1 ? "text-brand-600" : "text-slate-300"}`} />
          <ChevronDown className={`h-3 w-3 ${active && sort.dir === -1 ? "text-brand-600" : "text-slate-300"}`} />
        </span>
      </button>
    </th>
  );
}

function fmt(d?: string | null) {
  if (!d) return "—";
  try {
    const x = new Date(d);
    return `${x.toLocaleDateString("en-GB", { day: "2-digit", month: "short" })}, ${x.getFullYear()}`;
  } catch { return d; }
}

type Draft = {
  name: string; exam_type: string; exam_term: string; hall_plan: string;
  start_date: string; end_date: string; description: string;
  marks_include: boolean; is_enabled: boolean;
};
const EMPTY: Draft = {
  name: "", exam_type: "", exam_term: "", hall_plan: "",
  start_date: "", end_date: "", description: "", marks_include: true, is_enabled: true,
};

function ExamModal({
  initial, cap, session, onClose, onSubmit, saving,
}: {
  initial: Draft; cap: number | null; onClose: () => void;
  /** The session the exam is filed under: its dates bound Start and End (Principal TEST 2 BUG-044). */
  session?: { name: string; start_date: string | null; end_date: string | null } | null;
  onSubmit: (d: Draft) => void; saving: boolean;
}) {
  const [d, setD] = useState<Draft>(initial);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));

  // Escape closes the dialog, like every other overlay in the portal. The draft
  // lives in this component's state, so unmounting it is what discards it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-[60] flex" role="dialog" aria-modal="true" aria-label={initial.name ? "Edit Exam" : "Add New Exam"}>
      <div className="absolute inset-0 bg-slate-900/40" onClick={onClose} />
      <div className="relative z-10 h-full w-full overflow-y-auto bg-white shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4">
          <h3 className="text-lg font-bold text-ink-900">
            {initial.name ? "Edit Exam" : "Add New Exam"}
            {cap ? <span className="ml-2 text-sm font-normal text-slate-400">[Max {cap} Internal Exam Allowed]</span> : null}
          </h3>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>

        <div className="grid gap-5 p-6 lg:grid-cols-4">
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Name <span className="text-rose-500">*</span></label>
            <input value={d.name} onChange={(e) => set({ name: e.target.value })} placeholder="Enter Name" className={inp} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Exam Type <span className="text-rose-500">*</span></label>
            <select value={d.exam_type} onChange={(e) => set({ exam_type: e.target.value })} className={`${inp} ${d.exam_type ? "" : "text-slate-400"}`}>
              <option value="">Select…</option>
              {EXAM_TYPES.map((t) => <option key={t.value} value={t.value} className="text-ink-800">{t.label}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Start Date <span className="text-rose-500">*</span></label>
            <input type="date" value={d.start_date} min={laterOf(new Date().toLocaleDateString("en-CA"), session?.start_date)} max={session?.end_date ?? undefined} onChange={(e) => set({ start_date: e.target.value })} className={`${inp} ${d.start_date ? "" : "text-slate-400"}`} />
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">End Date <span className="text-rose-500">*</span></label>
            <input type="date" value={d.end_date} min={d.start_date || session?.start_date || undefined} max={session?.end_date ?? undefined} onChange={(e) => set({ end_date: e.target.value })} className={`${inp} ${d.end_date ? "" : "text-slate-400"}`} />
          </div>

          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Exam Term <span className="text-rose-500">*</span></label>
            <select value={d.exam_term} onChange={(e) => set({ exam_term: e.target.value })} className={`${inp} ${d.exam_term ? "" : "text-slate-400"}`}>
              <option value="">Select…</option>
              {TERMS.map((t) => <option key={t} value={t} className="text-ink-800">{t}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Exam Hall Plan</label>
            <input value={d.hall_plan} onChange={(e) => set({ hall_plan: e.target.value })} placeholder="e.g. Main Block" className={inp} />
            <p className="mt-1 text-[11px] text-slate-400">Printed on the hall ticket. Rooms are set per paper on the datesheet.</p>
          </div>
          <div className="flex items-center gap-3 lg:pt-7">
            <button
              type="button"
              onClick={() => set({ marks_include: !d.marks_include })}
              className={`grid h-6 w-6 place-items-center rounded-md transition ${d.marks_include ? "bg-emerald-500 text-white" : "border-2 border-slate-300"}`}
              aria-pressed={d.marks_include}
            >
              {d.marks_include && <Check className="h-4 w-4" />}
            </button>
            <span className="text-sm font-medium text-slate-700">Marks Consider In Exam</span>
          </div>
          <div className="flex items-center gap-3 lg:pt-7">
            <button
              type="button"
              onClick={() => set({ is_enabled: !d.is_enabled })}
              className={`grid h-6 w-6 place-items-center rounded-md transition ${d.is_enabled ? "bg-emerald-500 text-white" : "border-2 border-slate-300"}`}
              aria-pressed={d.is_enabled}
            >
              {d.is_enabled && <Check className="h-4 w-4" />}
            </button>
            <span className="text-sm font-medium text-slate-700">Enabled</span>
          </div>

          <div className="lg:col-span-2">
            <label className="mb-1.5 block text-sm font-semibold text-slate-700">Description</label>
            <textarea value={d.description} onChange={(e) => set({ description: e.target.value })} placeholder="Enter Description" className={`${inp} min-h-[110px]`} />
          </div>
        </div>

        <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-6 py-4">
          {!d.marks_include && <p className="mr-auto text-xs text-slate-400">Marks will be recorded but won&apos;t count toward the final result.</p>}
          {!d.is_enabled && <p className="mr-auto text-xs text-slate-400">Disabled exams stay hidden from students and parents.</p>}
          <button onClick={onClose} className="h-11 rounded-xl border border-slate-200 px-6 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Close</button>
          <button onClick={() => onSubmit(d)} disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-8 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />} Submit
          </button>
        </div>
      </div>
    </div>
  );
}

const TYPE_OPTIONS = Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label }));
const TERM_OPTIONS = TERMS.map((t) => ({ value: t, label: t }));
const RESULT_LABEL: Record<string, string> = {
  upcoming: "Upcoming", draft: "Draft", not_published: "Not published", published: "Published",
};
const RESULT_OPTIONS = Object.entries(RESULT_LABEL).map(([value, label]) => ({ value, label }));
const MARKS_LABEL: Record<MarksStatus, string> = {
  scheduled: "Scheduled", in_progress: "In Progress", pending: "Pending", completed: "Completed",
};

export default function ManageExamPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  // Session -> Class -> Class (Year/Semester). Session, year/semester, type,
  // term, result status and search go to the server; Class is matched here,
  // because an exam set per section carries its section, not its class.
  const cascade = useAcademicCascade();
  const sectionIx = useSectionIndex();
  const sessionId = cascade.yearId;
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const classId = cascade.classId;
  const [cydId, setCydId] = useState("");
  const [examType, setExamType] = useState("");
  const [term, setTerm] = useState("");
  const [result, setResult] = useState("");
  const [query, setQuery] = useState("");

  // yearId: the session an exam being edited is filed under (a new one goes into the filter's).
  const [modal, setModal] = useState<null | { draft: Draft; id?: string; yearId?: string | null }>(null);
  const modalSession = (yearsQ.data?.items ?? []).find((y) => y.id === (modal?.id ? modal.yearId : sessionId)) ?? null;
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "name", dir: 1 });
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);

  const cydQ = useQuery({
    queryKey: ["class-year-details", classId, sessionId],
    queryFn: () => api.classDetails(classId, sessionId || undefined),
    enabled: !!classId,
  });
  const cyds = useMemo(() => cydQ.data ?? [], [cydQ.data]);
  // A year/semester belongs to one class and session: changing either drops it.
  useEffect(() => { setCydId(""); }, [classId, sessionId]);

  // Adding needs one class-year. With a single one configured (most schools)
  // it is that one; with several, the user picks it in the filter.
  const addCydId = cydId || (cyds.length === 1 ? cyds[0]!.id : "");
  const cyd = cyds.find((c) => c.id === addCydId);
  const cap = cyd?.max_internal_exam ?? null;
  const capQ = useQuery({
    queryKey: ["exams", "cyd", addCydId],
    queryFn: () => api.formalExams({ class_year_detail_id: addCydId, limit: 100 }),
    enabled: !!addCydId && !!cap,
  });
  const internalUsed = (capQ.data?.items ?? []).filter((e) => INTERNAL.includes(e.exam_type)).length;

  const examsQ = useQuery({
    queryKey: ["exams", "manage", sessionId, cydId, examType, term, result, query],
    queryFn: () => fetchAll<ExamRecord>("/api/erp/exams", {
      academic_year_id: sessionId || undefined,
      class_year_detail_id: cydId || undefined,
      exam_type: examType || undefined,
      exam_term: term || undefined,
      result_status: result || undefined,
      q: query || undefined,
    }),
  });
  const exams = useMemo(() => {
    const all = examsQ.data?.items ?? [];
    if (!classId) return all;
    return all.filter((e) => e.class_id === classId || (!!e.section_id && sectionIx.index.get(e.section_id)?.classId === classId));
  }, [examsQ.data, classId, sectionIx.index]);

  const invalidate = () => qc.invalidateQueries({ queryKey: ["exams"] });

  // Each row opens its datesheet and publishes it from here, instead of a trip
  // to two other screens and choosing the exam again (Principal BUG-82).
  const [scheduleOf, setScheduleOf] = useState<string | null>(null);
  const publishMut = useMutation({
    mutationFn: (e: ExamRecord) => (e.schedule_published_at ? api.unpublishExamSchedule(e.id) : api.publishExamSchedule(e.id)),
    onSuccess: (_r, e) => { invalidate(); notify(e.schedule_published_at ? "Schedule withdrawn, back in draft" : "Schedule published: students and parents can see it now"); },
    onError: (err) => notify(err instanceof Error ? err.message : "Couldn't change the schedule"),
  });

  const createMut = useMutation({
    mutationFn: (d: Draft) => api.createFormalExam({
      name: d.name.trim(),
      exam_type: d.exam_type,
      exam_term: d.exam_term,
      hall_plan: d.hall_plan || undefined,
      description: d.description,
      marks_include: d.marks_include,
      is_enabled: d.is_enabled,
      start_date: d.start_date || undefined,
      end_date: d.end_date || undefined,
      class_id: classId,
      class_year_detail_id: addCydId,
      academic_year_id: sessionId || undefined,
    }),
    onSuccess: () => { invalidate(); setModal(null); notify("Exam added ✓"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't add the exam"),
  });

  const updateMut = useMutation({
    mutationFn: ({ id, d }: { id: string; d: Draft }) => api.updateFormalExam(id, {
      name: d.name.trim(), exam_type: d.exam_type, exam_term: d.exam_term,
      hall_plan: d.hall_plan || null, description: d.description,
      marks_include: d.marks_include, is_enabled: d.is_enabled,
      start_date: d.start_date || null, end_date: d.end_date || null,
    }),
    onSuccess: () => { invalidate(); setModal(null); notify("Exam updated ✓"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't update"),
  });

  function submit(d: Draft) {
    if (!d.name.trim()) return notify("Please enter a name");
    if (!d.exam_type) return notify("Please select an exam type");
    if (!d.exam_term) return notify("Please select an exam term");
    if (!d.start_date) return notify("Please select a start date");
    if (!d.end_date) return notify("Please select an end date");
    if (d.end_date < d.start_date) return notify("The end date can't be before the start date");
    // A new exam starts today or later (the API refuses an earlier start, and an
    // exam sharing a day with another of the same class, naming it).
    if (!modal?.id && d.start_date < new Date().toLocaleDateString("en-CA")) return notify("An exam can't start in the past. Pick today or a later date");
    // A new exam goes into the session on the filter: not one that has ended
    // (Principal BUG-90), and not "All sessions", which would file it nowhere.
    if (!modal?.id) {
      const y = (yearsQ.data?.items ?? []).find((x) => x.id === sessionId);
      if (!y) return notify("Pick the session the exam belongs to under Session first");
      if (!y.is_current && y.end_date && y.end_date < new Date().toLocaleDateString("en-CA")) return notify(`${y.name} has ended. Switch Session to the current one to add an exam`);
    }
    // Inside the exam's session (Principal TEST 2 BUG-044); on an edit only a
    // date that moved, as the API checks.
    const outside = sessionDateProblem(modalSession, ([["Start date", d.start_date, modal?.draft.start_date], ["End date", d.end_date, modal?.draft.end_date]] as const)
      .filter(([, now, was]) => !modal?.id || now !== was)
      .map(([label, now]) => [label, now] as [string, string]));
    if (outside) return notify(outside);
    if (modal?.id) updateMut.mutate({ id: modal.id, d });
    else createMut.mutate(d);
  }

  function editDraft(e: ExamRecord): Draft {
    return {
      name: e.name, exam_type: e.exam_type, exam_term: e.exam_term ?? "",
      hall_plan: e.hall_plan ?? "", start_date: e.start_date ?? "", end_date: e.end_date ?? "",
      description: e.description ?? "", marks_include: e.marks_include ?? true,
      is_enabled: e.is_enabled ?? true,
    };
  }

  const filtered = useMemo(() => {
    const value = (e: ExamRecord, k: SortKey): string | number => {
      switch (k) {
        case "name": return e.name.toLowerCase();
        case "exam_type": return (TYPE_LABEL[e.exam_type] ?? e.exam_type).toLowerCase();
        case "exam_term": return (e.exam_term ?? "").toLowerCase();
        case "marks_include": return e.marks_include ? 1 : 0;
        case "is_enabled": return e.is_enabled ? 1 : 0;
        // Dates sort chronologically, not as the strings they are displayed as.
        default: {
          const raw = e[k] as string | null | undefined;
          return raw ? new Date(raw).getTime() : 0;
        }
      }
    };
    return [...exams].sort((a, b) => {
      const va = value(a, sort.key);
      const vb = value(b, sort.key);
      if (va === vb) return 0;
      return (va < vb ? -1 : 1) * sort.dir;
    });
  }, [exams, sort]);

  function toggleSort(k: SortKey) {
    setSort((s) => (s.key === k ? { key: k, dir: s.dir === 1 ? -1 : 1 } : { key: k, dir: 1 }));
    setPage(1);
  }
  const filterKey = [sessionId, classId, cydId, examType, term, result, query].join("|");
  useEffect(() => setPage(1), [filterKey]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  // Delete: one exam from its row, or the selection / every matching exam.
  const selection = useBulkSelection(pageRows.map((e) => e.id), filterKey);
  const [deleting, setDeleting] = useState<null | { ids: string[]; allMatching: boolean }>(null);
  const deleteRows = useMemo(() => {
    if (!deleting) return [];
    const ids = new Set(deleting.ids);
    return filtered.filter((e) => ids.has(e.id));
  }, [deleting, filtered]);
  const deleteMut = useMutation({
    mutationFn: (ids: string[]) => deleteEach(ids, api.deleteFormalExam),
    onSuccess: (r) => {
      invalidate(); setDeleting(null); selection.clear();
      notify(bulkMessage(r.done === 1 ? "exam" : "exams", r));
    },
    onError: (e) => { setDeleting(null); notify(e instanceof Error ? e.message : "Couldn't delete"); },
  });
  const askBulkDelete = () => setDeleting({
    ids: selection.allMatching ? filtered.map((e) => e.id) : selection.ids,
    allMatching: selection.allMatching,
  });

  const active = cascade.active + [cydId, examType, term, result, query].filter(Boolean).length;
  function clearFilters() {
    cascade.reset(); setCydId(""); setExamType(""); setTerm(""); setResult(""); setQuery("");
    // Say so, as the other filtered lists do (HR, Courses, Online exams,
    // Members): with every dropdown already reading "All ...", a reset that
    // says nothing is hard to tell from a click that missed.
    notify("Filters cleared");
  }
  // The exam list as a spreadsheet, every filtered row (not just this page).
  // It lived on the old /exams hub, and went when that hub became this page
  // (893dd29c) — the columns are the hub's, so a saved sheet reads the same.
  const [exporting, setExporting] = useState(false);
  async function exportCsv() {
    setExporting(true);
    try {
      const staff = await qc.fetchQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
      const coordinator = new Map((staff.items ?? []).map((st) => [st.id, staffName(st)] as const));
      const range = (e: ExamRecord) =>
        !e.start_date && !e.end_date ? "—"
          : !e.end_date || e.end_date === e.start_date ? fmt(e.start_date)
          : `${fmt(e.start_date)} – ${fmt(e.end_date)}`;
      downloadCsv(
        "exam-results",
        ["Exam Name", "Class", "Subject Scope", "Date Range", "Coordinator", "Marks Entry", "Result Status", "Pass %"],
        filtered.map((e) => [
          e.name, classLabel(e), e.subject_scope, range(e),
          (e.coordinator_id && coordinator.get(e.coordinator_id)) || "—",
          MARKS_LABEL[e.marks_status] ?? e.marks_status, RESULT_LABEL[e.result_status] ?? e.result_status,
          e.pass_pct != null ? `${e.pass_pct}%` : "—",
        ]),
      );
      notify("Report exported ✓");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't export the list");
    } finally {
      setExporting(false);
    }
  }
  const classLabel = (e: ExamRecord) => {
    if (e.section_id) return sectionIx.label(e.section_id) || "—";
    const c = e.class_id ? sectionIx.classById.get(e.class_id) : undefined;
    return c ? `${c.name} (all sections)` : "—";
  };

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Exams"
      />

      <Card className="space-y-4">
        <FilterBar active={active} onClear={clearFilters}>
          <FilterSelect label="Session" value={cascade.yearId} onChange={cascade.setYearId} options={cascade.yearOptions} allLabel="All sessions" loading={cascade.loading.years} />
          <FilterSelect label="Class" value={cascade.classId} onChange={cascade.setClassId} options={cascade.classOptions} allLabel="All classes" loading={cascade.loading.classes} />
          <FilterSelect
            label="Year / Semester" value={cydId} onChange={setCydId}
            options={cyds.map((c) => ({ value: c.id, label: c.name || `Year ${c.year_no}` }))}
            // "All years" over an empty list read as "every year is shown"; with
            // none configured it says so (the amber note below says what to do).
            allLabel={classId && !cydQ.isLoading && cyds.length === 0 ? "No years configured" : "All years"}
            dependsOn={{ label: "Class", value: classId }} loading={cydQ.isLoading}
          />
          <FilterSelect label="Exam type" value={examType} onChange={setExamType} options={TYPE_OPTIONS} allLabel="All types" />
          <FilterSelect label="Term" value={term} onChange={setTerm} options={TERM_OPTIONS} allLabel="All terms" />
          <FilterSelect label="Result status" value={result} onChange={setResult} options={RESULT_OPTIONS} />
          <FilterSearch value={query} onChange={setQuery} placeholder="Search by exam name" />
        </FilterBar>
        {classId && cyds.length === 0 && !cydQ.isLoading && (
          <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-800">
            This class has no year/semester configured, so no exam can be added to it yet. Add one under <Link href="/academics/class-details" className="font-semibold underline hover:text-amber-900">Academics → Classes & Sections</Link> first.
          </p>
        )}
      </Card>

      <Card className="p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <h2 className="text-base font-bold text-ink-900">
            Exam List
            {cap ? <span className="ml-2 text-sm font-normal text-slate-400">[Max {cap} Internal Exam Allowed]</span> : null}
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            {!addCydId && (
              <span className="text-xs text-slate-400">{classId ? "Pick a year / semester to add an exam" : "Pick a class to add an exam"}</span>
            )}
            <button
              onClick={() => void exportCsv()}
              disabled={exporting || filtered.length === 0}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4 text-brand-600" />} Export
            </button>
            <button
              onClick={() => setModal({ draft: EMPTY })}
              disabled={!addCydId}
              className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold uppercase tracking-wide text-white transition hover:brightness-95 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" /> Add New Exam
            </button>
          </div>
        </div>

        <div className="space-y-3 px-5 py-3">
          <BulkActionBar selection={selection} total={filtered.length} noun="exams">
            <BulkDeleteButton onClick={askBulkDelete} />
          </BulkActionBar>
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
        </div>

        <div className="overflow-x-auto px-5">
          <table className="w-full min-w-[1180px] text-sm">
            <thead>
              <tr className="border-y border-slate-200 text-left text-xs">
                <th className="w-10 px-3 py-3">
                  <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every exam on this page" />
                </th>
                <Th label="Name" sortKey="name" sort={sort} onSort={toggleSort} />
                <th className="px-3 py-3 font-bold uppercase tracking-wide text-ink-700">Class</th>
                <Th label="Create Date" sortKey="created_at" sort={sort} onSort={toggleSort} />
                <Th label="Exam Type" sortKey="exam_type" sort={sort} onSort={toggleSort} />
                <Th label="Exam Term" sortKey="exam_term" sort={sort} onSort={toggleSort} />
                <Th label="Start Date" sortKey="start_date" sort={sort} onSort={toggleSort} />
                <Th label="End Date" sortKey="end_date" sort={sort} onSort={toggleSort} />
                <th className="px-3 py-3 font-bold uppercase tracking-wide text-ink-700">Result</th>
                <Th label="Marks Include" sortKey="marks_include" sort={sort} onSort={toggleSort} />
                <Th label="Enabled" sortKey="is_enabled" sort={sort} onSort={toggleSort} />
                <th className="px-3 py-3 font-bold uppercase tracking-wide text-ink-700">Schedule</th>
                <th className="px-3 py-3 text-right font-bold uppercase tracking-wide text-ink-700">Action</th>
              </tr>
            </thead>
            <tbody>
              {examsQ.isError ? (
                <tr><td colSpan={13} className="px-3 py-6"><ErrorState message="Couldn't load the exam list. If the exam module was just deployed, the backend may still be running the previous build." /></td></tr>
              ) : examsQ.isLoading ? (
                <tr><td colSpan={13} className="px-3 py-10 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
              ) : pageRows.length === 0 ? (
                <tr><td colSpan={13} className="px-3 py-10 text-center text-slate-400">{active ? "No exams match these filters." : "No exams have been set up yet."}</td></tr>
              ) : pageRows.map((e) => (
                <tr key={e.id} className="border-b border-slate-100 last:border-0 hover:bg-slate-50/60">
                  <td className="px-3 py-3"><SelectCheckbox checked={selection.isSelected(e.id)} onChange={() => selection.toggle(e.id)} label={`Select ${e.name}`} /></td>
                  <td className="px-3 py-3 font-semibold text-ink-800">{e.name}</td>
                  <td className="px-3 py-3 text-ink-700">{classLabel(e)}</td>
                  <td className="px-3 py-3 text-ink-700">{fmt(e.created_at)}</td>
                  <td className="px-3 py-3 text-ink-700">{TYPE_LABEL[e.exam_type] ?? e.exam_type}</td>
                  <td className="px-3 py-3 text-ink-700">{e.exam_term || "—"}</td>
                  <td className="px-3 py-3 text-ink-700">{fmt(e.start_date)}</td>
                  <td className="px-3 py-3 text-ink-700">{fmt(e.end_date)}</td>
                  <td className="px-3 py-3 text-ink-700">{RESULT_LABEL[e.result_status] ?? e.result_status}</td>
                  <td className="px-3 py-3 text-ink-700">{e.marks_include ? "Yes" : "No"}</td>
                  <td className={`px-3 py-3 ${e.is_enabled ? "text-ink-700" : "font-medium text-slate-400"}`}>{e.is_enabled ? "Yes" : "No"}</td>
                  <td className="px-3 py-3"><span className={`whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ${e.schedule_published_at ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>{e.schedule_published_at ? "Published" : e.paper_count ? "Draft" : "No papers"}</span></td>
                  <td className="px-3 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      {/* Labelled, not icon-only: these two are what replaced the View Exam
                          Schedule and Publish Exam Schedule menu entries (Principal BUG-82),
                          so they have to read as those at a glance. */}
                      <button data-testid="row-view-schedule" onClick={() => setScheduleOf(e.id)} title="View exam schedule" aria-label={`View the schedule of ${e.name}`} className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-brand-200 bg-white px-2.5 text-xs font-semibold text-brand-700 transition hover:bg-brand-50"><CalendarDays className="h-3.5 w-3.5" /> View Schedule</button>
                      {e.schedule_published_at ? (
                        <button onClick={() => publishMut.mutate(e)} disabled={publishMut.isPending || e.result_status === "published"} title={e.result_status === "published" ? "Results are out, so the schedule stays public" : "Unpublish the schedule"} aria-label={`Unpublish the schedule of ${e.name}`} data-testid="row-unpublish" className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-50"><Undo2 className="h-3.5 w-3.5" /> Unpublish</button>
                      ) : (
                        <button onClick={() => publishMut.mutate(e)} disabled={publishMut.isPending || !e.paper_count} title={e.paper_count ? "Publish the schedule to students and parents" : "No papers on the datesheet yet: add them under Date Sheet"} aria-label={`Publish the schedule of ${e.name}`} data-testid="row-publish" className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent-500 px-2.5 text-xs font-semibold text-white transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-40"><Send className="h-3.5 w-3.5" /> Publish</button>
                      )}
                      <button onClick={() => setModal({ draft: editDraft(e), id: e.id, yearId: e.academic_year_id ?? null })} title="Edit" aria-label={`Edit ${e.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-brand-50 hover:text-brand-700"><Pencil className="h-3.5 w-3.5" /></button>
                      <button onClick={() => setDeleting({ ids: [e.id], allMatching: false })} title="Delete" aria-label={`Delete ${e.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-rose-500 transition hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 text-sm text-slate-500">
          <span>
            Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries
            {cap ? <span className="ml-2 text-slate-400">· {internalUsed}/{cap} internal used</span> : null}
          </span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage === 1} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Previous</button>
            {Array.from({ length: pageCount }, (_, i) => i + 1).slice(Math.max(0, safePage - 3), safePage + 2).map((n) => (
              <button key={n} onClick={() => setPage(n)} className={n === safePage ? "rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white" : "rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50"}>{n}</button>
            ))}
            <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage === pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Next</button>
          </div>
        </div>
      </Card>

      {modal && (
        <ExamModal
          initial={modal.draft}
          cap={cap}
          session={modalSession}
          saving={createMut.isPending || updateMut.isPending}
          onClose={() => setModal(null)}
          onSubmit={submit}
        />
      )}
      {deleting && (
        <BulkDeleteDialog
          count={deleting.ids.length}
          noun={deleting.ids.length === 1 ? "exam" : "exams"}
          consequence={examDeleteConsequence(deleteRows)}
          allMatching={deleting.allMatching}
          busy={deleteMut.isPending}
          onCancel={() => setDeleting(null)}
          onConfirm={() => deleteMut.mutate(deleting.ids)}
        />
      )}
      {scheduleOf && (
        <ModalShell title="Exam Schedule" subtitle={(examsQ.data?.items ?? []).find((x) => x.id === scheduleOf)?.name} onClose={() => setScheduleOf(null)}>
          <div className="p-5">
            <ExamSchedulePanel examId={scheduleOf} exam={(examsQ.data?.items ?? []).find((x) => x.id === scheduleOf)} />
          </div>
        </ModalShell>
      )}
      <Toast message={toast} />
    </div>
  );
}
