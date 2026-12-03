"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  type AdmissionApplication,
  type AdmissionDocStatus,
  type AdmissionSource,
  type AdmissionStage,
} from "@skolar/api";
import {
  AlertTriangle,
  CalendarPlus,
  FileText,
  FilePlus2,
  Loader2,
  MoreVertical,
  Plus,
  Trash2,
  Upload,
  UploadCloud,
  Users,
} from "lucide-react";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, Pager,
  SelectCheckbox, useBulkSelection,
} from "@skolar/ui";
import { Avatar, Card, StatCard, StatsBar } from "@principal/components/ui";
import { ConfirmModal, FormModal, Toast, downloadCsv, useToast } from "@principal/components/actions";
import { raiseAdmissionFee } from "@principal/lib/admission-fee";
import { SOURCE_LABEL } from "@principal/lib/admissions";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { distinctOptions, useClampedOffset } from "@principal/lib/ops-filters";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { compareClasses } from "@principal/lib/class-order";

const PER = 25;

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const STAGE_LABEL: Record<AdmissionStage, string> = {
  enquiry: "Enquiry",
  application: "Application",
  interview: "Interview",
  offer: "Offer Sent",
  enrolled: "Enrolled",
};
// Funnel order — the ⋮ menu advances an applicant to the next stage.
const STAGE_ORDER: AdmissionStage[] = ["enquiry", "application", "interview", "offer", "enrolled"];
const stageStyles: Record<AdmissionStage, string> = {
  enquiry: "bg-brand-100 text-brand-700",
  application: "bg-blue-100 text-blue-700",
  interview: "bg-amber-100 text-amber-700",
  offer: "bg-brand-100 text-brand-700",
  enrolled: "bg-emerald-100 text-emerald-700",
};
const SOURCE_TO_ENUM: Record<string, AdmissionSource> = {
  Website: "website",
  "Walk-in": "walk_in",
  Referral: "referral",
  Campaign: "campaign",
  Other: "other",
};
const SOURCE_COLOR: Record<AdmissionSource, string> = {
  website: "#1A6CF8",
  walk_in: "#3b82f6",
  referral: "#f59e0b",
  campaign: "#10b981",
  other: "#94a3b8",
};
const feeStyles: Record<string, string> = {
  not_started: "bg-slate-100 text-slate-500",
  registration_paid: "bg-blue-100 text-blue-700",
  admission_invoiced: "bg-amber-100 text-amber-700",
  admission_paid: "bg-emerald-100 text-emerald-700",
};
const FEE_LABEL: Record<string, string> = {
  not_started: "Not Started",
  registration_paid: "Registration Paid",
  // Raised and not yet paid — the state between the two that had no name, so
  // admitting left the row reading "Not Started" over a live invoice.
  admission_invoiced: "Admission Fee Raised",
  admission_paid: "Admission Paid",
};
const funnelDot = ["bg-brand-500", "bg-blue-500", "bg-amber-500", "bg-pink-500", "bg-emerald-500"];


function docLabel(r: AdmissionApplication) {
  if (r.doc_status === "complete") return "Complete";
  if (r.doc_status === "missing") return `Missing ${r.missing_docs || 1}`;
  return "Pending Review";
}
function docStyle(r: AdmissionApplication) {
  if (r.doc_status === "complete") return "bg-emerald-100 text-emerald-700";
  if (r.doc_status === "missing") return "bg-red-100 text-red-600";
  return "bg-amber-100 text-amber-700";
}
function fmtWhen(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
}

// Pick an applicant, then apply one update. These were the Quick Actions card;
// they are buttons at the top now. Each is its own action: the row menu only
// moves an applicant one stage on, and nothing else records a visit or
// document status.
const applicantActions = [
  { label: "Schedule Visit", icon: CalendarPlus },
  { label: "Upload Documents", icon: UploadCloud },
  { label: "Assign Interview", icon: Users },
  { label: "Generate Offer", icon: FilePlus2 },
];

