"use client";

/**
 * Reusable Reports UI kit — shared by the Principal and Super Admin report pages
 * so the Reports module looks and behaves identically in both. Purely
 * presentational: data-loading, permissions and API calls stay in the consuming
 * app. Charts are hand-rolled inline SVG (no chart library in the workspace).
 * Design: white cards, rounded-2xl, soft shadow, brand-purple accents.
 */

import * as React from "react";
import {
  AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, CalendarClock, Check, ChevronDown, ChevronRight, Download, FileSpreadsheet,
  FileText, Loader2, Lock, Printer, Save, Search, Sparkles, X,
} from "lucide-react";
import { cn } from "./lib/cn";

// ---------------------------------------------------------------------------
// Types (mirror the analytics-service report contract)
// ---------------------------------------------------------------------------
export type ReportSummaryCard = { label: string; value: string | number; note?: string | null };
export type ReportChart = {
  type: "line" | "bar" | "donut";
  title: string;
  points?: { label: string; value: number }[];
  /** `count` is how many records a slice holds (2 receipts), beside its value. */
  segments?: { label: string; value: number; count?: number }[];
  /** A colour per segment where the meaning needs one (owed is red). */
  colors?: string[];
  /** How a value is written: rupees, a percentage or a count of `countNoun`s. */
  unit?: "inr" | "pct" | "count";
  /** The top of the scale (100 for percentages), so one bar is not a full block. */
  max?: number;
  /** What a count counts, singular: "receipt" (Principal BUG-035). */
  countNoun?: string;
};

/** "2 receipts", "1 receipt". */
export function countText(n: number, noun: string): string {
  return `${n.toLocaleString("en-IN")} ${noun}${n === 1 ? "" : "s"}`;
}

/** A chart value in its unit: "₹3,088", "49.4%", "12 results", "7". */
export function chartValueText(v: number, ch: Pick<ReportChart, "unit" | "countNoun">): string {
  if (ch.unit === "inr") return `₹${Math.round(v).toLocaleString("en-IN")}`;
  if (ch.unit === "pct") return `${v.toLocaleString("en-IN", { maximumFractionDigits: 1 })}%`;
  if (ch.unit === "count" && ch.countNoun) return countText(v, ch.countNoun);
  return v.toLocaleString("en-IN", { maximumFractionDigits: 1 });
}

/**
 * A donut's total and each slice in words (Principal BUG-035): the middle of
 * the ring says "₹3,088 / 2 receipts", the legend "Online · ₹3,088 · 2
 * receipts · 100%". Shared with the printed report.
 */
export function donutFacts(ch: ReportChart) {
  const segs = ch.segments ?? [];
  const total = segs.reduce((s, x) => s + x.value, 0);
  const counted = !!ch.countNoun && ch.unit !== "count" && segs.some((s) => typeof s.count === "number");
  const countOf = (n: number) => (counted ? countText(n, ch.countNoun!) : "");
  return {
    total,
    totalText: chartValueText(total, ch),
    totalCount: countOf(segs.reduce((s, x) => s + (x.count ?? 0), 0)),
    rows: segs.map((s) => ({
      label: s.label,
      value: chartValueText(s.value, ch),
      count: counted ? countOf(s.count ?? 0) : "",
      pct: `${total ? Math.round((s.value / total) * 100) : 0}%`,
    })),
  };
}
export type ReportColumn = { key: string; header: string; align?: "left" | "right" | "center" };
export type ReportResult = {
  reportKey: string; title: string; categoryLabel: string; scope: string; live: boolean;
  summary: ReportSummaryCard[]; charts: ReportChart[]; columns: ReportColumn[];
  rows: Record<string, unknown>[]; filtersApplied: Record<string, unknown>;
  generatedAt: string; generatedBy: string;
};
export type ReportCatalogItem = { key: string; title: string; live: boolean; filters: string[] };
export type ReportCatalogCategory = { key: string; label: string; icon: string; description: string; reports: ReportCatalogItem[] };

/** Audit actions in words. Only a Generate is recorded as one, never opening
 *  a page (Principal BUG-179), so it says so. */
export const REPORT_ACTION_LABEL: Record<string, string> = {
  "report.generated": "Generated",
  "report.exported": "Downloaded",
  "report.printed": "Printed",
  "report.template_created": "Report saved",
  "report.template_updated": "Saved report changed",
  "report.template_deleted": "Saved report deleted",
  "report.scheduled": "Schedule created",
  "report.schedule_updated": "Schedule changed",
  "report.schedule_deleted": "Schedule deleted",
  "report.schedule_run": "Scheduled run",
  "report.schedule_run_now": "Run now",
};
const dt = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

const CHART_COLORS = ["#0054F8", "#10b981", "#f59e0b", "#3b82f6", "#0054F8", "#ef4444", "#14b8a6", "#ec4899"];

