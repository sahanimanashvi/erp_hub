"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cp, type CpModule, type CpPlan, type CpSchool } from "@skolar/api";
import { AlertTriangle, Blocks, Layers, Loader2, Pencil, Plus, RefreshCw, Search, Send, Sparkles, Trash2 } from "lucide-react";
import { Card, EmptyState, ErrorState, PageHeader, Spinner } from "@super-admin/components/ui";
import { ConfirmModal, ModalShell, Toast, useToast } from "@super-admin/components/actions";
import { Field, UsageBar, btnGhost, btnPrimary, btnSmall, errorText, fmtDate, fmtTokens, fmtUsd, fmtWhen, inp } from "@super-admin/components/cp-kit";

const SUB_TONE: Record<string, string> = {
  active: "bg-emerald-50 text-emerald-700",
  trialing: "bg-blue-50 text-blue-700",
  past_due: "bg-amber-50 text-amber-700",
  cancelled: "bg-slate-100 text-slate-600",
  expired: "bg-rose-50 text-rose-700",
};

const money = (minor: number, currency: string) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency, maximumFractionDigits: 0 }).format(minor / 100);

/**
 * Subscriptions — each school's plan, its term, the ERP modules and the AI it carries.
 *
 * The record is the control plane's (not a column on one server's database):
 * plans are defined here, every school on every server is listed here, and a
 * change is pushed to the school's own server, which enforces it. A school
 * past its end date loses AI even before anyone marks it expired.
 */
