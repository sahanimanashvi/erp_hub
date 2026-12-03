/**
 * A list or report as a file: PDF, Excel or a picture (PNG), from plain rows.
 *
 * Built on the dependency-free writers in lib/exports (downloadPdf / downloadXlsx);
 * the picture is the table drawn on a canvas, so it needs no library either.
 * A report made of several tables (Admission Analytics' master export) passes
 * `sections`: one file holds them all, one after another (sheet round 9, BUG-60, BUG-64).
 */

import { buildPdf, buildXlsx, pdfTable, toCsv, type Cell, type PdfLine } from "@principal/lib/exports";

export type TableSection = { title?: string; header: string[]; rows: Cell[][] };
export type TableFormat = "pdf" | "xlsx" | "png" | "csv";

const stamp = () => new Date().toLocaleDateString("en-CA");
const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "report";

function save(filename: string, blob: Blob) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Column widths in characters for the text PDF: each column as wide as its longest cell, shrunk to fit A4. */
function widths(s: TableSection): number[] {
  const w = s.header.map((h, i) => Math.min(30, Math.max(h.length, ...s.rows.map((r) => String(r[i] ?? "").length), 3)));
  const room = 118; // characters of 8pt Helvetica across an A4 page, less the gaps
  const total = w.reduce((a, b) => a + b + 1, 0);
  return total <= room ? w : w.map((x) => Math.max(4, Math.floor((x * room) / total)));
}

export function tablePdf(title: string, sections: TableSection[], subtitle?: string): Uint8Array {
  const lines: PdfLine[] = [{ text: title, size: 14, bold: true, gap: 4 }];
  lines.push({ text: subtitle ? `${subtitle} · Downloaded ${stamp()}` : `Downloaded ${stamp()}`, size: 9, gap: 10 });
  for (const s of sections) {
    if (s.title) lines.push({ text: s.title, size: 11, bold: true, gap: 4 });
    if (s.rows.length) lines.push(...pdfTable(s.header, s.rows, widths(s)));
    else lines.push({ text: "Nothing to show.", size: 8, gap: 2 });
    lines.push({ text: "", size: 6, gap: 8 });
  }
  return buildPdf(lines);
}

export function tableXlsx(title: string, sections: TableSection[], subtitle?: string): Uint8Array {
  const rows: Cell[][] = [[title], ...(subtitle ? [[subtitle]] : []), []];
  for (const s of sections) {
    if (s.title) rows.push([s.title]);
    rows.push(s.header, ...s.rows, []);
  }
  return buildXlsx(rows, title.slice(0, 31));
}

/** The table drawn on a canvas, as a PNG: a picture of the list to share on a phone. */
export async function tablePng(title: string, sections: TableSection[], subtitle?: string): Promise<Blob> {
  const font = "Inter, system-ui, -apple-system, Segoe UI, sans-serif";
  const scale = 2, pad = 24, rowH = 30, cellPad = 12;
  const probe = document.createElement("canvas").getContext("2d")!;
  const measure = (t: string, bold = false) => { probe.font = `${bold ? 600 : 400} 13px ${font}`; return probe.measureText(t).width; };
  const colW = sections.map((s) => s.header.map((h, i) => Math.min(320, Math.max(measure(h, true), ...s.rows.map((r) => measure(String(r[i] ?? "")))) + cellPad * 2)));
  const width = Math.max(480, measure(title, true) * 1.4 + pad * 2, ...colW.map((c) => c.reduce((a, b) => a + b, 0) + pad * 2));
  let height = pad + 28 + (subtitle ? 22 : 0) + 12;
  for (const s of sections) height += (s.title ? 30 : 0) + rowH * (1 + Math.max(1, s.rows.length)) + 18;
  height += pad;

  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const g = canvas.getContext("2d")!;
  g.scale(scale, scale);
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, width, height);
  const clip = (t: string, w: number, bold = false) => {
    if (measure(t, bold) <= w) return t;
    let s = t;
    while (s.length > 1 && measure(`${s}…`, bold) > w) s = s.slice(0, -1);
    return `${s}…`;
  };
  let y = pad;
  g.fillStyle = "#0f172a";
  g.font = `700 20px ${font}`;
  g.textBaseline = "top";
  g.fillText(title, pad, y);
  y += 28;
  if (subtitle) {
    g.fillStyle = "#64748b";
    g.font = `400 13px ${font}`;
    g.fillText(subtitle, pad, y);
    y += 22;
  }
  y += 12;
  sections.forEach((s, si) => {
    if (s.title) {
      g.fillStyle = "#0f172a";
      g.font = `700 15px ${font}`;
      g.fillText(s.title, pad, y + 6);
      y += 30;
    }
    const cw = colW[si]!;
    const total = cw.reduce((a, b) => a + b, 0);
    g.fillStyle = "#eef4ff";
    g.fillRect(pad, y, total, rowH);
    g.fillStyle = "#0A55EB";
    g.font = `600 13px ${font}`;
    let x = pad;
    s.header.forEach((h, i) => { g.fillText(clip(h, cw[i]! - cellPad * 2, true), x + cellPad, y + 8); x += cw[i]!; });
    y += rowH;
    g.font = `400 13px ${font}`;
    const body = s.rows.length ? s.rows : [["Nothing to show."]];
    body.forEach((r, ri) => {
      if (ri % 2) { g.fillStyle = "#f8fafc"; g.fillRect(pad, y, total, rowH); }
      g.fillStyle = "#1e293b";
      x = pad;
      r.forEach((c, i) => { if (cw[i] != null) g.fillText(clip(String(c ?? ""), cw[i]! - cellPad * 2), x + cellPad, y + 8); x += cw[i] ?? 0; });
      g.strokeStyle = "#e2e8f0";
      g.beginPath(); g.moveTo(pad, y + rowH - 0.5); g.lineTo(pad + total, y + rowH - 0.5); g.stroke();
      y += rowH;
    });
    y += 18;
  });
  return await new Promise<Blob>((ok, bad) => canvas.toBlob((b) => (b ? ok(b) : bad(new Error("Could not draw the picture"))), "image/png"));
}

/** Download the sections as one file of the chosen format. */
export async function downloadTable(format: TableFormat, title: string, sections: TableSection[], subtitle?: string): Promise<void> {
  const name = `${safe(title)}-${stamp()}`;
  if (format === "pdf") {
    const b = tablePdf(title, sections, subtitle);
    save(`${name}.pdf`, new Blob([b.buffer as ArrayBuffer], { type: "application/pdf" }));
  } else if (format === "xlsx") {
    const b = tableXlsx(title, sections, subtitle);
    save(`${name}.xlsx`, new Blob([b.buffer as ArrayBuffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  } else if (format === "csv") {
    const rows: Cell[][] = [];
    for (const s of sections) rows.push(...(s.title && sections.length > 1 ? [[s.title]] : []), s.header, ...s.rows, ...(sections.length > 1 ? [[]] : []));
    save(`${name}.csv`, new Blob(["\ufeff" + toCsv(rows)], { type: "text/csv;charset=utf-8" }));
  } else {
    save(`${name}.png`, await tablePng(title, sections, subtitle));
  }
}
