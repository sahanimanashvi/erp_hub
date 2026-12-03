"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, CalendarDays, Loader2, Megaphone, Pin } from "lucide-react";
import { api } from "@skolar/api";
import { Card, LoadFailed } from "@parent/components/ui";
import { useDates } from "@parent/lib/preferences";
import { NoticeBody } from "@skolar/ui";

function ago(d: string, fmt: (d: string) => string) {
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);
  if (days <= 0) return "Today"; if (days === 1) return "Yesterday"; if (days < 7) return `${days}d ago`;
  return fmt(d);
}

export default function AnnouncementsPage() {
  const dates = useDates();
  const fmt = (d: string) => dates.day(d, {}, d);
  const q = useQuery({ queryKey: ["announcements"], queryFn: () => api.announcements() });
  const items = q.data?.items ?? [];

  const pinned = useMemo(() => items.filter((a) => a.is_pinned), [items]);
  const latest = useMemo(() => items.filter((a) => !a.is_pinned), [items]);
  const thisWeek = useMemo(() => items.filter((a) => (Date.now() - new Date(a.created_at).getTime()) < 7 * 86_400_000).length, [items]);

  const kpi = (icon: React.ReactNode, tile: string, value: number | string, label: string) => (
    <Card className="flex items-center gap-4"><span className={`grid h-12 w-12 place-items-center rounded-xl ${tile}`}>{icon}</span><div><p className="text-2xl font-bold text-ink-900">{value}</p><p className="text-sm text-slate-500">{label}</p></div></Card>
  );

  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Announcements</h1>
        <p className="mt-1 text-sm text-slate-500">School notices and updates for parents.</p>
      </div>

      {q.isLoading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading announcements…</p></Card>
      ) : q.isError ? (
        // A failed fetch used to fall through to the success branch, which then
        // rendered all-zero KPI counts as if the school had posted nothing.
        <LoadFailed what="announcements" onRetry={() => q.refetch()} />
      ) : (
        <>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {kpi(<Megaphone className="h-6 w-6" />, "bg-brand-50 text-brand-600", items.length, "Total")}
            {kpi(<Pin className="h-6 w-6" />, "bg-amber-50 text-amber-600", pinned.length, "Pinned")}
            {kpi(<CalendarDays className="h-6 w-6" />, "bg-emerald-50 text-emerald-600", thisWeek, "This week")}
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_320px]">
            <Card className="p-0">
              <h2 className="border-b border-slate-100 p-4 font-semibold text-ink-900">Latest Announcements</h2>
              {latest.length === 0 ? (
                <p className="py-14 text-center text-sm text-slate-400">No announcements yet.</p>
              ) : (
                <ul className="divide-y divide-slate-50">
                  {latest.map((a) => (
                    <li key={a.id} className="flex gap-3 px-4 py-4 hover:bg-slate-50/60">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><Megaphone className="h-4 w-4" /></span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-semibold text-ink-800">{a.title}</p>
                          <span className="text-xs text-slate-400">{ago(a.created_at, fmt)}</span>
                        </div>
                        <NoticeBody body={a.body} className="mt-0.5 text-sm text-slate-500" />
                        {a.audience_type === "role" && a.audience_value && (
                          <span className="mt-1.5 inline-block rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">For {a.audience_value.split(",").map((r) => `${r.trim()}s`).join(", ")}</span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <div className="space-y-6">
              <Card>
                <h2 className="mb-3 flex items-center gap-2 font-semibold text-ink-900"><Pin className="h-4 w-4 text-amber-500" /> Pinned Notices</h2>
                {pinned.length === 0 ? (
                  <p className="py-4 text-sm text-slate-400">Nothing pinned.</p>
                ) : (
                  <ul className="space-y-3">
                    {pinned.map((a) => (
                      <li key={a.id} className="rounded-xl border border-slate-100 p-3">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                          <div>
                            <p className="text-sm font-semibold text-ink-800">{a.title}</p>
                            <NoticeBody body={a.body} className="mt-0.5 text-xs text-slate-500" />
                            <p className="mt-1 text-[11px] text-slate-400">{fmt(a.created_at)}</p>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
        </>
      )}
    </>
  );
}
