/**
 * A report printed as a report, not as a picture of the screen.
 *
 * Print / PDF used to print the page itself with the rest hidden by CSS: the
 * cards and charts came out as the screen draws them, without their colours,
 * the hidden page still held its height, and a dashboard that fits one sheet
 * went to three, the last half empty (Principal BUG-178, BUG-270, BUG-287).
 *
 * This builds a separate, self-contained document from the report's data -
 * the school, the title, when and by whom, the filters in words, the summary
 * figures, each chart as labelled bars, and the table - sized for an A4 sheet
 * (landscape when the table is wide), with its colours kept on paper
 * (print-color-adjust) and its table header repeated on every sheet. It is
 * printed from a hidden frame, so nothing of the page around it can reach the
 * paper, and the browser's "Save as PDF" makes a PDF of exactly this.
 */

import { chartValueText, donutFacts, type ReportChart, type ReportColumn, type ReportResult, type ReportSummaryCard } from "./reports";

const BRAND = "#0A55EB";
const SERIES = ["#0A55EB", "#10b981", "#f59e0b", "#6366f1", "#F26522", "#ef4444", "#14b8a6", "#ec4899"];

const esc = (v: unknown) =>
  String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const cell = (v: unknown): string => {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
};

/** "07 Nov 2026, 3:18 pm", as the screen writes it. */
export const reportWhen = (iso: string) =>
  new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** A value that says nothing happened: empty, a dash, or a zero. */
function blank(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (typeof v === "number") return v === 0;
  const s = String(v).trim();
  return s === "" || s === "—" || s === "-" || /^(₹|rs\.?)?\s*0+(\.0+)?\s*%?$/i.test(s);
}

/**
 * Whether a report has anything in it to download or print. A table of
 * records has data even if its numbers are zero; a table that is only the
 * summary again (Metric / Value) has data only when one of its figures is not
 * zero. An empty report used to download an empty file and still say it had
 * (Principal BUG-273, BUG-279).
 */
export function reportHasData(r: Pick<ReportResult, "rows" | "columns" | "summary">): boolean {
  if (!r.rows.length) return false;
  const keys = r.columns.map((c) => c.key).join(",");
  if (keys === "metric,value") return r.rows.some((row) => !blank(row.value));
  if (keys === "note") return false; // "this report is not built yet"
  return true;
}

export type ReportPrintOptions = {
  schoolName?: string;
  /** The filters in words: [["Class", "Class 3"], ["From", "01 Nov 2026"]]. */
  filters?: [string, string][];
  /** Leave the table out (it only repeats the summary cards). */
  hideTable?: boolean;
  generatedBy?: string;
};

function chartHtml(ch: ReportChart, i: number): string {
  const isDonut = ch.type === "donut";
  const items = (isDonut ? ch.segments ?? [] : ch.points ?? []).filter((p) => Number.isFinite(p.value));
  const has = isDonut ? items.some((p) => p.value > 0) : items.length > 0;
  if (!has) {
    return `<section class="chart"><h3>${esc(ch.title)}</h3><p class="empty">${/exam/i.test(ch.title) ? "No exam results yet." : "Nothing to show yet."}</p></section>`;
  }
  const shown = items.slice(0, 8);
  const max = ch.max ?? Math.max(1, ...shown.map((p) => p.value));
  const color = (j: number) => (isDonut ? ch.colors?.[j] : undefined) ?? (isDonut ? SERIES[j % SERIES.length] : SERIES[i % SERIES.length]);
  // A donut prints its total and each slice's amount, count and share, as the
  // screen does (Principal BUG-035).
  const facts = isDonut ? donutFacts({ ...ch, segments: ch.segments?.filter((p) => Number.isFinite(p.value)) }) : null;
  const rows = shown.map((p, j) => {
    const w = facts ? (p.value / (facts.total || 1)) * 100 : (Math.min(p.value, max) / max) * 100;
    const r = facts?.rows[j];
    const shownVal = r ? [r.value, r.count, r.pct].filter(Boolean).join(" · ") : chartValueText(p.value, ch);
    return `<tr><td class="bl">${esc(p.label)}</td><td class="bt"><span class="bf" style="width:${Math.max(w, 1).toFixed(1)}%;background:${color(j)}"></span></td><td class="bv">${esc(shownVal)}</td></tr>`;
  }).join("");
  const total = facts ? `<tr class="tot"><td class="bl">Total</td><td></td><td class="bv">${esc([facts.totalText, facts.totalCount].filter(Boolean).join(" · "))}</td></tr>` : "";
  const more = items.length > shown.length ? `<p class="more">and ${items.length - shown.length} more in the table</p>` : "";
  return `<section class="chart"><h3>${esc(ch.title)}</h3><table class="bars">${rows}${total}</table>${more}</section>`;
}

