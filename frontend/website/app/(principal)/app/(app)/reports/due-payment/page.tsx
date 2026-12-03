"use client";

import { useState } from "react";
import { api, fetchAllPages, type Invoice } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { ReportPreview } from "@principal/components/ReportPreview";
import { Sel, Lbl, DateInput, FilterCard, Radio, opts } from "@principal/components/report-filters";
import { useSessionNames, useClassNames, useSessionOptions } from "@principal/lib/academics";
import { useAuth } from "@principal/lib/auth";
import { useAllInvoices, useFeeHeads, useReportBase, fullName } from "@principal/lib/report-data";
import { downloadXlsx, num, type Cell } from "@principal/lib/exports";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { DueReportTabs } from "@principal/components/FeeTabs";

const COLS = ["Admission No", "Student", "Class", "Invoices", "Billed (₹)", "Paid (₹)", "Outstanding (₹)"];

export default function DuePaymentReportPage() {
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
  const [result, setResult] = useState<{ rows: Cell[][]; totals: Cell[]; file: string; sheet: Cell[][] } | null>(null);

  const [session, setSession] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [klass, setKlass] = useState("");
  const [feeType, setFeeType] = useState("");
  const [payMode, setPayMode] = useState<"due" | "both">("due");

  async function submit() {
    if (!session) return notify("Please select a session");
    if (!startDate) return notify("Please select fee start date");
    if (!endDate) return notify("Please select fee end date");
    setBusy(true);
    try {
      const invoices = allInvoices.length
        ? allInvoices
        : ((await fetchAllPages((l, o) => api.invoicesPage(l, o))).items as Invoice[]);
      const yearId = base.yearByName.get(session)?.id;
      type Acc = { adm: string; name: string; cls: string; n: number; billed: number; paid: number; due: number };
      const byStudent = new Map<string, Acc>();
      for (const inv of invoices) {
        if (inv.status === "cancelled") continue;
        // Fee window: invoices falling due in the range (undated invoices are kept).
        if (inv.due_date && (inv.due_date < startDate || inv.due_date > endDate)) continue;
        if (!feeHeads.matches(inv, feeType)) continue;
        const s = inv.student_id ? base.studentById.get(inv.student_id) : undefined;
        if (yearId && s?.academic_year_id && s.academic_year_id !== yearId) continue;
        const cls = base.classNameOf(s);
        if (klass && cls !== klass) continue;
        const billed = num(inv.amount), paid = num(inv.amount_paid), due = Math.max(0, billed - paid);
        if (payMode === "due" && due <= 0) continue;
        const key = inv.student_id ?? `name:${inv.student_name ?? inv.recipient_user_id}`;
        const acc = byStudent.get(key) ?? { adm: s?.admission_no ?? "", name: s ? fullName(s) : inv.student_name ?? "—", cls: base.sectionLabelOf(s), n: 0, billed: 0, paid: 0, due: 0 };
        acc.n += 1; acc.billed += billed; acc.paid += paid; acc.due += due;
        byStudent.set(key, acc);
      }
      const rows: Cell[][] = [...byStudent.values()]
        .sort((a, b) => b.due - a.due || a.name.localeCompare(b.name))
        .map((a) => [a.adm, a.name, a.cls, a.n, a.billed, a.paid, a.due]);
      const totals: Cell[] = ["Total", `${rows.length} student${rows.length === 1 ? "" : "s"}`, "",
        rows.reduce((s, r) => s + num(r[3]), 0), rows.reduce((s, r) => s + num(r[4]), 0), rows.reduce((s, r) => s + num(r[5]), 0), rows.reduce((s, r) => s + num(r[6]), 0)];
      const file = `${slug}-due-payments-${startDate}_${endDate}${klass ? `-${klass}` : ""}.xlsx`.replace(/\s+/g, "-");
      const sheet: Cell[][] = [COLS, ...rows, ...(rows.length ? [totals] : [])];
      setResult({ rows, totals, file, sheet });
      downloadXlsx(file, sheet, "Due Payments");
      notify(`Due payment Excel ready · ${rows.length} student${rows.length === 1 ? "" : "s"}`);
    } catch {
      notify("Could not load invoices — please try again");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Fee Defaulters"}</PageTitle>
      <DueReportTabs current="all" />

      {/* Named for the report it makes. This read "Payment Receipt
          Preview/Excel", copied from the receipt pages, on the one screen that
          lists what is still OWED — so the card above the filters contradicted
          the page title, the toast, the Excel file name and every column in
          it. The sister page next door already uses this shape: "Due Payment
          Detail Preview/Excel". */}
      <FilterCard title="Fee Defaulters Preview/Excel" onSubmit={submit} busy={busy}>
        <div className="grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Select Session</Lbl><Sel name="session" value={session} onChange={setSession} options={SESSION_OPTS} placeholder="Select…" /></div>
          <div><Lbl req>Fee Start Date</Lbl><DateInput name="start" value={startDate} onChange={setStartDate} placeholder="Enter Start Date" /></div>
          <div><Lbl req>Fee End Date</Lbl><DateInput name="end" value={endDate} onChange={setEndDate} placeholder="Enter End Date" /></div>
        </div>
        <div className="mt-4 grid items-end gap-4 lg:grid-cols-3">
          <div><Lbl>Class</Lbl><Sel name="class" value={klass} onChange={setKlass} options={opts(CLASSES)} placeholder="Select…" /></div>
          <div><Lbl>Fee Payment Type Filter</Lbl><Sel name="feeType" value={feeType} onChange={setFeeType} options={opts(feeHeads.names)} placeholder="All fee heads" /></div>
          <div className="flex flex-col justify-end gap-2.5 lg:items-end">
            <Radio label="Only Due Payment" checked={payMode === "due"} onChange={() => setPayMode("due")} />
            <Radio label="Both Due And Paid Payment" checked={payMode === "both"} onChange={() => setPayMode("both")} />
          </div>
        </div>
      </FilterCard>

      {result && (
        <ReportPreview title="Due payments" columns={COLS} rows={result.rows} totals={result.rows.length ? result.totals : undefined} note={result.file}
          onDownload={() => downloadXlsx(result.file, result.sheet, "Due Payments")} downloadLabel="Download Excel again" />
      )}

      <Toast message={toast} />
    </div>
  );
}
