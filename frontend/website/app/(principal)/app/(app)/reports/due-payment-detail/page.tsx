"use client";

import { useState } from "react";
import { api, fetchAllPages, type Invoice } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { ReportPreview } from "@principal/components/ReportPreview";
import { Sel, Lbl, DateInput, FilterCard, Check, opts } from "@principal/components/report-filters";
import { useSessionNames, useClassNames, useSessionOptions } from "@principal/lib/academics";
import { useAuth } from "@principal/lib/auth";
import { useAllInvoices, useFeeHeads, useReportBase, fullName } from "@principal/lib/report-data";
import { downloadXlsx, num, type Cell } from "@principal/lib/exports";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { DueReportTabs } from "@principal/components/FeeTabs";

const DETAIL_COLS = ["Admission No", "Student", "Class", "Fee Head", "Due Date", "Billed (₹)", "Paid (₹)", "Outstanding (₹)", "Status"];

export default function DuePaymentDetailReportPage() {
  const SESSIONS = useSessionNames();
  const SESSION_OPTS = useSessionOptions();
  const CLASSES = useClassNames();
  const [toast, notify] = useToast();
  const { activeSchool } = useAuth();
  const slug = activeSchool?.school_slug ?? "school";
  const base = useReportBase();
  // The invoices the report is built from, loaded once and shared: the fee-head
  // filter above the form is derived from them (#520).
  const { invoices: allInvoices } = useAllInvoices();
  const feeHeads = useFeeHeads(base.feeItems, allInvoices);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ columns: string[]; rows: Cell[][]; totals: Cell[]; file: string; sheet: Cell[][] } | null>(null);

  const [session, setSession] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [klass, setKlass] = useState("");
  const [feeType, setFeeType] = useState("");
  const [prevYearDue, setPrevYearDue] = useState(true);
  const [dueWiseColumn, setDueWiseColumn] = useState(true);

  async function submit() {
    if (!session) return notify("Please select a session");
    if (!startDate) return notify("Please select fee start date");
    if (!endDate) return notify("Please select fee end date");
    setBusy(true);
    try {
      const invoices = allInvoices.length
        ? allInvoices
        : ((await fetchAllPages((l, o) => api.invoicesPage(l, o))).items as Invoice[]);
      const year = base.yearByName.get(session);
      type Line = { key: string; adm: string; name: string; cls: string; head: string; due_date: string; billed: number; paid: number; due: number; status: string };
      const lines: Line[] = [];
      for (const inv of invoices) {
        if (inv.status === "cancelled") continue;
        if (inv.due_date && (inv.due_date < startDate || inv.due_date > endDate)) continue;
        // Previous-year dues: invoices that fell due before the session began.
        if (!prevYearDue && year?.start_date && inv.due_date && inv.due_date < year.start_date) continue;
        if (!feeHeads.matches(inv, feeType)) continue;
        const s = inv.student_id ? base.studentById.get(inv.student_id) : undefined;
        if (year && s?.academic_year_id && s.academic_year_id !== year.id) continue;
        const cls = base.classNameOf(s);
        if (klass && cls !== klass) continue;
        const billed = num(inv.amount), paid = num(inv.amount_paid), due = Math.max(0, billed - paid);
        if (due <= 0) continue;
        lines.push({ key: inv.student_id ?? `name:${inv.student_name ?? inv.recipient_user_id}`, adm: s?.admission_no ?? "", name: s ? fullName(s) : inv.student_name ?? "—",
          cls: base.sectionLabelOf(s), head: inv.title, due_date: inv.due_date ?? "", billed, paid, due, status: inv.status });
      }
      lines.sort((a, b) => a.name.localeCompare(b.name) || a.head.localeCompare(b.head));

      let columns: string[];
      let rows: Cell[][];
      let totals: Cell[];
      if (dueWiseColumn) {
        // One row per student, one column per fee head (outstanding), plus the total.
        const heads = [...new Set(lines.map((l) => l.head))].sort();
        columns = ["Admission No", "Student", "Class", ...heads.map((h) => `${h} (₹)`), "Total Due (₹)"];
        const byStudent = new Map<string, { adm: string; name: string; cls: string; per: Map<string, number>; total: number }>();
        for (const l of lines) {
          const acc = byStudent.get(l.key) ?? { adm: l.adm, name: l.name, cls: l.cls, per: new Map(), total: 0 };
          acc.per.set(l.head, (acc.per.get(l.head) ?? 0) + l.due); acc.total += l.due;
          byStudent.set(l.key, acc);
        }
        rows = [...byStudent.values()].map((a) => [a.adm, a.name, a.cls, ...heads.map((h) => a.per.get(h) ?? 0), a.total]);
        totals = ["Total", `${rows.length} student${rows.length === 1 ? "" : "s"}`, "", ...heads.map((_, i) => rows.reduce((s, r) => s + num(r[3 + i]), 0)), rows.reduce((s, r) => s + num(r[3 + heads.length]), 0)];
      } else {
        columns = DETAIL_COLS;
        rows = lines.map((l) => [l.adm, l.name, l.cls, l.head, l.due_date, l.billed, l.paid, l.due, l.status]);
        totals = ["Total", `${new Set(lines.map((l) => l.key)).size} student(s)`, "", `${rows.length} fee line(s)`, "", rows.reduce((s, r) => s + num(r[5]), 0), rows.reduce((s, r) => s + num(r[6]), 0), rows.reduce((s, r) => s + num(r[7]), 0), ""];
      }
      const file = `${slug}-due-payment-detail-${startDate}_${endDate}${klass ? `-${klass}` : ""}.xlsx`.replace(/\s+/g, "-");
      const sheet: Cell[][] = [columns, ...rows, ...(rows.length ? [totals] : [])];
      setResult({ columns, rows, totals, file, sheet });
      downloadXlsx(file, sheet, "Due Detail");
      notify(`Due detail Excel ready · ${rows.length} row${rows.length === 1 ? "" : "s"}`);
    } catch {
      notify("Could not load invoices — please try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Download Due Detail Payment Excel"}</PageTitle>
      <DueReportTabs current="detail" />

      <FilterCard title="Due Payment Detail Preview/Excel" onSubmit={submit} busy={busy}>
        <div className="grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Select Session</Lbl><Sel name="session" value={session} onChange={setSession} options={SESSION_OPTS} placeholder="Select…" /></div>
          <div><Lbl req>Fee Start Date</Lbl><DateInput name="start" value={startDate} onChange={setStartDate} placeholder="Enter Start Date" /></div>
          <div><Lbl req>Fee End Date</Lbl><DateInput name="end" value={endDate} onChange={setEndDate} placeholder="Enter End Date" /></div>
        </div>
        <div className="mt-4 grid items-end gap-4 lg:grid-cols-3">
          <div><Lbl>Class</Lbl><Sel name="class" value={klass} onChange={setKlass} options={opts(CLASSES)} placeholder="Select…" /></div>
          <div><Lbl>Fee Payment Type Filter</Lbl><Sel name="feeType" value={feeType} onChange={setFeeType} options={opts(feeHeads.names)} placeholder="All fee heads" /></div>
          <div className="flex flex-col justify-end gap-2.5">
            <Check label="All Previous Year Due Include" checked={prevYearDue} onChange={() => setPrevYearDue((v) => !v)} />
            <Check label="Due Wise Column Data" checked={dueWiseColumn} onChange={() => setDueWiseColumn((v) => !v)} />
          </div>
        </div>
      </FilterCard>

      {result && (
        <ReportPreview title="Due payment detail" columns={result.columns} rows={result.rows} totals={result.rows.length ? result.totals : undefined} note={result.file}
          onDownload={() => downloadXlsx(result.file, result.sheet, "Due Detail")} downloadLabel="Download Excel again" />
      )}

      <Toast message={toast} />
    </div>
  );
}
