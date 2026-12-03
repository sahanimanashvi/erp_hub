"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "@principal/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, fetchAllPages, type ReportAuditEntry, type ReportResult, type ReportSchedule } from "@skolar/api";
import {
  ReportTypeGrid,
  ReportFilterPanel,
  ReportSummaryCards,
  ReportCharts,
  ReportDataTable,
  ReportPreviewHeader,
  ScheduleReportModal,
  SaveTemplateModal,
  ScheduledReportsTable,
  SavedTemplatesTable,
  RecentReportsTable,
  REPORT_ACTION_LABEL,
  ReportEmptyState,
  ReportPermissionDenied,
  ReportErrorState,
  ReportLoading,
  buildReportPrintHtml,
  printReportDocument,
  reportFilterLabel,
  reportHasData,
  type ScheduleFormValue,
} from "@skolar/ui";
import { PageHeader } from "@principal/components/ui";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
// The Reports module's own writer: a genuine .xlsx. It is the one download
// (Principal BUG-028, BUG-033): Excel opens it, so a CSV beside it was a second
// button for the same table.
import { downloadXlsx } from "@principal/lib/exports";
import { usePermissions } from "@principal/lib/permissions";
import { useAuth } from "@principal/lib/auth";

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

function cleanFilters(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).filter(([, v]) => v.trim() !== ""));
}

/** Coerce an unknown report cell into a plain string for CSV output. */
function cellText(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** The table is the summary cards again: Metric / Value, one row per card. */
function mirrorsSummary(r: ReportResult): boolean {
  const keys = r.columns.map((c) => c.key).join(",");
  return keys === "metric,value" && r.rows.length === r.summary.length
    && r.rows.every((row, i) => String(row.metric) === r.summary[i]!.label);
}

/** Filesystem-safe base name. */
function fileBase(name: string): string {
  return name.trim().replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "") || "report";
}

/** Filters as one string, however they were written down: {} and {class_id: ""} are one. */
function filtersKey(x: Record<string, unknown> | undefined): string {
  return JSON.stringify(Object.entries(x ?? {})
    .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "")
    .map(([k, v]) => [k, String(v).trim()]).sort(([x1], [x2]) => String(x1).localeCompare(String(x2))));
}
function sameFilters(a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined): boolean {
  return filtersKey(a) === filtersKey(b);
}

/** How long filters rest before they are applied: one run for a quick run of picks. */
const APPLY_AFTER_MS = 450;

/** A report older than this is generated again before it is printed (BUG-195). */
const STALE_MS = 60_000;
const AUDIT_PAGE = 25;

