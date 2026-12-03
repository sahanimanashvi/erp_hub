"use client";

import { useMemo, useState } from "react";
import { api, fetchAllPages, type Receipt, type StudentRecord } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { ReportPreview } from "@principal/components/ReportPreview";
import { Sel, Lbl, DateInput, FilterCard, opts } from "@principal/components/report-filters";
import { useSessionNames, useClassNames, useSessionOptions } from "@principal/lib/academics";
import { useAuth } from "@principal/lib/auth";
import { useReportBase, fullName, fmtDate } from "@principal/lib/report-data";
import { downloadXlsx, num, type Cell } from "@principal/lib/exports";
import { receiptNo as rcpNo } from "@principal/lib/fees";

const COLS = ["Receipt No", "Student", "Admission No", "Class", "Fee", "Amount (₹)", "Method", "Paid On", "Reverted On"];

// The receipt's number, not the payment reference — see lib/fees receiptNo.
const receiptNo = (r: Receipt) => rcpNo(r);

export default function ReceiptRevertPage() {
  const SESSIONS = useSessionNames();
  const SESSION_OPTS = useSessionOptions();
  const CLASSES = useClassNames();
  const [toast, notify] = useToast();
  const { activeSchool } = useAuth();
  const slug = activeSchool?.school_slug ?? "school";
  const base = useReportBase();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ title: string; rows: Cell[][]; file: string; sheet: Cell[][] } | null>(null);

  // Card 1 — Revert Payment Receipt Preview/Excel
  const [session1, setSession1] = useState("");
  const [start1, setStart1] = useState("");
  const [end1, setEnd1] = useState("");

  // Card 2 — Student Revert Payment Receipt Preview/Excel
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

  const totalsOf = (rows: Cell[][]): Cell[] => ["Total", `${rows.length} receipt${rows.length === 1 ? "" : "s"}`, "", "", "", rows.reduce((s, r) => s + num(r[5]), 0), "", "", ""];

  async function generate(title: string, start: string, end: string, f: { student_id?: string; klass?: string }, stem: string) {
    setBusy(true);
    try {
      const page = await fetchAllPages((l, o) => api.paymentsList(l, o, { start, end, student_id: f.student_id, status: "reverted" }));
      const rows: Cell[][] = [];
      for (const r of page.items) {
        const s: StudentRecord | undefined = r.student_id ? base.studentById.get(r.student_id) : undefined;
        if (f.klass && base.classNameOf(s) !== f.klass) continue;
        rows.push([receiptNo(r), r.student_name ?? (s ? fullName(s) : "—"), s?.admission_no ?? "", base.sectionLabelOf(s), r.invoice_title ?? "", num(r.amount), r.method, fmtDate(r.created_at), fmtDate(r.updated_at ?? r.created_at)]);
      }
      const file = `${stem}.xlsx`;
      const sheet: Cell[][] = [COLS, ...rows, ...(rows.length ? [totalsOf(rows)] : [])];
      setResult({ title, rows, file, sheet });
      downloadXlsx(file, sheet, "Reverted Receipts");
      notify(`Revert report ready · ${rows.length} receipt${rows.length === 1 ? "" : "s"}`);
    } catch {
      notify("Could not load reverted receipts — please try again");
    } finally {
      setBusy(false);
    }
  }

  function submit1() {
    if (!session1) return notify("Please select a session");
    if (!start1) return notify("Please select a payment start date");
    if (!end1) return notify("Please select a payment end date");
    void generate("Reverted payment receipts", start1, end1, {}, `${slug}-reverted-receipts-${start1}_${end1}`);
  }
  function submit2() {
    if (!session2) return notify("Please select a session");
    if (!start2) return notify("Please select a payment start date");
    if (!end2) return notify("Please select a payment end date");
    const s = student2 ? base.studentById.get(student2) : undefined;
    void generate(s ? `Reverted receipts — ${fullName(s)}` : "Student reverted receipts", start2, end2,
      { student_id: student2 || undefined, klass: klass2 || undefined },
      `${slug}-reverted-receipts-${s?.admission_no ?? klass2 ?? "all"}-${start2}_${end2}`.replace(/\s+/g, "-"));
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Cancelled Receipts"}</PageTitle>

      <FilterCard title="Cancelled Receipts Preview/Excel" onSubmit={submit1} busy={busy}>
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div><Lbl req>Select Session</Lbl><Sel name="session1" value={session1} onChange={setSession1} options={SESSION_OPTS} placeholder="Select…" /></div>
          <div><Lbl req>Payment Start Date</Lbl><DateInput name="start1" value={start1} onChange={setStart1} placeholder="Enter Start Date" /></div>
          <div><Lbl req>Payment End Date</Lbl><DateInput name="end1" value={end1} onChange={setEnd1} placeholder="Enter End Date" /></div>
        </div>
      </FilterCard>

      <FilterCard title="Student Cancelled Receipts Preview/Excel" onSubmit={submit2} busy={busy}>
        <div className="grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div><Lbl req>Select Session</Lbl><Sel name="session2" value={session2} onChange={setSession2} options={SESSION_OPTS} placeholder="Select…" /></div>
          <div><Lbl>Class :</Lbl><Sel name="class2" value={klass2} onChange={(v) => { setKlass2(v); setStudent2(""); }} options={opts(CLASSES)} placeholder="Select…" /></div>
          <div><Lbl>Student :</Lbl><Sel name="student2" value={student2} onChange={setStudent2} options={studentOptions} placeholder="Select…" /></div>
        </div>
        <div className="mt-4 grid items-end gap-4 sm:grid-cols-2">
          <div><Lbl req>Payment Start Date</Lbl><DateInput name="start2" value={start2} onChange={setStart2} placeholder="Enter Start Date" /></div>
          <div><Lbl req>Payment End Date</Lbl><DateInput name="end2" value={end2} onChange={setEnd2} placeholder="Enter End Date" /></div>
        </div>
      </FilterCard>

      {result && (
        <ReportPreview title={result.title} columns={COLS} rows={result.rows} totals={result.rows.length ? totalsOf(result.rows) : undefined} note={result.file}
          onDownload={() => downloadXlsx(result.file, result.sheet, "Reverted Receipts")} downloadLabel="Download Excel again" />
      )}

      <Toast message={toast} />
    </div>
  );
}
