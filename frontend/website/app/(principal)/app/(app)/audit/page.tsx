"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ShieldCheck, GraduationCap, CreditCard, BookOpen, Activity, RefreshCw } from "lucide-react";
import { api } from "@skolar/api";
import { Card, PageHeader, Spinner, ErrorState, EmptyState } from "@principal/components/ui";

const ACTIONS: Record<string, { label: string; icon: React.ReactNode; tile: string }> = {
  "grade.record": { label: "Grade recorded", icon: <GraduationCap className="h-4 w-4" />, tile: "bg-brand-50 text-brand-600" },
  "fee.pay": { label: "Fee paid", icon: <CreditCard className="h-4 w-4" />, tile: "bg-emerald-50 text-emerald-600" },
  "library.issue": { label: "Book issued", icon: <BookOpen className="h-4 w-4" />, tile: "bg-sky-50 text-sky-600" },
  "library.return": { label: "Book returned", icon: <BookOpen className="h-4 w-4" />, tile: "bg-amber-50 text-amber-600" },
};
const meta = (a: string) => ACTIONS[a] ?? { label: a, icon: <Activity className="h-4 w-4" />, tile: "bg-slate-100 text-slate-500" };
function fmt(iso: string | null): string {
  if (!iso) return "—";
  try { return new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return iso; }
}

export default function AuditPage() {
  const [filter, setFilter] = useState("");
  const q = useQuery({ queryKey: ["audit", filter], queryFn: () => api.auditEvents(filter || undefined) });
  const rows = useMemo(() => q.data ?? [], [q.data]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of rows) c[r.action] = (c[r.action] ?? 0) + 1;
    return c;
  }, [rows]);

  if (q.isLoading) return <Spinner />;
  if (q.isError) return <ErrorState message="Could not load the audit log." />;

  const chips = ["", "grade.record", "fee.pay", "library.issue", "library.return"];

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader title="Activity Log" subtitle="Who changed what — a trail of sensitive actions across grades, fees and library." />
        <button onClick={() => q.refetch()} disabled={q.isFetching} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60">
          <RefreshCw className={`h-4 w-4 ${q.isFetching ? "animate-spin" : ""}`} /> Refresh
        </button>
      </div>

      <div className="mb-4 flex flex-wrap gap-2">
        {chips.map((a) => (
          <button key={a || "all"} onClick={() => setFilter(a)} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition ${filter === a ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white" : "border border-slate-200 bg-white text-ink-700 hover:bg-slate-50"}`}>
            {a ? meta(a).label : "All"}{a && counts[a] ? ` · ${counts[a]}` : ""}
          </button>
        ))}
      </div>

      <Card className="p-0">
        <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-4">
          <ShieldCheck className="h-5 w-5 text-brand-600" />
          <h2 className="font-semibold text-ink-900">Recent activity <span className="font-normal text-slate-400">· newest first</span></h2>
        </div>
        {rows.length === 0 ? (
          <EmptyState title="No audit events" hint="Sensitive actions (grades, fees, library) will be logged here as they happen." />
        ) : (
          // The list scrolls inside the card so a long log does not stretch the page (sheet round 9, BUG-56).
          <ul data-testid="audit-scroll" className="max-h-[70vh] divide-y divide-slate-100 overflow-auto">
            {rows.map((r) => {
              const m = meta(r.action);
              return (
                <li key={r.id} className="flex items-start gap-3 px-5 py-3.5">
                  <span className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl ${m.tile}`}>{m.icon}</span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-ink-800"><span className="font-semibold">{m.label}</span>{r.summary ? ` — ${r.summary}` : ""}</p>
                    <p className="mt-0.5 text-xs text-slate-400">{r.actor_email ?? "system"} · {fmt(r.created_at)}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
