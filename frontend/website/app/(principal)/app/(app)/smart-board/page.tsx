"use client";

import { useQuery } from "@tanstack/react-query";
import { board } from "@skolar/api";
import { Loader2 } from "lucide-react";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { StatCard, statGrid } from "@principal/components/ui";

/**
 * Smart Board — how the school's teachers use the classroom board's AI.
 *
 * This page used to be a mock: sixteen invented boards, "14 online", "428
 * content items", none of it stored anywhere. It now reports what really
 * happened this month — board photos turned into notes and regions explained,
 * per teacher, from the AI ledger — and the board notes teachers kept.
 */
export default function SmartBoardPage() {
  const q = useQuery({ queryKey: ["board-activity"], queryFn: board.activity });
  const d = q.data;
  const totals = (d?.by_teacher ?? []).reduce(
    (t, r) => ({ notes: t.notes + r.notes, lookups: t.lookups + r.lookups }),
    { notes: 0, lookups: 0 },
  );

  const tiles = [
    { label: "Teachers using it", value: d?.by_teacher.length ?? 0 },
    { label: "Boards turned into notes", value: totals.notes },
    { label: "Regions explained", value: totals.lookups },
    { label: "Notes kept", value: d?.saved_notes.length ?? 0 },
  ];

  return (
    <div className="space-y-6">
      <PageTitle>{"Smart Board"}</PageTitle>

      {q.isLoading ? (
        <div className="grid place-items-center py-20"><Loader2 className="h-7 w-7 animate-spin text-brand-600" /></div>
      ) : q.isError ? (
        <div className="rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">Couldn&apos;t load smart board activity.</div>
      ) : (
        <>
          <div className={statGrid}>
            {tiles.map((t) => <StatCard key={t.label} label={t.label} value={t.value} />)}
          </div>

          <div className="grid gap-6 xl:grid-cols-2">
            <section className="rounded-2xl border border-slate-100 bg-white shadow-soft">
              <h2 className="border-b border-slate-100 px-5 py-4 font-semibold text-ink-900">By teacher</h2>
              {!d?.by_teacher.length ? (
                <p className="px-5 py-10 text-center text-sm text-slate-400">No teacher has used the board&apos;s AI this month.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="py-2.5 pl-5">Teacher</th><th className="py-2.5">Notes</th><th className="py-2.5">Explained</th><th className="py-2.5 pr-5">Tokens</th>
                  </tr></thead>
                  <tbody>
                    {d.by_teacher.map((r) => (
                      <tr key={r.user_id ?? r.name} className="border-t border-slate-50">
                        <td className="py-2.5 pl-5 font-medium text-ink-800">{r.name}</td>
                        <td className="py-2.5 text-ink-700">{r.notes}</td>
                        <td className="py-2.5 text-ink-700">{r.lookups}</td>
                        <td className="py-2.5 pr-5 text-ink-700">{r.tokens.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section className="rounded-2xl border border-slate-100 bg-white shadow-soft">
              <h2 className="border-b border-slate-100 px-5 py-4 font-semibold text-ink-900">Board notes kept</h2>
              {!d?.saved_notes.length ? (
                <p className="px-5 py-10 text-center text-sm text-slate-400">No board notes have been saved yet.</p>
              ) : (
                <ul className="divide-y divide-slate-50">
                  {d.saved_notes.map((n) => (
                    <li key={n.id} className="flex items-center justify-between gap-3 px-5 py-3">
                      <div className="min-w-0">
                        <p className="truncate font-medium text-ink-800">{n.title}</p>
                        <p className="truncate text-xs text-slate-400">{[n.class, n.teacher, new Date(n.created_at).toLocaleDateString("en-GB")].filter(Boolean).join(" · ")}</p>
                      </div>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${n.shared ? "bg-blue-50 text-blue-700" : "bg-slate-100 text-slate-600"}`}>
                        {n.shared ? "Shared with class" : "Teacher only"}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
