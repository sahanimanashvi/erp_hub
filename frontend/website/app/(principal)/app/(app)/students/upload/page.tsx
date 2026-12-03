"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError } from "@skolar/api";
import { ArrowLeft, ChevronDown, Download, Loader2, Upload, UserPlus } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { useFeePlanNames } from "@principal/lib/fees";
import { useSessionLabel } from "@principal/lib/academics";
import { compareClasses } from "@principal/lib/class-order";
import { parentsFrom, syncGuardians } from "@principal/lib/guardians";
import { downloadXlsx } from "@principal/lib/exports";
import { STUDENT_SHEET_COLUMNS, readStudentSheet, sampleSheet, sheetRowToStudent } from "@principal/lib/student-sheet";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";


// The sheet's columns are the Add Student form's fields, by the form's names
// and in its order (Principal BUG-005): lib/student-sheet.ts.
const COLUMNS = STUDENT_SHEET_COLUMNS.map((c) => c.header);

// ---------------------------------------------------------------------------
// File parsing — CSV directly, and .xlsx natively (an .xlsx is a zip of XML;
// the browser can inflate zip entries with DecompressionStream, so no library).
// ---------------------------------------------------------------------------

// Minimal CSV parser (quotes, doubled-quotes, CRLF); keeps every non-empty row.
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

/** Read one entry of a zip (store / deflate) via the central directory. */
async function unzipEntry(buf: ArrayBuffer, wanted: string): Promise<Uint8Array | null> {
  const dv = new DataView(buf);
  const bytes = new Uint8Array(buf);
  // End-of-central-directory record: scan back from the end for its signature.
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66_000); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return null;
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) return null;
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), commentLen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name !== wanted) continue;
    const lNameLen = dv.getUint16(local + 26, true), lExtraLen = dv.getUint16(local + 28, true);
    const start = local + 30 + lNameLen + lExtraLen;
    const data = bytes.slice(start, start + compSize);
    if (method === 0) return data;
    if (method !== 8) return null;
    const ds = new DecompressionStream("deflate-raw");
    const stream = new Blob([data]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return null;
}