export default function AdmissionsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [modal, setModal] = useState<null | "application" | "import">(null);
  // The school's own sessions. This defaulted to a hard-coded "2025-26" with a
  // second option of "2024-25", so from April 2026 the page opened on last year
  // and could not show the current one at all.
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const yearNames = useMemo(
    () => (yearsQ.data?.items ?? []).map((y) => y.name).filter(Boolean).sort().reverse(),
    [yearsQ.data],
  );
  const currentYear = (yearsQ.data?.items ?? []).find((y) => y.is_current)?.name ?? yearNames[0] ?? "";
  // null follows the current session; "" is every session.
  const [pickedYear, setPickedYear] = useState<string | null>(null);
  const year = pickedYear ?? currentYear;
  // The session a new enquiry, import or admission is filed under.
  const workYear = year || currentYear;
  const [query, setQuery] = useState("");
  const [classFilter, setClassFilter] = useState("");
  const [stageFilter, setStageFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState("");
  const [docFilter, setDocFilter] = useState("");
  const [feeFilter, setFeeFilter] = useState("");
  // Class Applied depends on Session: its choices are that session's, so a
  // class picked under one session is cleared when the session changes.
  const setYear = (v: string) => { setPickedYear(v); setClassFilter(""); };

  const listQ = useQuery({
    queryKey: ["admissions", year],
    queryFn: () => api.admissions({ academic_year: year }),
    // Wait for the sessions, so the first load is the current one, not every session.
    enabled: !yearsQ.isLoading,
  });
  const summaryQ = useQuery({
    queryKey: ["admissions-summary", year],
    queryFn: () => api.admissionsSummary(year),
  });
  const rows = useMemo(() => listQ.data?.items ?? [], [listQ.data]);
  const summary = summaryQ.data;

  /**
   * The "Class Applied" options: the classes the school has, in its own order.
   *
   * A fixed Nursery-to-Class-12 ladder used to be prepended to these, so the
   * filter offered classes the school does not run and a principal could pick
   * "Class 11" at a primary school and get an empty list with no explanation.
   * Classes already named on admission rows are still added, because an older
   * application may name a class that has since been renamed or removed — and
   * those rows must stay findable.
   */
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const classes = useMemo(() => {
    const real = [...(classesQ.data?.items ?? [])]
      .sort(compareClasses)
      .map((c) => c.name);
    const orphans = [...new Set(
      (rows.map((r) => r.class_applied).filter(Boolean) as string[]).filter((n) => !real.includes(n)),
    )].sort();
    return [...real, ...orphans];
  }, [classesQ.data, rows]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (stageFilter && r.stage !== stageFilter) return false;
      if (sourceFilter && r.source !== sourceFilter) return false;
      if (classFilter && r.class_applied !== classFilter) return false;
      if (docFilter && r.doc_status !== docFilter) return false;
      if (feeFilter && r.fee_status !== feeFilter) return false;
      if (q && ![r.applicant_name, r.parent_name, r.phone, r.email, r.application_no].some((v) => (v ?? "").toLowerCase().includes(q))) return false;
      return true;
    });
  }, [rows, query, stageFilter, sourceFilter, classFilter, docFilter, feeFilter]);

  // Class Applied offers only the classes applied for in the chosen session
  // (the loaded rows are that session's), in the school's class order.
  // Each class name's place in teaching order (Nursery, LKG, UKG, Class 1 … 12).
  // `level` is 0 unless somebody typed it, which left the pre-primary years
  // after Class 12 (Teacher BUG-005).
  const classLevel = useMemo(() => {
    const m = new Map<string, number>();
    [...(classesQ.data?.items ?? [])].sort(compareClasses).forEach((c, i) => { if (!m.has(c.name)) m.set(c.name, i); });
    return m;
  }, [classesQ.data]);
  const classOptions = useMemo(
    () => distinctOptions(rows, (r) => r.class_applied, {
      keep: classFilter,
      order: (a, b) => (classLevel.get(a) ?? 999) - (classLevel.get(b) ?? 999) || a.localeCompare(b, undefined, { numeric: true }),
    }),
    [rows, classFilter, classLevel],
  );
  const activeFilters = (query ? 1 : 0) + (pickedYear !== null && pickedYear !== currentYear ? 1 : 0)
    + [classFilter, stageFilter, sourceFilter, docFilter, feeFilter].filter(Boolean).length;
  const clearFilters = () => {
    setQuery(""); setPickedYear(null); setClassFilter(""); setStageFilter(""); setSourceFilter(""); setDocFilter(""); setFeeFilter("");
  };

  // Paging and selection: a filter change goes back to page one and clears
  // the selection, so a selection made under one filter is never acted on under another.
  const filterKey = [query, year, classFilter, stageFilter, sourceFilter, docFilter, feeFilter].join("|");
  const [offset, setOffset] = useClampedOffset(filtered.length, PER, filterKey);
  const pageRows = filtered.slice(offset, offset + PER);
  const selection = useBulkSelection(pageRows.map((r) => r.id), filterKey);
  const [bulkOpen, setBulkOpen] = useState(false);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["admissions"] });
    qc.invalidateQueries({ queryKey: ["admissions-summary"] });
  };

  const createMut = useMutation({
    mutationFn: (body: Record<string, unknown>) => api.createAdmission(body as { applicant_name: string }),
    onSuccess: () => { invalidate(); setModal(null); notify("Saved ✓"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn’t save"),
  });

  // Row ⋮ actions: view the applicant and advance them through the funnel.
  const [viewing, setViewing] = useState<AdmissionApplication | null>(null);
  const [menu, setMenu] = useState<{ id: string; stage: AdmissionStage; x: number; y: number } | null>(null);
  const admissionById = (id: string) => rows.find((r) => r.id === id) ?? null;
  // Every stage but the last is a label on the application. "Enrolled" is not:
  // it means a student exists. Moving there with a PATCH left the row reading
  // Enrolled and On the roll with no student behind it — and since Convert and
  // Admit disappear at that stage, the applicant could never be admitted
  // afterwards. The last step is the admission itself, so the menu routes it to
  // enrollMut below; the server refuses the shortcut either way.
  const stageMut = useMutation({
    mutationFn: ({ id, stage }: { id: string; stage: AdmissionStage }) => api.updateAdmission(id, { stage }),
    onSuccess: (_r, v) => { invalidate(); setMenu(null); notify(`Moved to ${STAGE_LABEL[v.stage]} ✓`); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn’t update stage"),
  });

  // Schedule Visit / Upload Documents / Assign Interview / Generate Offer (top
  // buttons): each opens a picker and applies a real update to the chosen applicant.
  const [quickAction, setQuickAction] = useState<string | null>(null);
  const qaMut = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api.updateAdmission(id, body),
    onSuccess: () => { invalidate(); setQuickAction(null); notify("Saved ✓"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn’t save"),
  });

  // Admit → create the real Student and link it back. This is what connects the
  // admissions pipeline to the rest of the school: the new student immediately
  // shows up in Students, and therefore in attendance, fees and parent tools.
  // Admitting asks for the three things an enquiry never carries — date of
  // birth, gender, roll number — because afterwards nothing asked at all and
  // the record kept its blanks. All three are optional.
  const [enrolRow, setEnrolRow] = useState<AdmissionApplication | null>(null);
  // The class applied for, in the session the application is for (classes are
  // per session), and its sections — the student joins the one picked.
  const admitYearId = (yearsQ.data?.items ?? []).find((y) => y.name === (enrolRow?.academic_year || workYear))?.id ?? null;
  const admitClass = enrolRow
    ? (classesQ.data?.items ?? []).find((c) => c.name === enrolRow.class_applied && (!admitYearId || !c.academic_year_id || c.academic_year_id === admitYearId)) ?? null
    : null;
  const admitSectionsQ = useQuery({
    queryKey: ["sections", admitClass?.id],
    queryFn: () => api.sections(admitClass!.id),
    enabled: !!admitClass,
  });
  const admitSections = [...(admitSectionsQ.data?.items ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  const enrollMut = useMutation({
    mutationFn: async ({ id, details, className }: { id: string; details: Record<string, string>; className?: string | null }) => {
      const r = await api.enrollAdmission(id, details);
      // The school's admission fee, for a student admitted from the pipeline as
      // much as one admitted through the form. Not on a repeat press: the
      // endpoint is idempotent and a second invoice would not be.
      let billed = false;
      if (!r.already_enrolled && r.student_id) {
        const settings = await api.getSetting("admission_settings").catch(() => null);
        billed = await raiseAdmissionFee({
          settings: settings?.value,
          className,
          studentId: r.student_id,
          studentName: r.student_name ?? "",
          enquiryId: id,
        });
        // The pipeline's Fee status read "Not Started" over a live invoice,
        // because the only states it had were "not started" and the two paid
        // ones. Raised-and-unpaid is a state of its own now.
        if (billed) {
          await api.updateAdmission(id, { fee_status: "admission_invoiced" }).catch(() => {});
        }
      }
      return { ...r, billed };
    },
    onSuccess: (r) => {
      invalidate();
      qc.invalidateQueries({ queryKey: ["students"] }); // so the roster refetches
      qc.invalidateQueries({ queryKey: ["invoices"] });
      setMenu(null);
      setEnrolRow(null);
      notify(r.already_enrolled
        ? "Already admitted as a student"
        : `Admitted — ${r.student_name ?? "student"} is now on the roster${r.billed ? " · admission fee invoiced" : ""} ✓`);
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn’t admit"),
  });

  // Export gets a confirmation popup before the CSV downloads.
  const [exportConfirm, setExportConfirm] = useState(false);
  // Row ⋮ "Delete" → remove the application record (an enrolled student is kept).
  const [delRow, setDelRow] = useState<AdmissionApplication | null>(null);
  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteAdmission(id),
    onSuccess: () => { invalidate(); setDelRow(null); notify("Application deleted ✓"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn’t delete"),
  });

  // Bulk delete runs the single delete per application, so each keeps its own rule.
  const bulkDelMut = useMutation({
    mutationFn: () => deleteEach(selection.allMatching ? filtered.map((r) => r.id) : selection.ids, api.deleteAdmission),
    onSuccess: (r) => {
      invalidate(); setBulkOpen(false); selection.clear();
      notify(bulkMessage(r.done === 1 ? "application" : "applications", r));
    },
    onError: (e) => { setBulkOpen(false); notify(e instanceof Error ? e.message : "Couldn’t delete"); },
  });

  const importMut = useMutation({
    mutationFn: async (payloads: Record<string, unknown>[]) => {
      let n = 0;
      for (const body of payloads) { await api.createAdmission(body as { applicant_name: string }); n++; }
      return n;
    },
    onSuccess: (n) => { invalidate(); setModal(null); notify(`${n} application${n === 1 ? "" : "s"} imported ✓`); },
    onError: (e) => notify(e instanceof Error ? e.message : "Import failed"),
  });

  const stats = [
    { label: "Total Enquiries", value: summary?.total_enquiries ?? 0, delta: year ? `Session ${year}` : "All sessions" },
    { label: "Applications Received", value: summary?.applications_received ?? 0, delta: "Reached application" },
    { label: "Offers Sent", value: summary?.offers_sent ?? 0, delta: "Reached offer" },
    { label: "Enrolled Students", value: summary?.enrolled_students ?? 0, delta: "On roll in the school" },
  ];

  const sourceTotal = (summary?.sources ?? []).reduce((a, s) => a + s.value, 0);

  function exportCsv() {
    downloadCsv(
      "admissions",
      ["Applicant", "Application ID", "Class Applied", "Parent", "Phone", "Email", "Source", "Stage", "Documents", "Fee Status", "Last Update"],
      filtered.map((r) => [
        r.applicant_name, r.application_no, r.class_applied ?? "", r.parent_name ?? "", r.phone ?? "", r.email ?? "",
        SOURCE_LABEL[r.source] ?? r.source, STAGE_LABEL[r.stage], docLabel(r), FEE_LABEL[r.fee_status] ?? r.fee_status, fmtWhen(r.updated_at),
      ]),
    );
    notify("Admissions exported ✓");
  }

  function submitOne(v: Record<string, string>, stage: "enquiry" | "application") {
    createMut.mutate({
      applicant_name: v.name ?? "",
      academic_year: workYear,
      class_applied: v.classApplied || null,
      parent_name: v.parent || null,
      phone: v.phone || null,
      email: v.email || null,
      source: SOURCE_TO_ENUM[v.source ?? ""] ?? "website",
      stage,
    });
  }

  return (
    <>
      {/* Header + actions */}
      <PageTitle>{"Applications"}</PageTitle>
      {/* KPI cards, with the page's actions beside them */}
      <StatsBar
        actions={
          <>
            {/* The one New Enquiry form; this page had a short form of its own (sheet round 9, BUG-59). */}
            <Link href="/admissions/enquiry/new?back=/admissions" className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">
              <Plus className="h-4 w-4" /> Add Enquiry
            </Link>
            <button data-feedback="off" onClick={() => setModal("application")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50">
              <FileText className="h-4 w-4" /> New Application
            </button>
            <button data-feedback="off" onClick={() => setModal("import")} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50">
              <Upload className="h-4 w-4" /> Bulk Import
            </button>
            <button data-feedback="off" onClick={() => setExportConfirm(true)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50">
              <Upload className="h-4 w-4" /> Export
            </button>
            {applicantActions.map((a) => (
              <button key={a.label} data-feedback="off" onClick={() => setQuickAction(a.label)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50">
                <a.icon className="h-4 w-4" /> {a.label}
              </button>
            ))}
          </>
        }
      >
        {stats.map((s) => (
          <StatCard key={s.label} label={s.label} value={summaryQ.isLoading ? "…" : s.value} hint={s.delta} />
        ))}
      </StatsBar>

      {/* Main + sidebar */}
      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
        {/* Left */}
        <div className="min-w-0 space-y-6">
          {/* Filter bar */}
          <Card className="space-y-3">
            <FilterBar active={activeFilters} onClear={clearFilters}>
              <FilterSearch value={query} onChange={setQuery} placeholder="Search name, parent, phone, application ID" />
              <FilterSelect
                label="Session"
                value={year}
                onChange={setYear}
                allLabel="All sessions"
                loading={yearsQ.isLoading}
                options={yearNames.map((n) => ({ value: n, label: n === currentYear ? `${n} (current)` : n }))}
              />
              <FilterSelect
                label="Class applied"
                value={classFilter}
                onChange={setClassFilter}
                allLabel="All classes"
                loading={listQ.isLoading}
                options={classOptions}
              />
              <FilterSelect
                label="Stage"
                value={stageFilter}
                onChange={setStageFilter}
                allLabel="All stages"
                options={(Object.keys(STAGE_LABEL) as AdmissionStage[]).map((s) => ({ value: s, label: STAGE_LABEL[s] }))}
              />
              <FilterSelect
                label="Source"
                value={sourceFilter}
                onChange={setSourceFilter}
                allLabel="All sources"
                options={(Object.keys(SOURCE_LABEL) as AdmissionSource[]).map((s) => ({ value: s, label: SOURCE_LABEL[s] ?? s }))}
              />
              <FilterSelect
                label="Documents"
                value={docFilter}
                onChange={setDocFilter}
                options={[{ value: "complete", label: "Complete" }, { value: "pending", label: "Pending Review" }, { value: "missing", label: "Missing" }]}
              />
              <FilterSelect
                label="Fee status"
                value={feeFilter}
                onChange={setFeeFilter}
                options={Object.keys(FEE_LABEL).map((k) => ({ value: k, label: FEE_LABEL[k]! }))}
              />
            </FilterBar>
            <BulkActionBar selection={selection} total={filtered.length} noun="applications">
              <BulkDeleteButton onClick={() => setBulkOpen(true)} />
            </BulkActionBar>
          </Card>

          {/* Table */}
          <Card>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1040px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="w-8 py-3 pr-3">
                      <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every application on this page" />
                    </th>
                    <th className="py-3 pr-3 font-medium">Applicant</th>
                    <th className="py-3 pr-3 font-medium">Application ID</th>
                    <th className="py-3 pr-3 font-medium">Class Applied</th>
                    <th className="py-3 pr-3 font-medium">Parent Contact</th>
                    <th className="py-3 pr-3 font-medium">Source</th>
                    <th className="py-3 pr-3 font-medium">Stage</th>
                    <th className="py-3 pr-3 font-medium">Documents</th>
                    <th className="py-3 pr-3 font-medium">Fee Status</th>
                    <th className="py-3 pr-3 font-medium">Last Update</th>
                    <th className="py-3 pr-1 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {listQ.isError ? (
                    <tr><td colSpan={11} className="py-12 text-center">
                      <div className="flex flex-col items-center gap-2 text-slate-500">
                        <AlertTriangle className="h-6 w-6 text-rose-500" />
                        Couldn’t load admissions.
                        <button onClick={() => listQ.refetch()} className="mt-1 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3 py-1.5 text-xs font-semibold text-white">Retry</button>
                      </div>
                    </td></tr>
                  ) : listQ.isLoading ? (
                    <tr><td colSpan={11} className="py-12 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></td></tr>
                  ) : filtered.length === 0 ? (
                    <tr><td colSpan={11} className="py-12 text-center text-sm text-slate-400">
                      {rows.length === 0 ? "No admissions yet — add your first enquiry to get started." : "No applications match your filters."}
                    </td></tr>
                  ) : pageRows.map((r) => (
                    <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                      <td className="py-3.5 pr-3">
                        <SelectCheckbox checked={selection.isSelected(r.id)} onChange={() => selection.toggle(r.id)} label={`Select ${r.applicant_name}`} />
                      </td>
                      <td className="py-3.5 pr-3">
                        <div className="flex items-center gap-3">
                          <Avatar name={r.applicant_name} className="h-9 w-9" />
                          <span className="font-medium text-ink-800">{r.applicant_name}</span>
                        </div>
                      </td>
                      <td className="py-3.5 pr-3 font-mono text-xs text-slate-500">{r.application_no}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{r.class_applied ?? "—"}</td>
                      <td className="py-3.5 pr-3">
                        <p className="font-medium text-slate-700">{r.parent_name ?? "—"}</p>
                        <p className="text-xs text-slate-400">{[r.phone, r.email].filter(Boolean).join(" · ") || "—"}</p>
                      </td>
                      <td className="py-3.5 pr-3 text-ink-700">{SOURCE_LABEL[r.source] ?? r.source.replace(/_/g, " ")}</td>
                      <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${stageStyles[r.stage]}`}>{STAGE_LABEL[r.stage]}</span></td>
                      <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${docStyle(r)}`}>{docLabel(r)}</span></td>
                      <td className="py-3.5 pr-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${feeStyles[r.fee_status] ?? feeStyles.not_started}`}>{FEE_LABEL[r.fee_status] ?? r.fee_status}</span></td>
                      <td className="py-3.5 pr-3 text-ink-700">{fmtWhen(r.updated_at)}</td>
                      <td className="py-3.5 pr-1 text-right">
                        <button onClick={(ev) => { const b = ev.currentTarget.getBoundingClientRect(); setMenu(menu?.id === r.id ? null : { id: r.id, stage: r.stage, x: b.right, y: b.bottom }); }} title="Actions" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><MoreVertical className="h-4 w-4" /></button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
              <p className="text-sm text-slate-500">
                {filtered.length} of {listQ.data?.meta.total ?? rows.length} applications match
              </p>
            </div>
            <Pager offset={offset} limit={PER} total={filtered.length} onOffset={setOffset} />
          </Card>
        </div>

        {/* Right sidebar */}
        <div className="space-y-6">
          {/* No Quick Actions card: its four applicant actions moved to the top. */}
          <Card>
            <div className="flex items-center justify-between">
              <h2 className="font-semibold text-ink-900">Admissions Funnel</h2>
            </div>
            <div className="mt-4 space-y-3">
              {(summary?.funnel ?? []).map((f, i) => (
                <div key={f.label} className="flex items-center justify-between text-sm">
                  <span className="flex items-center gap-2 text-ink-700"><span className={`h-2 w-2 rounded-full ${funnelDot[i] ?? "bg-slate-400"}`} /> {f.label}</span>
                  <span className="font-semibold tabular-nums text-ink-800">{f.value}</span>
                </div>
              ))}
              {!summary && <p className="text-sm text-slate-400">Loading…</p>}
            </div>
          </Card>

          <Card>
            <h2 className="font-semibold text-ink-900">Source Breakdown</h2>
            <div className="mt-4 flex items-center gap-5">
              <div className="relative grid h-28 w-28 shrink-0 place-items-center">
                <svg viewBox="0 0 36 36" className="h-28 w-28 -rotate-90">
                  {(() => {
                    let acc = 0;
                    return (summary?.sources ?? []).filter((s) => s.value > 0).map((s) => {
                      const pct = sourceTotal ? (s.value / sourceTotal) * 100 : 0;
                      const seg = (
                        <circle key={s.source} cx="18" cy="18" r="15.9155" fill="none" stroke={SOURCE_COLOR[s.source] ?? "#94a3b8"} strokeWidth="4" pathLength={100} strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset={-acc} />
                      );
                      acc += pct;
                      return seg;
                    });
                  })()}
                </svg>
                <div className="absolute text-center">
                  <p className="text-[10px] text-slate-400">Total</p>
                  <p className="text-lg font-bold text-ink-900">{sourceTotal}</p>
                </div>
              </div>
              <div className="flex-1 space-y-2">
                {(summary?.sources ?? []).map((s) => (
                  <div key={s.source} className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-2 text-ink-700"><span className="h-2 w-2 rounded-full" style={{ backgroundColor: SOURCE_COLOR[s.source] ?? "#94a3b8" }} /> {SOURCE_LABEL[s.source] ?? s.source.replace(/_/g, " ")}</span>
                    <span className="font-semibold tabular-nums text-slate-700">{s.value}</span>
                  </div>
                ))}
              </div>
            </div>
          </Card>

          <div className="rounded-2xl border border-brand-100 bg-brand-50/60 p-4 text-sm">
            <p className="text-ink-700">Track document completion and follow up quickly to improve enquiry-to-enrolment conversion.</p>
          </div>
        </div>
      </div>

      {/* New Application: an applicant who skips the enquiry and starts at the Application stage. */}
      {modal === "application" && (
        <FormModal
          title="New Application"
          subtitle="An applicant who starts at the Application stage. For an enquiry, use Add Enquiry (the full enquiry form)."
          submitLabel={createMut.isPending ? "Saving…" : "Create Application"}
          submitIcon={<FileText className="h-4 w-4" />}
          fields={[
            { name: "name", label: "Applicant Name", required: true, placeholder: "e.g. Aadhya Sharma" },
            { name: "classApplied", label: "Class Applied", type: "select", options: classes },
            { name: "parent", label: "Parent / Guardian", placeholder: "e.g. Rohit Sharma" },
            { name: "phone", label: "Phone", type: "tel", placeholder: "98765 43210" },
            { name: "email", label: "Email", type: "email", placeholder: "name@email.com" },
            { name: "source", label: "Source", type: "select", options: ["Website", "Walk-in", "Referral", "Campaign", "Other"] },
          ]}
          onClose={() => setModal(null)}
          onSubmit={(v) => submitOne(v, "application")}
        />
      )}

      {modal === "import" && (
        <FormModal
          title="Bulk Import"
          subtitle="One applicant per line — Name, Class, Parent, Phone, Email, Source"
          submitLabel={importMut.isPending ? "Importing…" : "Import"}
          submitIcon={<Upload className="h-4 w-4" />}
          fields={[
            {
              name: "rows",
              label: "Rows",
              type: "textarea",
              required: true,
              placeholder: "Aadhya Sharma, Nursery, Rohit Sharma, 98765 43210, rohit@email.com, Website",
            },
          ]}
          onClose={() => setModal(null)}
          onSubmit={(v) => {
            const payloads = (v.rows ?? "")
              .split("\n")
              .map((l) => l.trim())
              .filter(Boolean)
              .map((line) => {
                const [name = "", classApplied = "", parent = "", phone = "", email = "", source = "Website"] = line.split(",").map((c) => c.trim());
                return {
                  applicant_name: name,
                  academic_year: workYear,
                  class_applied: classApplied || null,
                  parent_name: parent || null,
                  phone: phone || null,
                  email: email || null,
                  source: SOURCE_TO_ENUM[source] ?? "website",
                  stage: "enquiry",
                };
              })
              .filter((p) => p.applicant_name);
            if (payloads.length) importMut.mutate(payloads);
          }}
        />
      )}

      {menu && (() => {
        const idx = STAGE_ORDER.indexOf(menu.stage);
        const next = idx >= 0 && idx < STAGE_ORDER.length - 1 ? STAGE_ORDER[idx + 1] : null;
        return (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
            <div className="fixed z-50 w-48 rounded-xl border border-slate-100 bg-white py-1 shadow-xl" style={{ top: menu.y + 4, left: Math.max(8, menu.x - 192) }}>
              <button onClick={() => { const a = admissionById(menu.id); setMenu(null); if (a) setViewing(a); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">View details</button>
              {next ? (
                <button
                  onClick={() =>
                    next === "enrolled"
                      ? (() => { const row = rows.find((x) => x.id === menu.id); setMenu(null); if (row) setEnrolRow(row); })()
                      : stageMut.mutate({ id: menu.id, stage: next })
                  }
                  disabled={stageMut.isPending || enrollMut.isPending}
                  className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"
                >
                  {next === "enrolled" ? "Admit → create student" : `Move to ${STAGE_LABEL[next]}`}
                </button>
              ) : (
                <span className="block px-3.5 py-2 text-sm text-slate-300">Enrolled — final stage</span>
              )}
              {/* Admit → create the real Student (available once an offer is made). */}
              {idx >= STAGE_ORDER.indexOf("offer") && (
                <button onClick={() => { const row = rows.find((x) => x.id === menu.id); setMenu(null); if (row) setEnrolRow(row); }} disabled={enrollMut.isPending} className="block w-full border-t border-slate-100 px-3.5 py-2 text-left text-sm font-semibold text-emerald-700 transition hover:bg-emerald-50 disabled:opacity-50">Admit → create student</button>
              )}
              <button onClick={() => { const a = admissionById(menu.id); setMenu(null); if (a) setDelRow(a); }} className="flex w-full items-center gap-2 border-t border-slate-100 px-3.5 py-2 text-left text-sm font-medium text-rose-600 transition hover:bg-rose-50">
                <Trash2 className="h-4 w-4" /> Delete
              </button>
            </div>
          </>
        );
      })()}
      {/* Opens once the class's sections are in: the form takes its values when it mounts. */}
      {enrolRow && !(admitClass && admitSectionsQ.isLoading) && (
        <FormModal
          key={enrolRow.id}
          title="Admit → create student"
          subtitle={admitClass
            ? `${enrolRow.applicant_name} joins ${admitClass.name} for ${enrolRow.academic_year || workYear}. Date of birth, gender and roll number are optional — add them now or leave them blank.`
            : `${enrolRow.class_applied ?? "The class applied for"} isn't set up for ${enrolRow.academic_year || workYear} yet, so ${enrolRow.applicant_name} joins the roll without a class. Add the class first to place them.`}
          submitLabel={enrollMut.isPending ? "Working…" : "Admit"}
          fields={[
            ...(admitSections.length
              ? [{ name: "section", label: "Section", type: "select" as const, required: true, options: admitSections.map((x) => `Section ${x.name}`), defaultValue: `Section ${admitSections[0]!.name}` }]
              : []),
            { name: "date_of_birth", label: "Date of Birth", type: "date" },
            { name: "gender", label: "Gender", type: "select", options: ["Not given", "Male", "Female", "Other"] },
            { name: "roll_no", label: "Roll Number", placeholder: "Optional" },
          ]}
          onClose={() => setEnrolRow(null)}
          onSubmit={(v) => {
            const details: Record<string, string> = {};
            if (v.date_of_birth) details.date_of_birth = v.date_of_birth;
            if (v.gender && v.gender !== "Not given") details.gender = v.gender.toLowerCase();
            if (v.roll_no?.trim()) details.roll_no = v.roll_no.trim();
            const sec = admitSections.find((x) => `Section ${x.name}` === v.section);
            if (sec) details.section_id = sec.id;
            enrollMut.mutate({ id: enrolRow.id, details, className: enrolRow.class_applied });
          }}
        />
      )}
      {exportConfirm && (
        <ConfirmModal
          title="Export admissions"
          message={`Download ${filtered.length} application${filtered.length === 1 ? "" : "s"} (current filters) as a CSV file?`}
          confirmLabel="Download CSV"
          onClose={() => setExportConfirm(false)}
          onConfirm={() => { exportCsv(); setExportConfirm(false); }}
        />
      )}
      {delRow && (
        <ConfirmModal
          title="Delete application"
          message={`Delete the application for ${delRow.applicant_name}? ${delRow.stage === "enrolled" ? "The enrolled student stays on the roster — only this application record is removed." : "This removes the application record."}`}
          confirmLabel={delMut.isPending ? "Deleting…" : "Delete"}
          tone="danger"
          onClose={() => setDelRow(null)}
          onConfirm={() => delMut.mutate(delRow.id)}
        />
      )}
      {bulkOpen && (
        <BulkDeleteDialog
          count={selection.count(filtered.length)}
          noun={selection.count(filtered.length) === 1 ? "application" : "applications"}
          consequence="Each application record is removed permanently. Anyone already admitted from one stays on the student roster with their fees and records; only the application is gone."
          allMatching={selection.allMatching}
          busy={bulkDelMut.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => bulkDelMut.mutate()}
        />
      )}
      {viewing && <AdmissionDetailModal admission={viewing} onClose={() => setViewing(null)} />}
      {quickAction && (
        <QuickActionModal action={quickAction} applicants={rows} saving={qaMut.isPending} onClose={() => setQuickAction(null)} onSubmit={(id, body) => qaMut.mutate({ id, body })} />
      )}

      <Toast message={toast} />
    </>
  );
}

/* ---------- Applicant detail (read-only) — opened by the row ⋮ "View details" ---------- */
function AdmissionDetailModal({ admission, onClose }: { admission: AdmissionApplication; onClose: () => void }) {
  const a = admission;
  const initials = (a.applicant_name.match(/\b\w/g) ?? []).slice(0, 2).join("").toUpperCase() || "?";
  const dash = (v: unknown) => { const s = v == null ? "" : String(v); return s.trim() || "—"; };
  const rows: [string, string][] = [
    ["Application no", dash(a.application_no)],
    ["Class applied", dash(a.class_applied)],
    ["Parent / guardian", dash(a.parent_name)],
    ["Phone", dash(a.phone)],
    ["Email", dash(a.email)],
    ["Source", SOURCE_LABEL[a.source] ?? dash(a.source.replace(/_/g, " "))],
    ["Fee status", FEE_LABEL[a.fee_status] ?? dash(a.fee_status)],
  ];
  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50 backdrop-blur-sm" onClick={onClose}>
      <div className="h-full w-full overflow-y-auto bg-white shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start gap-4 border-b border-slate-100 p-6">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-brand-50 text-lg font-bold text-brand-600">{initials}</span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-lg font-bold text-ink-900">{a.applicant_name}</h2>
              <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${stageStyles[a.stage]}`}>{STAGE_LABEL[a.stage]}</span>
            </div>
            <p className="mt-0.5 font-mono text-xs text-slate-400">{dash(a.application_no)}</p>
          </div>
          <button onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-lg text-slate-400 transition hover:bg-slate-100 hover:text-ink-700">×</button>
        </div>
        <div className="grid gap-x-6 gap-y-4 p-6 sm:grid-cols-2">
          {rows.map(([label, value]) => (
            <div key={label}><p className="text-xs text-slate-400">{label}</p><p className="text-sm font-medium text-ink-800">{value}</p></div>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ---------- Applicant action (top buttons): pick an applicant + apply the action (real update) ---------- */
function QuickActionModal({ action, applicants, saving, onClose, onSubmit }: {
  action: string;
  applicants: AdmissionApplication[];
  saving: boolean;
  onClose: () => void;
  onSubmit: (id: string, body: Record<string, unknown>) => void;
}) {
  const qaInp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<AdmissionApplication | null>(null);
  const [date, setDate] = useState("");
  const [docStatus, setDocStatus] = useState<AdmissionDocStatus>("complete");
  const [err, setErr] = useState("");

  const matches = useMemo(() => {
    const t = q.trim().toLowerCase();
    const pool = t ? applicants.filter((a) => a.applicant_name.toLowerCase().includes(t) || (a.application_no ?? "").toLowerCase().includes(t)) : applicants;
    return pool.slice(0, 50);
  }, [q, applicants]);

  const needsDate = action === "Schedule Visit";
  const needsDoc = action === "Upload Documents";

  const submit = () => {
    setErr("");
    if (!picked) return setErr("Search and select an applicant.");
    let body: Record<string, unknown>;
    if (action === "Assign Interview") body = { stage: "interview" };
    else if (action === "Generate Offer") body = { stage: "offer" };
    else if (action === "Schedule Visit") {
      if (!date) return setErr("Pick a visit date.");
      body = { notes: `${picked.notes ? picked.notes + "\n" : ""}Campus visit scheduled for ${date}` };
    } else body = { doc_status: docStatus };
    onSubmit(picked.id, body);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <h3 className="text-lg font-bold text-ink-900">{action}</h3>
        <p className="text-sm text-slate-500">{
          action === "Schedule Visit" ? "Record a campus-visit date for an applicant."
          : action === "Upload Documents" ? "Update an applicant's document status."
          : action === "Assign Interview" ? "Move an applicant into the Interview stage."
          : "Send an offer — moves the applicant into the Offer stage."
        }</p>
        <div className="mt-5 space-y-4">
          <div className="relative">
            <label className="mb-1 block text-xs font-semibold text-slate-500">Applicant <span className="text-red-500">*</span></label>
            {picked ? (
              <div className="flex items-center justify-between rounded-xl border border-slate-200 px-3.5 py-2.5">
                <span className="text-sm font-medium text-ink-800">{picked.applicant_name} · {picked.application_no}</span>
                <button type="button" onClick={() => { setPicked(null); setQ(""); setOpen(true); }} className="text-xs font-semibold text-brand-600 hover:underline">Change</button>
              </div>
            ) : (
              <>
                <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} placeholder="Search by name or application no…" className={qaInp} />
                {open && (
                  <div className="absolute z-20 mt-1 max-h-56 w-full overflow-y-auto rounded-xl border border-slate-100 bg-white shadow-xl">
                    {matches.length === 0 && <div className="px-3.5 py-2.5 text-sm text-slate-400">No applicants found</div>}
                    {matches.map((a) => (
                      <button type="button" key={a.id} onClick={() => { setPicked(a); setOpen(false); }} className="flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left hover:bg-brand-50">
                        <span className="text-sm font-medium text-ink-800">{a.applicant_name}</span>
                        <span className="shrink-0 font-mono text-xs text-slate-400">{a.application_no}</span>
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
          {!needsDate && !needsDoc && picked && (
            <div className="rounded-xl bg-brand-50 px-3.5 py-2.5 text-sm text-brand-700">
              {action === "Assign Interview"
                ? `${picked.applicant_name} will be moved to the Interview stage.`
                : `An offer will be sent — ${picked.applicant_name} moves to the Offer stage.`}
            </div>
          )}
          {needsDate && (
            <div><label className="mb-1 block text-xs font-semibold text-slate-500">Visit date</label><input type="date" className={qaInp} value={date} onChange={(e) => setDate(e.target.value)} /></div>
          )}
          {needsDoc && (
            <div><label className="mb-1 block text-xs font-semibold text-slate-500">Documents status</label>
              <select className={qaInp} value={docStatus} onChange={(e) => setDocStatus(e.target.value as AdmissionDocStatus)}>
                <option value="complete">Complete</option>
                <option value="pending">Pending review</option>
                <option value="missing">Missing</option>
              </select>
            </div>
          )}
          {err && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{err}</p>}
        </div>
        <div className="mt-6 flex justify-end gap-3">
          <button onClick={onClose} disabled={saving} className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button onClick={submit} disabled={saving} className="rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">{saving ? "Saving…" : "Apply"}</button>
        </div>
      </div>
    </div>
  );
}
