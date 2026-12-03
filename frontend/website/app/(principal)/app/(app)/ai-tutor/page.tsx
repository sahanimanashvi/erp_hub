"use client";

/**
 * AI Tutor — how this school actually uses Skolar's AI.
 *
 * Read from the AI governor's usage ledger (`ai_usage`), which records every
 * call, cache hit and refusal. This page used to be a mock-up with six invented
 * pupils and "418 questions today", which a brand-new school saw as its own.
 */

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Download, Loader2, ShieldAlert } from "lucide-react";
import { api } from "@skolar/api";
import { Card, EmptyState, ErrorState, PageHeader, StatCard, StatsBar } from "@principal/components/ui";
import { ModalShell, downloadCsv } from "@principal/components/actions";
import { useAuth } from "@principal/lib/auth";

// The ledger's feature keys, in words a principal uses.
const FEATURE_LABEL: Record<string, string> = {
  tutor_answer: "AI Tutor answers",
  "tutor.lesson": "AI Tutor lessons",
  "assistant:principal": "Principal assistant",
  "assistant:student": "Student assistant",
  "assistant:teacher": "Teacher assistant",
  "assistant:parent": "Parent assistant",
  "assistant:admin": "Admin assistant",
  "notes.transcribe": "Class notes",
  "board.notes": "Smart board notes",
  "board.lookup": "Smart board lookup",
  report: "Report drafting",
  report_draft: "Report drafting",
  "teacher.quiz": "Quiz generation",
  "teacher.assignment": "Assignment generation",
  grading: "Assignment checking",
};
const featureLabel = (f: string | null) =>
  !f ? "—" : FEATURE_LABEL[f] ?? (f.startsWith("voice") ? "Voice" : f.startsWith("images") ? "Images" : f);

const WINDOWS = [7, 30, 90] as const;

/** Who a person is, for the role filter (Principal BUG-158). */
type Role = "Principal" | "Teacher" | "Staff" | "Student" | "Parent" | "Other";
const ROLES: Role[] = ["Principal", "Teacher", "Staff", "Student", "Parent", "Other"];
const TEACHING = /\b(teacher|pgt|tgt|prt|lecturer|faculty|professor|tutor|hod)\b|head of department/i;

