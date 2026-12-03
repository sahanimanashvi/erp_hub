"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type AdmissionAnalytics, type AdmissionConversion } from "@skolar/api";
import { Download, Info } from "lucide-react";
import { sourceLabel } from "@principal/lib/admissions";
import { btnGhost, btnPrimary, downloadCsv, Failed, Field, fyStart, Heading, inp, Loading, money, Panel, today } from "@principal/lib/ledger-ui";
import { DownloadMenu } from "@principal/components/DownloadMenu";
import { SessionPeriod } from "@principal/components/SessionPeriod";
import type { TableSection } from "@principal/lib/table-files";

/**
 * Admission Analytics: the enquiries made in a period, and how far each got (contacted, applied, admitted, lost),
 * by lead source, month, counsellor, campaign, class and preferred contact mode.
 */

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CONTACT: Record<string, string> = { call: "Call", whatsapp: "WhatsApp", sms: "SMS", email: "Email", any: "Any", "not recorded": "Not recorded" };
const pct = (n: number | null) => (n === null ? "—" : `${n}%`);
type Row = AdmissionConversion & { cost?: number; cost_per_admission?: number | null };

function Table({ title, rows, label, extra }: {
  title: string;
  rows: Row[];
  label?: (k: string) => string;
  extra?: Array<{ head: string; cell: (r: Row) => string }>;
}) {
  const peak = Math.max(1, ...rows.map((r) => r.enquiries));
  return (
    <Panel
      title={title}
      action={
        rows.length > 0 && (
          <button
            type="button"
            onClick={() =>
              downloadCsv(`admissions-by-${title.toLowerCase().replace(/\s+/g, "-")}`, [title, "Enquiries", "Contacted", "Applied", "Admitted", "Lost", "Conversion %", ...(extra ?? []).map((e) => e.head)],
                rows.map((r) => [label ? label(r.key) : r.key, r.enquiries, r.contacted, r.applied, r.enrolled, r.lost, r.conversion_rate ?? "", ...(extra ?? []).map((e) => e.cell(r))]))
            }
            className={btnGhost}
          >
            <Download className="h-4 w-4" /> Export
          </button>
        )
      }
    >
      {rows.length === 0 ? (
        <p className="py-4 text-center text-sm text-slate-500">No enquiries in this period.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold text-slate-500">
                <th className="py-2 pr-3">{title.replace(/^By (.)/, (_m, c: string) => c.toUpperCase())}</th>
                <th className="w-1/4 py-2 pr-3" />
                <th className="py-2 pr-3 text-right">Enquiries</th>
                <th className="py-2 pr-3 text-right">Contacted</th>
                <th className="py-2 pr-3 text-right">Applied</th>
                <th className="py-2 pr-3 text-right">Admitted</th>
                <th className="py-2 pr-3 text-right">Lost</th>
                <th className="py-2 pr-3 text-right">Conversion</th>
                {extra?.map((e) => (
                  <th key={e.head} className="py-2 pr-3 text-right">
                    {e.head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.key}>
                  <td className="py-2 pr-3 font-medium text-ink-900">{label ? label(r.key) : r.key}</td>
                  <td className="py-2 pr-3">
                    <div className="h-2 rounded-full bg-slate-100">
                      <div className="relative h-2 rounded-full bg-sky-300" style={{ width: `${(r.enquiries / peak) * 100}%` }}>
                        <div className="absolute inset-y-0 left-0 rounded-full bg-emerald-500" style={{ width: `${r.enquiries ? (r.enrolled / r.enquiries) * 100 : 0}%` }} />
                      </div>
                    </div>
                  </td>
                  <td className="py-2 pr-3 text-right tabular-nums">{r.enquiries}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{r.contacted}</td>
                  <td className="py-2 pr-3 text-right tabular-nums">{r.applied}</td>
                  <td className="py-2 pr-3 text-right font-semibold tabular-nums text-emerald-700">{r.enrolled}</td>
                  {/* 0, not blank: an empty cell read as missing data (sheet round 9, BUG-63). */}
                  <td className="py-2 pr-3 text-right tabular-nums text-rose-600">{r.lost ?? 0}</td>
                  <td className="py-2 pr-3 text-right font-semibold tabular-nums">{pct(r.conversion_rate)}</td>
                  {extra?.map((e) => (
                    <td key={e.head} className="py-2 pr-3 text-right tabular-nums">
                      {e.cell(r)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

const HEAD = ["Enquiries", "Contacted", "Applied", "Admitted", "Lost", "Conversion %"];
const conv = (r: Omit<AdmissionConversion, "key">) => [r.enquiries, r.contacted, r.applied, r.enrolled, r.lost ?? 0, r.conversion_rate ?? ""];
const monthLabel = (k: string) => `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}`;

/** Every table of the page in one file, for the master export (sheet round 9, BUG-64). */
function masterSections(d: AdmissionAnalytics): TableSection[] {
  const t = (title: string, rows: Row[], label: (k: string) => string = (k) => k, extra: Array<{ head: string; cell: (r: Row) => string }> = []): TableSection => ({
    title,
    header: [title.replace(/^By /, "").replace(/^./, (c) => c.toUpperCase()), ...HEAD, ...extra.map((e) => e.head)],
    rows: rows.map((r) => [label(r.key), ...conv(r), ...extra.map((e) => e.cell(r))]),
  });
  return [
    {
      title: "Summary",
      header: ["Measure", "Value"],
      rows: [
        ["Enquiries", d.total.enquiries],
        ["Contacted", `${d.total.contacted} (${pct(d.total.contact_rate)})`],
        ["Applied", d.total.applied],
        ["Admitted", d.total.enrolled],
        ["Lost", d.total.lost ?? 0],
        ["Conversion", pct(d.total.conversion_rate)],
        ["Days to admit, on average", d.avg_days_to_admit === null ? "No admission linked to an enquiry" : d.avg_days_to_admit],
      ],
    },
    t("By source", d.by_source, sourceLabel),
    t("By month", d.by_month, monthLabel),
    t("By counsellor", d.by_counsellor),
    t("By campaign", d.by_campaign, undefined, [
      { head: "Cost", cell: (r) => (r.cost ? money(Number(r.cost)) : "") },
      { head: "Per admission", cell: (r) => (r.cost_per_admission ? money(Number(r.cost_per_admission)) : "") },
    ]),
    t("By class", d.by_class),
    t("By preferred contact", d.by_contact_mode, (k) => CONTACT[k] ?? k),
  ];
}

export default function AdmissionAnalyticsPage() {
  const [f, setF] = useState({ from: fyStart(), to: today() });
  const [shown, setShown] = useState(f);
  const [err, setErr] = useState("");
  const q = useQuery({ queryKey: ["admission-analytics", shown], queryFn: () => api.admissionAnalytics(shown.from, shown.to) });
  const d = q.data;
  // No data can come from the future, so neither date can be after today (sheet round 9, BUG-65).
  const max = today();

  return (
    <div className="w-full space-y-5">
      <Heading title="Admission Reports" />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!f.from || !f.to) return setErr("Choose both dates.");
            if (f.from > max || f.to > max) return setErr("A date cannot be after today: there is no data from the future yet.");
            if (f.to < f.from) return setErr("The end date is before the start date.");
            setErr("");
            setShown(f);
          }}
        >
          <Field label="Session">
            <SessionPeriod from={f.from} to={f.to} onPick={(r) => { setErr(""); setF({ from: r.from, to: r.to }); setShown({ from: r.from, to: r.to }); }} />
          </Field>
          <Field label="Enquiries from">
            <input type="date" value={f.from} max={f.to && f.to < max ? f.to : max} onChange={(e) => setF({ ...f, from: e.target.value })} className={inp} />
          </Field>
          <Field label="To">
            <input type="date" value={f.to} min={f.from || undefined} max={max} onChange={(e) => setF({ ...f, to: e.target.value })} className={inp} />
          </Field>
          <button type="submit" className={btnPrimary}>
            Show
          </button>
          {d && (
            <div className="ml-auto">
              <DownloadMenu
                label="Master export"
                title="Admission Reports"
                subtitle={`Enquiries from ${d.from} to ${d.to}`}
                formats={["xlsx", "pdf"]}
                sections={() => masterSections(d)}
              />
            </div>
          )}
        </form>
        {err && <p className="mt-2 text-sm font-semibold text-rose-600" role="alert">{err}</p>}
      </Panel>
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : d && (
        <>
          <div className="grid gap-3 sm:grid-cols-4 xl:grid-cols-7">
            {[
              ["Enquiries", String(d.total.enquiries)],
              ["Contacted", `${d.total.contacted} (${pct(d.total.contact_rate)})`],
              ["Applied", String(d.total.applied)],
              ["Admitted", String(d.total.enrolled)],
              ["Lost", String(d.total.lost ?? 0)],
              ["Conversion", pct(d.total.conversion_rate)],
              ["Days to admit, on average", d.avg_days_to_admit === null ? "—" : `${d.avg_days_to_admit} day${d.avg_days_to_admit === 1 ? "" : "s"}`],
            ].map(([k, v]) => (
              <div key={k} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
                <p className="text-xs font-medium text-slate-500">{k}</p>
                <p className="mt-1 text-xl font-bold text-ink-900">{v}</p>
                {/* Why the average can be empty, and what it is made of (sheet round 9, BUG-62). */}
                {k!.startsWith("Days") && (
                  <p className="mt-1 text-[11px] leading-snug text-slate-400">
                    {d.avg_days_to_admit === null
                      ? "No admission in this period is linked to its enquiry."
                      : `Over ${d.admitted_timed ?? 0} admission${d.admitted_timed === 1 ? "" : "s"}; one admitted the day it was entered counts as 0.`}
                  </p>
                )}
              </div>
            ))}
          </div>
          <p className="flex gap-2 text-xs text-slate-500">
            <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Contacted: followed up past &quot;New&quot;, or moved on. Applied: past the enquiry stage. Lost: marked not interested before applying. The bar shows
            enquiries, with the admitted share in green.
          </p>
          <Table title="By source" rows={d.by_source} label={sourceLabel} />
          <Table title="By month" rows={d.by_month} label={monthLabel} />
          <Table title="By counsellor" rows={d.by_counsellor} />
          <Table
            title="By campaign"
            rows={d.by_campaign}
            extra={[
              { head: "Cost", cell: (r) => (r.cost ? money(Number(r.cost)) : "—") },
              { head: "Per admission", cell: (r) => (r.cost_per_admission ? money(Number(r.cost_per_admission)) : "—") },
            ]}
          />
          <Table title="By class" rows={d.by_class} />
          <Table title="By preferred contact" rows={d.by_contact_mode} label={(k) => CONTACT[k] ?? k} />
        </>
      )}
    </div>
  );
}
