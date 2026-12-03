"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError } from "@skolar/api";
import { AlertTriangle, ArrowLeft, CheckCircle2, Download, Loader2, Upload } from "lucide-react";
import { Toast, downloadCsv, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";

const COLUMNS = ["Name", "Email", "Phone", "Department", "Designation", "Employee Code"];
const REQUIRED = ["Name", "Email"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Minimal CSV parser (quotes, doubled-quotes, CRLF).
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

type RowResult = { row: number; name: string; email: string; status: "imported" | "error"; message: string };
type Summary = { imported: number; failed: number; rows: RowResult[] };

const norm = (s: string) => s.trim().toLowerCase();

export default function UploadEmployeePage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [fileErr, setFileErr] = useState("");
  const [summary, setSummary] = useState<Summary | null>(null);
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  const existing = useMemo(() => {
    const codes = new Set<string>(), emails = new Set<string>();
    for (const s of staffQ.data?.items ?? []) { codes.add(norm(s.employee_no)); if (s.email) emails.add(norm(s.email)); }
    return { codes, emails };
  }, [staffQ.data]);

  function chooseFile(f: File | null) {
    setSummary(null);
    setFileErr("");
    if (!f) { setFile(null); return; }
    const ext = f.name.toLowerCase().split(".").pop() ?? "";
    if (ext === "xlsx" || ext === "xls") {
      setFile(null);
      setFileErr(`“${f.name}” is an Excel workbook — save the sheet as CSV (File → Save As → CSV) and upload that.`);
      return;
    }
    if (ext !== "csv") {
      setFile(null);
      setFileErr(`“${f.name}” is not a CSV file. Only .csv uploads are accepted — download the sample to see the format.`);
      return;
    }
    setFile(f);
  }

  const up = useMutation({
    mutationFn: async (): Promise<Summary> => {
      if (!file) throw new Error("Select a CSV file first.");
      const rows = parseCsv(await file.text());
      if (rows.length === 0) throw new Error("The file is empty.");
      // Columns are matched by header name, so column order does not matter —
      // but every mandatory column must be present before a single row is written.
      const header = (rows[0] ?? []).map(norm);
      const col = (name: string) => header.indexOf(norm(name));
      const missing = REQUIRED.filter((c) => col(c) < 0);
      if (missing.length) throw new Error(`Missing mandatory column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}. The header row must include ${COLUMNS.join(", ")}.`);
      const body = rows.slice(1);
      if (body.length === 0) throw new Error("No employee rows found under the header.");

      const cell = (r: string[], name: string) => { const i = col(name); return i >= 0 ? (r[i] ?? "").trim() : ""; };
      // Validate everything first: a bad row is reported with its row number and
      // nothing is created for it; the other rows still import.
      const seenCodes = new Set<string>(), seenEmails = new Set<string>();
      const results: RowResult[] = [];
      const todo: { row: number; name: string; email: string; body: Record<string, unknown> }[] = [];
      body.forEach((r, i) => {
        const rowNo = i + 2; // 1-based, after the header
        const name = cell(r, "Name"), email = cell(r, "Email"), phone = cell(r, "Phone");
        const department = cell(r, "Department"), designation = cell(r, "Designation"), code = cell(r, "Employee Code");
        const problems: string[] = [];
        if (!name) problems.push("Name is required");
        if (!email) problems.push("Email is required");
        else if (!EMAIL_RE.test(email)) problems.push(`Invalid email “${email}”`);
        if (email && seenEmails.has(norm(email))) problems.push(`Duplicate email “${email}” in this file`);
        if (email && existing.emails.has(norm(email))) problems.push(`Email “${email}” already belongs to an employee`);
        if (code && seenCodes.has(norm(code))) problems.push(`Duplicate employee code “${code}” in this file`);
        if (code && existing.codes.has(norm(code))) problems.push(`Employee code “${code}” already exists`);
        if (phone && !/^\d{10}$/.test(phone.replace(/\D/g, "").slice(-10))) problems.push(`Invalid phone “${phone}”`);
        if (email) seenEmails.add(norm(email));
        if (code) seenCodes.add(norm(code));
        if (problems.length) { results.push({ row: rowNo, name: name || "—", email, status: "error", message: problems.join("; ") }); return; }
        const [firstName, ...rest] = name.split(/\s+/);
        todo.push({ row: rowNo, name, email, body: {
          employee_no: code || `IMP-${Date.now()}-${rowNo}`,
          first_name: firstName || name, last_name: rest.join(" ") || null,
          email, phone: phone || null, designation: designation || "Teacher", status: "active",
          profile: { department, source: "bulk-upload" },
        } });
      });
      let imported = 0;
      for (const t of todo) {
        try {
          await api.createStaff(t.body);
          imported++;
          results.push({ row: t.row, name: t.name, email: t.email, status: "imported", message: "Imported" });
          notify(`Importing… ${imported}/${todo.length}`);
        } catch (e) {
          const msg = e instanceof ApiClientError && e.status === 409 ? "Employee code or email already exists" : e instanceof Error ? e.message : "Could not create";
          results.push({ row: t.row, name: t.name, email: t.email, status: "error", message: msg });
        }
      }
      results.sort((a, b) => a.row - b.row);
      return { imported, failed: results.length - imported, rows: results };
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["staff"] });
      setSummary(r);
      notify(r.failed ? `Imported ${r.imported} · ${r.failed} row${r.failed === 1 ? "" : "s"} need attention` : `Imported ${r.imported} employee${r.imported === 1 ? "" : "s"} ✓`);
    },
    onError: (e) => setFileErr(e instanceof Error ? e.message : "Upload failed"),
  });

  const sample = () => downloadCsv("employees-sample", COLUMNS, [["Anjali Sharma", "anjali.sharma@yourschool.edu", "9876543200", "Science", "Senior Teacher", "TCH-2025-001"]]);

  return (
    <div className="w-full">
      <PageTitle>{"Upload Employee"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center gap-3 border-b border-slate-100 pb-3">
          <Link href="/staff" aria-label="Back to employees" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-ink-800"><ArrowLeft className="h-4 w-4" /></Link>
          <h2 className="text-base font-bold text-ink-900">Upload Employee</h2>
        </div>

        <label className="mb-1.5 block text-sm font-semibold text-slate-700">Select CSV File <span className="text-red-500">*</span></label>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex min-w-[280px] flex-1 items-stretch overflow-hidden rounded-xl border border-slate-200">
            <span className="flex-1 truncate px-3.5 py-2.5 text-sm text-slate-500">{file ? file.name : "Select a .csv file"}</span>
            <label className="flex cursor-pointer items-center bg-slate-100 px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-200">
              Browse…
              <input type="file" accept=".csv,text/csv" hidden data-testid="bulk-file" onChange={(e) => { chooseFile(e.target.files?.[0] ?? null); e.target.value = ""; }} />
            </label>
          </div>
          <button type="button" onClick={sample} className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-100"><Download className="h-4 w-4" /> Download Sample CSV for Upload</button>
        </div>
        <p className="mt-2 text-xs text-slate-400">Header row with the columns {COLUMNS.join(", ")} (any order). Name &amp; Email are mandatory; Employee Code must be unique. Rows with problems are listed below with their row number and are not created; the rest import.</p>

        {fileErr && <p className="mt-4 flex items-start gap-2 text-sm font-semibold text-red-600" role="alert" data-testid="bulk-error"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {fileErr}</p>}

        <div className="mt-5 flex justify-end">
          <button type="button" onClick={() => up.mutate()} disabled={!file || up.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {up.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Upload
          </button>
        </div>
      </section>

      {summary && (
        <section className="mt-6 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6" data-testid="bulk-summary">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <h2 className="text-base font-bold text-ink-900">Upload result</h2>
            <p className="text-sm font-semibold">
              <span className="text-emerald-700">{summary.imported} imported</span>
              {summary.failed > 0 && <span className="text-red-600"> · {summary.failed} with errors</span>}
            </p>
          </div>
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-4 py-2.5">Row</th><th className="px-4 py-2.5">Name</th><th className="px-4 py-2.5">Email</th><th className="px-4 py-2.5">Status</th>
                </tr>
              </thead>
              <tbody>
                {summary.rows.map((r) => (
                  <tr key={r.row} data-row={r.row} data-status={r.status} className="border-b border-slate-50 last:border-0">
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-500">{r.row}</td>
                    <td className="px-4 py-2.5 font-medium text-ink-800">{r.name}</td>
                    <td className="px-4 py-2.5 text-ink-700">{r.email || "—"}</td>
                    <td className="px-4 py-2.5">
                      {r.status === "imported"
                        ? <span className="inline-flex items-center gap-1 text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Imported</span>
                        : <span className="inline-flex items-start gap-1 text-red-600"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {r.message}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {summary.imported > 0 && <p className="mt-3 text-sm text-slate-500">Imported employees are listed in <Link href="/staff" className="font-semibold text-brand-600 hover:underline">All Staff</Link>.</p>}
        </section>
      )}
      <Toast message={toast} />
    </div>
  );
}
