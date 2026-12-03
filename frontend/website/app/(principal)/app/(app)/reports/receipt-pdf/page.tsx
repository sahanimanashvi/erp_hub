"use client";

import { useMemo, useState } from "react";
import { api, fetchAllPages, type Receipt, type StudentRecord } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { ReportPreview } from "@principal/components/ReportPreview";
import { Sel, Lbl, DateInput, FilterCard, Radio, opts } from "@principal/components/report-filters";
import { useSessionNames, useClassNames, useSessionOptions } from "@principal/lib/academics";
import { useAuth } from "@principal/lib/auth";
import { useReportBase, fullName, fmtDate } from "@principal/lib/report-data";
import { downloadPdf, downloadXlsx, inr, num, stamp, type Cell, type PdfLine } from "@principal/lib/exports";
import { receiptNo as rcpNo } from "@principal/lib/fees";

const COLS = ["Receipt No", "Date", "Student", "Admission No", "Class", "Fee", "Amount (₹)", "Method", "Reference"];

// The receipt's number, not the payment reference (a cheque no. or UTR the
// cashier typed) — the same number every other receipt screen shows.
const receiptNo = (r: Receipt) => rcpNo(r);

// One page for the receipt download in either format: Download Receipt PDF and
// Download Receipt Details (Excel) were two menu entries for the same receipts
// (sheet round 9, BUG-47). /reports/receipt-details still opens.
const FORMATS = ["PDF", "Excel"] as const;
type Format = (typeof FORMATS)[number];
type Result = { title: string; rows: Cell[][]; file: string; lines: PdfLine[]; format: Format };

function FormatPick({ value, onChange }: { value: Format; onChange: (f: Format) => void }) {
  return (
    <div>
      <Lbl>Format</Lbl>
      <div className="flex h-[42px] items-center gap-6">
        {FORMATS.map((f) => <Radio key={f} label={f} checked={value === f} onChange={() => onChange(f)} />)}
      </div>
    </div>
  );
}