function ago(iso: string | null) {
  if (!iso) return "—";
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  const days = Math.round(hrs / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

export default function AiTutorPage() {
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(30);
  const [role, setRole] = useState<Role | "">("");
  const [person, setPerson] = useState<{ id: string; name: string; who: string } | null>(null);
  const me = useAuth().user;
  const usageQ = useQuery({ queryKey: ["school-ai-usage", days], queryFn: () => api.schoolAiUsage(days) });
  // Names come from the school's own roster; the AI ledger only holds user ids.
  const studentsQ = useQuery({ queryKey: ["all-students"], queryFn: () => api.allStudents() });
  const staffQ = useQuery({ queryKey: ["staff"], queryFn: () => api.staff() });
  // Parents use the AI too (the Parent Assistant). Without them on the roster a
  // parent's row read "Former member · No longer on the roll" (XP-014).
  const guardiansQ = useQuery({ queryKey: ["guardians"], queryFn: () => api.guardians() });

  const nameOf = useMemo(() => {
    const m = new Map<string, { name: string; who: string }>();
    for (const g of guardiansQ.data?.items ?? []) {
      if (g.user_id) m.set(g.user_id, { name: `${g.first_name} ${g.last_name ?? ""}`.trim(), who: "Parent" });
    }
    for (const s of studentsQ.data ?? []) {
      if (s.user_id) m.set(s.user_id, { name: `${s.first_name} ${s.last_name ?? ""}`.trim(), who: "Student" });
    }
    for (const s of staffQ.data?.items ?? []) {
      if (s.user_id) m.set(s.user_id, { name: `${s.first_name} ${s.last_name ?? ""}`.trim(), who: s.designation || "Staff" });
    }
    // The principal using the portal is usually not on the staff roll.
    if (me?.id && !m.has(String(me.id))) m.set(String(me.id), { name: me.full_name || me.email || "You", who: "Principal" });
    return m;
  }, [studentsQ.data, staffQ.data, guardiansQ.data, me]);

  /** Each person in the ledger with their name, role and every feature they used. */
  const people = useMemo(() => (usageQ.data?.by_actor ?? []).map((a) => {
    const visitor = a.actor_id.startsWith("v:");
    const found = visitor ? { name: "Visitor", who: "Not signed in" } : nameOf.get(a.actor_id.replace(/^u:/, ""));
    const who = found?.who ?? "No longer on the roll";
    const r: Role = who === "Student" ? "Student" : who === "Parent" ? "Parent" : who === "Principal" || /principal/i.test(who) ? "Principal"
      : !found || visitor ? "Other" : TEACHING.test(who) ? "Teacher" : "Staff";
    return { ...a, name: found?.name ?? "Former member", who, role: r, features: a.features ?? (a.top_feature ? [{ feature: a.top_feature, calls: a.calls }] : []) };
  }), [usageQ.data, nameOf]);
  const shown = role ? people.filter((p) => p.role === role) : people;

  function exportCsv() {
    downloadCsv(`ai-usage-${days}-days${role ? `-${role.toLowerCase()}` : ""}`, ["Person", "Role", "Requests", "Features", "Last active"],
      shown.map((p) => [p.name, p.who, p.calls, p.features.map((f) => `${featureLabel(f.feature)} (${f.calls})`).join("; "), p.last_at ? new Date(p.last_at).toLocaleString("en-IN") : ""]));
  }

  const u = usageQ.data;
  const tutorCalls = (u?.by_feature ?? [])
    .filter((f) => f.feature.startsWith("tutor"))
    .reduce((n, f) => n + f.calls, 0);

  return (
    <>
      {/* It reports every AI feature, not only the tutor (Principal BUG-157). */}
      <PageHeader title="AI Usage" subtitle="Who in the school uses the AI features, how much, and for what." />
      <StatsBar
        className="mb-6"
        actions={
          <div className="flex rounded-xl border border-slate-200 bg-white p-1">
            {WINDOWS.map((d) => (
              <button key={d} onClick={() => setDays(d)} className={`h-9 rounded-lg px-3 text-sm font-semibold transition ${d === days ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>
                {d} days
              </button>
            ))}
          </div>
        }
      >
        {!usageQ.isError && (
          <>
            <StatCard label="People using AI" value={usageQ.isLoading ? "…" : u?.active_users ?? 0} />
            <StatCard label="AI Tutor questions" value={usageQ.isLoading ? "…" : tutorCalls.toLocaleString("en-IN")} />
            <StatCard label="All AI requests" value={usageQ.isLoading ? "…" : (u?.totals.calls ?? 0).toLocaleString("en-IN")} />
            <StatCard label="Answered from cache" value={usageQ.isLoading ? "…" : `${Math.round((u?.totals.cache_hit_rate ?? 0) * 100)}%`} />
          </>
        )}
      </StatsBar>

      {usageQ.isError ? (
        <ErrorState message={usageQ.error instanceof Error ? usageQ.error.message : "Couldn’t load AI usage."} />
      ) : (
        <>
          <div className="grid gap-6 xl:grid-cols-[minmax(0,1.6fr)_1fr]">
            <Card>
              <div className="mb-4 flex flex-wrap items-center gap-3">
                <h2 className="text-lg font-bold text-ink-900">Most active</h2>
                <select value={role} onChange={(e) => setRole(e.target.value as Role | "")} aria-label="Role" className="ml-auto h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-sm">
                  <option value="">Everyone</option>
                  {ROLES.map((r) => <option key={r} value={r}>{r === "Other" ? "Others" : `${r}s`} ({people.filter((p) => p.role === r).length})</option>)}
                </select>
                <button type="button" onClick={exportCsv} disabled={!shown.length} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"><Download className="h-4 w-4" /> Export</button>
              </div>
              {usageQ.isLoading ? (
                <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-slate-300" /></div>
              ) : (u?.by_actor ?? []).length === 0 ? (
                <EmptyState title="Nobody has used AI yet" hint={`No AI requests from this school in the last ${days} days.`} />
              ) : shown.length === 0 ? (
                <EmptyState title="No one in this role" hint={`No ${role.toLowerCase()} used AI in the last ${days} days.`} />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[520px] text-sm">
                    <thead>
                      <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                        <th className="py-2.5 pr-3 font-medium">Person</th>
                        <th className="py-2.5 pr-3 font-medium">Used for</th>
                        <th className="py-2.5 pr-3 text-right font-medium">Requests</th>
                        <th className="py-2.5 font-medium">Last active</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.map((a) => {
                        // The ledger keys a signed-in member as "u:<user id>" and someone who never signed in as
                        // "v:visitor:…"; matched on the bare id, every member read as "Former member".
                        return (
                          <tr key={a.actor_id} className="border-b border-slate-50 last:border-0">
                            <td className="py-2.5 pr-3">
                              {/* A name opens that person's AI use (BUG-158). */}
                              <button type="button" onClick={() => setPerson({ id: a.actor_id, name: a.name, who: a.who })} className="text-left font-medium text-brand-700 hover:underline">{a.name}</button>
                              <p className="text-xs text-slate-400">{a.who}</p>
                            </td>
                            <td className="py-2.5 pr-3 text-ink-700">
                              {/* Every feature they used, not only the top one (BUG-159). */}
                              {a.features.map((f) => `${featureLabel(f.feature)} (${f.calls})`).join(", ") || "—"}
                            </td>
                            <td className="py-2.5 pr-3 text-right tabular-nums text-ink-800">{a.calls.toLocaleString("en-IN")}</td>
                            <td className="py-2.5 text-slate-500">{ago(a.last_at)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            <div className="space-y-6">
              <Card>
                <h2 className="flex items-center gap-2 font-semibold text-ink-900"><BookOpen className="h-4 w-4 text-brand-600" /> By feature</h2>
                {(u?.by_feature ?? []).length === 0 ? (
                  <p className="mt-4 text-sm text-slate-400">{usageQ.isLoading ? "Loading…" : "No AI requests in this window."}</p>
                ) : (
                  <ul className="mt-4 space-y-2.5">
                    {u!.by_feature.map((f) => (
                      <li key={f.feature} className="flex items-center justify-between text-sm">
                        <span className="text-ink-700">{featureLabel(f.feature)}</span>
                        <span className="font-semibold tabular-nums text-ink-800">{f.calls.toLocaleString("en-IN")}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
              <Card>
                <h2 className="flex items-center gap-2 font-semibold text-ink-900"><ShieldAlert className="h-4 w-4 text-amber-500" /> Refused or failed</h2>
                {(u?.refusals ?? []).length === 0 ? (
                  <p className="mt-4 text-sm text-slate-400">{usageQ.isLoading ? "Loading…" : "Nothing was refused in this window."}</p>
                ) : (
                  <ul className="mt-4 space-y-3">
                    {u!.refusals.map((r, i) => (
                      <li key={`${r.feature}-${i}`} className="text-sm">
                        <p className="font-medium text-ink-800">{featureLabel(r.feature)} · {r.calls}</p>
                        <p className="text-xs text-slate-500">{r.reason || "No reason recorded"}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </div>
          </div>
        </>
      )}
      {person && <PersonUsage person={person} days={days} onClose={() => setPerson(null)} />}
    </>
  );
}

/** One person's AI requests in the window: when, which feature, and the outcome. */
function PersonUsage({ person, days, onClose }: { person: { id: string; name: string; who: string }; days: number; onClose: () => void }) {
  const q = useQuery({ queryKey: ["school-ai-usage-of", person.id, days], queryFn: () => api.schoolAiUsageOf(person.id, days) });
  const d = q.data;
  const peak = Math.max(1, ...(d?.by_day ?? []).map((x) => x.calls));
  return (
    <ModalShell title={person.name} subtitle={`${person.who} · last ${days} days`} onClose={onClose}>
      <div className="space-y-5 p-6">
        {q.isLoading ? (
          <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-slate-300" /></div>
        ) : q.isError ? (
          <ErrorState message="Couldn’t load this person’s AI use." />
        ) : !d?.recent.length ? (
          <EmptyState title="No AI requests" hint={`Nothing in the last ${days} days.`} />
        ) : (
          <>
            <div>
              <p className="mb-2 text-sm font-semibold text-ink-900">Requests per day</p>
              <div className="flex h-20 items-end gap-1" aria-label="Requests per day">
                {d.by_day.map((x) => (
                  <div key={x.day} title={`${new Date(x.day).toLocaleDateString("en-IN", { day: "2-digit", month: "short" })}: ${x.calls}`} className="flex-1 rounded-t bg-brand-500" style={{ height: `${Math.max(6, (x.calls / peak) * 100)}%` }} />
                ))}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[480px] text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="py-2 pr-3 font-medium">When</th><th className="py-2 pr-3 font-medium">Feature</th><th className="py-2 font-medium">Outcome</th>
                  </tr>
                </thead>
                <tbody>
                  {d.recent.map((r, i) => (
                    <tr key={i} className="border-b border-slate-50 last:border-0">
                      <td className="py-2 pr-3 text-slate-600">{r.at ? new Date(r.at).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—"}</td>
                      <td className="py-2 pr-3 text-ink-800">{featureLabel(r.feature)}</td>
                      <td className={`py-2 ${r.status === "ok" ? "text-emerald-700" : "text-amber-700"}`}>{r.status === "ok" ? (r.cached ? "Answered (from cache)" : "Answered") : `${r.status === "refused" ? "Refused" : "Failed"}${r.reason ? `: ${r.reason}` : ""}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-slate-400">The newest {d.recent.length} requests. What was asked is not stored, only which feature was used and when.</p>
          </>
        )}
      </div>
    </ModalShell>
  );
}