export default function ReportsPage() {
  const qc = useQueryClient();
  const params = useParams();
  // Reports opens on Academic Reports: the School Overview Dashboard is no
  // longer offered under Reports (Principal TEST 2 BUG-026); /analytics/overview
  // still opens it for anyone who has the address.
  const routeCategory = (Array.isArray(params.category) ? params.category[0] : params.category) || "academic";

  const { can } = usePermissions();
  const canView = can("reports.view");
  const canExport = can("reports.export");
  const canConfigure = can("reports.configure");

  const [toast, notify] = useToast();
  const { user: me, activeSchool } = useAuth();
  const schoolName = activeSchool?.school_name ?? "";
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [report, setReport] = useState<ReportResult | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [modal, setModal] = useState<null | "schedule" | "template">(null);
  const [editing, setEditing] = useState<ReportSchedule | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [auditRows, setAuditRows] = useState<ReportAuditEntry[]>([]);
  const [auditMore, setAuditMore] = useState(false);
  // The audit log's own filters (BUG-286).
  const [auditFilter, setAuditFilter] = useState({ report_key: "", action: "", date_from: "", date_to: "" });
  // Whether the report on screen is the preview shown on picking it (BUG-289).
  const [autoShown, setAutoShown] = useState(false);
  // A refresh made for printing keeps the page's own state (auto or not).
  const printingRef = useRef(false);
  // One run at a time, held from the click itself: the button's disabled state
  // only arrives with the next render, and three quick clicks got in before it
  // (Principal BUG-200).
  const runLock = useRef(false);
  // Only the last run asked for may set the report: a slow answer for the
  // report or page left behind (Academic) landed after the new one (Staff) and
  // replaced it, so the Staff page showed, printed and scheduled an Academic
  // report (Principal BUG-234).
  const runSeq = useRef(0);
  // The report and filters last asked for, so a change of filters is applied
  // once, and a failed run is not retried in a loop (Principal BUG-034).
  const askedRef = useRef("");
  // Where Apply on a saved report takes the reader (Principal BUG-027).
  const reportRef = useRef<HTMLDivElement>(null);
  const [preparing, setPreparing] = useState(false);
  // The table as sorted and narrowed on screen, for an export of that view.
  const [view, setView] = useState<{ rows: Record<string, unknown>[]; narrowed: boolean } | null>(null);
  const onView = useCallback((rows: Record<string, unknown>[], narrowed: boolean) => setView({ rows, narrowed }), []);
  const [editingTpl, setEditingTpl] = useState<null | { id: string; name: string; report_key: string; filters: Record<string, unknown> }>(null);
  // Deleting a schedule or a saved report asks first (Principal BUG-224, BUG-238).
  const [confirmDel, setConfirmDel] = useState<null | { kind: "schedule" | "template"; id: string; name: string }>(null);

  const catalogQuery = useQuery({ queryKey: ["reports", "catalog"], queryFn: () => api.reportsCatalog(), enabled: canView });
  const catalog = catalogQuery.data;
  const schedulesQuery = useQuery({ queryKey: ["reports", "schedules"], queryFn: () => api.reportSchedules(), enabled: canView });
  const templatesQuery = useQuery({ queryKey: ["reports", "templates"], queryFn: () => api.reportTemplates(), enabled: canView });

  // The category comes from the sidebar route; the page shows its report types.
  const activeCategory = useMemo(
    () => catalog?.categories.find((c) => c.key === routeCategory) ?? catalog?.categories[0] ?? null,
    [catalog, routeCategory],
  );
  const selectedReport = useMemo(
    () => activeCategory?.reports.find((r) => r.key === selectedKey) ?? null,
    [activeCategory, selectedKey],
  );
  // The tiles are the reports that are built: one that is not said only "not
  // built yet" when picked, a tab with nothing behind it (Principal BUG-009).
  const builtReports = useMemo(() => (activeCategory?.reports ?? []).filter((r) => r.live), [activeCategory]);
  // Report keys in words, from the catalog: "overview.dashboard" is "School
  // Overview Dashboard" (BUG-181).
  const titleOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of catalog?.categories ?? []) for (const r of c.reports) m.set(r.key, r.title);
    return (k: string) => m.get(k) ?? k;
  }, [catalog]);
  // A category's reports by the catalog: "staff_hr" holds "staff.*" and
  // "communication" holds "comm.*", so a prefix test showed those pages none of
  // their own schedules and saved reports (Principal BUG-234).
  const inCategory = (key: string | null | undefined) => !!activeCategory && !!key && activeCategory.reports.some((r) => r.key === key);
  const actorOf = (uid: string | null | undefined, role: string | null) =>
    uid && me?.id && String(uid) === String(me.id) ? (me.full_name || me.email || "You") : role ?? "—";

  // This category's audit log, a page at a time (BUG-184, BUG-205).
  const auditQuery = useQuery({
    queryKey: ["reports", "audit", activeCategory?.key, 0, auditFilter],
    queryFn: () => api.reportsAudit(null, { category: activeCategory!.key, limit: AUDIT_PAGE, ...auditFilter }),
    enabled: canView && !!activeCategory,
  });
  useEffect(() => {
    if (!auditQuery.data) return;
    setAuditRows(auditQuery.data);
    setAuditMore(auditQuery.data.length === AUDIT_PAGE);
  }, [auditQuery.data]);
  const moreAudit = useMutation({
    mutationFn: () => api.reportsAudit(null, { category: activeCategory!.key, limit: AUDIT_PAGE, offset: auditRows.length, ...auditFilter }),
    onSuccess: (rows) => { setAuditRows((r) => [...r, ...rows]); setAuditMore(rows.length === AUDIT_PAGE); },
    onError: (e) => notify(errMsg(e)),
  });
  const refetchAudit = () => qc.invalidateQueries({ queryKey: ["reports", "audit"] });
  const refetchSchedules = () => qc.invalidateQueries({ queryKey: ["reports", "schedules"] });

  // The school's own choices for the academic reports' filters (BUG-209).
  const wants = (f: string) => !!selectedReport?.filters.includes(f);
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears(), enabled: wants("academic_year") });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes(), enabled: wants("class_id") || wants("section_id") });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections(), enabled: wants("section_id") });
  const examsQ = useQuery({ queryKey: ["exams", "report-filter"], queryFn: () => api.formalExams({ limit: 100 }), enabled: wants("exam") });
  // Staff reports filter by designation and status from lists, not typed text
  // (BUG-235); admission reports by stage.
  const staffCat = activeCategory?.key === "staff_hr";
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff(), enabled: wants("designation") || wants("teacher_id") });
  // The departments and designations the school's staff records really hold (BUG-234, BUG-235).
  const facetsQ = useQuery({ queryKey: ["staff", "facets"], queryFn: () => api.staffFacets(), enabled: wants("department") || wants("designation") });
  // Homework reports filter by subject, teacher and student from lists too (BUG-274, BUG-275).
  const homeworkCat = activeCategory?.key === "homework";
  const commCat = activeCategory?.key === "communication";
  const subjectsQ = useQuery({ queryKey: ["subjects", "report-filter"], queryFn: () => api.subjects(), enabled: wants("subject_id") });
  const studentsQ = useQuery({ queryKey: ["students", "report-filter"], queryFn: () => fetchAllPages((l, o) => api.studentsPage(l, o)), enabled: wants("student_id") });
  const choices = useMemo(() => {
    const yearId = filterValues.academic_year;
    const classId = filterValues.class_id;
    const classes = (classesQ.data?.items ?? []).filter((c) => !yearId || !c.academic_year_id || c.academic_year_id === yearId);
    const className = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const));
    return {
      academic_year: (yearsQ.data?.items ?? []).map((y) => ({ value: y.id, label: `${y.name}${y.is_current ? " (current)" : ""}` })),
      class_id: classes.map((c) => ({ value: c.id, label: c.name })),
      section_id: (sectionsQ.data?.items ?? []).filter((s) => !classId || s.class_id === classId)
        .map((s) => ({ value: s.id, label: `${className.get(s.class_id) ?? ""} ${s.name}`.trim() })),
      exam: (examsQ.data?.items ?? []).filter((e) => (!yearId || e.academic_year_id === yearId) && (!classId || e.class_id === classId))
        .map((e) => ({ value: e.id, label: e.name })),
      designation: [...new Map([...(facetsQ.data?.designations ?? []), ...(staffQ.data?.items ?? []).map((s) => s.designation ?? "")]
        .map((d) => d.replace(/\s+/g, " ").trim()).filter(Boolean)
        .map((d) => [d.toLowerCase(), d] as const)).values()].sort((a, b) => a.localeCompare(b)).map((d) => ({ value: d, label: d })),
      department: [...new Map((facetsQ.data?.departments ?? []).map((d) => d.name.replace(/\s+/g, " ").trim()).filter(Boolean)
        .map((d) => [d.toLowerCase(), d] as const)).values()].sort((a, b) => a.localeCompare(b)).map((d) => ({ value: d, label: d })),
      subject_id: [...new Map((subjectsQ.data?.items ?? []).map((s) => [s.name.trim().toLowerCase(), s] as const)).values()]
        .map((s) => ({ value: s.id, label: s.name })).sort((a, b) => a.label.localeCompare(b.label)),
      teacher_id: (staffQ.data?.items ?? []).filter((s) => s.status !== "inactive")
        .map((s) => ({ value: s.id, label: `${s.first_name} ${s.last_name ?? ""}`.trim() })).sort((a, b) => a.label.localeCompare(b.label)),
      student_id: (studentsQ.data?.items ?? [])
        .map((s) => ({ value: s.id, label: `${s.first_name} ${s.last_name ?? ""}`.trim() + (s.admission_no ? ` · ${s.admission_no}` : "") })),
      // Communication: who it went to, how, and what the provider did, as lists (BUG-282).
      audience: [["school", "Whole school"], ["parent", "Parents"], ["student", "Students"], ["teacher", "Teachers"], ["staff", "Staff"]]
        .map(([value, label]) => ({ value: value!, label: label! })),
      channel: [["app", "App"], ["sms", "SMS"], ["email", "E-mail"], ["whatsapp", "WhatsApp"]].map(([value, label]) => ({ value: value!, label: label! })),
      status: commCat
        ? [["sent", "Sent"], ["partial", "Partly sent"], ["failed", "Failed"], ["suppressed", "Switched off"], ["not_configured", "In-app only"]].map(([value, label]) => ({ value: value!, label: label! }))
        : staffCat
        ? [{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }, { value: "exited", label: "Exited" }]
        : homeworkCat
          ? [{ value: "active", label: "Active" }, { value: "due_soon", label: "Due soon" }, { value: "overdue", label: "Overdue" }, { value: "completed", label: "Completed" }]
          : ["enquiry", "application", "interview", "offer", "enrolled"].map((s) => ({ value: s, label: s[0]!.toUpperCase() + s.slice(1) })),
      payment_status: ["pending", "partial", "paid", "overdue"].map((s) => ({ value: s, label: s[0]!.toUpperCase() + s.slice(1) })),
      payment_mode: ["cash", "upi", "card", "bank", "cheque", "online"].map((s) => ({ value: s, label: s.toUpperCase() === "UPI" ? "UPI" : s[0]!.toUpperCase() + s.slice(1) })),
    };
  }, [yearsQ.data, classesQ.data, sectionsQ.data, examsQ.data, staffQ.data, facetsQ.data, subjectsQ.data, studentsQ.data, staffCat, homeworkCat, commCat, filterValues.academic_year, filterValues.class_id]);

  // The filters in words: "Class: Class 3", not "class_id: 4f1c…" (on screen,
  // on paper and in the files).
  const filterWords = useCallback((f: Record<string, unknown> | undefined): [string, string][] =>
    Object.entries(f ?? {}).filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== "").map(([k, v]) => {
      const raw = String(v);
      const named = (choices as Record<string, { value: string; label: string }[] | undefined>)[k]?.find((o) => o.value === raw)?.label;
      const day = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : null;
      return [reportFilterLabel(k), named ?? day ?? raw];
    }), [choices]);
  const wordsText = (f: Record<string, unknown> | undefined) => filterWords(f).map(([k, v]) => `${k}: ${v}`).join(", ");

  const runMut = useMutation({
    mutationFn: (v: { reportKey: string; filters: Record<string, unknown>; auto?: boolean; quiet?: boolean; seq: number }) =>
      api.runReport({ reportKey: v.reportKey, filters: v.filters, auto: v.auto }),
    // The person who generated it, not their role ("by principal"): BUG-172.
    onSuccess: (res, vars) => {
      if (vars.seq !== runSeq.current) return; // a later run was asked for
      // Generate on unchanged data looked like it did nothing but move the clock
      // (Principal BUG-280, BUG-289): it now says whether anything changed.
      if (!vars.auto && !vars.quiet) {
        const body = (r: { summary: unknown; rows: unknown; charts: unknown }) => JSON.stringify([r.summary, r.rows, r.charts]);
        const before = report && report.reportKey === res.reportKey ? body(report) : null;
        notify(before === null ? "Report generated" : before === body(res) ? "Generated again: no change since the last run" : "Report updated with the latest figures");
      }
      if (!printingRef.current) setAutoShown(!!vars.auto);
      setView(null);
      setReport({ ...res, generatedBy: me?.full_name || me?.email || res.generatedBy }); setRunError(null); refetchAudit();
    },
    onError: (e, vars) => { if (vars.seq === runSeq.current) setRunError(errMsg(e)); },
  });
  const run = (body: { reportKey: string; filters: Record<string, unknown>; auto?: boolean; quiet?: boolean }) => {
    askedRef.current = `${body.reportKey}|${filtersKey(body.filters)}`;
    return runMut.mutateAsync({ ...body, seq: ++runSeq.current });
  };

  /** Show a report, with filters if given; resolves true once it is on screen. */
  function selectAndRun(reportKey: string, autofilters: Record<string, string> = {}): Promise<boolean> {
    const rep = activeCategory?.reports.find((r) => r.key === reportKey);
    if (!rep) return Promise.resolve(false);
    setSelectedKey(reportKey);
    setReport(null);
    setRunError(null);
    setView(null);
    const fv = Object.fromEntries(rep.filters.map((f) => [f, autofilters[f] ?? ""]));
    setFilterValues(fv);
    // A report that is not built yet is said to be so, not run (BUG-201).
    if (!rep.live) { runSeq.current++; askedRef.current = ""; return Promise.resolve(false); }
    // Shown on picking the report, not asked for: not an audit entry (BUG-217, BUG-225, BUG-231).
    const seq = runSeq.current + 1;
    return run({ reportKey, filters: cleanFilters(fv), auto: true }).then(() => seq === runSeq.current, () => false);
  }

  // The filters set differ from those of the report on screen: they are being
  // applied (or a print or download applies them first).
  const dirty = !report || !!runError || report.reportKey !== selectedKey || !sameFilters(cleanFilters(filterValues), report.filtersApplied);

  // A filter changed is applied by itself, once the picks rest: no Generate
  // button (Principal BUG-034, replacing BUG-289's Generate-to-apply). The
  // stale-answer guard (runSeq, BUG-234) still keeps only the last one, and
  // it is recorded in the log as a Generate, once per filters (BUG-179).
  const wanted = selectedKey && selectedReport && selectedReport.live !== false ? `${selectedKey}|${filtersKey(cleanFilters(filterValues))}` : "";
  const applying = !!wanted && wanted !== askedRef.current;
  useEffect(() => {
    if (!applying || preparing || runLock.current) return;
    const t = setTimeout(() => {
      if (wanted === askedRef.current || runLock.current) return;
      void run({ reportKey: selectedKey!, filters: cleanFilters(filterValues), quiet: true }).catch(() => {});
    }, APPLY_AFTER_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, applying, preparing, runMut.isPending]);

  /** Run the report again with the filters on screen: Retry after a failure. */
  async function generate() {
    // One run at a time, held from the click itself (BUG-200).
    if (!selectedKey || selectedReport?.live === false || runLock.current || runMut.isPending) return;
    runLock.current = true;
    try {
      await run({ reportKey: selectedKey, filters: cleanFilters(filterValues) });
    } catch {
      /* shown by onError */
    } finally {
      runLock.current = false;
    }
  }

  // When the category (route) changes, auto-select + run its first report so the
  // page always shows a live preview.
  const lastCat = useRef<string | null>(null);
  useEffect(() => {
    if (!activeCategory || lastCat.current === activeCategory.key) return;
    lastCat.current = activeCategory.key;
    const first = activeCategory.reports.find((r) => r.live) ?? activeCategory.reports[0];
    if (first) selectAndRun(first.key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategory]);

  const fileTitle = (r: ReportResult) => `${schoolName} ${r.title || r.reportKey} ${new Date().toLocaleDateString("en-CA")}`;

  /**
   * The report a download or print is made of: the filters set on screen,
   * applied first if they were changed and not generated yet, so the file is
   * of what was picked and not of the report left from before (BUG-287); and
   * for a print, figures more than a minute old are refreshed (BUG-195).
   * Neither refresh is a Generate: the print or download is what is recorded.
   */
  async function reportToUse(forPrint: boolean): Promise<ReportResult | null> {
    if (!report) return null;
    const stale = forPrint && Date.now() - new Date(report.generatedAt).getTime() > STALE_MS && !view?.narrowed;
    if (!dirty && !stale) return report;
    if (runLock.current || runMut.isPending) { notify("The report is still being generated. Try again in a moment."); return null; }
    runLock.current = true;
    printingRef.current = true;
    try {
      const fresh = await run({ reportKey: report.reportKey, filters: dirty ? cleanFilters(filterValues) : report.filtersApplied, auto: true });
      return { ...fresh, generatedBy: me?.full_name || me?.email || fresh.generatedBy };
    } catch {
      notify(dirty ? "Could not apply the new filters. Nothing was made." : "Could not refresh the report; using the figures generated earlier");
      return dirty ? null : report;
    } finally {
      printingRef.current = false;
      runLock.current = false;
    }
  }

  /** The rows a file or print carries: the table as narrowed on screen, else all. */
  const rowsOf = (r: ReportResult) => (r === report && view?.narrowed ? view.rows : r.rows);

  // A report of the report's data on paper, not a picture of the page: the
  // school, the title, the filters in words, the figures with their colours,
  // the charts and the table, sized to the sheet, so a one-page report prints
  // on one page (BUG-178, BUG-270, BUG-287). Named for the PDF it may be saved
  // as (BUG-211), and recorded like an export (BUG-180).
  async function printReport() {
    if (preparing) return;
    setPreparing(true);
    try {
      const r = await reportToUse(true);
      if (!r) return;
      if (!reportHasData(r)) { notify("This report has nothing to print for these filters"); return; }
      const narrowed = r === report && !!view?.narrowed;
      const html = buildReportPrintHtml({ ...r, rows: rowsOf(r) }, {
        schoolName,
        filters: [...filterWords(r.filtersApplied), ...(narrowed ? [["Table", `${view!.rows.length} of ${r.rows.length} rows, as narrowed on screen`] as [string, string]] : [])],
        hideTable: mirrorsSummary(r),
        generatedBy: me?.full_name || me?.email || r.generatedBy,
      });
      notify("Choose “Save as PDF” in the print window to keep a copy");
      printReportDocument(html, fileTitle(r));
      void api.reportPrinted({ reportKey: r.reportKey, filters: r.filtersApplied }).then(() => refetchAudit()).catch(() => {});
    } finally {
      setPreparing(false);
    }
  }

  async function onExport(fmt: "excel" | "pdf") {
    if (fmt === "pdf") { void printReport(); return; }
    if (preparing) return;
    setPreparing(true);
    try {
      const r = await reportToUse(false);
      if (!r) return;
      // A report with nothing in it made an empty file and still said
      // "exported" (BUG-273, BUG-279): the buttons are off for one, and this
      // is the backstop when new filters turn out to have nothing.
      if (!reportHasData(r)) { notify("Nothing to download: this report has no data for these filters"); return; }
      const rows = rowsOf(r);
      const narrowed = r === report && !!view?.narrowed;
      // Build the file client-side from the report's real, filter-applied rows so
      // it is always a valid, openable file (no dependency on backend-encoded bytes).
      const headers = r.columns.map((c) => c.header);
      // School and date in the name, as Reports & Exports' files have (BUG-173, BUG-210).
      const base = fileBase(fileTitle(r));
      // The file carries what the screen does: whose report, when, the filters,
      // the summary figures, then the table (BUG-220). Amounts stay numbers in
      // the workbook (BUG-219).
      const applied = filterWords(r.filtersApplied);
      const head: (string | number)[][] = [
        [r.title], ["School", schoolName],
        ["Generated", new Date(r.generatedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })],
        ...(applied.length ? [["Filters", applied.map(([k, v]) => `${k}: ${v}`).join(", ")]] : []),
        ...(narrowed ? [["Rows", `${rows.length} of ${r.rows.length}, as narrowed on screen`]] : []),
        [],
        ...r.summary.map((c) => [c.label, String(c.value), ...(c.note ? [c.note] : [])]),
        [],
      ];
      const body = rows.map((row) => r.columns.map((c) => {
        const v = row[c.key];
        return typeof v === "number" ? v : cellText(v);
      }));
      const all = headers.length ? [...head, headers, ...body] : head;
      // A genuine .xlsx, not an HTML page named .xls that Excel warns about (BUG-198).
      downloadXlsx(`${base}.xlsx`, all, r.title.slice(0, 31) || "Report");
      notify("Excel workbook downloaded");
      // Best-effort: record the export in the server audit log; never blocks the download.
      void api.exportReport({ reportKey: r.reportKey, filters: r.filtersApplied, format: fmt })
        .then(() => refetchAudit())
        .catch(() => {});
    } finally {
      setPreparing(false);
    }
  }

  const scheduleMut = useMutation({
    mutationFn: (v: ScheduleFormValue) => editing
      ? api.updateReportSchedule(editing.id, { name: v.name, frequency: v.frequency, recipients: v.recipients, export_format: v.export_format, at_time: v.at_time, weekday: v.weekday, month_day: v.month_day })
      : api.createReportSchedule({ report_key: report!.reportKey, name: v.name, filters: report!.filtersApplied, frequency: v.frequency, recipients: v.recipients, export_format: v.export_format, at_time: v.at_time, weekday: v.weekday, month_day: v.month_day }),
    onSuccess: () => { notify(editing ? "Schedule updated" : "Report scheduled"); setModal(null); setEditing(null); setModalError(null); refetchSchedules(); refetchAudit(); },
    onError: (e) => setModalError(errMsg(e)),
  });
  const toggleMut = useMutation({
    mutationFn: (s: { id: string; status: string }) => api.updateReportSchedule(s.id, { status: s.status === "active" ? "paused" : "active" }),
    onSuccess: (s) => { notify(s.status === "paused" ? "Schedule paused" : "Schedule resumed"); refetchSchedules(); refetchAudit(); },
    onError: (e) => notify(errMsg(e)),
  });
  const deleteScheduleMut = useMutation({
    mutationFn: (id: string) => api.deleteReportSchedule(id),
    onSuccess: () => { notify("Schedule removed"); refetchSchedules(); refetchAudit(); },
    onError: (e) => notify(errMsg(e)),
  });
  const templateMut = useMutation({
    mutationFn: (name: string) => api.saveReportTemplate({ name, report_key: report!.reportKey, filters: report!.filtersApplied }),
    onSuccess: () => { setModal(null); setModalError(null); notify("Report saved. It is listed under Saved Reports below"); qc.invalidateQueries({ queryKey: ["reports", "templates"] }); refetchAudit(); },
    onError: (e) => setModalError(errMsg(e)),
  });
  const updateTemplateMut = useMutation({
    mutationFn: (v: { id: string; name: string; filters?: Record<string, unknown> }) => api.updateReportTemplate(v.id, { name: v.name, ...(v.filters ? { filters: v.filters } : {}) }),
    onSuccess: () => { setModal(null); setEditingTpl(null); setModalError(null); notify("Saved report updated"); qc.invalidateQueries({ queryKey: ["reports", "templates"] }); refetchAudit(); },
    onError: (e) => setModalError(errMsg(e)),
  });
  const deleteTemplateMut = useMutation({
    mutationFn: (id: string) => api.deleteReportTemplate(id),
    onSuccess: () => { notify("Saved report deleted"); qc.invalidateQueries({ queryKey: ["reports", "templates"] }); refetchAudit(); },
    onError: (e) => notify(errMsg(e)),
  });

  /** Apply a saved report: up to the report, and say so once it is there (Principal BUG-027). */
  async function applySaved(t: { name: string; report_key: string; filters: Record<string, unknown> }) {
    const shown = selectAndRun(t.report_key, Object.fromEntries(Object.entries(t.filters ?? {}).map(([k, v]) => [k, String(v ?? "")])));
    requestAnimationFrame(() => reportRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
    if (await shown) notify(`Report applied: ${t.name}`);
  }

  if (!canView) {
    return (
      <>
        <PageHeader title="Reports" />
        <ReportPermissionDenied />
      </>
    );
  }

  // Only this category's schedules and saved reports (BUG-192).
  const schedules = (schedulesQuery.data ?? []).filter((s) => inCategory(s.report_key));
  const templates = (templatesQuery.data ?? []).filter((t) => inCategory(t.report_key));
  const editInitial = editing ? (() => {
    const at = editing.next_run_at ? new Date(editing.next_run_at) : null;
    const ist = at ? new Date(at.toLocaleString("en-US", { timeZone: "Asia/Kolkata" })) : null;
    return {
      name: editing.name, frequency: editing.frequency as ScheduleFormValue["frequency"], recipients: editing.recipients,
      export_format: editing.export_format, at_time: ist ? `${String(ist.getHours()).padStart(2, "0")}:${String(ist.getMinutes()).padStart(2, "0")}` : "08:00",
      weekday: ist ? (ist.getDay() + 6) % 7 : 0, month_day: ist ? Math.min(ist.getDate(), 28) : 1,
    };
  })() : undefined;

  return (
    <>
      <PageHeader title={activeCategory?.label ?? "Reports"} />

      <div className="space-y-6">
        {/* A category of one report shows it, without a tile to pick it by:
            the Overview Dashboard's lone "School Overview Dashboard" button
            only repeated the page's own name (Principal BUG-026). Reports not
            built yet have no tile (BUG-009). */}
        {builtReports.length > 1 && (
          <ReportTypeGrid
            categoryLabel={activeCategory?.label ?? "Reports"}
            reports={builtReports}
            activeKey={selectedKey}
            onSelect={(key) => void selectAndRun(key)}
          />
        )}

        <div ref={reportRef} className="scroll-mt-24 space-y-6">

        {selectedReport && selectedReport.live === false ? (
          <p className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-800">
            {builtReports.length === 0
              ? <>The reports in {activeCategory?.label ?? "this category"} are not built yet, so there is nothing to show here.</>
              : <>{selectedReport.title} is not built yet, so there is nothing to show. The other reports in {activeCategory?.label ?? "this category"} are ready.</>}
          </p>
        ) : selectedReport && (
          <ReportFilterPanel
            filters={selectedReport.filters}
            values={filterValues}
            onChange={(key, value) => setFilterValues((prev) => ({ ...prev, [key]: value, ...(key === "academic_year" ? { class_id: "", section_id: "", exam: "" } : key === "class_id" ? { section_id: "", exam: "" } : {}) }))}
            generating={runMut.isPending && !printingRef.current}
            choices={choices}
            applyMode
            dirty={applying}
            onReset={() => setFilterValues(Object.fromEntries(selectedReport.filters.map((f) => [f, ""])))}
          />
        )}

        {selectedReport?.live === false ? null : runMut.isPending && !report ? (
          <ReportLoading />
        ) : runError ? (
          <ReportErrorState message={runError} onRetry={() => void generate()} />
        ) : report ? (
          <div className="space-y-6">
            {/* Picking a report shows it at once, for the whole school; a
                filter picked above narrows it straight away (BUG-034). */}
            {autoShown && (selectedReport?.filters.length ?? 0) > 0 && !dirty && Object.keys(report.filtersApplied ?? {}).length === 0 && (
              <p className="rounded-xl bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
                Shown for the whole school. Pick a filter above to narrow it.
              </p>
            )}
            <ReportPreviewHeader
              report={report} onExport={(f) => { if (f !== "csv") void onExport(f); }} onPrint={() => void printReport()}
              formats={["excel"]} printLabel="Print / PDF"
              // Nothing to download or print is said, and the buttons are off (BUG-279).
              emptyReason={!dirty && !reportHasData(report) ? "Nothing to download or print: this report has no data for these filters." : null}
              filterLabels={filterWords(report.filtersApplied)}
              busy={preparing}
              onSchedule={() => { setEditing(null); setModalError(null); setModal("schedule"); }} onSaveTemplate={() => { setEditingTpl(null); setModalError(null); setModal("template"); }}
              canExport={canExport} canConfigure={canConfigure}
            />
            <ReportSummaryCards cards={report.summary} />
            <ReportCharts charts={report.charts} />
            {/* A Metric / Value table holding exactly the cards above said each
                number twice (BUG-174); it still goes into the Excel export. Rows
                can be sorted, searched and narrowed by their own values (BUG-235). */}
            {!mirrorsSummary(report) && <ReportDataTable columns={report.columns} rows={report.rows} interactive onView={onView} />}
          </div>
        ) : (
          <ReportEmptyState body="Pick a report to see it. It opens for the whole school, and its filters narrow it." />
        )}
        </div>

        <SavedTemplatesTable
          rows={templates}
          titleOf={titleOf}
          filtersText={wordsText}
          onApply={(t) => void applySaved(t)}
          onEdit={canConfigure ? (t) => { setEditingTpl(t); setModalError(null); setModal("template"); } : undefined}
          onDelete={canConfigure ? (id, name) => setConfirmDel({ kind: "template", id, name }) : undefined}
          busyId={deleteTemplateMut.isPending ? deleteTemplateMut.variables : updateTemplateMut.isPending ? updateTemplateMut.variables?.id : null}
        />
        <ScheduledReportsTable
          rows={schedules}
          titleOf={titleOf}
          onDelete={canConfigure ? (id, name) => setConfirmDel({ kind: "schedule", id, name }) : undefined}
          onEdit={canConfigure ? (r) => { setEditing(schedules.find((s) => s.id === r.id) ?? null); setModalError(null); setModal("schedule"); } : undefined}
          onToggle={canConfigure ? (r) => toggleMut.mutate({ id: r.id, status: r.status }) : undefined}
          busyId={toggleMut.isPending ? toggleMut.variables?.id : deleteScheduleMut.isPending ? deleteScheduleMut.variables : null}
        />
        <RecentReportsTable rows={auditRows} titleOf={titleOf} actorOf={actorOf} hasMore={auditMore} onMore={() => moreAudit.mutate()} loadingMore={moreAudit.isPending}
          filtered={Object.values(auditFilter).some(Boolean)}
          toolbar={
            <div className="flex flex-wrap items-end gap-2 text-xs">
              <select aria-label="Report" value={auditFilter.report_key} onChange={(e) => setAuditFilter({ ...auditFilter, report_key: e.target.value })} className="rounded-lg border border-slate-200 px-2 py-1.5">
                <option value="">All reports</option>
                {builtReports.map((r) => <option key={r.key} value={r.key}>{r.title}</option>)}
              </select>
              <select aria-label="Action" value={auditFilter.action} onChange={(e) => setAuditFilter({ ...auditFilter, action: e.target.value })} className="rounded-lg border border-slate-200 px-2 py-1.5">
                <option value="">All actions</option>
                {Object.entries(REPORT_ACTION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <input type="date" aria-label="From" value={auditFilter.date_from} max={auditFilter.date_to || undefined} onChange={(e) => setAuditFilter({ ...auditFilter, date_from: e.target.value })} className="rounded-lg border border-slate-200 px-2 py-1" />
              <input type="date" aria-label="To" value={auditFilter.date_to} min={auditFilter.date_from || undefined} onChange={(e) => setAuditFilter({ ...auditFilter, date_to: e.target.value })} className="rounded-lg border border-slate-200 px-2 py-1" />
              {Object.values(auditFilter).some(Boolean) && <button type="button" data-feedback="off" onClick={() => setAuditFilter({ report_key: "", action: "", date_from: "", date_to: "" })} className="font-semibold text-brand-700 hover:underline">Clear</button>}
            </div>
          } />
      </div>

      {modal === "schedule" && (report || editing) && (
        <ScheduleReportModal
          reportTitle={editing ? editing.name : report!.title}
          initial={editInitial}
          saving={scheduleMut.isPending}
          error={modalError}
          onClose={() => { setModal(null); setEditing(null); }}
          onSubmit={(v) => scheduleMut.mutate(v)}
        />
      )}
      {modal === "template" && editingTpl ? (
        <SaveTemplateModal
          key={editingTpl.id}
          reportTitle={titleOf(editingTpl.report_key)}
          editing={{ name: editingTpl.name, filtersText: wordsText(editingTpl.filters) }}
          // Its filters can become the ones set on screen, when that is the same report.
          currentFilters={selectedKey === editingTpl.report_key ? wordsText(cleanFilters(filterValues)) : undefined}
          saving={updateTemplateMut.isPending} error={modalError}
          onClose={() => { setModal(null); setEditingTpl(null); }}
          onSubmit={(name, replace) => updateTemplateMut.mutate({ id: editingTpl.id, name, ...(replace ? { filters: cleanFilters(filterValues) } : {}) })}
        />
      ) : modal === "template" && report ? (
        <SaveTemplateModal reportTitle={report.title} saving={templateMut.isPending} error={modalError} onClose={() => setModal(null)} onSubmit={(name) => templateMut.mutate(name)} />
      ) : null}

      {confirmDel && (
        <ConfirmModal
          title={confirmDel.kind === "schedule" ? "Delete this schedule?" : "Delete this saved report?"}
          message={confirmDel.kind === "schedule"
            ? <>“{confirmDel.name}” will stop being sent. To stop it for a while instead, use Pause.</>
            : <>“{confirmDel.name}” and its filters will be removed. The report itself stays.</>}
          confirmLabel="Delete"
          tone="danger"
          busy={deleteScheduleMut.isPending || deleteTemplateMut.isPending}
          onClose={() => setConfirmDel(null)}
          onConfirm={() => {
            const c = confirmDel;
            setConfirmDel(null);
            if (c.kind === "schedule") deleteScheduleMut.mutate(c.id); else deleteTemplateMut.mutate(c.id);
          }}
        />
      )}
      <Toast message={toast} />
    </>
  );
}
