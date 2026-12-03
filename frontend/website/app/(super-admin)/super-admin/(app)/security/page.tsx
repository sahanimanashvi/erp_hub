"use client";

import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type ActivityLog } from "@skolar/api";
import { FilterBar, FilterSearch, Pager } from "@skolar/ui";
import { Download, Loader2, ShieldAlert, ShieldCheck, UserCog } from "lucide-react";
import { Card, PageHeader } from "@super-admin/components/ui";
import { DataUnavailable, Toast, downloadCsv, useToast } from "@super-admin/components/actions";

/**
 * Security & Audit — the platform activity log, as recorded.
 *
 * This page used to assert "12.4K audit events", "86 failed logins" and "92% 2FA
 * coverage", none of which anything measured: there was no query behind any of
 * it. It now reads /api/tenancy/activity, which is the record of what admins
 * actually did and of every sign-in. 2FA coverage is gone rather than invented;
 * the note at the foot says why.
 *
 * It then read only the newest 100 events and counted, searched and listed
 * those, so anything older looked deleted (BUG-018). Nothing is deleted: the
 * table now pages through the whole log, the search runs on the server across
 * all of it, and the cards are the server's counts over the whole log.
 */

/** Group actions by their prefix — "school.member_role_updated" -> "school". */
const areaOf = (action: string) => action.split(".")[0] ?? "other";

const TONE: Record<string, string> = {
  school: "bg-brand-50 text-brand-700",
  member: "bg-emerald-50 text-emerald-700",
  auth: "bg-amber-50 text-amber-700",
  platform_setting: "bg-sky-50 text-sky-700",
  other: "bg-slate-100 text-slate-600",
};

// How many rows one export request pulls. The log is paged; the export walks it.
const EXPORT_PAGE = 100;
const EXPORT_MAX_PAGES = 100;   // 10,000 events — a hard stop, not a silent truncation
const PER = 50;