/** Excel serial date (days since 1899-12-30) → YYYY-MM-DD. */
function serialToIso(n: number): string {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n) * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** First worksheet of an .xlsx as rows of strings (shared + inline strings, numbers, dates by style). */
async function parseXlsx(buf: ArrayBuffer): Promise<string[][]> {
  const dec = new TextDecoder();
  const xml = (u8: Uint8Array | null) => (u8 ? new DOMParser().parseFromString(dec.decode(u8), "application/xml") : null);
  const sst = xml(await unzipEntry(buf, "xl/sharedStrings.xml"));
  const shared: string[] = sst ? Array.from(sst.getElementsByTagName("si")).map((si) => Array.from(si.getElementsByTagName("t")).map((t) => t.textContent ?? "").join("")) : [];
  // Date-styled numeric cells: cellXfs index → numFmtId; built-in 14–22 / 45–47 and custom formats with d/m/y are dates.
  const styles = xml(await unzipEntry(buf, "xl/styles.xml"));
  const dateFmtIds = new Set<number>([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
  if (styles) {
    for (const nf of Array.from(styles.getElementsByTagName("numFmt"))) {
      const code = (nf.getAttribute("formatCode") ?? "").toLowerCase();
      if (/[dmy]/.test(code.replace(/\[.*?\]/g, "")) && !/[#0]/.test(code)) dateFmtIds.add(Number(nf.getAttribute("numFmtId")));
    }
  }
  const xfs = styles ? Array.from(styles.getElementsByTagName("cellXfs")[0]?.getElementsByTagName("xf") ?? []) : [];
  const isDateStyle = (s: number) => dateFmtIds.has(Number(xfs[s]?.getAttribute("numFmtId") ?? -1));
  const sheet = xml(await unzipEntry(buf, "xl/worksheets/sheet1.xml"));
  if (!sheet) throw new Error("Couldn't read the first worksheet of this Excel file.");
  const rows: string[][] = [];
  for (const row of Array.from(sheet.getElementsByTagName("row"))) {
    const out: string[] = [];
    for (const c of Array.from(row.getElementsByTagName("c"))) {
      const ref = c.getAttribute("r") ?? "";
      const colLetters = ref.replace(/\d+/g, "");
      let idx = 0;
      for (const ch of colLetters) idx = idx * 26 + (ch.charCodeAt(0) - 64);
      idx = Math.max(0, idx - 1);
      const t = c.getAttribute("t");
      const v = c.getElementsByTagName("v")[0]?.textContent ?? "";
      let val = "";
      if (t === "s") val = shared[Number(v)] ?? "";
      else if (t === "inlineStr") val = Array.from(c.getElementsByTagName("t")).map((x) => x.textContent ?? "").join("");
      else if (t === "b") val = v === "1" ? "TRUE" : "FALSE";
      else if (v !== "" && isDateStyle(Number(c.getAttribute("s") ?? -1)) && !Number.isNaN(Number(v))) val = serialToIso(Number(v));
      else val = v;
      while (out.length < idx) out.push("");
      out[idx] = val;
    }
    rows.push(out);
  }
  return rows.filter((r) => r.some((x) => x.trim()));
}

function Sel({ value, onChange, options, labelOf, placeholder = "Select…", disabled }: { value: string; onChange: (v: string) => void; options: string[]; labelOf?: (v: string) => string; placeholder?: string; disabled?: boolean }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} disabled={disabled} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"} disabled:cursor-not-allowed disabled:bg-slate-50`}>
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o} value={o} className="text-ink-800">{labelOf ? labelOf(o) : o}</option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return (
    <label className="mb-1.5 block text-sm font-semibold text-slate-700">
      {children}
      {req && <span className="text-red-500"> *</span>}
    </label>
  );
}

const errMsg = (e: unknown) => (e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "could not be imported");

export default function UploadStudentPage() {
  const FEE_PLANS = useFeePlanNames(); // plans from Setup → Fee Structure + defaults
  const qc = useQueryClient();
  const [toast, notify] = useToast();

  const [pickedSession, setPickedSession] = useState<string | null>(null);
  const [feePlan, setFeePlan] = useState("REGULAR");
  const [klass, setKlass] = useState("");
  const [sectionName, setSectionName] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [result, setResult] = useState("");
  const [errors, setErrors] = useState<string[]>([]);

  // The session the students are admitted in: the one picked, else the school's
  // current one. Classes are per session, so the class list follows it — "Class 5"
  // by name alone could be last year's — and each student is enrolled in it.
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const years = useMemo(
    () => [...(yearsQ.data?.items ?? [])].sort((a, b) => Number(b.is_current) - Number(a.is_current)),
    [yearsQ.data],
  );
  const session = pickedSession ?? years.find((y) => y.is_current)?.name ?? "";
  // "2026-27 (current)" on the running session, as in every other session
  // picker (Principal sheet round 11, BUG-02: this one was missed in round 9).
  const sessionLabelOf = useSessionLabel();
  const yearId = years.find((y) => y.name === session)?.id ?? null;

  // Real classes + sections: every imported student lands in a section of the
  // chosen class, so they appear in the roster / attendance / fees for that class.
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const sessionClasses = useMemo(
    () => (classesQ.data?.items ?? [])
      .filter((c) => !yearId || !c.academic_year_id || c.academic_year_id === yearId)
      .sort(compareClasses), // teaching order from the name (Principal TEST 2 BUG-018)
    [classesQ.data, yearId],
  );
  const classNames = useMemo(() => [...new Set(sessionClasses.map((c) => c.name))], [sessionClasses]);
  const classSections = useMemo(() => {
    // A class of this session wins over a same-named one that carries no session.
    const cls = sessionClasses.find((c) => c.name === klass && c.academic_year_id === yearId) ?? sessionClasses.find((c) => c.name === klass);
    return cls ? (sectionsQ.data?.items ?? []).filter((s) => s.class_id === cls.id).sort((a, b) => a.name.localeCompare(b.name)) : [];
  }, [sessionClasses, sectionsQ.data, klass, yearId]);
  const sectionId = classSections.find((s) => s.name === (sectionName || classSections[0]?.name))?.id ?? null;

  const up = useMutation({
    mutationFn: async () => {
      if (!session) throw new Error("Select a Session first.");
      if (!klass) throw new Error("Select a Class first.");
      if (!file) throw new Error("Select an Excel (.xlsx) or CSV file first.");

      // Only spreadsheets: reject PDFs, images, Word files… by extension AND content.
      const ext = (file.name.split(".").pop() ?? "").toLowerCase();
      const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
      const isPdf = head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46; // %PDF
      const isZip = head[0] === 0x50 && head[1] === 0x4b; // PK
      if (isPdf || ext === "pdf") throw new Error(`"${file.name}" is a PDF. Only Excel (.xlsx) or CSV files can be uploaded — download the sample file for the expected layout.`);
      if (!["xlsx", "xls", "csv", "txt"].includes(ext)) throw new Error(`"${file.name}" is not an Excel or CSV file. Only .xlsx or .csv files can be uploaded.`);

      let rows: string[][];
      if (ext === "xlsx" || (isZip && ext !== "csv")) rows = await parseXlsx(await file.arrayBuffer());
      else if (ext === "xls" && !isZip) throw new Error("Legacy .xls workbooks aren't supported — save the file as .xlsx or .csv and upload again.");
      else rows = parseCsv(await file.text());

      // Header row by the form's labels (older seven-column files still read).
      const sheet = readStudentSheet(rows);
      const bodyCount = rows.length - (sheet.headerless ? 0 : 1);
      if (bodyCount <= 0) throw new Error("The file has no student rows.");
      const problems = [...sheet.problems];

      let ok = 0;
      const created: string[] = [];
      for (const { rowNo, fields } of sheet.rows) {
        const body = sheetRowToStudent(fields, { sectionId, yearId, session, className: klass, feePlan });
        try {
          // A bulk import: "Require Aadhaar at admission" (Admission Settings)
          // applies to the forms, not to a sheet that may not carry the numbers.
          const st = await api.createStudent(body, { source: "import" });
          created.push(st.id);
          // Father / mother / guardian as guardian records, as Add Student does.
          // Best-effort: the student is admitted either way.
          try { await syncGuardians(st.id, parentsFrom(fields)); } catch { /* added from Parents later */ }
          ok++;
          notify(`Uploading ${ok}…`);
        } catch (e) {
          const msg = e instanceof ApiClientError && e.status === 409 ? `Admission No. "${fields.admissionNo}" already exists — row not imported` : errMsg(e);
          problems.push(`Row ${rowNo}: ${msg}.`);
        }
      }
      // No roll numbers in the file: the section is numbered A→Z by name, as
      // Add Student does after each admission. Rolls the file gives are kept.
      let rollProblem = "";
      if (sectionId && created.length && sheet.rows.every((r) => !r.fields.rollNo)) {
        try { await api.resequenceSectionRolls(sectionId); }
        catch (e) { rollProblem = `Roll numbers were not re-ordered: ${errMsg(e)}.`; }
      }
      problems.sort((a, b) => Number(a.match(/^Row (\d+)/)?.[1]) - Number(b.match(/^Row (\d+)/)?.[1]));
      if (rollProblem) problems.push(rollProblem);
      return { ok, skipped: bodyCount - ok, problems };
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["students"] });
      setErrors(r.problems);
      setResult(`Imported ${r.ok} student${r.ok === 1 ? "" : "s"} into ${klass}${sectionName || classSections[0] ? ` - ${sectionName || classSections[0]?.name}` : ""}${r.skipped ? ` · ${r.skipped} row${r.skipped === 1 ? "" : "s"} not imported` : ""} ✓`);
      notify("Upload complete ✓");
    },
    onError: (e) => { setErrors([]); setResult(e instanceof Error ? e.message : "Upload failed"); },
  });

  // A real .xlsx with the form's columns and one example row.
  const sample = () => downloadXlsx("students-sample.xlsx", sampleSheet(), "Students");

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Upload Student"}</PageTitle>
      {/* Off the sidebar since Search Student's Import Students opens Bulk
          Import, but an old link or bookmark still lands here (Principal TEST 1
          BUG-005): say where students are imported now. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-900" data-testid="upload-moved-notice">
        <span>Students are now imported from <span className="font-semibold">Import Students</span> (Bulk Import): its sheet carries every field of the Add Student form, by the form&apos;s names.</span>
        <Link href="/migration" className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline">
          <Upload className="h-4 w-4" /> Go to Import Students
        </Link>
      </div>
      {/* PageTitle renders nothing where it sits - the heading goes to the top
          bar - so the line that says what this page is for has to live on the
          page, as it does on Certificates. Without it the page opened straight
          onto "Select Session and Class" and never said it was a bulk admit
          (STU-045). */}
      <p className="text-sm text-slate-500">
        Bulk-admit students into a session and class from an Excel/CSV file.
      </p>
      {/* The other way in to the same record (Principal BUG-005): the sheet's
          columns are Add Student's fields, so either one admits a student the same way. */}
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600" data-testid="upload-add-link">
        <span>The sheet has the same fields as the Add Student form on All Students.</span>
        <Link href="/students?add=1" className="inline-flex items-center gap-1 font-semibold text-brand-700 hover:underline">
          <UserPlus className="h-4 w-4" /> Add one student with the form
        </Link>
      </p>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center gap-3 border-b border-slate-100 pb-3">
          <Link href="/students" aria-label="Back to students" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-ink-800">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <h2 className="text-base font-bold text-ink-900">Select Session and Class</h2>
        </div>

        <div className="grid gap-4 lg:grid-cols-4">
          <div>
            <Lbl req>Session</Lbl>
            <Sel value={session} onChange={(v) => { setPickedSession(v); setKlass(""); setSectionName(""); }} options={years.map((y) => y.name)} labelOf={sessionLabelOf} placeholder={yearsQ.isLoading ? "Loading…" : "Select…"} />
          </div>
          <div>
            <Lbl req>Fee Plan</Lbl>
            <Sel value={feePlan} onChange={setFeePlan} options={FEE_PLANS} />
          </div>
          <div>
            <Lbl req>Class</Lbl>
            <Sel value={klass} onChange={(v) => { setKlass(v); setSectionName(""); }} options={classNames} placeholder={classesQ.isLoading ? "Loading…" : "Select…"} />
          </div>
          <div>
            <Lbl>Section</Lbl>
            <Sel value={sectionName} onChange={setSectionName} options={classSections.map((s) => s.name)} disabled={!klass} placeholder={!klass ? "Select class first" : classSections[0] ? `Default: ${classSections[0].name}` : "No sections"} />
          </div>
        </div>

        <div className="mt-6">
          <Lbl req>Select Excel File</Lbl>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex min-w-[280px] flex-1 items-stretch overflow-hidden rounded-xl border border-slate-200">
              <span className="flex-1 truncate px-3.5 py-2.5 text-sm text-slate-500">{file ? file.name : "Select a .xlsx / .csv file"}</span>
              <label className="flex cursor-pointer items-center bg-slate-100 px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-200">
                Browse…
                <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); setResult(""); setErrors([]); }} />
              </label>
            </div>
            <button
              type="button"
              onClick={sample}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-brand-50 px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-100"
            >
              <Download className="h-4 w-4" /> Download Sample Excel for Upload
            </button>
          </div>
          <p className="mt-2 text-xs text-slate-400">
            Columns, as on the Add Student form: {COLUMNS.join(", ")}. Full Name is required; dates as YYYY-MM-DD; Gender, Blood Group, Category, Religion and Admission Type take the form&apos;s choices; phone numbers are 10-digit mobiles. Leave Admission No. blank for the school&apos;s next number. Rows with problems are listed below and not imported. (.xlsx is read directly — first worksheet — or upload a .csv.)
          </p>
        </div>

        {result && <p className={`mt-4 text-sm font-semibold ${up.isError ? "text-red-600" : "text-brand-700"}`} data-testid="upload-result">{result}</p>}
        {errors.length > 0 && (
          <div className="mt-3 rounded-xl border border-red-100 bg-red-50 px-4 py-3" data-testid="upload-errors">
            <p className="text-sm font-semibold text-red-700">{errors.length} row{errors.length === 1 ? "" : "s"} could not be imported:</p>
            <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-sm text-red-700">
              {errors.map((e, i) => <li key={i}>{e}</li>)}
            </ul>
          </div>
        )}

        <div className="mt-5 flex justify-end">
          <button
            type="button"
            onClick={() => up.mutate()}
            disabled={!file || !session || !klass || up.isPending}
            className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
          >
            {up.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />} Upload
          </button>
        </div>
      </section>

      <Toast message={toast} />
    </div>
  );
}
