"use client";

import { useState } from "react";
import { Toast, useToast } from "@principal/components/actions";
import { ReportPreview } from "@principal/components/ReportPreview";
import { Sel, Lbl, DateInput, FilterCard, opts } from "@principal/components/report-filters";
import { useSessionNames, useClassNames, useSessionOptions } from "@principal/lib/academics";
import { useAuth } from "@principal/lib/auth";
import { useReportBase, fullName, fmtDate } from "@principal/lib/report-data";
import { downloadXlsx, type Cell } from "@principal/lib/exports";
import { PageTitle } from "@principal/components/shell/PageTitle";

const COLS = ["Admission No", "Name", "Class / Section", "Roll No", "Gender", "Date of Birth", "Admission Date", "Status"];

export default function NewAdmissionReportPage() {
  const SESSIONS = useSessionNames();
  const SESSION_OPTS = useSessionOptions();
  const CLASSES = useClassNames();
  const [toast, notify] = useToast();
  const { activeSchool } = useAuth();
  const slug = activeSchool?.school_slug ?? "school";
  const base = useReportBase();
  const [result, setResult] = useState<{ rows: Cell[][]; file: string; sheet: Cell[][] } | null>(null);

  const [session, setSession] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [klass, setKlass] = useState("");

  function submit() {
    if (!session) return notify("Please select a session");
    if (!startDate) return notify("Please select admission start date");
    if (!endDate) return notify("Please select admission end date");
    if (base.loading) return notify("Still loading the roster — try again in a moment");
    const yearId = base.yearByName.get(session)?.id;
    const rows: Cell[][] = [];
    for (const s of base.students) {
      // The admission date as recorded; for a student created through the
      // portal that is the day the record was made.
      const admitted = s.orig_admission_date ?? fmtDate(s.created_at);
      if (!admitted || admitted < startDate || admitted > endDate) continue;
      if (yearId && s.academic_year_id && s.academic_year_id !== yearId) continue;
      if (klass && base.classNameOf(s) !== klass) continue;
      rows.push([s.admission_no, fullName(s), base.sectionLabelOf(s), s.roll_no ?? "", s.gender ?? "", s.date_of_birth ?? "", admitted, s.status]);
    }
    rows.sort((a, b) => String(b[6]).localeCompare(String(a[6])) || String(a[1]).localeCompare(String(b[1])));
    const file = `${slug}-new-admissions-${startDate}_${endDate}${klass ? `-${klass}` : ""}.xlsx`.replace(/\s+/g, "-");
    const sheet: Cell[][] = [COLS, ...rows];
    setResult({ rows, file, sheet });
    downloadXlsx(file, sheet, "New Admissions");
    notify(`Admission report ready · ${rows.length} student${rows.length === 1 ? "" : "s"}`);
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"New Admission Report"}</PageTitle>

      <FilterCard title="Admission Report Download" onSubmit={submit} busy={base.loading}>
        <div className="grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Select Session</Lbl><Sel name="session" value={session} onChange={setSession} options={SESSION_OPTS} placeholder="Select…" /></div>
          <div><Lbl req>Admission Start Date</Lbl><DateInput name="start" value={startDate} onChange={setStartDate} placeholder="Enter Start Date" /></div>
          <div><Lbl req>Admission End Date</Lbl><DateInput name="end" value={endDate} onChange={setEndDate} placeholder="Enter End Date" /></div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div><Lbl>Class</Lbl><Sel name="class" value={klass} onChange={setKlass} options={opts(CLASSES)} placeholder="Select…" /></div>
        </div>
      </FilterCard>

      {result && (
        <ReportPreview title="New admissions" columns={COLS} rows={result.rows} note={result.file}
          onDownload={() => downloadXlsx(result.file, result.sheet, "New Admissions")} downloadLabel="Download Excel again" />
      )}

      <Toast message={toast} />
    </div>
  );
}
