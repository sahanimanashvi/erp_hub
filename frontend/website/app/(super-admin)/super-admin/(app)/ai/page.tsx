"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { cp, type CpKeyStatus, type CpModel } from "@skolar/api";
import { CheckCircle2, KeyRound, Loader2, Pencil, Play, Plus, Trash2, XCircle } from "lucide-react";
import { Card, ErrorState, PageHeader, Spinner } from "@super-admin/components/ui";
import { ConfirmModal, ModalShell, Toast, useToast } from "@super-admin/components/actions";
import { Field, btnGhost, btnPrimary, btnSmall, errorText, inp } from "@super-admin/components/cp-kit";

const PROVIDER_LABEL: Record<string, string> = { openai: "OpenAI", gemini: "Google Gemini", anthropic: "Anthropic Claude", sarvam: "Sarvam (voice)" };

/**
 * AI Models & Keys — which model answers which feature, for every school.
 *
 * Every school server's AI calls come through the gateway on this server,
 * which holds the provider keys (school servers hold none), sends each feature
 * to the model routed here, falls back to a second model if the first fails,
 * and records every call for AI Usage.
 */
export default function AiModelsPage() {
  const [toast, notify] = useToast();
  const statusQ = useQuery({ queryKey: ["cp-ai-status"], queryFn: cp.aiStatus });
  return (
    <>
      <PageHeader title="AI Models & Keys" subtitle="Provider keys, the models on offer, and which model answers each AI feature — for every school." />
      {statusQ.data && (
        <div className={`mb-6 flex items-start gap-3 rounded-2xl border p-4 text-sm ${statusQ.data.ready ? "border-emerald-100 bg-emerald-50 text-emerald-800" : "border-amber-100 bg-amber-50 text-amber-800"}`}>
          {statusQ.data.ready ? <CheckCircle2 className="h-5 w-5 shrink-0" /> : <XCircle className="h-5 w-5 shrink-0" />}
          <div>
            <p className="font-semibold">{statusQ.data.ready ? `AI is ready — default model ${statusQ.data.default_model}.` : `AI is not ready: ${statusQ.data.reason}`}</p>
            {/* Ready on the fallback: still worth saying the chosen model is off. */}
            {statusQ.data.ready && statusQ.data.reason && <p className="mt-1">{statusQ.data.reason}</p>}
            {!statusQ.data.cell_secret_set && (
              <p className="mt-1">This server has no CELL_SECRET, so its own schools call a provider directly and are not metered here. Set it and restart.</p>
            )}
          </div>
        </div>
      )}
      <div className="space-y-8">
        <Keys notify={notify} />
        <Routes notify={notify} />
        <Models notify={notify} />
      </div>
      <Toast message={toast} />
    </>
  );
}

