"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "@super-admin/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type ReportResult } from "@skolar/api";
import {
  ReportTypeGrid, ReportFilterPanel, ReportSummaryCards, ReportCharts,
  ReportDataTable, ReportPreviewHeader, ScheduleReportModal, SaveTemplateModal,
  ScheduledReportsTable, SavedTemplatesTable, RecentReportsTable, ReportEmptyState,
  ReportPermissionDenied, ReportErrorState, ReportLoading, SetupToast, useSetupToast,
  type ScheduleFormValue,
} from "@skolar/ui";
import { usePermissions } from "@super-admin/lib/permissions";
import { FormModal } from "@super-admin/components/actions";
import { Download } from "lucide-react";

// "Excel" is deliberately not offered. The export route builds CSV for every
// format it accepts (`ext = "csv"` either way) and names the file .csv, so
// choosing Excel downloaded a CSV that had merely been labelled with an Excel
// MIME type. CSV opens in Excel; a menu entry that implies .xlsx does not.
type ExportFmt = "csv" | "pdf";
const FMT_LABEL: Record<ExportFmt, string> = { csv: "CSV", pdf: "PDF" };
const LABEL_FMT: Record<string, ExportFmt> = { CSV: "csv", PDF: "pdf" };
const SUPPORTED_FORMATS = ["csv", "pdf"] as const;

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

function cleanFilters(values: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) { const t = v.trim(); if (t) out[k] = t; }
  return out;
}

