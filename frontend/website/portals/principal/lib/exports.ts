/**
 * Dependency-free file exports for the Reports module.
 *
 * The portal ships no spreadsheet or PDF library, and the report screens used
 * to end at a toast ("Generating … ✓") with no file. These three writers produce
 * real files from plain rows:
 *
 *   downloadCsv  — UTF-8 CSV with a BOM so Excel opens it with the right encoding.
 *   downloadXlsx — a genuine .xlsx: an Office Open XML workbook in a STORED zip
 *                  (no compression, so no deflate implementation is needed —
 *                  only a CRC-32). Strings are inline, numbers are numeric cells.
 *   downloadPdf  — a single-font (Helvetica) text PDF, one or more pages, with
 *                  uncompressed content streams so the text is greppable.
 *
 * All three hand the browser a Blob through a temporary object URL, the same
 * path the dashboard's CSV export already uses.
 */

export type Cell = string | number | null | undefined;

// ---------------------------------------------------------------- helpers ----
function save(filename: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

function csvCell(v: Cell): string {
  const s = v == null ? "" : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// ---------------------------------------------------------------- CSV --------
export function toCsv(rows: Cell[][]): string {
  return rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
}

export function downloadCsv(filename: string, rows: Cell[][]) {
  save(filename, new Blob(["﻿" + toCsv(rows)], { type: "text/csv;charset=utf-8" }));
}

// ---------------------------------------------------------------- XLSX -------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A STORED (method 0) zip — every entry uncompressed. */
function zipStored(files: { name: string; data: Uint8Array }[]): Uint8Array {
  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  const u16 = (n: number) => [n & 0xff, (n >>> 8) & 0xff];
  const u32 = (n: number) => [n & 0xff, (n >>> 8) & 0xff, (n >>> 16) & 0xff, (n >>> 24) & 0xff];
  for (const f of files) {
    const name = enc.encode(f.name);
    const crc = crc32(f.data);
    const local = new Uint8Array([
      ...u32(0x04034b50), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0x21), ...u16(0x5a41),
      ...u32(crc), ...u32(f.data.length), ...u32(f.data.length), ...u16(name.length), ...u16(0),
    ]);
    parts.push(local, name, f.data);
    central.push(new Uint8Array([
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(0x0800), ...u16(0), ...u16(0x21), ...u16(0x5a41),
      ...u32(crc), ...u32(f.data.length), ...u32(f.data.length), ...u16(name.length), ...u16(0), ...u16(0),
      ...u16(0), ...u16(0), ...u32(0), ...u32(offset),
    ]), name);
    offset += local.length + name.length + f.data.length;
  }
  const cdSize = central.reduce((s, p) => s + p.length, 0);
  const end = new Uint8Array([
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(files.length), ...u16(files.length),
    ...u32(cdSize), ...u32(offset), ...u16(0),
  ]);
  const all = [...parts, ...central, end];
  const out = new Uint8Array(all.reduce((s, p) => s + p.length, 0));
  let pos = 0;
  for (const p of all) { out.set(p, pos); pos += p.length; }
  return out;
}

const xmlEsc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function colRef(i: number): string {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function sheetXml(rows: Cell[][]): string {
  const body = rows.map((r, ri) => {
    const cells = r.map((v, ci) => {
      const ref = `${colRef(ci)}${ri + 1}`;
      if (v == null || v === "") return "";
      if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"><v>${v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xmlEsc(String(v))}</t></is></c>`;
    }).join("");
    return `<row r="${ri + 1}">${cells}</row>`;
  }).join("");
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

export function buildXlsx(rows: Cell[][], sheetName = "Report"): Uint8Array {
  const enc = new TextEncoder();
  const name = xmlEsc(sheetName.slice(0, 31));
  const files = [
    { name: "[Content_Types].xml", data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>`) },
    { name: "_rels/.rels", data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
    { name: "xl/workbook.xml", data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets></workbook>`) },
    { name: "xl/_rels/workbook.xml.rels", data: enc.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`) },
    { name: "xl/worksheets/sheet1.xml", data: enc.encode(sheetXml(rows)) },
  ];
  return zipStored(files);
}

export function downloadXlsx(filename: string, rows: Cell[][], sheetName = "Report") {
  const bytes = buildXlsx(rows, sheetName);
  save(filename, new Blob([bytes.buffer as ArrayBuffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
}

// ---------------------------------------------------------------- PDF --------
/*  The characters WinAnsiEncoding has that Latin-1 does not.
 *
 *  Helvetica here is declared /WinAnsiEncoding, which is Latin-1 plus a block
 *  of typographic characters in 0x80-0x9F — the dashes, curly quotes and the
 *  middle dot this product's own report headers are written with. They used to
 *  be lumped in with "not ASCII" and printed as "?", so a receipt PDF read
 *  "Session 2026-2027 ? Payments received" where the screen read "·".
 *
 *  Keyed by code point, valued by the byte WinAnsi wants, written as a
 *  one-character string: buildPdf's final pass takes `charCodeAt(i) & 0xff`,
 *  so one character stays one byte and the xref offsets still hold.  */
const WINANSI_EXTRA: Record<string, string> = {
  "\u20ac": "\u0080", // €
  "\u201a": "\u0082", // ‚
  "\u0192": "\u0083", // ƒ
  "\u201e": "\u0084", // „
  "\u2026": "\u0085", // …
  "\u2020": "\u0086", // †
  "\u2021": "\u0087", // ‡
  "\u02c6": "\u0088", // ˆ
  "\u2030": "\u0089", // ‰
  "\u0160": "\u008a", // Š
  "\u2039": "\u008b", // ‹
  "\u0152": "\u008c", // Œ
  "\u017d": "\u008e", // Ž
  "\u2018": "\u0091", // ‘
  "\u2019": "\u0092", // ’
  "\u201c": "\u0093", // “
  "\u201d": "\u0094", // ”
  "\u2022": "\u0095", // •
  "\u2013": "\u0096", // – en dash
  "\u2014": "\u0097", // — em dash
  "\u02dc": "\u0098", // ˜
  "\u2122": "\u0099", // ™
  "\u0161": "\u009a", // š
  "\u203a": "\u009b", // ›
  "\u0153": "\u009c", // œ
  "\u017e": "\u009e", // ž
  "\u0178": "\u009f", // Ÿ
};

/** One line of text, as the bytes a /WinAnsiEncoding Helvetica can show.
 *
 *  ₹ has no WinAnsi slot at all, so it stays "Rs." — the one substitution a
 *  reader is meant to notice. Everything WinAnsi *can* represent is kept,
 *  including accented names (José, Chloë) which also used to come out as
 *  "Jos?". Anything genuinely unrepresentable (Devanagari, emoji, CJK) is
 *  still "?", because a wrong glyph would be worse than an obvious gap.  */
function pdfText(s: string): string {
  return s
    .replace(/₹/g, "Rs.")
    .replace(/\u00a0/g, " ")          // nbsp: a WinAnsi slot, but not a visible space
    .replace(/\u00ad/g, "")           // soft hyphen: invisible, and prints as one
    .replace(/[\u0100-\uffff]/g, (c) => WINANSI_EXTRA[c] ?? "?")
    .replace(/[^\x20-\x7e\x80-\x9f\xa1-\xff]/g, "?")
    .replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

export type PdfLine = { text: string; size?: number; bold?: boolean; gap?: number };

/**
 * Lay `lines` out top-to-bottom on A4 portrait pages, breaking pages as needed.
 * A line with `bold` uses Helvetica-Bold; `gap` adds extra space below it.
 */
export function buildPdf(lines: PdfLine[]): Uint8Array {
  const W = 595.28, H = 841.89, M = 40;
  const pages: string[] = [];
  let y = H - M;
  let ops: string[] = [];
  const flush = () => { if (ops.length) pages.push(ops.join("\n")); ops = []; y = H - M; };
  for (const l of lines) {
    const size = l.size ?? 10;
    if (y - size < M) flush();
    y -= size;
    ops.push(`BT /${l.bold ? "F2" : "F1"} ${size} Tf ${M} ${y.toFixed(2)} Td (${pdfText(l.text)}) Tj ET`);
    y -= (l.gap ?? 4);
  }
  flush();
  if (pages.length === 0) pages.push("");

  const objs: string[] = [];
  const add = (body: string) => { objs.push(body); return objs.length; };
  const catalog = add("<< /Type /Catalog /Pages 2 0 R >>");
  add("PAGES-PLACEHOLDER");
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const pageIds: number[] = [];
  for (const content of pages) {
    const c = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`));
  }
  objs[1] = `<< /Type /Pages /Kids [${pageIds.map((i) => `${i} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;

  let out = "%PDF-1.4\n%âãÏÓ\n";
  const offsets: number[] = [];
  objs.forEach((body, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${body}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Latin-1: every char above is < 256, so one char = one byte and the offsets hold.
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
  return bytes;
}

export function downloadPdf(filename: string, lines: PdfLine[]) {
  const bytes = buildPdf(lines);
  save(filename, new Blob([bytes.buffer as ArrayBuffer], { type: "application/pdf" }));
}

/** Fixed-width table rows for a text PDF: pads each cell to its column width. */
export function pdfTable(header: string[], rows: Cell[][], widths: number[]): PdfLine[] {
  const fmt = (r: Cell[]) => r.map((c, i) => String(c ?? "").slice(0, widths[i]).padEnd(widths[i] ?? 12)).join(" ");
  return [
    { text: fmt(header), bold: true, size: 8, gap: 2 },
    { text: "-".repeat(widths.reduce((s, w) => s + w + 1, 0)), size: 8, gap: 2 },
    ...rows.map((r) => ({ text: fmt(r), size: 8, gap: 2 })),
  ];
}

export const inr = (n: string | number | null | undefined) => "₹" + Math.round(Number(n ?? 0)).toLocaleString("en-IN");
export const num = (n: string | number | null | undefined) => Number(n ?? 0);
export const stamp = () => new Date().toISOString().slice(0, 10);