// ---------------------------------------------------------------------------
// Layout shell
// ---------------------------------------------------------------------------
export function ReportsLayout({ sidebar, children }: { sidebar: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="grid gap-6 xl:grid-cols-[280px_minmax(0,1fr)]">
      <aside className="xl:sticky xl:top-6 xl:self-start">{sidebar}</aside>
      <div className="min-w-0 space-y-6">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Report-type grid — the active category's report types as a card grid
// (title panel + 3-up cards, active card filled). Shown at the top of every
// category page so every report module has the same layout.
// ---------------------------------------------------------------------------
export function ReportTypeGrid({
  categoryLabel, reports, activeKey, onSelect,
}: {
  categoryLabel: string;
  reports: ReportCatalogItem[];
  activeKey: string | null;
  onSelect: (reportKey: string) => void;
}) {
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-soft">
      <h2 className="mb-4 text-lg font-bold text-ink-900">{categoryLabel}</h2>
      {reports.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">No reports in this category.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {reports.map((r) => {
            const on = activeKey === r.key;
            return (
              <button
                key={r.key}
                type="button"
                data-feedback="off"
                onClick={() => onSelect(r.key)}
                className={cn(
                  "flex items-center gap-3 rounded-xl border px-4 py-3.5 text-left text-sm font-semibold transition",
                  on
                    ? "border-brand-600 bg-brand-600 text-white shadow-sm"
                    : "border-slate-200 bg-white text-slate-700 hover:border-brand-300 hover:bg-brand-50/50",
                )}
              >
                <FileText className={cn("h-4 w-4 shrink-0", on ? "text-white" : "text-slate-400")} />
                <span className="flex-1 leading-tight">{r.title}</span>
                {!r.live && (
                  <span className={cn("rounded px-1 text-[9px] font-bold uppercase", on ? "bg-white/20 text-white" : "bg-amber-50 text-amber-600")} title="This report is not built yet">not built</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Catalog (category accordion → report list)
// ---------------------------------------------------------------------------
export function ReportCatalog({
  categories, activeKey, onSelect, loading,
}: {
  categories: ReportCatalogCategory[];
  activeKey: string | null;
  onSelect: (categoryKey: string, reportKey: string) => void;
  loading?: boolean;
}) {
  const [open, setOpen] = React.useState<string | null>(categories[0]?.key ?? null);
  React.useEffect(() => {
    if (!open && categories[0]) setOpen(categories[0].key);
  }, [categories, open]);

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-100 bg-white p-6 shadow-soft">
        <div className="flex items-center justify-center gap-2 py-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading catalog…</div>
      </div>
    );
  }
  return (
    <nav className="rounded-2xl border border-slate-100 bg-white p-3 shadow-soft">
      <p className="px-2 pb-2 pt-1 text-sm font-bold text-ink-900">Report Catalog</p>
      <div className="space-y-1">
        {categories.map((cat) => {
          const isOpen = open === cat.key;
          return (
            <div key={cat.key}>
              <button
                type="button" data-feedback="off"
                onClick={() => setOpen(isOpen ? null : cat.key)}
                className={cn("flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition",
                  isOpen ? "bg-slate-50 text-ink-900" : "text-ink-700 hover:bg-slate-50")}
              >
                <span className="flex-1 truncate">{cat.label}</span>
                <span className="rounded-full bg-slate-100 px-1.5 text-[10px] font-semibold text-slate-500">{cat.reports.length}</span>
                <ChevronRight className={cn("h-3.5 w-3.5 shrink-0 text-slate-400 transition", isOpen && "rotate-90")} />
              </button>
              {isOpen && (
                <div className="mb-1 ml-2 space-y-0.5 border-l border-slate-100 pl-2">
                  {cat.reports.map((r) => {
                    const on = activeKey === r.key;
                    return (
                      <button
                        key={r.key} type="button" data-feedback="off"
                        onClick={() => onSelect(cat.key, r.key)}
                        className={cn("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition",
                          on ? "bg-brand-50 font-semibold text-brand-700" : "text-slate-500 hover:bg-slate-50 hover:text-ink-800")}
                      >
                        <span className="flex-1 truncate">{r.title}</span>
                        {!r.live && <span title="Representative data" className="rounded bg-amber-50 px-1 text-[9px] font-bold uppercase text-amber-600">rep</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Filter panel — renders only the filters relevant to the selected report
// ---------------------------------------------------------------------------
export const FILTER_META: Record<string, { label: string; type: "text" | "date" | "select"; options?: string[] }> = {
  academic_year: { label: "Session", type: "text" },
  term: { label: "Term", type: "select", options: ["Term 1", "Term 2", "Annual"] },
  exam: { label: "Exam", type: "text" },
  date_from: { label: "From", type: "date" },
  date_to: { label: "To", type: "date" },
  class_id: { label: "Class", type: "text" },
  section_id: { label: "Section", type: "text" },
  subject_id: { label: "Subject", type: "text" },
  teacher_id: { label: "Teacher", type: "text" },
  student_id: { label: "Student", type: "text" },
  staff_id: { label: "Staff", type: "text" },
  status: { label: "Status", type: "text" },
  payment_status: { label: "Payment Status", type: "select", options: ["", "pending", "partial", "paid"] },
  payment_mode: { label: "Payment Mode", type: "select", options: ["", "cash", "upi", "card", "bank", "online"] },
  fee_head: { label: "Fee Head", type: "text" },
  source: { label: "Source", type: "text" },
  category: { label: "Category", type: "text" },
  department: { label: "Department", type: "text" },
  designation: { label: "Designation", type: "text" },
  // department is above; these name the values a filter can take in words.
  staff_type: { label: "Staff Type", type: "text" },
  audience: { label: "Audience", type: "text" },
  channel: { label: "Channel", type: "text" },
  module: { label: "Module", type: "text" },
  plan: { label: "Plan", type: "select", options: ["", "basic", "premium", "enterprise"] },
  region: { label: "Region", type: "text" },
  school_id: { label: "School", type: "text" },
  subscription_status: { label: "Subscription", type: "text" },
  user_role: { label: "User Role", type: "text" },
};

/** A filter's name in words ("class_id" is "Class"). */
export const reportFilterLabel = (key: string) => FILTER_META[key]?.label ?? key.replace(/_id$/, "").replace(/_/g, " ");

const inp = "w-full rounded-xl border border-slate-200 px-3 py-2 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

export type ExportFormat = "csv" | "excel" | "pdf";
export const ALL_EXPORT_FORMATS: readonly ExportFormat[] = ["csv", "excel", "pdf"];

export function ReportFilterPanel({
  filters, values, onChange, onGenerate, generating, choices, applyMode, dirty, onReset,
}: {
  filters: string[];
  values: Record<string, string>;
  onChange: (key: string, value: string) => void;
  /** Needed without `applyMode`, where Generate runs the report. */
  onGenerate?: () => void;
  generating?: boolean;
  /** The school's own options for a filter (sessions, classes, exams), shown as
   *  a select instead of a box to type an id into. */
  choices?: Record<string, { value: string; label: string }[]>;
  /** Picking a report shows it, and changing a filter applies it to the report
   *  by itself: there is no Generate button (Principal BUG-034; it replaces
   *  the Generate-to-apply of BUG-289). The page applies the filters; `dirty`
   *  says they are not on the report yet, `generating` that it is updating. */
  applyMode?: boolean;
  dirty?: boolean;
  /** Put every filter back to "All". */
  onReset?: () => void;
}) {
  if (applyMode) {
    if (filters.length === 0) return null;
    const any = filters.some((k) => (values[k] ?? "") !== "");
    return (
      <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-soft">
        <div className="flex flex-wrap items-end gap-3">
          {filters.map((key) => <FilterField key={key} name={key} value={values[key] ?? ""} onChange={onChange} choices={choices?.[key]} />)}
          {any && onReset && (
            <button type="button" data-feedback="off" onClick={onReset} className="inline-flex h-10 items-center gap-1 px-1 text-xs font-semibold text-slate-500 hover:text-ink-800">
              <X className="h-3.5 w-3.5" /> Clear filters
            </button>
          )}
        </div>
        <p className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400" aria-live="polite">
          {generating || dirty ? <><Loader2 className="h-3 w-3 animate-spin" /> Updating the report for these filters…</> : "The report below uses these filters. It updates as soon as you change one."}
        </p>
      </div>
    );
  }
  const generate = onGenerate ?? (() => {});
  if (filters.length === 0) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-100 bg-white p-4 shadow-soft">
        <p className="text-sm text-slate-500">No filters for this report.</p>
        <GenerateButton onClick={generate} generating={generating} />
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-soft">
      <div className="flex flex-wrap items-end gap-3">
        {filters.map((key) => <FilterField key={key} name={key} value={values[key] ?? ""} onChange={onChange} choices={choices?.[key]} />)}
        <GenerateButton onClick={generate} generating={generating} />
      </div>
    </div>
  );
}

function FilterField({ name, value, onChange, choices }: {
  name: string; value: string; onChange: (key: string, value: string) => void; choices?: { value: string; label: string }[];
}) {
  const meta = FILTER_META[name] ?? { label: name, type: "text" as const };
  return (
    <div className="min-w-[140px]">
      <label className="mb-1 block text-[11px] font-medium text-slate-500">{meta.label}</label>
      {choices ? (
        <select className={inp} value={value} onChange={(e) => onChange(name, e.target.value)}>
          <option value="">All</option>
          {choices.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      ) : meta.type === "select" ? (
        <select className={inp} value={value} onChange={(e) => onChange(name, e.target.value)}>
          {(meta.options ?? []).map((o) => <option key={o} value={o}>{o || "All"}</option>)}
        </select>
      ) : (
        <input className={inp} type={meta.type === "date" ? "date" : "text"}
          value={value} onChange={(e) => onChange(name, e.target.value)}
          placeholder={meta.type === "date" ? "" : "Any"} />
      )}
    </div>
  );
}

function GenerateButton({ onClick, generating, disabled, title }: { onClick: () => void; generating?: boolean; disabled?: boolean; title?: string }) {
  return (
    // Greyed and saying so while it runs, so a second click cannot start a second run (BUG-199, BUG-200).
    <button type="button" data-feedback="off" onClick={onClick} disabled={generating || disabled} aria-busy={generating || undefined} title={title}
      className={cn("inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60",
        generating ? "disabled:cursor-wait" : "disabled:cursor-not-allowed")}>
      {generating ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {generating ? "Generating…" : "Generate"}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Summary cards
// ---------------------------------------------------------------------------
export function ReportSummaryCards({ cards }: { cards: ReportSummaryCard[] }) {
  if (!cards.length) return null;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {cards.map((c, i) => (
        <div key={`${c.label}-${i}`} className="rounded-2xl border border-slate-100 bg-white p-5 shadow-soft">
          <p className="truncate text-xs text-slate-500">{c.label}</p>
          <p className="mt-1 text-2xl font-bold text-ink-900">{c.value}</p>
          {c.note && <p className="mt-0.5 text-[11px] font-medium text-amber-600">{c.note}</p>}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Charts (hand-rolled SVG)
// ---------------------------------------------------------------------------
export function ReportCharts({ charts }: { charts: ReportChart[] }) {
  if (!charts.length) return null;
  return (
    <div className={cn("grid gap-6", charts.length > 1 ? "lg:grid-cols-2" : "")}>
      {charts.map((ch, i) => (
        <div key={`${ch.title}-${i}`} className="rounded-2xl border border-slate-100 bg-white p-6 shadow-soft">
          <h3 className="mb-4 text-sm font-bold text-ink-900">{ch.title}</h3>
          {/* Nothing to draw is said, not drawn as a lone dot at "—" (Principal BUG-170). */}
          {(ch.type === "donut" ? !(ch.segments ?? []).some((x) => x.value > 0) : !(ch.points ?? []).length) ? (
            <p className="grid h-32 place-items-center rounded-xl bg-slate-50 px-4 text-center text-sm text-slate-400">
              {/exam/i.test(ch.title) ? "No exams held yet. The chart fills in once an exam has results." : "Nothing to show yet."}
            </p>
          ) : ch.type === "line" && (ch.points ?? []).length === 1 ? (
            // One point is not a trend: a single dot on an empty grid read as a
            // broken chart (Principal BUG-170). Say what the one figure is.
            <div className="grid min-h-[8rem] place-items-center rounded-xl bg-slate-50 px-4 py-3 text-center">
              <div>
                <p className="text-2xl font-bold text-ink-900">{ch.unit ? chartValueText(ch.points![0]!.value, ch) : `${ch.points![0]!.value.toLocaleString("en-IN", { maximumFractionDigits: 1 })}${/exam|%|score|perform/i.test(ch.title) ? "%" : ""}`}</p>
                {/* The exam's whole name, wrapped, not cut to "Half Year" (Principal BUG-024). */}
                <p className="break-words text-xs text-slate-500">{ch.points![0]!.label}</p>
                <p className="mt-1 text-[11px] text-slate-400">
                  {/exam/i.test(ch.title) ? "Only one exam has results so far. The trend appears after the next one." : "Only one point so far. The trend appears with the next."}
                </p>
              </div>
            </div>
          ) : ch.type === "donut" ? <DonutChart chart={ch} />
            : ch.type === "bar" ? <BarChart chart={ch} />
            : <LineChart chart={ch} />}
        </div>
      ))}
    </div>
  );
}

/** Each point under its own dot, its whole label wrapped and its value
 *  beneath: labels spread edge to edge ran into each other and cut exam names
 *  short (Principal BUG-024). */
function LineChart({ chart }: { chart: ReportChart }) {
  const points = chart.points ?? [];
  const max = chart.max ?? Math.max(1, ...points.map((p) => p.value));
  const x = (i: number) => ((i + 0.5) * 300) / Math.max(1, points.length);
  const y = (v: number) => 90 - (Math.min(v, max) / max) * 80;
  const coords = points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ");
  return (
    <>
      <svg viewBox="0 0 300 100" className="h-32 w-full" preserveAspectRatio="none">
        {[10, 30, 50, 70, 90].map((v) => <line key={v} x1="0" y1={v} x2="300" y2={v} stroke="#f1f5f9" strokeWidth="1" />)}
        <polyline points={coords} fill="none" stroke="#0054F8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
        {points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.value)} r="3" fill="#fff" stroke="#0054F8" strokeWidth="2" vectorEffect="non-scaling-stroke" />)}
      </svg>
      <div className="mt-2 grid gap-1 text-center text-[10px]" style={{ gridTemplateColumns: `repeat(${Math.max(1, points.length)}, minmax(0, 1fr))` }}>
        {points.map((p, i) => (
          <span key={i} className="min-w-0" title={`${p.label}: ${chartValueText(p.value, chart)}`}>
            <span className="block break-words leading-tight text-slate-500">{p.label}</span>
            <span className="block font-semibold text-ink-800">{chartValueText(p.value, chart)}</span>
          </span>
        ))}
      </div>
    </>
  );
}

// A bar is only a background colour, and browsers drop those when printing unless told
// not to: without print-color-adjust the chart printed as its labels alone (RPT-067).
// Each bar carries its value and is measured against the scale (100 for a
// percentage): one class was one bar filling the card, a blue block with no
// figure (Principal BUG-031).
function BarChart({ chart }: { chart: ReportChart }) {
  const points = chart.points ?? [];
  const max = chart.max ?? Math.max(1, ...points.map((p) => p.value));
  return (
    <div className="flex h-48 items-end gap-2 border-b border-slate-200 pb-0">
      {points.map((p, i) => (
        <div key={`${p.label}-${i}`} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${p.label}: ${chartValueText(p.value, chart)}`}>
          <div className="flex h-32 w-full flex-col items-center justify-end">
            <span className="mb-0.5 whitespace-nowrap text-[10px] font-semibold text-ink-800">{chartValueText(p.value, chart)}</span>
            <div className="w-full max-w-[48px] rounded-t transition-all" style={{ printColorAdjust: "exact", WebkitPrintColorAdjust: "exact", height: `${Math.max(0, Math.min(1, p.value / max)) * 100}%`, minHeight: p.value > 0 ? 2 : 0, backgroundColor: CHART_COLORS[i % CHART_COLORS.length] }} />
          </div>
          <span className="line-clamp-2 h-7 w-full break-words text-center text-[10px] leading-tight text-slate-500">{p.label}</span>
        </div>
      ))}
    </div>
  );
}

/** The total in the middle of the ring, and each slice's amount, count and
 *  share beside its name (Principal BUG-035). */
function DonutChart({ chart }: { chart: ReportChart }) {
  const segments = chart.segments ?? [];
  const color = (i: number) => chart.colors?.[i] ?? CHART_COLORS[i % CHART_COLORS.length];
  const facts = donutFacts(chart);
  const total = facts.total || 1;
  let acc = 0;
  return (
    <div className="flex flex-wrap items-center gap-5">
      <div className="relative grid h-32 w-32 shrink-0 place-items-center">
        <svg viewBox="0 0 36 36" className="absolute inset-0 h-32 w-32 -rotate-90">
          {segments.map((s, i) => {
            const pct = (s.value / total) * 100;
            const seg = <circle key={s.label} cx="18" cy="18" r="15.9155" fill="none" stroke={color(i)} strokeWidth="4" pathLength={100} strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset={-acc} />;
            acc += pct;
            return seg;
          })}
        </svg>
        <div className="relative max-w-[88px] text-center leading-tight">
          <p className="break-words text-[13px] font-bold text-ink-900">{facts.totalText}</p>
          {facts.totalCount && <p className="text-[10px] text-slate-500">{facts.totalCount}</p>}
        </div>
      </div>
      <ul className="min-w-0 flex-1 space-y-1.5">
        {facts.rows.map((r, i) => (
          <li key={`${r.label}-${i}`} className="flex items-start gap-2 text-xs">
            <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color(i), printColorAdjust: "exact", WebkitPrintColorAdjust: "exact" }} />
            <span className="min-w-0 break-words text-ink-700">
              <span className="font-semibold text-ink-900">{r.label}</span>
              {[r.value, r.count, r.pct].filter(Boolean).map((t, j) => <span key={j}> · {t}</span>)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Data table
// ---------------------------------------------------------------------------
/** A cell's number, for sorting: "49.4%", "₹1,200" and 12 all sort as numbers. */
function sortNum(v: unknown): number | null {
  if (typeof v === "number") return v;
  const s = String(v ?? "").replace(/[₹,%\s]/g, "");
  return s !== "" && /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
}

/** A column worth a dropdown: a handful of repeated values (Designation,
 *  Department, Status), not names or numbers. */
function listColumn(rows: Record<string, unknown>[], key: string): string[] | null {
  if (rows.length < 2) return null;
  const vals = new Set<string>();
  for (const r of rows) {
    const v = r[key];
    if (typeof v === "number") return null;
    const t = String(v ?? "").trim();
    if (t === "" || sortNum(t) !== null) continue;
    vals.add(t);
    if (vals.size > 12) return null;
  }
  return vals.size >= 2 && vals.size < rows.length ? [...vals].sort((a, b) => a.localeCompare(b)) : null;
}

export function ReportDataTable({ columns, rows, minWidth = 640, interactive, onView }: {
  columns: ReportColumn[]; rows: Record<string, unknown>[]; minWidth?: number;
  /** Sort by any column, search the rows and narrow list-like columns
   *  (Designation, Department, Status) from their own values (Principal BUG-235). */
  interactive?: boolean;
  /** The rows as shown after sorting and narrowing, for an export of the view. */
  onView?: (rows: Record<string, unknown>[], narrowed: boolean) => void;
}) {
  const [sort, setSort] = React.useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [q, setQ] = React.useState("");
  const [picks, setPicks] = React.useState<Record<string, string>>({});
  const lists = React.useMemo(
    () => (interactive ? Object.fromEntries(columns.map((c) => [c.key, listColumn(rows, c.key)] as const).filter(([, v]) => v)) as Record<string, string[]> : {}),
    [interactive, columns, rows],
  );
  // A new report starts unsorted and unfiltered.
  React.useEffect(() => { setSort(null); setQ(""); setPicks({}); }, [columns]);
  const shown = React.useMemo(() => {
    if (!interactive) return rows;
    const term = q.trim().toLowerCase();
    let out = rows.filter((r) => Object.entries(picks).every(([k, v]) => !v || String(r[k] ?? "").trim() === v)
      && (!term || columns.some((c) => String(r[c.key] ?? "").toLowerCase().includes(term))));
    if (sort) {
      out = [...out].sort((a, b) => {
        const x = a[sort.key], y = b[sort.key];
        const nx = sortNum(x), ny = sortNum(y);
        const cmp = nx !== null && ny !== null ? nx - ny : String(x ?? "").localeCompare(String(y ?? ""), undefined, { numeric: true, sensitivity: "base" });
        return cmp * sort.dir;
      });
    }
    return out;
  }, [interactive, rows, columns, q, picks, sort]);
  const narrowed = interactive && (!!q.trim() || Object.values(picks).some(Boolean));
  React.useEffect(() => { onView?.(shown, !!narrowed); }, [shown, narrowed, onView]);
  if (!columns.length) return null;
  const toggleSort = (key: string) => setSort((s) => (!s || s.key !== key ? { key, dir: 1 } : s.dir === 1 ? { key, dir: -1 } : null));
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-6 shadow-soft">
      {interactive && rows.length > 1 && (
        <div className="mb-3 flex flex-wrap items-end gap-2 text-xs">
          <label className="relative">
            <span className="sr-only">Search the rows</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search rows" className="h-8 w-48 rounded-lg border border-slate-200 pl-8 pr-2 text-xs outline-none focus:border-brand-500" />
          </label>
          {Object.entries(lists).map(([key, vals]) => (
            <label key={key} className="flex items-center gap-1.5 text-slate-500">
              {columns.find((c) => c.key === key)?.header}
              <select value={picks[key] ?? ""} onChange={(e) => setPicks((p) => ({ ...p, [key]: e.target.value }))} className="h-8 rounded-lg border border-slate-200 px-2 text-xs text-ink-800">
                <option value="">All</option>
                {vals.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
            </label>
          ))}
          {narrowed && (
            <button type="button" data-feedback="off" onClick={() => { setQ(""); setPicks({}); }} className="h-8 px-1 font-semibold text-brand-700 hover:underline">Clear</button>
          )}
          <span className="ml-auto self-center text-slate-400">{narrowed ? `${shown.length} of ${rows.length} rows` : `${rows.length} rows`} · click a heading to sort</span>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm" style={{ minWidth }}>
          <thead>
            <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              {columns.map((c) => (
                <th key={c.key} className={cn("py-3 pr-3", c.align === "right" && "text-right", c.align === "center" && "text-center")}
                  aria-sort={sort?.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : undefined}>
                  {interactive && rows.length > 1 ? (
                    <button type="button" data-feedback="off" onClick={() => toggleSort(c.key)} className="inline-flex items-center gap-1 uppercase tracking-wide hover:text-ink-700" title={`Sort by ${c.header}`}>
                      {c.header}
                      {sort?.key === c.key ? (sort.dir === 1 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ArrowUpDown className="h-3 w-3 opacity-40" />}
                    </button>
                  ) : c.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((r, i) => (
              <tr key={i} className="hover:bg-slate-50/60">
                {columns.map((c) => <td key={c.key} className={cn("py-3 pr-3 text-ink-700", c.align === "right" && "text-right", c.align === "center" && "text-center")}>{String(r[c.key] ?? "—")}</td>)}
              </tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={columns.length} className="py-10 text-center text-sm text-slate-400">No records for the selected filters.</td></tr>}
            {rows.length > 0 && shown.length === 0 && <tr><td colSpan={columns.length} className="py-10 text-center text-sm text-slate-400">No rows match the search or the column filters.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Preview header + export menu
// ---------------------------------------------------------------------------
export function ReportPreviewHeader({
  report, onExport, onPrint, onSchedule, onSaveTemplate, canExport, canConfigure,
  formats = ALL_EXPORT_FORMATS, printLabel = "Print", combineDownloads, emptyReason, filterLabels, busy,
}: {
  /** One "CSV / Excel" button that asks which, instead of a CSV button and an
   *  Excel button doing the same thing (Principal BUG-269, BUG-290). */
  combineDownloads?: boolean;
  /** Set when there is nothing to download or print: the buttons are off and
   *  this says why, instead of an empty file and "exported" (BUG-279). */
  emptyReason?: string | null;
  /** The filters in words, for the chips under the title. */
  filterLabels?: [string, string][];
  /** A download or print is being prepared. */
  busy?: boolean;
  /** "Print / PDF" where Print is also how a PDF is saved, so PDF is not a
   *  second button doing the same thing (Principal BUG-218, BUG-236). */
  printLabel?: string;
  report: ReportResult;
  onExport: (fmt: ExportFormat) => void;
  /** Which download buttons to show. A portal that cannot really produce a
   *  format must not offer it: the Super Admin export route returns CSV for
   *  every format it accepts, so that portal offers CSV and PDF only, while
   *  Principal builds a genuine .xlsx client-side and offers that one file:
   *  Excel opens it, so a CSV beside it was a second button for the same
   *  table (Principal BUG-028, BUG-033). */
  formats?: readonly ExportFormat[];
  onPrint: () => void;
  onSchedule: () => void;
  onSaveTemplate: () => void;
  canExport?: boolean;
  canConfigure?: boolean;
}) {
  const applied: [string, string][] = filterLabels ?? Object.entries(report.filtersApplied).map(([k, v]) => [k, String(v)]);
  const off = !!emptyReason || !!busy;
  const csv = formats.includes("csv"), excel = formats.includes("excel");
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-6 shadow-soft">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-ink-900">{report.title}</h2>
            {!report.live && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-600">Not built yet</span>}
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            {/* Indian day/month order on screen and on paper alike: "11/7" read as 11 July (BUG-177). */}
            {report.categoryLabel} · Generated {new Date(report.generatedAt).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })} · by {report.generatedBy}
          </p>
          {applied.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {applied.map(([k, v]) => <span key={k} className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-ink-700">{k}: {v}</span>)}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canExport && <>
            {combineDownloads && csv && excel ? (
              <DownloadMenu disabled={off} title={emptyReason ?? undefined} onPick={onExport} />
            ) : <>
              {csv && <ExportBtn icon={<FileSpreadsheet className="h-4 w-4" />} label="CSV" onClick={() => onExport("csv")} disabled={off} title={emptyReason ?? undefined} />}
              {excel && <ExportBtn icon={<Download className="h-4 w-4" />} label="Excel" onClick={() => onExport("excel")} disabled={off} title={emptyReason ?? undefined} />}
            </>}
            {formats.includes("pdf") && <ExportBtn icon={<FileText className="h-4 w-4" />} label="PDF" onClick={() => onExport("pdf")} disabled={off} title={emptyReason ?? undefined} />}
          </>}
          <ExportBtn icon={busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />} label={printLabel} onClick={onPrint} disabled={off} title={emptyReason ?? undefined} />
          {canConfigure && <>
            <ExportBtn icon={<Save className="h-4 w-4" />} label="Save" onClick={onSaveTemplate} />
            <ExportBtn icon={<CalendarClock className="h-4 w-4" />} label="Schedule" onClick={onSchedule} primary />
          </>}
        </div>
      </div>
      {emptyReason && <p className="mt-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">{emptyReason}</p>}
    </div>
  );
}

function ExportBtn({ icon, label, onClick, primary, disabled, title }: { icon: React.ReactNode; label: string; onClick: () => void; primary?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button type="button" data-feedback="off" onClick={onClick} disabled={disabled} title={title}
      className={cn("inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition disabled:cursor-not-allowed disabled:opacity-50",
        primary ? "bg-brand-600 text-white hover:bg-brand-700" : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50")}>
      {icon} {label}
    </button>
  );
}

/** One button for the spreadsheet download; it asks which file to make. */
function DownloadMenu({ onPick, disabled, title }: { onPick: (fmt: ExportFormat) => void; disabled?: boolean; title?: string }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", close); };
  }, [open]);
  const pick = (fmt: ExportFormat) => { setOpen(false); onPick(fmt); };
  return (
    <div ref={ref} className="relative">
      <button type="button" data-feedback="off" onClick={() => setOpen((o) => !o)} disabled={disabled} title={title} aria-haspopup="menu" aria-expanded={open}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50">
        <FileSpreadsheet className="h-4 w-4" /> CSV / Excel <ChevronDown className="h-3.5 w-3.5" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-left shadow-lg">
          <button type="button" role="menuitem" data-feedback="off" onClick={() => pick("excel")} className="block w-full px-3 py-2 text-left text-xs hover:bg-slate-50">
            <span className="font-semibold text-ink-800">Excel workbook (.xlsx)</span>
            <span className="block text-[11px] text-slate-500">Opens in Excel or Google Sheets, numbers stay numbers</span>
          </button>
          <button type="button" role="menuitem" data-feedback="off" onClick={() => pick("csv")} className="block w-full px-3 py-2 text-left text-xs hover:bg-slate-50">
            <span className="font-semibold text-ink-800">CSV (.csv)</span>
            <span className="block text-[11px] text-slate-500">Plain text, for importing into other software</span>
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modals (schedule + save template)
// ---------------------------------------------------------------------------
function ModalShell({ title, subtitle, onClose, children }: { title: string; subtitle?: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="border-b border-slate-100 px-6 py-5">
          <h2 className="text-lg font-bold text-ink-900">{title}</h2>
          {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
        </div>
        <div className="space-y-4 px-6 py-5">{children}</div>
      </div>
    </div>
  );
}

export type ScheduleFormValue = {
  name: string; frequency: "daily" | "weekly" | "monthly"; recipients: string[]; export_format: string;
  at_time: string; weekday?: number; month_day?: number;
};

/**
 * What is wrong with one e-mail address, in words, or "" when nothing is. A
 * missing @ is said to be one: "not an e-mail address" left the reader to
 * guess (Principal BUG-030). The API says the same (schemas_reports.py).
 */
export function emailProblem(raw: string): string {
  const x = raw.trim();
  const ats = (x.match(/@/g) ?? []).length;
  if (ats === 0) return `"${x}" has no @. An e-mail address needs an @, like name@school.com.`;
  if (ats > 1) return `"${x}" has more than one @. Use one, like name@school.com.`;
  const [local, domain] = x.split("@") as [string, string];
  if (!local) return `"${x}" needs a name before the @, like name@school.com.`;
  if (!/^[^@\s]+\.[A-Za-z]{2,}$/.test(domain)) return `"${x}" needs a domain after the @, like name@school.com.`;
  return "";
}

/** Schedule a report, or edit a schedule (`initial`). Every field is checked
 *  here with a reason beside it, as the API checks them. */
/** What a schedule can attach, each really produced by the scheduler. */
const SCHEDULE_FORMATS: Record<string, { label: string; noun: string }> = {
  excel: { label: "Excel (.xlsx)", noun: "an Excel workbook" },
  pdf: { label: "PDF", noun: "a PDF" },
  csv: { label: "CSV", noun: "a CSV file" },
};

export function ScheduleReportModal({ reportTitle, saving, onClose, onSubmit, initial, error, formats = ["excel", "pdf"] }: {
  /** The formats offered: the page's own, Excel and PDF (Principal BUG-185).
   *  CSV is not offered as well, since Excel opens the workbook either way
   *  (Principal BUG-029); a schedule already sending CSV keeps it until edited. */
  formats?: string[];
  reportTitle: string; saving?: boolean; onClose: () => void;
  onSubmit: (v: ScheduleFormValue) => void;
  initial?: Partial<ScheduleFormValue>;
  /** The server's reason when it refused (a duplicate, say). */
  error?: string | null;
}) {
  const [name, setName] = React.useState(initial?.name ?? reportTitle);
  const [freq, setFreq] = React.useState<"daily" | "weekly" | "monthly">(initial?.frequency ?? "weekly");
  const [recipients, setRecipients] = React.useState((initial?.recipients ?? []).join(", "));
  // A schedule made with a format no longer offered (CSV) keeps it on screen
  // until changed, so editing its name does not quietly change its file.
  const offered = initial?.export_format && !formats.includes(initial.export_format) ? [...formats, initial.export_format] : formats;
  const [fmt, setFmt] = React.useState(initial?.export_format && offered.includes(initial.export_format) ? initial.export_format : (formats[0] ?? "excel"));
  const [atTime, setAtTime] = React.useState(initial?.at_time ?? "08:00");
  const [weekday, setWeekday] = React.useState(initial?.weekday ?? 0);
  const [monthDay, setMonthDay] = React.useState(initial?.month_day ?? 1);
  const [tried, setTried] = React.useState(false);
  const list = recipients.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
  const bad = list.map(emailProblem).filter(Boolean);
  const problems = {
    name: name.trim().length < 2 ? "Give the schedule a name." : "",
    recipients: list.length === 0 ? "Add at least one e-mail address, like name@school.com." : bad.length ? bad.join(" ") : "",
    at_time: /^([01]\d|2[0-3]):[0-5]\d$/.test(atTime) ? "" : "Pick a time.",
  };
  const blocked = Object.values(problems).some(Boolean);
  function submit() {
    setTried(true);
    if (blocked) return;
    onSubmit({
      name: name.trim(), frequency: freq, recipients: [...new Set(list.map((x) => x.toLowerCase()))], export_format: fmt, at_time: atTime,
      ...(freq === "weekly" ? { weekday } : {}), ...(freq === "monthly" ? { month_day: monthDay } : {}),
    });
  }
  const err = (k: keyof typeof problems) => tried && problems[k] ? <p className="mt-1 text-xs text-rose-600">{problems[k]}</p> : null;
  return (
    <ModalShell title={initial ? "Edit Schedule" : "Schedule Report"} subtitle="Deliver this report automatically." onClose={onClose}>
      <Field label="Name *"><input className={inp} value={name} maxLength={160} onChange={(e) => setName(e.target.value)} />{err("name")}</Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Frequency">
          <select className={inp} value={freq} onChange={(e) => setFreq(e.target.value as typeof freq)}>
            <option value="daily">Daily</option><option value="weekly">Weekly</option><option value="monthly">Monthly</option>
          </select>
        </Field>
        <Field label="Time *"><input className={inp} type="time" value={atTime} onChange={(e) => setAtTime(e.target.value)} />{err("at_time")}</Field>
      </div>
      {freq === "weekly" && (
        <Field label="Day">
          <select className={inp} value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
            {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
          </select>
        </Field>
      )}
      {freq === "monthly" && (
        <Field label="Day of the month">
          <select className={inp} value={monthDay} onChange={(e) => setMonthDay(Number(e.target.value))}>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </Field>
      )}
      <Field label="Recipients * (e-mail addresses, separated by commas)"><input className={inp} value={recipients} onChange={(e) => setRecipients(e.target.value)} placeholder="office@school.in, principal@school.in" />{err("recipients")}</Field>
      <Field label="Format"><select className={inp} value={fmt} onChange={(e) => setFmt(e.target.value)}>{offered.map((f) => <option key={f} value={f}>{SCHEDULE_FORMATS[f]?.label ?? f.toUpperCase()}</option>)}</select></Field>
      <p className="text-[11px] leading-snug text-slate-500">
        Sent {freq === "daily" ? "every day" : freq === "weekly" ? `every ${WEEKDAYS[weekday]}` : `on day ${monthDay} of every month`} at {atTime} (India time), to {list.length || "no"} address{list.length === 1 ? "" : "es"}, as {SCHEDULE_FORMATS[fmt]?.noun ?? "a file"} attached. The Last Run column shows whether delivery succeeded.
      </p>
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
      <ModalActions saving={saving} onClose={onClose} submitLabel={initial ? "Save changes" : "Schedule"} onSubmit={submit} />
    </ModalShell>
  );
}

export function SaveTemplateModal({ reportTitle, saving, onClose, onSubmit, error, editing, currentFilters }: {
  reportTitle: string; saving?: boolean; onClose: () => void;
  /** `replaceFilters` is only asked when editing. */
  onSubmit: (name: string, replaceFilters?: boolean) => void; error?: string | null;
  /** Edit a saved report: rename it, and optionally give it the filters set on
   *  screen now (Principal BUG-238). */
  editing?: { name: string; filtersText: string };
  /** The filters on screen now, in words, offered when editing. */
  currentFilters?: string;
}) {
  const [name, setName] = React.useState(editing?.name ?? reportTitle);
  const [replace, setReplace] = React.useState(false);
  const [tried, setTried] = React.useState(false);
  const empty = name.trim().length < 2;
  return (
    <ModalShell title={editing ? "Edit Saved Report" : "Save Report Template"} subtitle={editing ? "Rename it, or give it the filters set on screen now." : "Reuse this report with its filters."} onClose={onClose}>
      <Field label={editing ? "Name *" : "Template Name *"}><input className={inp} value={name} maxLength={160} onChange={(e) => setName(e.target.value)} />{tried && empty && <p className="mt-1 text-xs text-rose-600">Give it a name.</p>}</Field>
      {editing && (
        <div className="space-y-2 rounded-xl bg-slate-50 px-3 py-2.5 text-xs text-slate-600">
          <p><span className="font-semibold text-ink-800">Its filters:</span> {editing.filtersText || "none"}</p>
          {currentFilters !== undefined && (
            <label className="flex items-start gap-2">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} className="mt-0.5" />
              <span>Use the filters set on screen now instead: {currentFilters || "none"}</span>
            </label>
          )}
        </div>
      )}
      {error && <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</p>}
      <ModalActions saving={saving} onClose={onClose} submitLabel={editing ? "Save changes" : "Save Template"} onSubmit={() => { setTried(true); if (!empty) onSubmit(name.trim(), editing ? replace : undefined); }} />
    </ModalShell>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><label className="mb-1.5 block text-xs font-medium text-slate-500">{label}</label>{children}</div>;
}
function ModalActions({ saving, onClose, onSubmit, submitLabel }: { saving?: boolean; onClose: () => void; onSubmit: () => void; submitLabel: string }) {
  return (
    <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
      <button type="button" onClick={onClose} className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
      <button type="button" onClick={onSubmit} disabled={saving} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} {submitLabel}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Recent / scheduled tables
// ---------------------------------------------------------------------------
/** The outcome of a schedule's last run. `partial` means the report was
 *  generated but not delivered to everyone — shown distinctly from `ok`,
 *  because "scheduled" used to mean nothing had run at all. */
function LastRun({ at, status, error }: { at?: string | null; status?: string | null; error?: string | null }) {
  if (!at) return <span className="text-xs text-slate-400">Never run</span>;
  const tone = status === "ok" ? "text-emerald-600"
    : status === "partial" ? "text-amber-600" : "text-rose-600";
  return (
    <span className="block">
      <span className={cn("text-xs font-semibold", tone)}>{status ?? "—"}</span>
      <span className="block text-[11px] text-slate-400">{dt(at)}</span>
      {error && <span className="mt-0.5 block max-w-[280px] text-[11px] leading-snug text-slate-500">{error}</span>}
    </span>
  );
}

/**
 * Saved report templates — listed, re-applicable, and removable.
 *
 * Save Template used to be write-only: the record was created, nothing in the UI
 * ever showed it, and no route existed to remove one, so a template saved by
 * mistake was permanent. A saved filter set that cannot be re-applied is not a
 * feature, it is a leak.
 */
export function SavedTemplatesTable({
  rows, onApply, onDelete, onEdit, busyId, titleOf, filtersText,
}: {
  titleOf?: (reportKey: string) => string;
  /** Rename a saved report or change its filters (Principal BUG-238). */
  onEdit?: (row: { id: string; name: string; report_key: string; filters: Record<string, unknown> }) => void;
  /** A saved report's filters in words. */
  filtersText?: (filters: Record<string, unknown>) => string;
  rows: { id: string; name: string; report_key: string; filters: Record<string, unknown>; created_at: string }[];
  onApply?: (row: { id: string; name: string; report_key: string; filters: Record<string, unknown> }) => void;
  onDelete?: (id: string, name: string) => void;
  busyId?: string | null;
}) {
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-6 shadow-soft">
      <h3 className="mb-4 text-sm font-bold text-ink-900">Saved Reports</h3>
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-400">
          No saved reports yet. Open a report, set its filters, then use <b>Save</b> to keep them.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead><tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="py-3 pr-3">Name</th><th className="py-3 pr-3">Report</th><th className="py-3 pr-3">Filters</th><th className="py-3 pr-3">Saved</th><th className="py-3 pr-1 text-right">Actions</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => {
                const filters = Object.entries(r.filters ?? {});
                return (
                  <tr key={r.id} className="hover:bg-slate-50/60">
                    <td className="py-3 pr-3 font-medium text-ink-800">{r.name}</td>
                    <td className="py-3 pr-3 text-slate-500">{titleOf?.(r.report_key) ?? r.report_key}</td>
                    <td className="py-3 pr-3 text-slate-500">
                      {filters.length === 0
                        ? <span className="text-slate-400">No filters</span>
                        : filtersText ? filtersText(r.filters ?? {}) : filters.map(([k, v]) => `${k}: ${String(v)}`).join(", ")}
                    </td>
                    <td className="py-3 pr-3 text-slate-500">{dt(r.created_at)}</td>
                    <td className="py-3 pr-1 text-right">
                      <span className="inline-flex items-center gap-3">
                        {onApply && (
                          <button data-feedback="off" onClick={() => onApply(r)}
                            className="text-xs font-semibold text-brand-600 hover:underline">Apply</button>
                        )}
                        {onEdit && (
                          <button data-feedback="off" disabled={busyId === r.id} onClick={() => onEdit(r)}
                            className="text-xs font-semibold text-brand-600 hover:underline disabled:opacity-50">Edit</button>
                        )}
                        {onDelete && (
                          <button data-feedback="off" disabled={busyId === r.id} onClick={() => onDelete(r.id, r.name)}
                            className="text-xs font-semibold text-rose-600 hover:underline disabled:opacity-50">
                            {busyId === r.id ? "Deleting…" : "Delete"}
                          </button>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

type ScheduleRow = { id: string; name: string; report_key: string; frequency: string; status: string; next_run_at: string | null; recipients?: string[]; export_format?: string; last_run_at?: string | null; last_status?: string | null; last_error?: string | null };

export function ScheduledReportsTable({ rows, onDelete, onRunNow, onEdit, onToggle, busyId, titleOf }: {
  rows: ScheduleRow[];
  onDelete?: (id: string, name: string) => void;
  onRunNow?: (id: string, name: string) => void;
  onEdit?: (row: ScheduleRow) => void;
  /** Pause an active schedule, resume a paused one. */
  onToggle?: (row: ScheduleRow) => void;
  busyId?: string | null;
  titleOf?: (reportKey: string) => string;
}) {
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-6 shadow-soft">
      <h3 className="mb-4 text-sm font-bold text-ink-900">Scheduled Reports</h3>
      {rows.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">No scheduled reports yet.</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead><tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="py-3 pr-3">Name</th><th className="py-3 pr-3">Report</th><th className="py-3 pr-3">Sent to</th><th className="py-3 pr-3">Frequency</th><th className="py-3 pr-3">Next Run</th><th className="py-3 pr-3">Last Run</th><th className="py-3 pr-3">Status</th><th className="py-3 pr-1 text-right">Action</th>
            </tr></thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50/60">
                  <td className="py-3 pr-3 font-medium text-ink-800">{r.name}</td>
                  <td className="py-3 pr-3 text-slate-500">{titleOf?.(r.report_key) ?? r.report_key}</td>
                  <td className="py-3 pr-3 text-xs text-slate-600">{(r.recipients ?? []).join(", ") || <span className="text-rose-600">No one</span>}</td>
                  <td className="py-3 pr-3 capitalize text-ink-700">{r.frequency}{r.export_format ? <span className="block text-[11px] normal-case text-slate-400">{r.export_format === "excel" ? "Excel" : r.export_format === "pdf" ? "PDF" : "CSV"}</span> : null}</td>
                  <td className="py-3 pr-3 text-ink-700">{r.status === "active" && r.next_run_at ? dt(r.next_run_at) : r.status === "paused" ? "Paused" : "—"}</td>
                  <td className="py-3 pr-3"><LastRun at={r.last_run_at} status={r.last_status} error={r.last_error} /></td>
                  <td className="py-3 pr-3"><span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", r.status === "active" ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-500")}>{r.status === "active" ? "Active" : r.status === "paused" ? "Paused" : r.status}</span></td>
                  <td className="py-3 pr-1 text-right">
                    <span className="inline-flex items-center gap-3">
                      {onRunNow && (
                        <button data-feedback="off" disabled={busyId === r.id} onClick={() => onRunNow(r.id, r.name)}
                          className="text-xs font-semibold text-brand-600 hover:underline disabled:opacity-50">
                          {busyId === r.id ? "Running…" : "Run now"}
                        </button>
                      )}
                      {onEdit && <button data-feedback="off" disabled={busyId === r.id} onClick={() => onEdit(r)} className="text-xs font-semibold text-brand-600 hover:underline disabled:opacity-50">Edit</button>}
                      {onToggle && (r.status === "active" || r.status === "paused") && (
                        <button data-feedback="off" disabled={busyId === r.id} onClick={() => onToggle(r)} className="text-xs font-semibold text-slate-600 hover:underline disabled:opacity-50">
                          {r.status === "active" ? "Pause" : "Resume"}
                        </button>
                      )}
                      {onDelete && (
                        <button data-feedback="off" disabled={busyId === r.id} onClick={() => onDelete(r.id, r.name)}
                          className="text-xs font-semibold text-rose-600 hover:underline disabled:opacity-50">Delete</button>
                      )}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function RecentReportsTable({ rows, titleOf, actorOf, onMore, hasMore, loadingMore, toolbar, filtered }: {
  /** Filters shown beside the heading (Principal BUG-286). */
  toolbar?: React.ReactNode;
  /** Whether a filter is on, so an empty list says "no matches". */
  filtered?: boolean;
  rows: { action: string; report_key: string | null; actor_role: string | null; actor_user_id?: string | null; created_at: string; metadata?: Record<string, unknown> | null }[];
  titleOf?: (reportKey: string) => string;
  /** A person's name for their user id, when the page knows it. */
  actorOf?: (userId: string | null | undefined, role: string | null) => string;
  onMore?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-slate-100 bg-white p-6 shadow-soft">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <h3 className="text-sm font-bold text-ink-900">Report Audit Log</h3>
        {toolbar}
      </div>
      {rows.length === 0 ? <p className="py-6 text-center text-sm text-slate-400">{filtered ? "No report activity matches these filters." : "No report activity yet."}</p> : (
        // A long log scrolls inside its card instead of stretching the page (BUG-281).
        <div className="max-h-[28rem] space-y-2 overflow-y-auto pr-1">
          {rows.map((r, i) => {
            const meta = (r.metadata ?? {}) as Record<string, unknown>;
            const flt = Object.entries((meta.filters ?? {}) as Record<string, unknown>).filter(([, v]) => v !== "" && v != null);
            const extra = [
              typeof meta.format === "string" ? (meta.format === "excel" ? "Excel" : String(meta.format).toUpperCase()) : "",
              typeof meta.name === "string" ? `“${meta.name}”` : "",
              typeof meta.frequency === "string" ? String(meta.frequency) : "",
              flt.length ? `filters: ${flt.map(([k, v]) => `${k.replace(/_id$/, "").replace(/_/g, " ")} ${String(v)}`).join(", ")}` : "",
            ].filter(Boolean).join(" · ");
            return (
              <div key={i} className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-50 pb-2 text-sm last:border-0">
                <span className="flex min-w-0 flex-wrap items-center gap-2 text-slate-700">
                  <span className="rounded bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold text-brand-700">{REPORT_ACTION_LABEL[r.action] ?? r.action.replace("report.", "").replace(/_/g, " ")}</span>
                  <span className="text-slate-600">{r.report_key ? (titleOf?.(r.report_key) ?? r.report_key) : "—"}</span>
                  {extra && <span className="text-xs text-slate-400">{extra}</span>}
                </span>
                <span className="text-xs text-slate-400">{actorOf ? actorOf(r.actor_user_id, r.actor_role) : r.actor_role} · {dt(r.created_at)}</span>
              </div>
            );
          })}
          {hasMore && onMore && (
            <div className="pt-2 text-center">
              <button type="button" data-feedback="off" onClick={onMore} disabled={loadingMore} className="text-sm font-semibold text-brand-700 hover:underline disabled:opacity-50">
                {loadingMore ? "Loading…" : "Show more"}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function ReportEmptyState({ title = "Pick a report", body = "Choose a category and report type from the catalog, set your filters, and click Generate." }: { title?: string; body?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed border-slate-200 bg-white py-20 text-center shadow-soft">
      <span className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Search className="h-7 w-7" /></span>
      <h3 className="text-lg font-bold text-ink-900">{title}</h3>
      <p className="max-w-sm text-sm text-slate-500">{body}</p>
    </div>
  );
}

export function ReportPermissionDenied({ message = "You don't have permission to view reports." }: { message?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-100 bg-white py-16 text-center shadow-soft">
      <span className="grid h-12 w-12 place-items-center rounded-2xl bg-slate-100 text-slate-400"><Lock className="h-6 w-6" /></span>
      <p className="font-semibold text-ink-800">Restricted</p>
      <p className="max-w-sm text-sm text-slate-500">{message}</p>
    </div>
  );
}

export function ReportErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border border-rose-100 bg-white py-14 text-center shadow-soft">
      <span className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-rose-500"><AlertTriangle className="h-6 w-6" /></span>
      <p className="font-semibold text-ink-800">Couldn't generate the report</p>
      <p className="max-w-sm text-sm text-slate-500">{message}</p>
      {onRetry && <button data-feedback="off" onClick={onRetry} className="mt-1 inline-flex h-10 items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white hover:brightness-95">Retry</button>}
    </div>
  );
}

export function ReportLoading() {
  return <div className="flex items-center justify-center gap-3 rounded-2xl border border-slate-100 bg-white py-20 text-slate-400 shadow-soft"><Loader2 className="h-5 w-5 animate-spin" /> Generating report…</div>;
}

/**
 * Lightweight transient toast for setup/report actions ("Report scheduled",
 * "Exported …"). `notify(message)` shows it; it auto-dismisses after a few
 * seconds. Pair the returned `message` with <SetupToast message={message} />.
 */
export function useSetupToast(): [string | null, (message: string) => void] {
  const [message, setMessage] = React.useState<string | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = React.useCallback((msg: string) => {
    setMessage(msg);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMessage(null), 3200);
  }, []);
  React.useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return [message, notify];
}

export function SetupToast({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2" role="status" aria-live="polite">
      <div className="flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-lg">
        <Check className="h-4 w-4 text-emerald-400" />
        {message}
      </div>
    </div>
  );
}
