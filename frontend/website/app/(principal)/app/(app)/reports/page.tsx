"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  Download, Printer, CreditCard, Users, CalendarCheck, Wallet, FileSpreadsheet,
} from "lucide-react";
import { api, fetchAllPages } from "@skolar/api";
import { Card, PageHeader, Spinner } from "@principal/components/ui";
import { useAuth } from "@principal/lib/auth";
import { printIsolated } from "@principal/lib/print";

const inr = (n: number | string | null | undefined) => "₹" + Math.round(Number(n ?? 0)).toLocaleString("en-IN");
const num = (n: string | number | null | undefined) => Number(n ?? 0);
// The school's day, not UTC's: before 05:30 IST toISOString() gave yesterday.
const todayISO = () => new Date().toLocaleDateString("en-CA");
const fmtDay = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });

/**
 * Print one report card, or all of them, and nothing else of the page
 * (Principal BUG-160, BUG-161): the cards marked `print-root` print, under a
 * header naming the school and when it was printed.
 */
function printCards(which: string | null) {
  // One print root (the isolation lays it out from the top of the sheet); the
  // cards not asked for are taken out of it while printing.
  const wrap = document.querySelector<HTMLElement>("[data-report-wrap]");
  const others = Array.from(document.querySelectorAll<HTMLElement>("[data-report]")).filter((el) => which !== null && el.dataset.report !== which);
  wrap?.classList.add("print-root");
  for (const el of others) el.classList.add("hidden");
  printIsolated();
  setTimeout(() => { wrap?.classList.remove("print-root"); for (const el of others) el.classList.remove("hidden"); }, 1000);
}