export default function ReportsPage() {
  const params = useParams();
  const routeCategory = (Array.isArray(params.category) ? params.category[0] : params.category) || "platform_overview";
  const { can } = usePermissions();
  const canView = can("reports.view");
  const canExport = can("reports.export");
  const canConfigure = can("reports.configure");

  const qc = useQueryClient();
  const [toast, notify] = useSetupToast();
  const [activeKey, setActiveKey] = useState<string | null>(null);
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [result, setResult] = useState<ReportResult | null>(null);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [exportFmt, setExportFmt] = useState<ExportFmt | null>(null); // non-null => download popup open

  const catalogQ = useQuery({ queryKey: ["reports", "catalog"], queryFn: () => api.reportsCatalog(), enabled: canView });
  const schedulesQ = useQuery({ queryKey: ["reports", "schedules"], queryFn: () => api.reportSchedules(), enabled: canView });
  const auditQ = useQuery({ queryKey: ["reports", "audit"], queryFn: () => api.reportsAudit(), enabled: canView });
  // Saved templates were stored and then never shown anywhere — a write-only
  // feature whose records could not be re-applied or removed. They are listed
  // below, applied back onto the filter panel, and deletable.
  const templatesQ = useQuery({ queryKey: ["reports", "templates"], queryFn: () => api.reportTemplates(), enabled: canView });
  const [busySchedule, setBusySchedule] = useState<string | null>(null);
  const [busyTemplate, setBusyTemplate] = useState<string | null>(null);

  const activeCategory = useMemo(
    () => catalogQ.data?.categories.find((c) => c.key === routeCategory) ?? catalogQ.data?.categories[0] ?? null,
    [catalogQ.data, routeCategory],
  );
  // Only the reports that are built get a tile, as on the principal's Reports
  // (Principal BUG-009): one that is not built only ever said "not built yet"
  // when picked. The sidebar hides a category with none, by the same flag.
  const builtReports = useMemo(() => (activeCategory?.reports ?? []).filter((r) => r.live), [activeCategory]);
  const activeReport = useMemo(
    () => builtReports.find((r) => r.key === activeKey) ?? null,
    [builtReports, activeKey],
  );

  // Which report the newest request was for. Two runs can be in flight at once
  // — clicking one report card and then another — and without this the slower
  // first response overwrites the second, leaving the page showing one report's
  // data while the grid highlights a different one.
  const wanted = useRef<string | null>(null);
  // `auto` is a run the page made on its own: opening a category, picking a
  // tile, applying a template. The API logs only the runs someone asked for
  // with Generate, so without it every visit to Reports was a "Generated" row
  // in Recent Reports (as Principal BUG-179 was on the school side).
  const runMut = useMutation({
    mutationFn: (vars: { reportKey: string; filters: Record<string, unknown>; auto?: boolean }) => api.runReport(vars),
    onSuccess: (data, vars) => {
      if (data.reportKey === wanted.current) setResult(data);
      // A Generate is a new row in Recent Reports; show it.
      if (!vars.auto) qc.invalidateQueries({ queryKey: ["reports", "audit"] });
    },
  });

  function selectAndRun(reportKey: string) {
    setActiveKey(reportKey);
    setFilterValues({});
    setResult(null);
    wanted.current = reportKey;
    runMut.mutate({ reportKey, filters: {}, auto: true });
  }

  // Category (route) changed → auto-run its first report.
  const lastCat = useRef<string | null>(null);
  useEffect(() => {
    if (!activeCategory || lastCat.current === activeCategory.key) return;
    lastCat.current = activeCategory.key;
    const first = activeCategory.reports.find((r) => r.live);
    if (first) selectAndRun(first.key);
    else { wanted.current = null; setActiveKey(null); setResult(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCategory]);

  const handleGenerate = () => {
    if (!activeKey) return;
    wanted.current = activeKey;
    runMut.mutate({ reportKey: activeKey, filters: cleanFilters(filterValues) });
  };

  // Every download/export trigger now opens the format popup first (no instant download).
  const handleExport = (fmt: ExportFmt) => { if (result) setExportFmt(fmt); };

  // Runs only after the user confirms in the download popup.
  const runExport = async (fmt: ExportFmt) => {
    if (!result) return;
    setExportFmt(null);
    // There is no server-side PDF renderer, so "PDF" opens the browser's print
    // dialog on this page. Saying "Downloaded" was misleading — nothing is
    // downloaded unless the user chooses Save as PDF there.
    if (fmt === "pdf") {
      window.print();
      notify("Opened your print dialog — choose “Save as PDF” there.");
      // Recorded like a CSV download is; the API keeps one entry for a print
      // dialog cancelled and reopened.
      void api.reportPrinted({ reportKey: result.reportKey, filters: result.filtersApplied })
        .then(() => qc.invalidateQueries({ queryKey: ["reports", "audit"] }))
        .catch(() => {});
      return;
    }
    try {
      const job = await api.exportReport({ reportKey: result.reportKey, filters: result.filtersApplied, format: fmt });
      const blob = new Blob([job.file_content ?? ""], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a"); a.href = url; a.download = job.file_name ?? `${result.reportKey}.csv`;
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
      notify("Downloaded ✓");
      qc.invalidateQueries({ queryKey: ["reports", "audit"] });
    } catch (e) { notify(errMsg(e)); }
  };

  const scheduleMut = useMutation({
    // The day and time chosen in the modal go too: without them every schedule
    // ran at 08:00, weekly ones on Monday and monthly ones on the 1st.
    mutationFn: (v: ScheduleFormValue) =>
      api.createReportSchedule({
        report_key: result!.reportKey, name: v.name, filters: result!.filtersApplied, frequency: v.frequency,
        recipients: v.recipients, export_format: v.export_format, at_time: v.at_time, weekday: v.weekday, month_day: v.month_day,
      }),
    onSuccess: () => { setScheduleOpen(false); notify("Report scheduled"); qc.invalidateQueries({ queryKey: ["reports", "schedules"] }); qc.invalidateQueries({ queryKey: ["reports", "audit"] }); },
    onError: (e) => notify(errMsg(e)),
  });
  const templateMut = useMutation({
    mutationFn: (name: string) => api.saveReportTemplate({ name, report_key: result!.reportKey, filters: result!.filtersApplied }),
    onSuccess: () => {
      setTemplateOpen(false);
      notify("Template saved");
      qc.invalidateQueries({ queryKey: ["reports", "templates"] });
      qc.invalidateQueries({ queryKey: ["reports", "audit"] });
    },
    onError: (e) => notify(errMsg(e)),
  });
  const deleteTemplateMut = useMutation({
    mutationFn: (id: string) => api.deleteReportTemplate(id),
    onSuccess: () => { notify("Template deleted"); qc.invalidateQueries({ queryKey: ["reports", "templates"] }); },
    onError: (e) => notify(errMsg(e)),
    onSettled: () => setBusyTemplate(null),
  });
  const deleteScheduleMut = useMutation({
    mutationFn: (id: string) => api.deleteReportSchedule(id),
    onSuccess: () => { notify("Schedule removed"); qc.invalidateQueries({ queryKey: ["reports", "schedules"] }); },
    onError: (e) => notify(errMsg(e)),
    onSettled: () => setBusySchedule(null),
  });
  const runScheduleMut = useMutation({
    mutationFn: (id: string) => api.runReportScheduleNow(id),
    onSuccess: (row) => {
      // Report what actually happened. A schedule that generates but cannot
      // deliver (no SMTP configured, a bad recipient) comes back "partial" with
      // the reason, and saying "Sent ✓" over the top of that would be a lie.
      const status = row.last_status ?? "unknown";
      notify(status === "ok" ? "Ran and delivered ✓" : `Ran — ${row.last_error ?? status}`);
      qc.invalidateQueries({ queryKey: ["reports", "schedules"] });
      qc.invalidateQueries({ queryKey: ["reports", "audit"] });
    },
    onError: (e) => notify(errMsg(e)),
    onSettled: () => setBusySchedule(null),
  });

  /** Re-apply a saved template: select its report, restore its filters, run it. */
  function applyTemplate(t: { name: string; report_key: string; filters: Record<string, unknown> }) {
    const values: Record<string, string> = {};
    for (const [k, v] of Object.entries(t.filters ?? {})) values[k] = String(v ?? "");
    setActiveKey(t.report_key);
    setFilterValues(values);
    setResult(null);
    wanted.current = t.report_key;
    runMut.mutate({ reportKey: t.report_key, filters: cleanFilters(values), auto: true });
    notify(`Applied template “${t.name}”`);
  }

  const Header = () => (
    <div>
      <h1 className="text-2xl font-bold tracking-tight text-ink-900">{activeCategory?.label ?? "Platform Reports"}</h1>
      <p className="mt-1 text-sm text-slate-500">Platform-scoped analytics across every tenant — generate, export, schedule, and audit.</p>
    </div>
  );

  if (!canView) return (<><Header /><div className="mt-6"><ReportPermissionDenied /></div></>);

  return (
    <>
      <Header />
      <div className="mt-6 space-y-6">
        {catalogQ.isError ? (
            <ReportErrorState message={errMsg(catalogQ.error)} onRetry={() => catalogQ.refetch()} />
          ) : (
            <>
              <ReportTypeGrid
                categoryLabel={activeCategory?.label ?? "Platform Reports"}
                reports={builtReports}
                activeKey={activeKey}
                onSelect={(key) => selectAndRun(key)}
              />
              {activeReport && (
                <ReportFilterPanel filters={activeReport.filters} values={filterValues}
                  onChange={(key, value) => setFilterValues((prev) => ({ ...prev, [key]: value }))}
                  onGenerate={handleGenerate} generating={runMut.isPending} />
              )}
              {activeCategory && builtReports.length === 0 ? (
                <p className="rounded-2xl border border-slate-200 bg-white px-5 py-8 text-center text-sm text-slate-500">
                  The reports in {activeCategory.label} are not built yet, so there is nothing to show here.
                </p>
              ) : runMut.isPending ? <ReportLoading />
                : runMut.isError ? <ReportErrorState message={errMsg(runMut.error)} onRetry={handleGenerate} />
                : result ? (
                  <>
                    <ReportPreviewHeader report={result} formats={SUPPORTED_FORMATS}
                      onExport={(fmt) => handleExport(fmt as ExportFmt)} onPrint={() => handleExport("pdf")}
                      onSchedule={() => setScheduleOpen(true)} onSaveTemplate={() => setTemplateOpen(true)}
                      canExport={canExport} canConfigure={canConfigure} />
                    <ReportSummaryCards cards={result.summary} />
                    <ReportCharts charts={result.charts} />
                    <ReportDataTable columns={result.columns} rows={result.rows} />
                  </>
                ) : <ReportEmptyState />}
              <ScheduledReportsTable
                rows={schedulesQ.data ?? []}
                busyId={busySchedule}
                onRunNow={canConfigure ? (id) => { setBusySchedule(id); runScheduleMut.mutate(id); } : undefined}
                // Deleting a schedule removes a recurring delivery other people
                // may be relying on, and it used to happen on one unguarded
                // click. It asks now, like every other destructive control.
                onDelete={canConfigure ? (id, name) => {
                  if (!window.confirm(`Delete the schedule “${name}”?\n\nIt stops being generated and delivered. This cannot be undone.`)) return;
                  setBusySchedule(id);
                  deleteScheduleMut.mutate(id);
                } : undefined}
              />
              <SavedTemplatesTable
                rows={templatesQ.data ?? []}
                busyId={busyTemplate}
                onApply={applyTemplate}
                onDelete={canConfigure ? (id, name) => {
                  if (!window.confirm(`Delete the template “${name}”?\n\nThis cannot be undone.`)) return;
                  setBusyTemplate(id);
                  deleteTemplateMut.mutate(id);
                } : undefined}
              />
              <RecentReportsTable rows={auditQ.data ?? []} />
            </>
          )}
      </div>

      {scheduleOpen && result && (
        <ScheduleReportModal reportTitle={result.title} saving={scheduleMut.isPending} onClose={() => setScheduleOpen(false)} onSubmit={(v) => scheduleMut.mutate(v)} />
      )}
      {templateOpen && result && (
        <SaveTemplateModal reportTitle={result.title} saving={templateMut.isPending} onClose={() => setTemplateOpen(false)} onSubmit={(name) => templateMut.mutate(name)} />
      )}
      {exportFmt && result && (
        <FormModal
          title="Download report"
          subtitle={`${result.title} — ${result.rows.length} row${result.rows.length === 1 ? "" : "s"} ready to export. Choose a format to download.`}
          fields={[{ name: "format", label: "Format", type: "select", options: ["CSV", "PDF"], defaultValue: FMT_LABEL[exportFmt], required: true }]}
          submitLabel="Download"
          submitIcon={<Download className="h-4 w-4" />}
          onClose={() => setExportFmt(null)}
          onSubmit={(v) => runExport(LABEL_FMT[v.format ?? ""] ?? "csv")}
        />
      )}
      <SetupToast message={toast} />
    </>
  );
}
