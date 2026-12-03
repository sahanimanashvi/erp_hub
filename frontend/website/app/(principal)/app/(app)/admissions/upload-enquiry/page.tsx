"use client";

import { useState } from "react";
import Link from "@principal/link";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { ArrowLeft, Download, Loader2, Upload } from "lucide-react";
import { Toast, downloadCsv, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";

const COLUMNS = ["Applicant Name", "Phone", "Email", "Class", "Academic Year", "Source", "Parent Name"];
const SOURCES = ["website", "walk_in", "referral", "campaign", "other"];

// Normalise a free-text source cell to one of the backend enum values.
function toSource(raw: string): string {
  const s = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return SOURCES.includes(s) ? s : "website";
}

// Minimal CSV parser (quotes, doubled-quotes, CRLF); a header row is dropped by the caller.
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let cur: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") { cur.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; cur.push(field); rows.push(cur); cur = []; field = ""; }
    else field += c;
  }
  if (field !== "" || cur.length) { cur.push(field); rows.push(cur); }
  return rows.filter((r) => r.some((x) => x.trim()));
}

export default function UploadEnquiryPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState("");
  // Row-level problems from the last upload ("Row 3: …"); invalid rows are never imported.
  const [errors, setErrors] = useState<string[]>([]);

  const up = useMutation({
    mutationFn: async () => {
      if (!file) throw new Error("Select a CSV file first.");
      const text = await file.text();
      // .xlsx/.xls are binary (a zip starting with "PK"); reading them as text
      // produces garbage rows and floods the importer. Ask for a real CSV instead.
      if (/\.xlsx?$/i.test(file.name) || text.slice(0, 2) === "PK" || /[\u0000-\u0008]/.test(text)) {
        throw new Error("That looks like an Excel file. Open it, choose “Save As → CSV”, then upload the .csv.");
      }
      const rows = parseCsv(text);
      const first = rows[0]?.map((x) => x.trim().toLowerCase()) ?? [];
      // The header row is required so a missing column is caught before any row is imported.
      const hasHeader = first.includes("applicant name");
      if (!hasHeader) throw new Error(`Missing header row. The first line must contain the columns: ${COLUMNS.join(", ")}.`);
      const missingCols = COLUMNS.filter((c) => !first.includes(c.toLowerCase()));
      if (missingCols.length) throw new Error(`Missing required column${missingCols.length > 1 ? "s" : ""}: ${missingCols.join(", ")}. Download the sample file for the expected layout.`);
      const col = (name: string) => first.indexOf(name.toLowerCase());
      const body = rows.slice(1);
      if (body.length > 2000) throw new Error(`That file has ${body.length} rows — please split it into batches of 2000 or fewer.`);
      let ok = 0, skipped = 0;
      const problems: string[] = [];
      body.forEach((r, i) => {
        const cell = (name: string) => (r[col(name)] ?? "").trim();
        const applicant = cell("Applicant Name"), phone = cell("Phone");
        const rowNo = i + 2; // 1-based, after the header
        if (!applicant) problems.push(`Row ${rowNo}: Applicant Name is required.`);
        if (phone && !/^[6-9]\d{9}$/.test(phone.replace(/[\s-]/g, "").replace(/^\+?91/, "")))
          problems.push(`Row ${rowNo}: "${phone}" is not a valid 10-digit Indian mobile number.`);
      });
      const badRows = new Set(problems.map((p) => Number(p.match(/^Row (\d+)/)?.[1])));
      for (let i = 0; i < body.length; i++) {
        if (badRows.has(i + 2)) { skipped++; continue; }
        const r = body[i] ?? [];
        const cell = (name: string) => (r[col(name)] ?? "").trim();
        const applicant = cell("Applicant Name"), phone = cell("Phone"), email = cell("Email"), classApplied = cell("Class"),
          academicYear = cell("Academic Year"), source = cell("Source"), parent = cell("Parent Name");
        try {
          await api.createAdmission({
            applicant_name: applicant,
            academic_year: academicYear,
            class_applied: classApplied,
            parent_name: parent,
            phone,
            email,
            source: toSource(source),
            stage: "enquiry",
          });
          ok++;
        } catch (e) {
          skipped++;
          problems.push(`Row ${i + 2}: ${e instanceof Error ? e.message : "could not be imported"}`);
        }
      }
      return { ok, skipped, problems };
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["admissions"] });
      qc.invalidateQueries({ queryKey: ["admissions-summary"] });
      setErrors(r.problems);
      setResult(`Imported ${r.ok} enquir${r.ok === 1 ? "y" : "ies"}${r.skipped ? ` · ${r.skipped} row${r.skipped === 1 ? "" : "s"} not imported` : ""} ✓`);
      notify("Upload complete ✓");
    },
    onError: (e) => { setErrors([]); setResult(e instanceof Error ? e.message : "Upload failed"); },
  });

  const sample = () =>
    downloadCsv("enquiries-sample", COLUMNS, [
      ["Aadhya Sharma", "9876543200", "aadhya@email.com", "Nursery", "2026-2027", "website", "Rohit Sharma"],
    ]);

  return (
    <div className="w-full">
      <PageTitle>{"Upload Enquiry"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center gap-3 border-b border-slate-100 pb-3">
          <Link href="/enquiries" aria-label="Back to Enquiries" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-ink-800"><ArrowLeft className="h-4 w-4" /></Link>
          <h2 className="text-base font-bold text-ink-900">Upload Enquiry</h2>
        </div>

        <label className="mb-1.5 block text-sm font-semibold text-slate-700">Select CSV File <span className="text-red-500">*</span></label>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-[280px] flex-1 items-stretch overflow-hidden rounded-xl border border-slate-200">
            <span className="flex-1 truncate px-3.5 py-2.5 text-sm text-slate-500">{file ? file.name : "Select a .csv file"}</span>
            <label className="flex cursor-pointer items-center bg-slate-100 px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-200">
              Browse…
              <input type="file" accept=".csv,text/csv" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(""); setErrors([]); }} />
            </label>
          </div>
          <button type="button" onClick={sample} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-100"><Download className="h-4 w-4" /> Download Sample</button>
        </div>
        <p className="mt-2 text-xs text-slate-400">Columns, in order: {COLUMNS.join(", ")}. Applicant Name is required — rows missing it are skipped. (.csv is parsed directly; export your Excel as CSV.)</p>

        {result && (
          <p className={`mt-4 text-sm font-semibold ${up.isError ? "text-red-600" : "text-brand-700"}`} data-testid="upload-result">
            {result} {!up.isError && <Link href="/admissions/enquiry" className="ml-1 underline underline-offset-2 hover:text-brand-800">View all enquiries →</Link>}
          </p>
        )}
        {errors.length > 0 && (
          <div className="mt-3 rounded-xl border border-red-100 bg-red-50 px-4 py-3" data-testid="upload-errors">
            <p className="text-sm font-semibold text-red-700">{errors.length} row{errors.length === 1 ? "" : "s"} could not be imported:</p>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-sm text-red-700">
              {errors.map((e, i) => <li key={i}>{e}</li>)}
            </ul>
          </div>
        )}

        <div className="mt-5 flex justify-end">
          <button type="button" onClick={() => up.mutate()} disabled={!file || up.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {up.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Upload
          </button>
        </div>
      </section>
      <Toast message={toast} />
    </div>
  );
}