function Keys({ notify }: { notify: (m: string) => void }) {
  const qc = useQueryClient();
  const keysQ = useQuery({ queryKey: ["cp-ai-keys"], queryFn: cp.aiKeys });
  const [editing, setEditing] = useState<CpKeyStatus | null>(null);
  const [key, setKey] = useState("");
  const [base, setBase] = useState("");
  const saveMut = useMutation({
    mutationFn: () => cp.setAiKey(editing!.provider, { api_key: key.trim(), base_url: base.trim() || null }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["cp-ai-keys"] }); qc.invalidateQueries({ queryKey: ["cp-ai-status"] }); setEditing(null); setKey(""); notify("Key saved."); },
    onError: (e) => notify(errorText(e)),
  });
  const clearMut = useMutation({
    mutationFn: (p: string) => cp.clearAiKey(p),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["cp-ai-keys"] }); qc.invalidateQueries({ queryKey: ["cp-ai-status"] }); notify("Key removed."); },
    onError: (e) => notify(errorText(e)),
  });
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold text-ink-900">Provider keys</h2>
      {keysQ.isLoading ? <Spinner /> : keysQ.isError ? <ErrorState message={errorText(keysQ.error)} /> : (
        <div className="grid gap-4 md:grid-cols-3">
          {(keysQ.data ?? []).map((k) => (
            <Card key={k.provider}>
              <div className="flex items-center gap-2">
                <KeyRound className={`h-5 w-5 ${k.configured ? "text-emerald-600" : "text-slate-300"}`} />
                <p className="font-semibold text-ink-900">{PROVIDER_LABEL[k.provider] ?? k.provider}</p>
              </div>
              <p className="mt-2 text-sm text-slate-600">
                {k.configured ? `Set …${k.last4} (${k.source === "console" ? "saved here" : "from the server's environment"})` : "No key"}
              </p>
              <div className="mt-3 flex gap-2">
                <button onClick={() => { setEditing(k); setKey(""); setBase(""); }} className={btnSmall}>
                  <Pencil className="h-3.5 w-3.5" /> {k.configured ? "Replace" : "Add key"}
                </button>
                {k.source === "console" && (
                  <button onClick={() => clearMut.mutate(k.provider)} className={btnSmall}><Trash2 className="h-3.5 w-3.5" /> Remove</button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
      {editing && (
        <ModalShell compact title={`${PROVIDER_LABEL[editing.provider]} key`} subtitle="Stored encrypted. It is never shown again." onClose={() => setEditing(null)}>
          <div className="space-y-4 px-6 py-5">
            <Field label="API key"><input type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} className={inp} /></Field>
            <Field label="Endpoint (optional)" hint={`Leave blank for ${editing.base_url}`}><input value={base} onChange={(e) => setBase(e.target.value)} className={inp} /></Field>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
            <button onClick={() => setEditing(null)} className={btnGhost}>Cancel</button>
            <button onClick={() => saveMut.mutate()} disabled={key.trim().length < 8 || saveMut.isPending} className={btnPrimary}>
              {saveMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save key
            </button>
          </div>
        </ModalShell>
      )}
    </section>
  );
}

function Routes({ notify }: { notify: (m: string) => void }) {
  const qc = useQueryClient();
  const routesQ = useQuery({ queryKey: ["cp-ai-routes"], queryFn: cp.aiRoutes });
  const modelsQ = useQuery({ queryKey: ["cp-ai-models"], queryFn: cp.aiModels });
  const setMut = useMutation({
    mutationFn: (v: { feature: string; primary: string | null; fallback: string | null }) =>
      cp.setAiRoute(v.feature, { primary_model_id: v.primary, fallback_model_id: v.fallback }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["cp-ai-routes"] }); qc.invalidateQueries({ queryKey: ["cp-ai-status"] }); notify("Routing saved."); },
    onError: (e) => notify(errorText(e)),
  });
  const all = modelsQ.data ?? [];
  // Only switched-on models are offered, but a feature routed to one that has
  // since been switched off must still show it: without its option the select
  // fell back to "Same as default" / "No fallback", hiding that the gateway
  // refuses (or skips) that model.
  const options = (selected: string | null, exclude?: string | null) =>
    all.filter((m) => m.id !== exclude && (m.enabled || m.id === selected));
  const name = (m: CpModel) => (m.enabled ? m.label : `${m.label} (switched off)`);
  const off = (id: string | null) => !!id && all.some((m) => m.id === id && !m.enabled);
  const sel = "h-9 w-full rounded-lg border border-slate-200 bg-white px-2 text-sm text-ink-800";
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold text-ink-900">Which model answers what</h2>
      {routesQ.isLoading || modelsQ.isLoading ? <Spinner /> : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="py-3 pl-5 pr-3">Feature</th><th className="py-3 pr-3">Model</th><th className="py-3 pr-5">If it fails</th>
            </tr></thead>
            <tbody>
              {(routesQ.data ?? []).map((r) => (
                <tr key={r.feature} className="border-b border-slate-50 last:border-0">
                  <td className="py-2.5 pl-5 pr-3"><p className="font-semibold text-ink-800">{r.label}</p><p className="text-xs text-slate-400">{r.feature}</p></td>
                  <td className="py-2.5 pr-3">
                    <select className={`${sel} ${off(r.primary_model_id) ? "border-amber-300 text-amber-800" : ""}`} value={r.primary_model_id ?? ""} onChange={(e) => setMut.mutate({ feature: r.feature, primary: e.target.value || null, fallback: r.fallback_model_id })}>
                      {r.feature !== "default" && <option value="">Same as default</option>}
                      {/* The default route has no "Same as default" to fall back on. With
                          nothing chosen and no empty option, the browser showed the first
                          model as selected, and picking it fired no change — so that model
                          could never be made the default. */}
                      {r.feature === "default" && !r.primary_model_id && <option value="" disabled>Choose a model</option>}
                      {options(r.primary_model_id).map((m) => <option key={m.id} value={m.id}>{name(m)}</option>)}
                    </select>
                    {off(r.primary_model_id) && (
                      <p className="mt-1 text-xs text-amber-700">
                        {r.fallback_model_id && !off(r.fallback_model_id) ? "Switched off: calls go to the fallback." : "Switched off: this feature's calls are refused."}
                      </p>
                    )}
                  </td>
                  <td className="py-2.5 pr-5">
                    <select className={`${sel} ${off(r.fallback_model_id) ? "border-amber-300 text-amber-800" : ""}`} disabled={!r.primary_model_id} value={r.fallback_model_id ?? ""} onChange={(e) => setMut.mutate({ feature: r.feature, primary: r.primary_model_id, fallback: e.target.value || null })}>
                      <option value="">No fallback</option>
                      {options(r.fallback_model_id, r.primary_model_id).map((m) => <option key={m.id} value={m.id}>{name(m)}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </section>
  );
}

const BLANK: CpModel = { provider: "openai", model: "", label: "", input_price_per_m: 0, output_price_per_m: 0, vision: true, enabled: true };

function Models({ notify }: { notify: (m: string) => void }) {
  const qc = useQueryClient();
  const modelsQ = useQuery({ queryKey: ["cp-ai-models"], queryFn: cp.aiModels });
  const [editing, setEditing] = useState<CpModel | null>(null);
  const [deleting, setDeleting] = useState<CpModel | null>(null);
  const [tests, setTests] = useState<Record<string, string>>({});
  // A model switched on or off changes whether AI is ready, and what the routing shows.
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["cp-ai-models"] });
    qc.invalidateQueries({ queryKey: ["cp-ai-status"] });
  };
  const saveMut = useMutation({
    mutationFn: (m: CpModel) => (m.id ? cp.updateAiModel(m.id, m) : cp.addAiModel(m)),
    onSuccess: () => { refresh(); setEditing(null); notify("Model saved."); },
    onError: (e) => notify(errorText(e)),
  });
  const delMut = useMutation({
    mutationFn: (m: CpModel) => cp.deleteAiModel(m.id!),
    onSuccess: () => { refresh(); setDeleting(null); notify("Model removed."); },
    onError: (e) => { setDeleting(null); notify(errorText(e)); },
  });
  const testMut = useMutation({
    mutationFn: (m: CpModel) => cp.testAiModel(m.id!),
    onSuccess: (r, m) => setTests((t) => ({ ...t, [m.id!]: r.ok ? `Answered in ${r.latency_ms} ms` : `Failed: ${r.error}` })),
    onError: (e, m) => setTests((t) => ({ ...t, [m.id!]: errorText(e) })),
  });
  const unpriced = (modelsQ.data ?? []).some((m) => m.enabled && !m.input_price_per_m && !m.output_price_per_m);
  return (
    <section>
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-lg font-bold text-ink-900">Models</h2>
        <button onClick={() => setEditing({ ...BLANK })} className={btnPrimary}><Plus className="h-4 w-4" /> Add model</button>
      </div>
      {unpriced && (
        <p className="mb-3 rounded-xl border border-amber-100 bg-amber-50 p-3 text-sm text-amber-800">
          Some models have no price, so their cost shows as $0 in AI Usage. Enter each provider&apos;s current rate (USD per million tokens) — it is never guessed.
        </p>
      )}
      {modelsQ.isLoading ? <Spinner /> : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[760px] text-sm">
            <thead><tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="py-3 pl-5 pr-3">Model</th><th className="py-3 pr-3">Provider</th><th className="py-3 pr-3">$ / M input</th>
              <th className="py-3 pr-3">$ / M output</th><th className="py-3 pr-3">Status</th><th className="py-3 pr-5 text-right">Actions</th>
            </tr></thead>
            <tbody>
              {(modelsQ.data ?? []).map((m) => (
                <tr key={m.id} className="border-b border-slate-50 last:border-0">
                  <td className="py-2.5 pl-5 pr-3"><p className="font-semibold text-ink-800">{m.label}</p><p className="text-xs text-slate-400">{m.model}{tests[m.id!] ? ` · ${tests[m.id!]}` : ""}</p></td>
                  <td className="py-2.5 pr-3 text-ink-700">{PROVIDER_LABEL[m.provider]}</td>
                  <td className="py-2.5 pr-3 text-ink-700">{m.input_price_per_m || "—"}</td>
                  <td className="py-2.5 pr-3 text-ink-700">{m.output_price_per_m || "—"}</td>
                  <td className="py-2.5 pr-3"><span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${m.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{m.enabled ? "on" : "off"}</span></td>
                  <td className="py-2.5 pr-5">
                    <div className="flex justify-end gap-1.5">
                      <button onClick={() => testMut.mutate(m)} disabled={testMut.isPending} className={btnSmall}>
                        {testMut.isPending && testMut.variables?.id === m.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />} Test
                      </button>
                      <button onClick={() => setEditing({ ...m })} className={btnSmall}><Pencil className="h-3.5 w-3.5" /> Edit</button>
                      <button onClick={() => setDeleting(m)} className={btnSmall} aria-label="Remove model"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {editing && (
        <ModalShell title={editing.id ? `Edit ${editing.label}` : "Add a model"} onClose={() => setEditing(null)}>
          <div className="grid gap-4 px-6 py-5 sm:grid-cols-2">
            <Field label="Provider">
              <select value={editing.provider} onChange={(e) => setEditing({ ...editing, provider: e.target.value as CpModel["provider"] })} className={inp}>
                <option value="openai">OpenAI</option><option value="gemini">Google Gemini</option><option value="anthropic">Anthropic Claude</option><option value="sarvam">Sarvam (voice)</option>
              </select>
            </Field>
            <Field label="Model name" hint="Exactly as the provider names it, e.g. gpt-4o">
              <input value={editing.model} onChange={(e) => setEditing({ ...editing, model: e.target.value })} className={inp} />
            </Field>
            <div className="sm:col-span-2"><Field label="Label"><input value={editing.label} onChange={(e) => setEditing({ ...editing, label: e.target.value })} className={inp} /></Field></div>
            <Field label="USD per million input tokens" hint={editing.provider === "sarvam" ? "Sarvam bills per character: enter USD per million characters" : undefined}><input type="number" min={0} step="0.0001" value={editing.input_price_per_m} onChange={(e) => setEditing({ ...editing, input_price_per_m: Number(e.target.value) || 0 })} className={inp} /></Field>
            <Field label="USD per million output tokens"><input type="number" min={0} step="0.0001" value={editing.output_price_per_m} onChange={(e) => setEditing({ ...editing, output_price_per_m: Number(e.target.value) || 0 })} className={inp} /></Field>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={editing.vision} onChange={(e) => setEditing({ ...editing, vision: e.target.checked })} /> Reads images and PDFs</label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-brand-600" checked={editing.enabled} onChange={(e) => setEditing({ ...editing, enabled: e.target.checked })} /> Available for routing</label>
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-100 px-6 py-4">
            <button onClick={() => setEditing(null)} className={btnGhost}>Cancel</button>
            <button onClick={() => saveMut.mutate(editing)} disabled={!editing.model || !editing.label || saveMut.isPending} className={btnPrimary}>
              {saveMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />} Save
            </button>
          </div>
        </ModalShell>
      )}
      {deleting && (
        <ConfirmModal title="Remove model" message={`Remove ${deleting.label}? A model a feature is routed to cannot be removed — switch it off instead.`}
          confirmLabel="Remove" tone="danger" onClose={() => setDeleting(null)} onConfirm={() => delMut.mutate(deleting)} />
      )}
    </section>
  );
}
