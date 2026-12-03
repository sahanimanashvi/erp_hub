"use client";

import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type AdmissionApplication } from "@skolar/api";
import { ChevronDown, ChevronRight, Download, List, Loader2 } from "lucide-react";
import { Card, StatCard, StatsBar } from "@principal/components/ui";
import { downloadCsv } from "@principal/components/actions";
import { DownloadMenu } from "@principal/components/DownloadMenu";
import { SOURCE_LABEL } from "@principal/lib/admissions";
import { PageTitle } from "@principal/components/shell/PageTitle";
import type { TableSection } from "@principal/lib/table-files";

const STAGE: Record<string, string> = { enquiry: "Enquiry", application: "Application", interview: "Interview", offer: "Offer", enrolled: "Enrolled" };
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");
/** One enquiry in brief: who, which class, how to reach them, how far it got and when it came in. */
const brief = (a: AdmissionApplication) => [a.applicant_name, a.class_applied ?? "", a.phone ?? "", STAGE[a.stage] ?? a.stage, day(a.created_at)];
const BRIEF_HEAD = ["Applicant", "Class", "Phone", "Stage", "Enquiry date"];


type Tile = { label: string; value: string };

export default function EnquiryReportPage() {
  const summaryQ = useQuery({
    queryKey: ["admissions-summary", "enquiry-report"],
    queryFn: () => api.admissionsSummary(),
  });
  const summary = summaryQ.data;

  const sources = useMemo(() => summary?.sources ?? [], [summary]);
  const sourceTotal = useMemo(() => sources.reduce((a, s) => a + (s.value ?? 0), 0), [sources]);

  // The enquiries behind each source, for the brief list a source opens (sheet round 9, BUG-71).
  const listQ = useQuery({ queryKey: ["admissions", "all"], queryFn: () => api.admissions() });
  const bySource = useMemo(() => {
    const m = new Map<string, AdmissionApplication[]>();
    for (const a of [...(listQ.data?.items ?? [])].sort((x, y) => (y.created_at ?? "").localeCompare(x.created_at ?? ""))) {
      m.set(a.source, [...(m.get(a.source) ?? []), a]);
    }
    return m;
  }, [listQ.data]);
  const [openSrc, setOpenSrc] = useState<Set<string>>(new Set());
  const allOpen = sources.length > 0 && sources.every((s) => openSrc.has(s.source));
  const toggle = (src: string) => setOpenSrc((o) => { const n = new Set(o); if (n.has(src)) n.delete(src); else n.add(src); return n; });
  const share = (v: number) => (sourceTotal ? `${Math.round((v / sourceTotal) * 100)}%` : "0%");

  /** The report as a file: the counts, the sources, and each source's enquiries in brief. */
  const sections = (): TableSection[] => [
    { title: "Summary", header: ["Measure", "Value"], rows: tiles.map((t) => [t.label, t.value]) },
    { title: "Enquiries by source", header: ["Source", "Enquiries", "Share"], rows: sources.map((s) => [SOURCE_LABEL[s.source] ?? s.source, s.value ?? 0, share(s.value ?? 0)]) },
    ...sources.map((s) => ({ title: `${SOURCE_LABEL[s.source] ?? s.source} (${s.value ?? 0})`, header: BRIEF_HEAD, rows: (bySource.get(s.source) ?? []).map(brief) })),
  ];

  const tiles: Tile[] = [
    { label: "Total Enquiries", value: String(summary?.total_enquiries ?? 0) },
    { label: "Applications", value: String(summary?.applications_received ?? 0) },
    { label: "Interviews", value: String(summary?.interviews ?? 0) },
    { label: "Offers", value: String(summary?.offers_sent ?? 0) },
    { label: "Enrolled", value: String(summary?.enrolled ?? 0) },
    { label: "Conversion %", value: `${summary?.conversion_pct ?? 0}%` },
  ];

  function exportCsv() {
    downloadCsv(
      "admission-enquiry-report",
      ["Source", "Enquiries", "Share %"],
      sources.map((s) => [
        SOURCE_LABEL[s.source] ?? s.source,
        s.value ?? 0,
        sourceTotal ? `${Math.round(((s.value ?? 0) / sourceTotal) * 100)}%` : "0%",
      ]),
    );
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Enquiry Report"}</PageTitle>
      {/* KPI tiles, with the page's actions beside them */}
      <StatsBar
        actions={
          <>
            <button
              onClick={exportCsv}
              disabled={sources.length === 0}
              className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 disabled:opacity-50"
            >
              <Download className="h-4 w-4" /> Download CSV
            </button>
            {/* The whole report as a PDF (or Excel), with each source's enquiries listed (sheet round 9, BUG-71). */}
            <DownloadMenu label="Download PDF" title="Enquiry Report" formats={["pdf", "xlsx"]} disabled={sources.length === 0 || listQ.isLoading} sections={sections} />
          </>
        }
      >
        {!summaryQ.isLoading && tiles.map((t) => (
          <StatCard key={t.label} label={t.label} value={t.value} />
        ))}
      </StatsBar>

      {summaryQ.isLoading ? (
        <Card><div className="py-12 text-center text-slate-400"><Loader2 className="mx-auto h-5 w-5 animate-spin" /></div></Card>
      ) : (
        <>
          {/* By Source */}
          <Card>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-semibold text-ink-900">Enquiries by Source</h2>
              <div className="flex items-center gap-3">
                <span className="text-sm text-slate-500">{sourceTotal} total</span>
                <button
                  type="button"
                  disabled={sources.length === 0}
                  onClick={() => setOpenSrc(allOpen ? new Set() : new Set(sources.map((s) => s.source)))}
                  aria-pressed={allOpen}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-sm font-semibold text-ink-800 hover:border-brand-300 disabled:opacity-50"
                >
                  <List className="h-4 w-4" /> {allOpen ? "Hide the lists" : "Show enquiries by source"}
                </button>
              </div>
            </div>
            <div className="overflow-x-auto rounded-xl border border-slate-100">
              <table className="w-full min-w-[420px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="px-4 py-3">Source</th>
                    <th className="px-4 py-3 text-right">Enquiries</th>
                    <th className="px-4 py-3 text-right">Share</th>
                    <th className="px-4 py-3 text-right">List</th>
                  </tr>
                </thead>
                <tbody>
                  {sources.length === 0 ? (
                    <tr><td colSpan={4} className="px-4 py-12 text-center text-sm text-slate-400">No source data available yet.</td></tr>
                  ) : sources.map((s) => {
                    const isOpen = openSrc.has(s.source);
                    const list = bySource.get(s.source) ?? [];
                    return (
                      <Fragment key={s.source}>
                        <tr className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                          <td className="px-4 py-3.5 font-medium text-ink-800">{SOURCE_LABEL[s.source] ?? s.source}</td>
                          <td className="px-4 py-3.5 text-right tabular-nums text-slate-700">{s.value ?? 0}</td>
                          <td className="px-4 py-3.5 text-right tabular-nums text-slate-500">{share(s.value ?? 0)}</td>
                          <td className="px-4 py-3.5 text-right">
                            <button type="button" onClick={() => toggle(s.source)} aria-expanded={isOpen} className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
                              {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />} {isOpen ? "Hide" : "View"}
                            </button>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="bg-slate-50/60">
                            <td colSpan={4} className="px-4 py-3">
                              {listQ.isLoading ? (
                                <p className="text-sm text-slate-400">Loading the enquiries…</p>
                              ) : list.length === 0 ? (
                                <p className="text-sm text-slate-400">No enquiry from this source is on the list.</p>
                              ) : (
                                <table className="w-full text-xs">
                                  <thead>
                                    <tr className="text-left font-semibold text-slate-500">
                                      {BRIEF_HEAD.map((h) => <th key={h} className="py-1.5 pr-3">{h}</th>)}
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100">
                                    {list.map((a) => (
                                      <tr key={a.id}>
                                        {brief(a).map((c, i) => <td key={i} className={`py-1.5 pr-3 ${i === 0 ? "font-semibold text-ink-900" : "text-ink-700"}`}>{c || "—"}</td>)}
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