export default function SubscriptionsPage() {
  const [tab, setTab] = useState<"schools" | "plans">("schools");
  const [toast, notify] = useToast();
  return (
    <>
      <PageHeader
        title="Subscriptions"
        subtitle="Plans, and every school's plan, term and AI allowance — across all servers."
        action={
          <div className="inline-flex rounded-xl border border-slate-200 bg-white p-1">
            {(["schools", "plans"] as const).map((t) => (
              <button key={t} onClick={() => setTab(t)} className={`rounded-lg px-4 py-1.5 text-sm font-semibold capitalize ${tab === t ? "bg-brand-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>
                {t}
              </button>
            ))}
          </div>
        }
      />
      {tab === "schools" ? <Schools notify={notify} /> : <Plans notify={notify} />}
      <Toast message={toast} />
    </>
  );
}

/** A server that is down makes the page re-try at most this often, and a sync
 *  this recent is fresh enough to show as it is. */
const AUTO_SYNC_AFTER_MS = 60_000;
// Module scope, so leaving the page and coming straight back does not sync
// again: a server that is down would otherwise be asked on every visit.
let lastAutoSyncAt = 0;

/** The newest synced_at in the directory: when a server last answered. */
function lastSynced(rows: CpSchool[] | undefined): number {
  return Math.max(0, ...(rows ?? []).map((s) => (s.synced_at ? Date.parse(s.synced_at) || 0 : 0)));
}

function ago(ms: number, now: number): string {
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`;
  return fmtWhen(new Date(ms).toISOString());
}

function Schools({ notify }: { notify: (m: string) => void }) {
  const qc = useQueryClient();
  // Always refetched on arrival (the portal default keeps data a minute): a
  // "Manage plans" click should land on the directory as it is now.
  const schoolsQ = useQuery({ queryKey: ["cp-schools"], queryFn: cp.schools, staleTime: 0, refetchOnMount: "always" });
  const plansQ = useQuery({ queryKey: ["cp-plans"], queryFn: cp.plans });
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<CpSchool | null>(null);
  const [unreachable, setUnreachable] = useState<string[]>([]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const syncMut = useMutation({
    mutationFn: (_how: "auto" | "manual") => cp.syncAll(),
    onSuccess: (r, how) => {
      qc.invalidateQueries({ queryKey: ["cp-schools"] });
      qc.invalidateQueries({ queryKey: ["cp-plans"] });
      const bad = Object.entries(r).filter(([, v]) => v.error).map(([k]) => k);
      setUnreachable(bad);
      setNow(Date.now());
      if (how === "manual") notify(bad.length ? `Couldn't reach: ${bad.join(", ")}` : "Every server synced.");
    },
    // A background sync that fails leaves the list as it was; only say so
    // out loud when someone pressed the button.
    onError: (e, how) => { if (how === "manual") notify(errorText(e)); },
  });
  const pushMut = useMutation({
    mutationFn: (s: CpSchool) => cp.pushSchool(s.school_id),
    onSuccess: (s) => { qc.invalidateQueries({ queryKey: ["cp-schools"] }); notify(s.push_error ? "Still couldn't reach its server." : "Sent to its server."); },
    onError: (e) => notify(errorText(e)),
  });

  // The directory is the control plane's copy of what each server reported;
  // pull from the servers once the list is up, so it never blocks the page.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !schoolsQ.isSuccess) return;
    started.current = true;
    const t = Date.now();
    if (t - lastSynced(schoolsQ.data) < AUTO_SYNC_AFTER_MS || t - lastAutoSyncAt < AUTO_SYNC_AFTER_MS) return;
    lastAutoSyncAt = t;
    syncMut.mutate("auto");
  }, [schoolsQ.isSuccess, schoolsQ.data, syncMut]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (schoolsQ.data ?? []).filter((s) => !needle || [s.name, s.slug, s.deployment_code, s.plan_name].some((x) => x.toLowerCase().includes(needle)));
  }, [schoolsQ.data, q]);
  const synced = lastSynced(schoolsQ.data);

  if (schoolsQ.isLoading) return <Spinner />;
  if (schoolsQ.isError) return <ErrorState message={errorText(schoolsQ.error, "Couldn't load the school directory.")} />;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[240px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="School, server or plan" className={`${inp} pl-10`} />
        </div>
        <p className="text-xs text-slate-500" aria-live="polite">
          {syncMut.isPending
            ? "Syncing from servers…"
            : synced
              ? `Synced from servers ${ago(synced, now)}`
              : "Not synced from servers yet"}
          {!syncMut.isPending && unreachable.length > 0 && (
            <span className="block text-amber-700">Couldn&apos;t reach: {unreachable.join(", ")}</span>
          )}
        </p>
        <button onClick={() => syncMut.mutate("manual")} disabled={syncMut.isPending} className={btnGhost}>
          {syncMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Sync from servers
        </button>
      </div>
      {!rows.length ? (
        <EmptyState title="No schools in the directory" hint="Press Sync from servers to pull every server's schools in." />
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[980px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="py-3 pl-5 pr-3">School</th><th className="py-3 pr-3">Server</th><th className="py-3 pr-3">Plan</th>
                <th className="py-3 pr-3">Subscription</th><th className="py-3 pr-3">Ends</th><th className="py-3 pr-3">AI this month</th>
                <th className="py-3 pr-5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <tr key={s.school_id} className="border-b border-slate-50 last:border-0">
                  <td className="py-3 pl-5 pr-3">
                    <p className="font-semibold text-ink-800">{s.name}</p>
                    <p className="text-xs text-slate-400">{s.slug} · {s.students} students · {s.staff} staff{s.status !== "active" ? ` · ${s.status}` : ""}</p>
                  </td>
                  <td className="py-3 pr-3 text-ink-700">{s.deployment_code}</td>
                  <td className="py-3 pr-3 text-ink-700">{s.plan_name}</td>
                  <td className="py-3 pr-3"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${SUB_TONE[s.subscription_status] ?? ""}`}>{s.subscription_status.replace("_", " ")}</span></td>
                  <td className="py-3 pr-3 text-ink-700">{fmtDate(s.period_end)}</td>
                  <td className="max-w-[220px] py-3 pr-3">
                    {s.ai.enabled ? <UsageBar used={s.tokens_this_month} cap={s.ai.monthly_tokens} /> : (
                      // The reason is on the row, not in a tooltip: "AI off" for a
                      // school whose AI was just switched on read as a failed save
                      // when the term had ended or the school was suspended.
                      <>
                        <span className="text-xs font-semibold text-rose-600">AI off</span>
                        {s.ai.reason && <p className="text-xs text-slate-500">{s.ai.reason}</p>}
                      </>
                    )}
                    {s.cost_micros_this_month > 0 && <p className="text-xs text-slate-400">{fmtUsd(s.cost_micros_this_month)}</p>}
                  </td>
                  <td className="py-3 pr-5">
                    <div className="flex items-center justify-end gap-1.5">
                      {s.push_error && (
                        <button onClick={() => pushMut.mutate(s)} title={s.push_error} className={`${btnSmall} border-amber-200 text-amber-700`}>
                          <AlertTriangle className="h-3.5 w-3.5" /> Re-send
                        </button>
                      )}
                      <button onClick={() => setEditing(s)} className={btnSmall}><Pencil className="h-3.5 w-3.5" /> Edit</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {editing && <EditSchool school={editing} plans={plansQ.data ?? []} onClose={() => setEditing(null)} notify={notify} />}
    </>
  );
}

/** What keeps a school's AI off whatever its own AI setting says (policy.effective). */
function aiBlocker(school: CpSchool, f: { subscription_status: string; period_end: string }): string | null {
  if (school.status === "suspended" || school.status === "archived") return `the school is ${school.status}`;
  if (f.subscription_status === "cancelled" || f.subscription_status === "expired") return `the subscription is ${f.subscription_status}`;
  if (f.period_end && f.period_end < new Date().toISOString().slice(0, 10)) return `the term ended on ${fmtDate(f.period_end)}`;
  return null;
}

/** An allowance is the plan's, a number set for this school, or deliberately none. */
type Allowance = { mode: "plan" | "set" | "none"; value: string };

function allowanceOf(override: number | null): Allowance {
  if (override === null) return { mode: "plan", value: "" };
  return override === 0 ? { mode: "none", value: "" } : { mode: "set", value: String(override) };
}

/** null = the plan's (the meaning the API gives null); 0 = no limit. */
function allowanceOut(a: Allowance): number | null {
  return a.mode === "plan" ? null : a.mode === "none" ? 0 : Number(a.value);
}

function AllowanceField({ label, value, planCap, onChange, error }: {
  label: string; value: Allowance; planCap: number | undefined; onChange: (a: Allowance) => void; error?: string | null;
}) {
  return (
    <Field label={label}>
      <select value={value.mode} onChange={(e) => onChange({ ...value, mode: e.target.value as Allowance["mode"] })} className={inp}>
        <option value="plan">As the plan ({planCap && planCap > 0 ? fmtTokens(planCap) : "no limit"})</option>
        <option value="set">Set for this school</option>
        <option value="none">No limit</option>
      </select>
      {value.mode === "set" && (
        <input type="number" min={1} step={1} required value={value.value} placeholder="Tokens a month"
          onChange={(e) => onChange({ ...value, value: e.target.value })} className={`${inp} mt-2`} aria-label={`${label}, tokens`} />
      )}
      {error && <p className="mt-1 text-xs text-rose-600">{error}</p>}
    </Field>
  );
}

function EditSchool({ school, plans, onClose, notify }: { school: CpSchool; plans: CpPlan[]; onClose: () => void; notify: (m: string) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    plan_code: school.plan_code,
    subscription_status: school.subscription_status,
    period_start: school.period_start ?? "",
    period_end: school.period_end ?? "",
    ai: school.ai_enabled_override === null ? "plan" : school.ai_enabled_override ? "on" : "off",
    notes: school.notes ?? "",
  });
  const [tokens, setTokens] = useState(() => allowanceOf(school.ai_monthly_tokens_override));
  const [userTokens, setUserTokens] = useState(() => allowanceOf(school.ai_user_monthly_tokens_override));
  const plan = plans.find((p) => p.code === f.plan_code);
  // Retired plans stay out of the picker; the school's own plan stays in it,
  // labelled, so opening the form never silently moves a school off it.
  const choices = plans.filter((p) => p.active || p.code === school.plan_code);
  const aiOn = f.ai === "on" || (f.ai === "plan" && !!plan?.ai_enabled);
  const blocker = f.ai !== "off" ? aiBlocker(school, f) : null;

  const whole = (v: string) => /^\d+$/.test(v.trim()) && Number(v) > 0;
  // With AI on, the school's allowance has to be a decision: a number, the
  // plan's own cap, or "No limit" picked on purpose. Leaving it to a plan that
  // has no cap gave a school unmetered AI without anyone choosing that.
  const tokensError =
    tokens.mode === "set" && !whole(tokens.value) ? "Enter the tokens a month, a whole number above 0."
      : aiOn && tokens.mode === "plan" && plan && plan.ai_monthly_tokens <= 0 ? "The plan sets no limit. Enter an allowance, or choose No limit."
        : null;
  const userTokensError = userTokens.mode === "set" && !whole(userTokens.value) ? "Enter the tokens a month, a whole number above 0." : null;

  const saveMut = useMutation({
    mutationFn: () => cp.updateSchool(school.school_id, {
      plan_code: f.plan_code, subscription_status: f.subscription_status,
      period_start: f.period_start || null, period_end: f.period_end || null,
      ai_enabled_override: f.ai === "plan" ? null : f.ai === "on",
      ai_monthly_tokens_override: allowanceOut(tokens),
      ai_user_monthly_tokens_override: allowanceOut(userTokens),
      notes: f.notes || null,
    }),
    onSuccess: (s) => {
      // The saved row, straight into the list: "AI this month" shows what the
      // control plane now enforces without waiting for the refetch.
      qc.setQueryData<CpSchool[]>(["cp-schools"], (rows) => rows?.map((r) => (r.school_id === s.school_id ? s : r)));
      qc.invalidateQueries({ queryKey: ["cp-schools"] });
      qc.invalidateQueries({ queryKey: ["cp-plans"] });
      onClose();
      if (s.push_error) notify("Saved here, but its server didn't answer — use Re-send.");
      else if (aiOn && !s.ai.enabled) notify(`Saved, but AI stays off: ${s.ai.reason ?? "see the school's row."}`);
      else notify("Saved and sent to its server.");
    },
    onError: (e) => notify(errorText(e)),
  });
  return (
    <ModalShell title={school.name} subtitle={`On ${school.deployment_code}`} onClose={onClose}>
      <div className="grid gap-4 px-6 py-5 sm:grid-cols-2">
        <Field label="Plan">
          <select value={f.plan_code} onChange={(e) => setF({ ...f, plan_code: e.target.value })} className={inp}>
            {!plan && <option value={school.plan_code}>{school.plan_name}</option>}
            {choices.map((p) => <option key={p.code} value={p.code}>{p.name}{p.active ? "" : " (no longer offered)"}</option>)}
          </select>
        </Field>
        <Field label="Subscription">
          <select value={f.subscription_status} onChange={(e) => setF({ ...f, subscription_status: e.target.value as CpSchool["subscription_status"] })} className={inp}>
            {["trialing", "active", "past_due", "cancelled", "expired"].map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}
          </select>
        </Field>
        <Field label="Term starts"><input type="date" value={f.period_start} onChange={(e) => setF({ ...f, period_start: e.target.value })} className={inp} /></Field>
        <Field label="Term ends" hint="AI stops the day after, even if nobody marks it expired.">
          <input type="date" value={f.period_end} onChange={(e) => setF({ ...f, period_end: e.target.value })} className={inp} />
        </Field>
        <div className="sm:col-span-2 rounded-xl border border-slate-100 bg-slate-50/60 p-4">
          <p className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink-800"><Sparkles className="h-4 w-4 text-brand-600" /> AI for this school</p>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="AI">
              <select value={f.ai} onChange={(e) => setF({ ...f, ai: e.target.value })} className={inp}>
                <option value="plan">As the plan ({plan?.ai_enabled ? "on" : "off"})</option>
                <option value="on">On</option>
                <option value="off">Off</option>
              </select>
            </Field>
            <AllowanceField label="School tokens / month" value={tokens} planCap={plan?.ai_monthly_tokens} onChange={setTokens} error={tokensError} />
            <AllowanceField label="Per person / month" value={userTokens} planCap={plan?.ai_user_monthly_tokens} onChange={setUserTokens} error={userTokensError} />
          </div>
          {aiOn && blocker && (
            <p className="mt-3 flex items-start gap-2 rounded-lg bg-amber-50 p-2.5 text-xs text-amber-800">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" /> AI stays off while {blocker}, whatever is set here.
            </p>
          )}
        </div>
        <div className="sm:col-span-2"><Field label="Notes"><textarea rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} className={`${inp} h-auto py-2`} /></Field></div>
      </div>
      <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
        <button onClick={onClose} className={btnGhost}>Cancel</button>
        <button onClick={() => saveMut.mutate()} disabled={saveMut.isPending || !!tokensError || !!userTokensError} className={btnPrimary}>
          {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Save and send
        </button>
      </div>
    </ModalShell>
  );
}

const BLANK_PLAN: CpPlan = {
  code: "", name: "", description: "", price_monthly: 0, price_per_student: false, currency: "INR", ai_enabled: true, ai_features: [],
  // A new plan starts with the platform's default allowances (control-plane
  // app.policy); -1 is "no limit", which the super admin types on purpose.
  ai_monthly_tokens: 5_000_000, ai_user_monthly_tokens: 200_000, ai_trial_chats: 0, modules: null, active: true, sort: 10, schools: 0,
};

function Plans({ notify }: { notify: (m: string) => void }) {
  const qc = useQueryClient();
  const plansQ = useQuery({ queryKey: ["cp-plans"], queryFn: cp.plans });
  const modulesQ = useQuery({ queryKey: ["cp-modules"], queryFn: cp.modules });
  const featuresQ = useQuery({ queryKey: ["cp-ai-features"], queryFn: cp.aiFeatures });
  const [editing, setEditing] = useState<{ plan: CpPlan; isNew: boolean } | null>(null);
  const [deleting, setDeleting] = useState<CpPlan | null>(null);
  const delMut = useMutation({
    mutationFn: (p: CpPlan) => cp.deletePlan(p.code),
    onSuccess: (_r, p) => { qc.invalidateQueries({ queryKey: ["cp-plans"] }); setDeleting(null); notify(`${p.name} deleted.`); },
    // The server refuses a plan schools are on, in words that say what to do.
    onError: (e) => { setDeleting(null); notify(errorText(e)); },
  });
  const featureLabel = (k: string) => featuresQ.data?.find((f) => f.key === k)?.label ?? k;
  if (plansQ.isLoading) return <Spinner />;
  if (plansQ.isError) return <ErrorState message={errorText(plansQ.error, "Couldn't load plans.")} />;
  return (
    <>
      <div className="mb-4 flex justify-end">
        <button onClick={() => setEditing({ plan: BLANK_PLAN, isNew: true })} className={btnPrimary}><Plus className="h-4 w-4" /> New plan</button>
      </div>
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {(plansQ.data ?? []).map((p) => (
          <Card key={p.code} className="flex flex-col">
            <div className="flex items-start gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Layers className="h-5 w-5" /></span>
              <div className="min-w-0 flex-1">
                <p className="font-bold text-ink-900">{p.name} {!p.active && <span className="text-xs font-normal text-slate-400">(inactive)</span>}</p>
                <p className="text-xs text-slate-500">{p.code} · {p.schools} school{p.schools === 1 ? "" : "s"}</p>
              </div>
              <p className="text-right font-bold text-ink-900">{p.price_monthly ? money(p.price_monthly, p.currency) : "—"}<span className="block text-xs font-normal text-slate-400">{p.price_per_student ? "per student / month" : "per month"}</span></p>
            </div>
            {p.description && <p className="mt-3 text-sm text-slate-600">{p.description}</p>}
            <ul className="mt-3 space-y-1 text-sm text-ink-700">
              <li>
                Modules: {p.modules === null
                  ? "every module"
                  : p.modules.length
                    ? `${p.modules.length} of ${modulesQ.data?.length ?? "…"}, plus the core ERP`
                    : "the core ERP only"}
              </li>
              {p.modules !== null && p.modules.length > 0 && modulesQ.data && (
                <li className="text-xs text-slate-500">
                  {modulesQ.data.filter((m) => p.modules?.includes(m.key)).map((m) => m.label).join(", ")}
                </li>
              )}
              <li>AI: {p.ai_enabled ? (p.ai_features.length ? p.ai_features.map(featureLabel).join(", ") : "every feature") : "off"}</li>
              <li>Student AI tutor (Skolar AI): {p.ai_enabled && (!p.ai_features.length || p.ai_features.includes("tutor")) ? "included" : "not included"}</li>
              <li>School allowance: {p.ai_monthly_tokens > 0 ? `${fmtTokens(p.ai_monthly_tokens)} tokens/month` : "no limit"}</li>
              <li>Per person: {p.ai_user_monthly_tokens > 0 ? `${fmtTokens(p.ai_user_monthly_tokens)} tokens/month` : "no limit"}</li>
              <li>Assistant free trial: {p.ai_trial_chats ? `${p.ai_trial_chats} chats` : "none"}</li>
            </ul>
            <div className="mt-auto flex gap-1.5 pt-4">
              <button onClick={() => setEditing({ plan: p, isNew: false })} className={btnSmall}><Pencil className="h-3.5 w-3.5" /> Edit</button>
              <button onClick={() => setDeleting(p)} disabled={p.schools > 0} className={btnSmall}
                title={p.schools > 0 ? `${p.schools} school${p.schools === 1 ? " is" : "s are"} on this plan. Move them to another plan first.` : undefined}>
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </button>
            </div>
          </Card>
        ))}
      </div>
      {editing && <EditPlan initial={editing.plan} isNew={editing.isNew} onClose={() => setEditing(null)} notify={notify} />}
      {deleting && (
        <ConfirmModal title="Delete plan" tone="danger" confirmLabel={delMut.isPending ? "Deleting…" : "Delete"}
          confirmIcon={delMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
          message={<>Delete <strong>{deleting.name}</strong> ({deleting.code})? No school is on it. This cannot be undone; to keep it but stop offering it, edit it and untick &quot;Offered to new schools&quot; instead.</>}
          onClose={() => setDeleting(null)} onConfirm={() => { if (!delMut.isPending) delMut.mutate(deleting); }} />
      )}
    </>
  );
}

function EditPlan({ initial, isNew, onClose, notify }: { initial: CpPlan; isNew: boolean; onClose: () => void; notify: (m: string) => void }) {
  const qc = useQueryClient();
  const featuresQ = useQuery({ queryKey: ["cp-ai-features"], queryFn: cp.aiFeatures });
  const [p, setP] = useState<CpPlan>({ ...initial });
  const [price, setPrice] = useState(initial.price_monthly ? String(initial.price_monthly / 100) : "");
  const saveMut = useMutation({
    mutationFn: () => cp.savePlan({ ...p, code: p.code.trim(), price_monthly: Math.round((Number(price) || 0) * 100) }),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["cp-plans"] });
      qc.invalidateQueries({ queryKey: ["cp-schools"] });
      onClose();
      const failed = r.push_failed ?? 0;
      notify(
        isNew && !r.schools ? "Plan created."
          : failed ? `Plan saved, but ${failed} of ${r.schools} school${r.schools === 1 ? "" : "s"} on it couldn't be reached. Use Re-send on the Schools tab.`
            : r.schools ? `Plan saved and sent to the ${r.schools} school${r.schools === 1 ? "" : "s"} on it.`
              : "Plan saved. No school is on it yet.",
      );
    },
    onError: (e) => notify(errorText(e)),
  });
  const every = p.ai_features.length === 0;
  const toggle = (k: string) => setP({ ...p, ai_features: p.ai_features.includes(k) ? p.ai_features.filter((x) => x !== k) : [...p.ai_features, k] });
  return (
    <ModalShell title={isNew ? "New plan" : `Edit ${initial.name}`} onClose={onClose}>
      <div className="grid gap-4 px-6 py-5 sm:grid-cols-2">
        <Field label="Code" hint="Lowercase, permanent"><input value={p.code} disabled={!isNew} onChange={(e) => setP({ ...p, code: e.target.value.toLowerCase() })} className={inp} /></Field>
        <Field label="Name"><input value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} className={inp} /></Field>
        <Field label={p.price_per_student ? "Price per student per month" : "Price per month"}><input type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} className={inp} placeholder="0" /></Field>
        <Field label="Currency"><input value={p.currency} maxLength={3} onChange={(e) => setP({ ...p, currency: e.target.value.toUpperCase() })} className={inp} /></Field>
        <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={p.price_per_student} onChange={(e) => setP({ ...p, price_per_student: e.target.checked })} /> Charged per student</label>
        <div className="sm:col-span-2"><Field label="Description"><input value={p.description ?? ""} onChange={(e) => setP({ ...p, description: e.target.value })} className={inp} /></Field></div>
        <PlanModules value={p.modules} onChange={(modules) => setP({ ...p, modules })} />
        <div className="sm:col-span-2 rounded-xl border border-slate-100 bg-slate-50/60 p-4">
          <label className="flex items-center gap-2 text-sm font-semibold text-ink-800">
            <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={p.ai_enabled} onChange={(e) => setP({ ...p, ai_enabled: e.target.checked })} /> AI included
          </label>
          {p.ai_enabled && (
            <>
              <p className="mb-2 mt-4 text-xs font-semibold uppercase tracking-wide text-slate-400">Features</p>
              <label className="mb-2 flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={every} onChange={() => setP({ ...p, ai_features: every ? (featuresQ.data ?? []).map((f) => f.key) : [] })} /> Every AI feature, including the Student AI tutor and ones added later</label>
              {!every && (
                <div className="grid gap-1.5 sm:grid-cols-2">
                  {(featuresQ.data ?? []).map((f) => (
                    <label key={f.key} className="flex items-center gap-2 text-sm text-ink-700"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={p.ai_features.includes(f.key)} onChange={() => toggle(f.key)} /> {f.label}</label>
                  ))}
                </div>
              )}
              <div className="mt-4 grid gap-4 sm:grid-cols-3">
                <Field label="School tokens / month" hint="-1 = no limit"><input type="number" min={-1} value={p.ai_monthly_tokens} onChange={(e) => setP({ ...p, ai_monthly_tokens: Number(e.target.value) || 0 })} className={inp} /></Field>
                <Field label="Per person / month" hint="-1 = no limit"><input type="number" min={-1} value={p.ai_user_monthly_tokens} onChange={(e) => setP({ ...p, ai_user_monthly_tokens: Number(e.target.value) || 0 })} className={inp} /></Field>
                <Field label="Assistant free chats" hint="0 = no trial wall"><input type="number" min={0} max={100} value={p.ai_trial_chats} onChange={(e) => setP({ ...p, ai_trial_chats: Number(e.target.value) || 0 })} className={inp} /></Field>
              </div>
            </>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={p.active} onChange={(e) => setP({ ...p, active: e.target.checked })} /> Offered to new schools</label>
      </div>
      <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
        <button onClick={onClose} className={btnGhost}>Cancel</button>
        <button onClick={() => saveMut.mutate()} disabled={saveMut.isPending || !p.code || !p.name} className={btnPrimary}>
          {saveMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save plan
        </button>
      </div>
    </ModalShell>
  );
}

/**
 * Which ERP modules the plan includes. null = every module, including ones
 * added to the platform later; [] = the core ERP (students, staff, classes,
 * attendance, timetable, announcements, settings), which every plan has.
 */
function PlanModules({ value, onChange }: { value: string[] | null; onChange: (v: string[] | null) => void }) {
  const modulesQ = useQuery({ queryKey: ["cp-modules"], queryFn: cp.modules });
  const all = modulesQ.data ?? [];
  const every = value === null;
  const picked = value ?? [];
  const groups = useMemo(() => {
    const m = new Map<string, CpModule[]>();
    for (const mod of all) m.set(mod.category, [...(m.get(mod.category) ?? []), mod]);
    return [...m.entries()];
  }, [all]);
  const toggle = (k: string) =>
    onChange(picked.includes(k) ? picked.filter((x) => x !== k) : [...picked, k]);
  const setGroup = (mods: CpModule[], on: boolean) => {
    const keys = mods.map((m) => m.key);
    onChange(on ? [...new Set([...picked, ...keys])] : picked.filter((k) => !keys.includes(k)));
  };
  return (
    <div className="sm:col-span-2 rounded-xl border border-slate-100 bg-slate-50/60 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-ink-800"><Blocks className="h-4 w-4 text-brand-600" /> ERP modules</p>
      <p className="mt-1 text-xs text-slate-500">
        The core ERP (students, staff, classes, attendance, timetable, leave, announcements, settings) is in every plan.
        A module left out is hidden in the school&apos;s portals, and its server refuses it.
      </p>
      {modulesQ.isLoading ? (
        <Loader2 className="mt-3 h-4 w-4 animate-spin text-slate-400" />
      ) : modulesQ.isError ? (
        <p className="mt-3 text-sm text-rose-600">{errorText(modulesQ.error, "Couldn't load the module list.")}</p>
      ) : (
        <>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4 accent-brand-600" checked={every}
              onChange={() => onChange(every ? all.map((m) => m.key) : null)} />
            Every module, including ones added later
          </label>
          {!every && (
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              {groups.map(([category, mods]) => {
                const on = mods.filter((m) => picked.includes(m.key)).length;
                return (
                  <div key={category}>
                    <label className="mb-1.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <input type="checkbox" className="h-3.5 w-3.5 accent-brand-600" checked={on === mods.length}
                        ref={(el) => { if (el) el.indeterminate = on > 0 && on < mods.length; }}
                        onChange={(e) => setGroup(mods, e.target.checked)} />
                      {category}
                    </label>
                    <div className="space-y-1.5">
                      {mods.map((m) => (
                        <label key={m.key} className="flex items-start gap-2 text-sm text-ink-700" title={m.description}>
                          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-brand-600" checked={picked.includes(m.key)} onChange={() => toggle(m.key)} />
                          <span>{m.label}<span className="block text-xs text-slate-400">{m.description}</span></span>
                        </label>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          {!every && picked.length === 0 && (
            <p className="mt-3 text-xs text-amber-700">No modules ticked: schools on this plan get the core ERP only.</p>
          )}
        </>
      )}
    </div>
  );
}
