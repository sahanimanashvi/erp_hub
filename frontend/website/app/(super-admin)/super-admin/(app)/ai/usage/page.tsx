"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { cp, type CpUsageRow } from "@skolar/api";
import { Activity, Coins, Hash, ShieldAlert, X } from "lucide-react";
import { Card, EmptyState, ErrorState, PageHeader, Spinner, StatCard } from "@super-admin/components/ui";
import { fmtTokens, fmtUsd, fmtWhen, inp } from "@super-admin/components/cp-kit";

const FEATURE_LABEL: Record<string, string> = {
  assistant: "Portal assistant", tutor: "Student tutor", quiz: "Quiz builder", assignment: "Assignment writer",
  grading: "Assignment check", notes: "Notes", board: "Smart board", reports: "Reports",
  voice: "AI voice", images: "AI pictures", other: "Other",
};

/** YYYY-MM-DD in the browser's own calendar. `toISOString()` is UTC, so in IST
 *  local midnight on the 1st came out as the previous month's last day and the
 *  default range started a day early. */
function iso(d: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * AI Usage — tokens and cost, by school, by person, by feature and by model.
 *
 * Every AI call from every school server passes through this server's gateway
 * and is recorded, so these are measured figures, not estimates. Cost appears
 * once model prices are entered under AI Models & Keys.
 */
export default function AiUsagePage() {
  const today = new Date();
  const [start, setStart] = useState(iso(new Date(today.getFullYear(), today.getMonth(), 1)));
  const [end, setEnd] = useState(iso(today));
  const [school, setSchool] = useState<{ id: string; name: string } | null>(null);

  const usageQ = useQuery({
    queryKey: ["cp-ai-usage", start, end, school?.id],
    queryFn: () => cp.aiUsage({ start, end, school_id: school?.id }),
  });
  const recentQ = useQuery({ queryKey: ["cp-ai-recent", school?.id], queryFn: () => cp.aiRecentCalls(school?.id) });
  const u = usageQ.data;
  const maxDay = useMemo(() => Math.max(1, ...(u?.daily ?? []).map((d) => d.tokens)), [u]);

  return (
    <>
      <PageHeader
        title="AI Usage"
        subtitle={school ? `${school.name} — every person who used AI, and on what.` : "Every AI call across every school, measured at the gateway."}
      />
      <Card className="mb-6 flex flex-wrap items-end gap-4">
        <label className="text-sm font-semibold text-slate-700">From<input type="date" value={start} max={end} onChange={(e) => setStart(e.target.value)} className={`${inp} mt-1.5 w-44`} /></label>
        <label className="text-sm font-semibold text-slate-700">To<input type="date" value={end} min={start} onChange={(e) => setEnd(e.target.value)} className={`${inp} mt-1.5 w-44`} /></label>
        {school && (
          <button onClick={() => setSchool(null)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-brand-50 px-4 text-sm font-semibold text-brand-700 hover:bg-brand-100">
            {school.name} <X className="h-4 w-4" />
          </button>
        )}
      </Card>

      {usageQ.isLoading ? <Spinner /> : usageQ.isError ? <ErrorState message="Couldn't load usage." /> : u && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard label="Tokens" value={fmtTokens(u.totals.tokens)} icon={<Hash className="h-6 w-6" />} />
            <StatCard label={u.prices_configured ? "Cost (USD)" : "Cost — prices not set"} value={fmtUsd(u.totals.cost_micros)} icon={<Coins className="h-6 w-6" />} accent="green" />
            <StatCard label="AI calls" value={u.totals.calls.toLocaleString()} icon={<Activity className="h-6 w-6" />} />
            <StatCard label="Refused / failed" value={`${u.totals.refused} / ${u.totals.errors}`} icon={<ShieldAlert className="h-6 w-6" />} accent="amber" />
          </div>

          <Card className="mt-6">
            <h2 className="mb-4 font-semibold text-ink-900">Tokens per day</h2>
            {!u.daily.length ? <p className="py-8 text-center text-sm text-slate-400">No AI calls in this period.</p> : (
              <div className="flex h-40 items-end gap-1 overflow-x-auto">
                {u.daily.map((d) => (
                  <div key={d.key} className="group relative flex min-w-[14px] flex-1 flex-col items-center justify-end">
                    <div className="w-full rounded-t bg-brand-500/80 transition group-hover:bg-brand-600" style={{ height: `${Math.max(2, (d.tokens / maxDay) * 100)}%` }} title={`${d.key}: ${fmtTokens(d.tokens)} tokens, ${d.calls} calls, ${fmtUsd(d.cost_micros)}`} />
                  </div>
                ))}
              </div>
            )}
          </Card>

          <div className="mt-6 grid gap-6 xl:grid-cols-2">
            {!school && (
              // The "Platform (no school)" row has no key: the usage API can only
              // narrow to a school id, so it is shown but not offered as a link.
              <Breakdown title="By school" rows={u.by_school} label={(r) => r.name ?? "—"}
                sub={(r) => (r.key ? r.slug ?? "" : "Calls made outside any school")}
                onPick={(r) => r.key && setSchool({ id: r.key, name: r.name ?? "School" })} pickHint="Open this school's people" />
            )}
            <Breakdown title="By person" rows={u.by_user} label={(r) => r.name || r.email || r.key || "—"}
              sub={(r) => [r.role, school ? r.email : r.school].filter(Boolean).join(" · ")} />
            <Breakdown title="By feature" rows={u.by_feature} label={(r) => FEATURE_LABEL[r.key ?? ""] ?? r.key ?? "—"} />
            <Breakdown title="By model" rows={u.by_model} label={(r) => r.key ?? "—"} />
          </div>
        </>
      )}

      <Card className="mt-6 overflow-x-auto p-0">
        <h2 className="border-b border-slate-100 px-5 py-4 font-semibold text-ink-900">Latest calls</h2>
        {recentQ.isLoading ? <Spinner /> : recentQ.isError ? (
          <div className="p-5"><ErrorState message="Couldn't load the latest calls." /></div>
        ) : !(recentQ.data ?? []).length ? (
          <p className="px-5 py-8 text-center text-sm text-slate-400">No calls yet.</p>
        ) : (
          <table className="w-full min-w-[820px] text-sm">
            <thead><tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="py-2.5 pl-5 pr-3">When</th><th className="py-2.5 pr-3">Who</th><th className="py-2.5 pr-3">Feature</th>
              <th className="py-2.5 pr-3">Model</th><th className="py-2.5 pr-3">Tokens</th><th className="py-2.5 pr-5">Result</th>
            </tr></thead>
            <tbody>
              {(recentQ.data ?? []).map((c, i) => (
                <tr key={i} className="border-b border-slate-50 last:border-0">
                  <td className="py-2 pl-5 pr-3 text-ink-700">{fmtWhen(c.at)}</td>
                  <td className="py-2 pr-3 text-ink-700">{c.user_email ?? "—"}{c.role ? <span className="text-xs text-slate-400"> · {c.role}</span> : null}</td>
                  <td className="py-2 pr-3 text-ink-700">{c.feature}</td>
                  <td className="py-2 pr-3 text-ink-700">{c.model ?? "—"}</td>
                  <td className="py-2 pr-3 text-ink-700">{fmtTokens(c.tokens)}</td>
                  <td className="py-2 pr-5">
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${c.status === "ok" ? "bg-emerald-50 text-emerald-700" : c.status === "refused" ? "bg-amber-50 text-amber-700" : "bg-rose-50 text-rose-700"}`} title={c.error ?? undefined}>
                      {c.status === "ok" ? `${c.latency_ms} ms` : c.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </>
  );
}

function Breakdown({ title, rows, label, sub, onPick, pickHint }: {
  title: string; rows: CpUsageRow[]; label: (r: CpUsageRow) => string; sub?: (r: CpUsageRow) => string;
  onPick?: (r: CpUsageRow) => void; pickHint?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.tokens));
  return (
    <Card className="p-0">
      <h2 className="border-b border-slate-100 px-5 py-4 font-semibold text-ink-900">{title}</h2>
      {!rows.length ? <div className="p-5"><EmptyState title="Nothing in this period" /></div> : (
        <ul className="max-h-[420px] divide-y divide-slate-50 overflow-y-auto">
          {rows.map((r, i) => {
            const body = (
              <>
                <div className="flex items-baseline justify-between gap-3">
                  <p className="min-w-0 truncate font-medium text-ink-800">{label(r)}</p>
                  <p className="shrink-0 text-sm font-semibold text-ink-900">{fmtTokens(r.tokens)}</p>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-brand-500" style={{ width: `${(r.tokens / max) * 100}%` }} /></div>
                <p className="mt-1 flex justify-between text-xs text-slate-400"><span className="truncate">{sub?.(r)}</span><span className="shrink-0">{r.calls} calls · {fmtUsd(r.cost_micros)}</span></p>
              </>
            );
            return (
              <li key={r.key ?? i}>
                {onPick && r.key ? (
                  <button onClick={() => onPick(r)} title={pickHint} className="block w-full px-5 py-3 text-left transition hover:bg-slate-50">{body}</button>
                ) : <div className="px-5 py-3">{body}</div>}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