/** The figures as a two-column list of label and value, as a document sets
 *  them out, not as the screen's tiles (Principal BUG-025, BUG-032). */
function cardsHtml(cards: ReportSummaryCard[]): string {
  if (!cards.length) return "";
  const pair = (c?: ReportSummaryCard) => c
    ? `<th>${esc(c.label)}</th><td>${esc(cell(c.value))}${c.note ? ` <span class="note">(${esc(c.note)})</span>` : ""}</td>`
    : "<th></th><td></td>";
  const rows: string[] = [];
  for (let k = 0; k < cards.length; k += 2) rows.push(`<tr>${pair(cards[k])}${pair(cards[k + 1])}</tr>`);
  return `<h2>Summary</h2><table class="kv">${rows.join("")}</table>`;
}

function tableHtml(columns: ReportColumn[], rows: Record<string, unknown>[]): string {
  if (!columns.length) return "";
  const align = (c: ReportColumn) => (c.align === "right" ? ' class="r"' : c.align === "center" ? ' class="c"' : "");
  const body = rows.length
    ? rows.map((r) => `<tr>${columns.map((c) => `<td${align(c)}>${esc(cell(r[c.key]))}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${columns.length}" class="c muted">No records for the selected filters.</td></tr>`;
  return `<h2>Details <span class="muted">(${rows.length} row${rows.length === 1 ? "" : "s"})</span></h2>`
    + `<table class="data"><thead><tr>${columns.map((c) => `<th${align(c)}>${esc(c.header)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table>`;
}

/**
 * The report as a complete HTML document, ready to print.
 *
 * The school's name and the time appear once each, in the document's own
 * heading (Principal BUG-032): the page has no margin of its own (`@page
 * margin: 0`), so the browser has nowhere to print its header and footer -
 * the title (which carried the school's name again), the date and time, and
 * the address - and the sheet's margins come from the spacer rows of the
 * `.sheet` table instead, which repeat on every page. Set out as a document,
 * the figures as a list and each chart as labelled bars, not as the screen's
 * cards (Principal BUG-025, BUG-037).
 */
export function buildReportPrintHtml(report: ReportResult, opts: ReportPrintOptions = {}): string {
  const wide = report.columns.length > 7 && !opts.hideTable;
  const filters = opts.filters ?? Object.entries(report.filtersApplied ?? {}).map(([k, v]) => [k, String(v)] as [string, string]);
  const title = [opts.schoolName, report.title].filter(Boolean).join(" - ");
  const css = `
    @page { size: A4 ${wide ? "landscape" : "portrait"}; margin: 0; }
    * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    html, body { margin: 0; padding: 0; background: #fff; }
    body { font-family: Inter, system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; font-size: 10.5px; line-height: 1.4; padding: 0 16mm; }
    table.sheet { width: 100%; border-collapse: collapse; }
    table.sheet > thead > tr > td, table.sheet > tfoot > tr > td, table.sheet > tbody > tr > td { padding: 0; border: 0; background: none; }
    .sp-top { height: 14mm; } .sp-bot { height: 14mm; }
    thead { display: table-header-group; } tfoot { display: table-footer-group; }
    header { border-bottom: 2px solid ${BRAND}; padding-bottom: 8px; margin-bottom: 10px; }
    .school { font-size: 15px; font-weight: 700; letter-spacing: .2px; }
    h1 { margin: 3px 0 2px; font-size: 13px; font-weight: 600; color: ${BRAND}; }
    .meta { color: #475569; font-size: 9.5px; }
    .filters { margin: 0 0 12px; font-size: 9.5px; color: #334155; }
    .filters b { font-weight: 600; }
    h2 { font-size: 11px; margin: 12px 0 5px; padding-bottom: 3px; border-bottom: 1px solid #e2e8f0; color: #0f172a; }
    table.kv { width: 100%; border-collapse: collapse; font-size: 10px; }
    table.kv th { width: 22%; text-align: left; font-weight: 500; color: #475569; padding: 3px 8px 3px 0; vertical-align: top; }
    table.kv td { width: 28%; font-weight: 700; padding: 3px 12px 3px 0; vertical-align: top; word-break: break-word; }
    table.kv tr + tr th, table.kv tr + tr td { border-top: 1px dotted #e2e8f0; }
    .note { font-weight: 400; color: #92400e; font-size: 8.5px; }
    .charts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); column-gap: 18px; row-gap: 6px; }
    .chart { break-inside: avoid; }
    .chart h3 { margin: 4px 0 4px; font-size: 10px; font-weight: 600; color: #334155; }
    table.bars { width: 100%; border-collapse: collapse; font-size: 9px; }
    table.bars td { padding: 2px 0; vertical-align: middle; }
    td.bl { width: 34%; padding-right: 6px; color: #334155; word-break: break-word; }
    td.bt { width: 40%; }
    .bf { display: block; height: 7px; border-radius: 3px; }
    td.bv { text-align: right; font-weight: 600; padding-left: 6px; white-space: nowrap; }
    tr.tot td { border-top: 1px solid #cbd5e1; padding-top: 3px; font-weight: 700; }
    .empty { margin: 2px 0; color: #64748b; font-style: italic; }
    .more { margin: 2px 0 0; font-size: 8.5px; color: #64748b; }
    table.data { width: 100%; border-collapse: collapse; font-size: 9px; }
    table.data th { background: ${BRAND}; color: #fff; text-align: left; padding: 4px 6px; font-weight: 600; }
    table.data td { padding: 3px 6px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    table.data tbody tr:nth-child(even) td { background: #f8fafc; }
    tr { break-inside: avoid; }
    .r { text-align: right; } .c { text-align: center; } .muted { color: #64748b; font-weight: 400; }
  `;
  const filterLine = filters.length
    ? filters.map(([k, v]) => `<b>${esc(k)}:</b> ${esc(v)}`).join(" &nbsp;·&nbsp; ")
    : `none (the whole school)`;
  const charts = report.charts.length ? `<h2>Charts</h2><div class="charts">${report.charts.map(chartHtml).join("")}</div>` : "";
  const by = opts.generatedBy || report.generatedBy;
  const body = `<header>${opts.schoolName ? `<div class="school">${esc(opts.schoolName)}</div>` : ""}<h1>${esc(report.title)}</h1>`
    + `<div class="meta">${esc(report.categoryLabel)} &nbsp;·&nbsp; Generated ${esc(reportWhen(report.generatedAt))}${by ? ` by ${esc(by)}` : ""}</div></header>`
    + `<div class="filters">Filters: ${filterLine}</div>`
    + cardsHtml(report.summary)
    + charts
    + (opts.hideTable ? "" : tableHtml(report.columns, report.rows));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${css}</style></head><body>`
    + `<table class="sheet"><thead><tr><td><div class="sp-top"></div></td></tr></thead>`
    + `<tfoot><tr><td><div class="sp-bot"></div></td></tr></tfoot>`
    + `<tbody><tr><td>${body}</td></tr></tbody></table>`
    + `</body></html>`;
}

/**
 * Print a document from a hidden frame. `title` is what the browser offers as
 * the PDF's file name (BUG-211). Nothing of the page around it is printed.
 */
export function printReportDocument(html: string, title: string): void {
  if (typeof document === "undefined") return;
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.setAttribute("tabindex", "-1");
  frame.title = title;
  Object.assign(frame.style, { position: "fixed", right: "0", bottom: "0", width: "0", height: "0", border: "0", opacity: "0", pointerEvents: "none" });
  document.body.appendChild(frame);
  const win = frame.contentWindow;
  const doc = frame.contentDocument ?? win?.document;
  if (!win || !doc) { frame.remove(); return; }
  doc.open();
  doc.write(html);
  doc.close();
  const safe = title.replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim();
  doc.title = safe;
  const before = document.title;
  document.title = safe;
  let done = false;
  const cleanup = () => {
    if (done) return;
    done = true;
    document.title = before;
    setTimeout(() => frame.remove(), 1000);
  };
  win.addEventListener("afterprint", cleanup);
  // Let the frame lay out before the print dialog reads it.
  setTimeout(() => {
    try {
      win.focus();
      win.print();
    } finally {
      // Browsers whose print() returns at once fire afterprint; a long wait is
      // the backstop for those that do not.
      setTimeout(cleanup, 60_000);
    }
  }, 120);
}