function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function toCsv(rows: unknown[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\n");
}
function downloadCsv(filename: string, rows: unknown[][]) {
  const blob = new Blob(["﻿" + toCsv(rows)], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function ReportsPage() {
  const { activeSchool } = useAuth();
  const slug = activeSchool?.school_slug ?? "school";
  const [attDate, setAttDate] = useState(todayISO());
  // The earliest day there can be attendance: the first session's start
  // (BUG-163). Nothing after today (BUG-162).
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const firstDay = useMemo(
    () => (yearsQ.data?.items ?? []).map((y) => y.start_date).filter((d): d is string => !!d).sort()[0] ?? "",
    [yearsQ.data],
  );
  const attProblem = !attDate ? "Please select a date."
    : attDate > todayISO() ? "Pick today or an earlier date."
    : firstDay && attDate < firstDay ? `Pick a date on or after ${fmtDay(firstDay)}, when the school's first session began.`
    : "";

  const feeSumQ = useQuery({ queryKey: ["rep-fee-sum"], queryFn: () => api.collectionSummary() });
  // Every row, not one oversized page. `limit` is capped at 100 by the API, so
  // asking for 500 was a 422 — these two queries returned nothing at all, which
  // showed as a roster of 0 students and left both export buttons disabled even
  // though the summary beside them counted 30 invoices.
  const invoicesQ = useQuery({ queryKey: ["rep-invoices"], queryFn: () => fetchAllPages((l, o) => api.invoicesPage(l, o)) });
  const studentsQ = useQuery({ queryKey: ["rep-students"], queryFn: () => fetchAllPages((l, o) => api.studentsPage(l, o)) });
  const sectionsQ = useQuery({ queryKey: ["rep-sections"], queryFn: () => api.sections() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const attQ = useQuery({ queryKey: ["rep-att", attDate], queryFn: () => api.attendanceSummary(attDate, "student"), enabled: !attProblem });
  const runsQ = useQuery({ queryKey: ["rep-runs"], queryFn: () => api.payrollRuns() });

  const sections = useMemo(() => sectionsQ.data?.items ?? [], [sectionsQ.data]);
  // "Class / Section", as the column is headed — the section's own name is just
  // "A", which told a reader nothing about which class the student is in.
  const sectionName = useMemo(() => {
    const classes = new Map((classesQ.data?.items ?? []).map((c) => [c.id, c.name] as const));
    const m = new Map<string, string>();
    for (const s of sections) m.set(s.id, `${classes.get(s.class_id) ?? ""} ${s.name}`.trim());
    return (id: string | null) => (id ? m.get(id) ?? "" : "");
  }, [sections, classesQ.data]);

  const feeSum = feeSumQ.data;
  const att = attProblem ? undefined : attQ.data;
  const runs = runsQ.data ?? [];
  const students = studentsQ.data?.items ?? [];
  const invoices = invoicesQ.data?.items ?? [];
  // How many sections the roster actually reaches into. A pupil with no section
  // is on the roll but in no section, so they add nothing to this count.
  const rosterSections = useMemo(
    () => new Set(students.map((s) => s.section_id).filter(Boolean)).size,
    [students],
  );

  function exportFees() {
    const rows: unknown[][] = [["Student", "Invoice", "Amount", "Paid", "Outstanding", "Status", "Due date"]];
    // Live invoices only — the card's Billed/Collected/Outstanding and its
    // invoice count come from the collection summary, which excludes cancelled
    // invoices, so the file must too or its row count disagrees with the card.
    for (const i of invoices) if (i.status !== "cancelled") rows.push([i.student_name ?? "—", i.title, num(i.amount), num(i.amount_paid), num(i.amount) - num(i.amount_paid), i.status, i.due_date ?? ""]);
    downloadCsv(`${slug}-fee-collection.csv`, rows);
  }
  function exportStudents() {
    const rows: unknown[][] = [["Admission No", "Name", "Class / Section", "Roll No", "Gender", "Date of Birth", "Status"]];
    for (const s of students) rows.push([s.admission_no, `${s.first_name} ${s.last_name ?? ""}`.trim(), sectionName(s.section_id), s.roll_no ?? "", s.gender ?? "", s.date_of_birth ?? "", s.status]);
    downloadCsv(`${slug}-student-roster.csv`, rows);
  }
  function exportAttendance() {
    if (!att) return;
    const rows: unknown[][] = [
      ["Date", "Group", "Total", "Present", "Absent", "Late", "Present %"],
      [att.date, att.person_type, att.total, att.present, att.absent, att.late, att.present_pct],
    ];
    downloadCsv(`${slug}-attendance-${att.date}.csv`, rows);
  }
  function exportPayroll() {
    const rows: unknown[][] = [["Month", "Status", "Staff count", "Total net pay"]];
    for (const r of runs) rows.push([r.month, r.status, r.staff_count, num(r.total_net)]);
    downloadCsv(`${slug}-payroll-runs.csv`, rows);
  }

  const loading = feeSumQ.isLoading && studentsQ.isLoading && attQ.isLoading && runsQ.isLoading;
  if (loading) return <Spinner />;

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        {/* The line that says what the screen is for. PageHeader has rendered a
            subtitle since the heading moved into the top bar; this page never
            passed one, so it opened on a Print all button and four cards with
            nothing telling the reader what they were looking at (RPT-081). */}
        <PageHeader
          title="Reports & Exports"
          subtitle="Live summaries of the school's key data — download any report as CSV or print it."
        />
        <button onClick={() => printCards(null)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
          <Printer className="h-4 w-4" /> Print all
        </button>
      </div>

      <div data-report-wrap>
      {/* On paper only: whose report this is and when it was printed (BUG-160). */}
      <div className="hidden print:mb-4 print:block">
        <p className="text-lg font-bold text-ink-900">{activeSchool?.school_name ?? ""}</p>
        <p className="text-sm text-slate-600">Reports &amp; Exports · printed {new Date().toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Fee Collection */}
        <ReportCard
          icon={<CreditCard className="h-5 w-5" />} tile="bg-emerald-50 text-emerald-600"
          id="fees" title="Fee Collection" caption="Billed vs collected across all invoices"
          onExport={exportFees} exportDisabled={invoices.length === 0} loading={feeSumQ.isLoading}
          rowsLabel={`${feeSum?.invoices ?? invoices.length} invoices`}
        >
          <StatRow items={[
            { k: "Billed", v: inr(feeSum?.total_billed), c: "text-ink-900" },
            { k: "Collected", v: inr(feeSum?.total_collected), c: "text-emerald-600" },
            { k: "Outstanding", v: inr(feeSum?.outstanding), c: "text-rose-600" },
          ]} />
        </ReportCard>

        {/* Student Roster */}
        <ReportCard
          icon={<Users className="h-5 w-5" />} tile="bg-brand-50 text-brand-600"
          id="roster" title="Student Roster" caption="All enrolled students with class & admission details"
          onExport={exportStudents} exportDisabled={students.length === 0} loading={studentsQ.isLoading}
          rowsLabel={`${studentsQ.data?.meta.total ?? students.length} students`}
        >
          <StatRow items={[
            { k: "Total", v: String(studentsQ.data?.meta.total ?? students.length), c: "text-ink-900" },
            { k: "Active", v: String(students.filter((s) => s.status === "active").length), c: "text-emerald-600" },
            // The sections this roster covers, not every section the school has
            // on file. Total and Active describe the students in the export
            // beside them, and a card that then counted empty sections read
            // "3 students across 4 sections" — one of its own three numbers
            // describing something else.
            // Named for what it counts, so it is not read against U-DISE's count
            // of the session's sections (Principal BUG-167).
            { k: "Sections with students", v: String(rosterSections), c: "text-ink-900" },
          ]} />
        </ReportCard>

        {/* Attendance */}
        <ReportCard
          icon={<CalendarCheck className="h-5 w-5" />} tile="bg-blue-50 text-blue-600"
          id="attendance" title="Attendance" caption={`Student attendance for ${attDate && !attProblem ? fmtDay(attDate) : "a chosen day"}`}
          onExport={exportAttendance} exportDisabled={!att || att.total === 0} loading={!attProblem && attQ.isLoading}
          rowsLabel={att ? `${att.present_pct}% present` : "—"}
          headerExtra={
            <input type="date" value={attDate} min={firstDay || undefined} max={todayISO()} onChange={(e) => setAttDate(e.target.value)} aria-invalid={attProblem ? true : undefined} className={`rounded-lg border bg-white px-2.5 py-1.5 text-xs text-slate-700 outline-none focus:border-brand-400 print:hidden ${attProblem ? "border-rose-300" : "border-slate-200"}`} />
          }
        >
          {attProblem && <p className="mb-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700" role="alert">{attProblem}</p>}
          <StatRow items={[
            { k: "Present", v: String(att?.present ?? 0), c: "text-emerald-600" },
            { k: "Absent", v: String(att?.absent ?? 0), c: "text-rose-600" },
            { k: "Late", v: String(att?.late ?? 0), c: "text-amber-600" },
          ]} />
          {att && att.total === 0 && <p className="mt-3 text-xs text-slate-400">No attendance recorded for this date.</p>}
        </ReportCard>

        {/* Payroll */}
        <ReportCard
          icon={<Wallet className="h-5 w-5" />} tile="bg-brand-50 text-brand-600"
          id="payroll" title="Payroll Runs" caption="Monthly payroll runs and net pay totals"
          onExport={exportPayroll} exportDisabled={runs.length === 0} loading={runsQ.isLoading}
          rowsLabel={`${runs.length} run(s)`}
        >
          {runs.length === 0 ? (
            <p className="text-sm text-slate-400">No payroll has been run yet.</p>
          ) : (
            <StatRow items={[
              { k: "Latest month", v: runs[0]!.month, c: "text-ink-900" },
              { k: "Staff", v: String(runs[0]!.staff_count), c: "text-ink-900" },
              { k: "Net total", v: inr(runs[0]!.total_net), c: "text-brand-600" },
            ]} />
          )}
          {/* ₹0 for a run with staff is what the run computed: their salary
              structures held no amounts when it was made (BUG-160). */}
          {runs.length > 0 && Number(runs[0]!.total_net) === 0 && runs[0]!.staff_count > 0 && (
            <p className="mt-3 text-xs text-amber-700">This run paid ₹0: the staff in it had no salary amounts set when it was made. Set salaries under Employee Salary, then generate the month again.</p>
          )}
        </ReportCard>
      </div>
      </div>
    </>
  );
}

function ReportCard({ id, icon, tile, title, caption, children, onExport, exportDisabled, loading, rowsLabel, headerExtra }: {
  id: string; icon: React.ReactNode; tile: string; title: string; caption: string; children: React.ReactNode;
  onExport: () => void; exportDisabled?: boolean; loading?: boolean; rowsLabel?: string; headerExtra?: React.ReactNode;
}) {
  return (
    <div data-report={id} className="flex">
    <Card className="flex w-full flex-col">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${tile}`}>{icon}</span>
          <div>
            <h2 className="font-bold text-ink-900">{title}</h2>
            <p className="text-xs text-slate-500">{caption}</p>
          </div>
        </div>
        {headerExtra}
      </div>

      <div className="mt-4 flex-1">
        {loading ? <p className="py-4 text-sm text-slate-400">Loading…</p> : children}
      </div>

      <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
        <span className="inline-flex items-center gap-1.5 text-xs text-slate-400"><FileSpreadsheet className="h-3.5 w-3.5" /> {rowsLabel}</span>
        <div className="flex gap-2 print:hidden">
          {/* Each report prints on its own (BUG-161). */}
          <button onClick={() => printCards(id)} disabled={loading} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">
            <Printer className="h-4 w-4" /> Print
          </button>
          <button onClick={onExport} disabled={exportDisabled} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3.5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">
            <Download className="h-4 w-4" /> Download CSV
          </button>
        </div>
      </div>
    </Card>
    </div>
  );
}

function StatRow({ items }: { items: { k: string; v: string; c: string }[] }) {
  return (
    <div className="grid grid-cols-3 gap-3">
      {items.map((i) => (
        <div key={i.k} className="rounded-xl bg-slate-50 p-3 text-center">
          <p className={`text-lg font-bold ${i.c}`}>{i.v}</p>
          <p className="mt-0.5 text-[11px] text-slate-500">{i.k}</p>
        </div>
      ))}
    </div>
  );
}