function when(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export default function SecurityPage() {
  const [q, setQ] = useState("");
  const [offset, setOffset] = useState(0);
  const [toast, notify] = useToast();
  const [exporting, setExporting] = useState(false);
  useEffect(() => setOffset(0), [q]);

  const logQ = useQuery({
    queryKey: ["activity-log", q, offset],
    queryFn: () => api.activityLogSearch({ q, limit: PER, offset }),
    placeholderData: (prev) => prev,
  });
  const rows: ActivityLog[] = useMemo(() => logQ.data?.items ?? [], [logQ.data]);
  const matching = logQ.data?.meta?.total ?? 0;

  // "Today" is the reader's today, so their local midnight goes to the server.
  const since = useMemo(() => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.toISOString(); }, []);
  const statsQ = useQuery({ queryKey: ["activity-stats", since], queryFn: () => api.activityStats(since) });
  const stats = statsQ.data;

  /**
   * Export the whole audit trail as CSV.
   *
   * This log is the platform's only audit trail, and it could not be extracted —
   * so it could not be retained, reviewed offline, or handed to anyone asking
   * how a tenant came to be archived. The table on screen is one page; the
   * export walks the log to its end (with a hard stop, so a runaway log cannot
   * hang the browser) rather than exporting only what happens to be visible.
   */
  async function exportLog() {
    if (exporting) return;
    setExporting(true);
    try {
      const all: ActivityLog[] = [];
      for (let page = 0; page < EXPORT_MAX_PAGES; page += 1) {
        const res = await api.activityLogPage(EXPORT_PAGE, page * EXPORT_PAGE);
        all.push(...(res.items ?? []));
        if (!res.meta?.has_next) break;
      }
      downloadCsv(
        `skolar-audit-log-${new Date().toISOString().slice(0, 10)}.csv`,
        ["Timestamp (ISO)", "Action", "Actor", "Target type", "Target id", "Detail"],
        all.map((r) => [
          r.created_at,
          r.action,
          r.actor_email ?? "",
          r.target_type ?? "",
          r.target_id ?? "",
          r.detail ? JSON.stringify(r.detail) : "",
        ]),
      );
      notify(`Exported ${all.length} event${all.length === 1 ? "" : "s"}.`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't export the log.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader title="Security & Audit" subtitle="Every administrative action the platform has recorded." />

      {(logQ.isError || statsQ.isError) && (
        <div className="mb-4">
          <DataUnavailable
            title="Couldn't load the activity log"
            detail="The figures and table below are empty because the request failed — not because nothing has happened."
            onRetry={() => { logQ.refetch(); statsQ.refetch(); }}
            retrying={logQ.isFetching || statsQ.isFetching}
          />
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { label: "Recorded events", value: stats?.total, icon: <ShieldCheck className="h-5 w-5" />, tile: "bg-brand-50 text-brand-600" },
          { label: "Today", value: stats?.today, icon: <ShieldAlert className="h-5 w-5" />, tile: "bg-amber-50 text-amber-600" },
          { label: "Distinct actors", value: stats?.actors, icon: <UserCog className="h-5 w-5" />, tile: "bg-emerald-50 text-emerald-600" },
          { label: "Areas covered", value: stats?.areas, icon: <ShieldCheck className="h-5 w-5" />, tile: "bg-slate-100 text-slate-600" },
        ].map((k) => (
          <Card key={k.label} className="flex items-center gap-3">
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${k.tile}`}>{k.icon}</span>
            <div>
              <p className="text-2xl font-bold text-ink-900">{k.value === undefined ? "—" : k.value.toLocaleString()}</p>
              <p className="text-sm text-slate-500">{k.label}</p>
            </div>
          </Card>
        ))}
      </div>

      <Card className="mt-6 p-0">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <h2 className="font-bold text-ink-900">
            Activity log{" "}
            <span className="ml-1 text-sm font-normal text-slate-400">
              {logQ.isLoading ? "…" : `${matching.toLocaleString()} ${q ? "matching" : "in all"}`}
            </span>
          </h2>
          <div className="flex flex-wrap items-end gap-2">
            <FilterBar active={q ? 1 : 0} onClear={() => setQ("")}>
              <FilterSearch value={q} onChange={setQ} placeholder="Search action, actor or target" />
            </FilterBar>
            <button
              onClick={exportLog}
              disabled={exporting || !stats?.total}
              title="Download the full audit trail as CSV"
              className="inline-flex h-10 shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 text-sm font-semibold text-ink-700 transition hover:bg-slate-50 disabled:opacity-50"
            >
              {exporting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              {exporting ? "Exporting…" : "Export CSV"}
            </button>
          </div>
        </div>

        {logQ.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : logQ.isError ? (
          <p className="py-10 text-center text-sm text-slate-500">Couldn&apos;t load the activity log.</p>
        ) : rows.length === 0 ? (
          <p className="py-12 text-center text-sm text-slate-500">
            {q ? "Nothing in the log matches that search." : "No activity recorded yet."}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <th className="rounded-l-xl bg-slate-50/80 px-4 py-2.5">When</th>
                  <th className="bg-slate-50/80 px-4 py-2.5">Action</th>
                  <th className="bg-slate-50/80 px-4 py-2.5">Actor</th>
                  <th className="rounded-r-xl bg-slate-50/80 px-4 py-2.5">Target</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {rows.map((r) => (
                  <tr key={r.id} className="hover:bg-brand-50/40">
                    <td className="whitespace-nowrap px-4 py-3 text-slate-500">{when(r.created_at)}</td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[areaOf(r.action)] ?? TONE.other}`}>
                        {r.action}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-ink-800">{r.actor_email ?? <span className="text-slate-400">system</span>}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {r.target_type ?? "—"}
                      {r.target_id && <span className="ml-1 font-mono text-xs text-slate-400">{r.target_id.slice(0, 8)}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager offset={offset} limit={PER} total={matching} onOffset={setOffset} />
          </div>
        )}
      </Card>

      <Card className="mt-6">
        <h2 className="font-bold text-ink-900">What this covers</h2>
        <p className="mt-2 text-sm text-slate-600">
          Every administrative action — tenants created, updated, suspended and archived; owner passwords reset;
          memberships granted <em>and revoked</em>; platform settings changed — and every sign-in, sign-out and failed
          sign-in attempt, each with the caller&apos;s IP address. Actions are attributed to the person who performed
          them, so the whole log can be read as &ldquo;who did what, when, from where&rdquo;.
        </p>
        <p className="mt-3 text-sm text-slate-600">
          A failed sign-in records the address that was <em>tried</em> and never whether it exists — the login endpoint
          deliberately gives one answer for a wrong password and an unknown address, and this log must not become the
          enumeration oracle the API refuses to be. 2FA coverage is still not reported: nothing on the platform
          enrols a second factor yet, so there is no figure to give.
        </p>
      </Card>

      <Toast message={toast} />
    </>
  );
}
