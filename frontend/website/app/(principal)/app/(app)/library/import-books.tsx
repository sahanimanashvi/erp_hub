"use client";

import { useRef, useState } from "react";
import { Download, FileSpreadsheet, Loader2, Upload, X } from "lucide-react";
import { ModalShell, downloadCsv } from "@principal/components/actions";
import { parseCsv, readSheet } from "@principal/lib/sheet";

/** One book row of an import, before it is sent. */
export type BookRow = { title: string; author: string; isbn: string; category: string; copies: number };

export const BOOK_COLUMNS = ["Title", "Author", "ISBN", "Category", "Copies"] as const;

// Header names a librarian's own sheet might use for each column.
const HEADER_ALIASES: Record<keyof BookRow, RegExp> = {
  title: /^(book\s*)?(title|name)$/i,
  author: /^(author|writer)s?(\s*name)?$/i,
  isbn: /^(isbn|accession(\s*no\.?)?|barcode)$/i,
  category: /^(category|subject|genre)$/i,
  copies: /^(copies|qty|quantity|no\.?\s*of\s*copies|total\s*copies)$/i,
};

/**
 * Rows of a sheet (or pasted lines) as books. A first row that names a Title
 * column is read as the header, in any order; without one the columns are
 * Title, Author, ISBN, Category, Copies.
 */
export function booksFromRows(rows: string[][]): BookRow[] {
  if (rows.length === 0) return [];
  const head = rows[0]!.map((c) => c.trim());
  const hasHeader = head.some((c) => HEADER_ALIASES.title.test(c));
  const idx: Record<keyof BookRow, number> = hasHeader
    ? (Object.fromEntries(
        (Object.keys(HEADER_ALIASES) as (keyof BookRow)[]).map((k) => [k, head.findIndex((c) => HEADER_ALIASES[k].test(c))]),
      ) as Record<keyof BookRow, number>)
    : { title: 0, author: 1, isbn: 2, category: 3, copies: 4 };
  const at = (r: string[], k: keyof BookRow) => (idx[k] >= 0 ? (r[idx[k]] ?? "").trim() : "");
  return (hasHeader ? rows.slice(1) : rows)
    .map((r) => ({ title: at(r, "title"), author: at(r, "author"), isbn: at(r, "isbn"), category: at(r, "category"), copies: Math.max(1, Math.floor(Number(at(r, "copies"))) || 1) }))
    .filter((b) => b.title);
}

/**
 * Import Books: pick a .csv / .xlsx file, or paste rows. The form had only the
 * paste box, so a librarian with a spreadsheet had nowhere to put it
 * (sheet round 9, BUG-128). Reads with the same parser as Upload Student.
 */
export function ImportBooksModal({ onClose, onImport }: { onClose: () => void; onImport: (rows: BookRow[]) => Promise<void> }) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<{ name: string; rows: BookRow[] } | null>(null);
  const [pasted, setPasted] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function pick(f: File) {
    setError("");
    try {
      const rows = booksFromRows(await readSheet(f));
      if (rows.length === 0) { setFile(null); return setError(`No books found in ${f.name}. The first column (or the one headed Title) needs the book's title.`); }
      setFile({ name: f.name, rows });
    } catch (e) {
      setFile(null);
      setError(e instanceof Error ? e.message : "Couldn't read that file.");
    }
  }

  const pastedRows = booksFromRows(parseCsv(pasted));
  const rows = file ? file.rows : pastedRows;

  async function submit() {
    if (rows.length === 0) return setError("Choose a file, or paste at least one row.");
    setBusy(true);
    try { await onImport(rows); } finally { setBusy(false); }
  }

  return (
    <ModalShell compact title="Import Books" subtitle="Bulk add books from a spreadsheet, or paste them one per line" onClose={onClose}>
      <div className="space-y-4 px-6 py-5">
        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label className="block text-xs font-medium text-slate-500">Upload file (.csv or .xlsx)</label>
            <button type="button" onClick={() => downloadCsv("library-books-template", [...BOOK_COLUMNS], [])} className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700">
              <Download className="h-3.5 w-3.5" /> Template
            </button>
          </div>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            data-testid="import-books-file"
            onChange={(e) => { const f = e.target.files?.[0]; if (f) void pick(f); e.target.value = ""; }}
          />
          {file ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm">
              <span className="flex min-w-0 items-center gap-2">
                <FileSpreadsheet className="h-4 w-4 shrink-0 text-emerald-600" />
                <span className="truncate font-medium text-ink-800">{file.name}</span>
                <span className="shrink-0 text-xs text-slate-500">{file.rows.length} book{file.rows.length === 1 ? "" : "s"}</span>
              </span>
              <button type="button" onClick={() => setFile(null)} aria-label="Remove file" className="grid h-7 w-7 place-items-center rounded-lg text-slate-500 hover:bg-white"><X className="h-4 w-4" /></button>
            </div>
          ) : (
            <button type="button" onClick={() => fileRef.current?.click()} className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-300 px-4 py-5 text-sm font-semibold text-slate-600 transition hover:border-brand-400 hover:text-brand-600">
              <Upload className="h-4 w-4" /> Choose a file
            </button>
          )}
          <p className="mt-1.5 text-xs text-slate-400">Columns: {BOOK_COLUMNS.join(", ")}. A header row is optional.</p>
        </div>

        {!file && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Or paste rows: Title, Author, ISBN, Category, Copies</label>
            <textarea value={pasted} onChange={(e) => { setPasted(e.target.value); setError(""); }} rows={3} placeholder="Wings of Fire, A.P.J. Abdul Kalam, 978-8173711466, Academic, 3" className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
          </div>
        )}

        {rows.length > 0 && (
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full text-xs">
              <thead><tr className="border-b border-slate-100 text-left text-slate-400">{BOOK_COLUMNS.map((c) => <th key={c} className="px-3 py-2 font-semibold">{c}</th>)}</tr></thead>
              <tbody>
                {rows.slice(0, 5).map((b, i) => (
                  <tr key={i} className="border-b border-slate-50 last:border-0 text-ink-700">
                    <td className="px-3 py-1.5 font-medium">{b.title}</td><td className="px-3 py-1.5">{b.author || "—"}</td><td className="px-3 py-1.5">{b.isbn || "—"}</td><td className="px-3 py-1.5">{b.category || "—"}</td><td className="px-3 py-1.5">{b.copies}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {rows.length > 5 && <p className="px-3 py-1.5 text-xs text-slate-400">and {rows.length - 5} more</p>}
          </div>
        )}

        {error && <p className="text-sm font-medium text-red-600" role="alert">{error}</p>}
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={() => void submit()} disabled={busy} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            Import {rows.length ? `${rows.length} Book${rows.length === 1 ? "" : "s"}` : "Books"}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