export default function ReceiptPdfPage() {
  const SESSIONS = useSessionNames();
  const SESSION_OPTS = useSessionOptions();
  const CLASSES = useClassNames();
  const [toast, notify] = useToast();
  const { activeSchool } = useAuth();
  const school = activeSchool?.school_name ?? "School";
  const slug = activeSchool?.school_slug ?? "school";
  const base = useReportBase();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [format1, setFormat1] = useState<Format>("PDF");
  const [format2, setFormat2] = useState<Format>("PDF");

  // Card 1 — Payment Receipt PDF
  const [session1, setSession1] = useState("");
  const [start1, setStart1] = useState("");
  const [end1, setEnd1] = useState("");

  // Card 2 — Student Payment Receipt PDF
  const [session2, setSession2] = useState("");
  const [klass2, setKlass2] = useState("");
  const [student2, setStudent2] = useState("");
  const [start2, setStart2] = useState("");
  const [end2, setEnd2] = useState("");

  const studentOptions = useMemo(() => {
    const list = klass2 ? base.students.filter((s) => base.classNameOf(s) === klass2) : base.students;
    return list.map((s) => ({ value: s.id, label: `${fullName(s)}${s.admission_no ? ` (${s.admission_no})` : ""}` }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base.students, klass2, base.sections, base.classes]);

  function toRows(list: Receipt[], klass?: string): Cell[][] {
    const out: Cell[][] = [];
    for (const r of list) {
      const s: StudentRecord | undefined = r.student_id ? base.studentById.get(r.student_id) : undefined;
      if (klass && base.classNameOf(s) !== klass) continue;
      out.push([receiptNo(r), fmtDate(r.created_at), r.student_name ?? (s ? fullName(s) : "—"), s?.admission_no ?? "", base.sectionLabelOf(s), r.invoice_title ?? "", num(r.amount), r.method, r.reference ?? ""]);
    }
    return out;
  }

  function pdfLines(title: string, session: string, start: string, end: string, rows: Cell[][]): PdfLine[] {
    const lines: PdfLine[] = [
      { text: school, bold: true, size: 16, gap: 6 },
      { text: title, bold: true, size: 12 },
      { text: `Session ${session} · Payments received ${start} to ${end}`, size: 9 },
      { text: `Generated ${stamp()} · ${rows.length} receipt${rows.length === 1 ? "" : "s"}`, size: 9, gap: 14 },
    ];
    if (rows.length === 0) lines.push({ text: "No receipts match these filters.", size: 10 });
    for (const r of rows) {
      lines.push(
        { text: `Receipt No: ${r[0]}    Date: ${r[1]}`, bold: true, size: 10 },
        { text: `Student: ${r[2]}${r[3] ? ` (${r[3]})` : ""}${r[4] ? `    Class: ${r[4]}` : ""}` },
        { text: `Fee: ${r[5]}` },
        { text: `Amount received: ${inr(r[6])}    Method: ${r[7]}${r[8] ? `    Reference: ${r[8]}` : ""}`, gap: 12 },
      );
    }
    return lines;
  }

  function save(r: Result) {
    if (r.format === "PDF") return downloadPdf(r.file, r.lines);
    const totals: Cell[] = ["Total", "", "", "", "", "", r.rows.reduce((s, x) => s + num(x[6]), 0), "", ""];
    downloadXlsx(r.file, [COLS, ...r.rows, ...(r.rows.length ? [totals] : [])], "Receipts");
  }

  async function generate(title: string, session: string, start: string, end: string, f: { student_id?: string; klass?: string }, name: string, format: Format) {
    const file = `${name}.${format === "PDF" ? "pdf" : "xlsx"}`;
    setBusy(true);
    try {
      const page = await fetchAllPages((l, o) => api.paymentsList(l, o, { start, end, student_id: f.student_id, status: "success" }));
      const rows = toRows(page.items, f.klass);
      const lines = pdfLines(title, session, start, end, rows);
      const r: Result = { title, rows, file, lines, format };
      setResult(r);
      save(r);
      notify(`Receipt ${format} ready · ${rows.length} receipt${rows.length === 1 ? "" : "s"}`);
    } catch {
      notify("Could not load receipts — please try again");
    } finally {
      setBusy(false);
    }
  }

  function submit1() {
    if (!session1) return notify("Please select a session");
    if (!start1) return notify("Please select a payment start date");
    if (!end1) return notify("Please select a payment end date");
    void generate("Payment Receipts", session1, start1, end1, {}, `${slug}-payment-receipts-${start1}_${end1}`, format1);
  }
  function submit2() {
    if (!session2) return notify("Please select a session");
    if (!start2) return notify("Please select a payment start date");
    if (!end2) return notify("Please select a payment end date");
    const s = student2 ? base.studentById.get(student2) : undefined;
    void generate(s ? `Payment Receipts — ${fullName(s)}` : "Student Payment Receipts", session2, start2, end2,
      { student_id: student2 || undefined, klass: klass2 || undefined },
      `${slug}-student-receipts-${s?.admission_no ?? klass2 ?? "all"}-${start2}_${end2}`.replace(/\s+/g, "-"), format2);
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Download Payment Receipts"}</PageTitle>

      <FilterCard title="Payment Receipts (PDF / Excel)" onSubmit={submit1} busy={busy}>
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div><Lbl req>Select Session</Lbl><Sel name="session1" value={session1} onChange={setSession1} options={SESSION_OPTS} placeholder="Select…" /></div>
          <div><Lbl req>Payment Start Date</Lbl><DateInput name="start1" value={start1} onChange={setStart1} placeholder="Enter Start Date" /></div>
          <div><Lbl req>Payment End Date</Lbl><DateInput name="end1" value={end1} onChange={setEnd1} placeholder="Enter End Date" /></div>
          <FormatPick value={format1} onChange={setFormat1} />
        </div>
      </FilterCard>

      <FilterCard title="Student Payment Receipts (PDF / Excel)" onSubmit={submit2} busy={busy}>
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div><Lbl req>Select Session</Lbl><Sel name="session2" value={session2} onChange={setSession2} options={SESSION_OPTS} placeholder="Select…" /></div>
          <div><Lbl>Class :</Lbl><Sel name="class2" value={klass2} onChange={(v) => { setKlass2(v); setStudent2(""); }} options={opts(CLASSES)} placeholder="Select…" /></div>
          <div><Lbl>Student :</Lbl><Sel name="student2" value={student2} onChange={setStudent2} options={studentOptions} placeholder="Select…" /></div>
        </div>
        <div className="mt-4 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div><Lbl req>Payment Start Date</Lbl><DateInput name="start2" value={start2} onChange={setStart2} placeholder="Enter Start Date" /></div>
          <div><Lbl req>Payment End Date</Lbl><DateInput name="end2" value={end2} onChange={setEnd2} placeholder="Enter End Date" /></div>
          <FormatPick value={format2} onChange={setFormat2} />
        </div>
      </FilterCard>

      {result && (
        <ReportPreview title={result.title} columns={COLS} rows={result.rows} note={`${result.format} · ${result.file}`}
          totals={result.rows.length ? ["Total", "", "", "", "", "", result.rows.reduce((s, r) => s + num(r[6]), 0), "", ""] : undefined}
          onDownload={() => save(result)} downloadLabel={`Download ${result.format} again`} />
      )}

      <Toast message={toast} />
    </div>
  );
}
