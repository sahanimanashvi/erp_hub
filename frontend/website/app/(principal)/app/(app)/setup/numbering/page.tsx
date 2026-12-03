"use client";

/**
 * Setup → Numbering (master spec §27).
 *
 * Every numbered series a school issues — invoices, receipts, refunds, admission
 * numbers, certificates, transfer certificates, report cards, salary slips —
 * is configured here, and the number itself is allocated by the backend under the
 * counter row's lock, so two clerks pressing Issue in the same second cannot be
 * handed the same one.
 *
 * The preview is computed by the same function that numbers a real document, so
 * what this screen shows is what the next one will carry.
 */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Hash, Loader2, Save } from "lucide-react";
import { api, type NumberingRule, type NumberingRuleInput } from "@skolar/api";
import { Card, PageHeader } from "@principal/components/ui";
import { useSchools } from "@principal/lib/schools";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const RESETS: { key: NumberingRule["reset_rule"]; label: string; hint: string }[] = [
  { key: "never", label: "Never", hint: "The count carries on for ever." },
  { key: "yearly", label: "Every calendar year", hint: "Back to 1 on 1 January." },
  { key: "monthly", label: "Every month", hint: "Back to 1 on the 1st." },
  { key: "session", label: "Every academic session", hint: "Back to 1 when the session changes." },
];

export default function NumberingPage() {
  const { active } = useSchools();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState("");

  const rules = useQuery({ queryKey: ["numbering"], queryFn: () => api.numberingRules() });

  const save = useMutation({
    mutationFn: ({ docType, body }: { docType: string; body: NumberingRuleInput }) =>
      api.putNumberingRule(docType, body),
    onSuccess: (r) => {
      setEditing(null);
      setError("");
      setSaved(`${r.label} will next issue ${r.preview}.`);
      void qc.invalidateQueries({ queryKey: ["numbering"] });
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Could not save that format."),
  });

  const rows = rules.data ?? [];

  return (
    <>
      <PageHeader
        title="Number Series"
      />

      {error && (
        <div className="mb-4 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-red-700" role="alert">
          {error}
        </div>
      )}
      {saved && !error && (
        <div className="mb-4 rounded-xl border border-emerald-100 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-700">
          {saved}
        </div>
      )}

      {rules.isLoading && (
        <Card className="flex items-center gap-2 text-sm text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading the numbering formats…
        </Card>
      )}
      {rules.isError && (
        <Card className="text-sm text-red-600">
          Could not load the numbering formats. Reload the page to try again.
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        {rows.map((rule) =>
          editing === rule.doc_type ? (
            <RuleEditor
              key={rule.doc_type}
              rule={rule}
              busy={save.isPending}
              onCancel={() => { setEditing(null); setError(""); }}
              onSave={(body) => save.mutate({ docType: rule.doc_type, body })}
            />
          ) : (
            <Card key={rule.doc_type} className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">
                    <Hash className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink-900">{rule.label}</p>
                    {/* Said plainly, so nobody thinks somebody at the school chose this. */}
                    <p className="text-xs text-slate-400">
                      {rule.configured ? "Set by this school" : "Platform default"}
                      {!rule.active && " · switched off"}
                    </p>
                  </div>
                </div>
                <p className="mt-3 font-mono text-sm text-ink-800">{rule.preview}</p>
                <p className="mt-1 text-xs text-slate-500">
                  Next number · resets {RESETS.find((r) => r.key === rule.reset_rule)?.label.toLowerCase()}
                  {rule.padding > 1 && ` · ${rule.padding} digits`}
                </p>
              </div>
              <button
                data-feedback="off"
                onClick={() => { setEditing(rule.doc_type); setSaved(""); setError(""); }}
                className="h-10 shrink-0 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
              >
                Change
              </button>
            </Card>
          ),
        )}
      </div>
    </>
  );
}

function RuleEditor({
  rule, busy, onCancel, onSave,
}: {
  rule: NumberingRule;
  busy: boolean;
  onCancel: () => void;
  onSave: (body: NumberingRuleInput) => void;
}) {
  const [form, setForm] = useState<NumberingRuleInput>({
    prefix: rule.prefix,
    suffix: rule.suffix,
    separator: rule.separator,
    include_year: rule.include_year,
    include_session: rule.include_session,
    include_campus: rule.include_campus,
    padding: rule.padding,
    reset_rule: rule.reset_rule,
    next_seq: rule.next_seq,
    active: rule.active,
  });
  const set = <K extends keyof NumberingRuleInput>(k: K, v: NumberingRuleInput[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  // Built here from the same pieces the server assembles, so the person editing
  // sees the shape change as they type. The authoritative preview comes back from
  // the save.
  // The session part is the school's current session, as the server uses it.
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const session = (yearsQ.data?.items ?? []).find((y) => y.is_current)?.name ?? "SESSION";
  const sample = [
    form.prefix,
    form.include_session ? session : form.include_year ? String(new Date().getFullYear()) : "",
    form.include_campus ? "CAMPUS" : "",
    String(form.next_seq ?? rule.next_seq).padStart(Math.max(1, form.padding), "0"),
    form.suffix,
  ].filter(Boolean).join(form.separator);

  return (
    <Card className="lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <h2 className="text-base font-bold text-ink-900">{rule.label}</h2>
        <p className="font-mono text-sm text-brand-700">{sample}</p>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">Prefix</label>
          <input value={form.prefix} onChange={(e) => set("prefix", e.target.value.slice(0, 16))} placeholder="INV" className={inp} />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">Separator</label>
          <input value={form.separator} onChange={(e) => set("separator", e.target.value.slice(0, 4))} placeholder="-" className={inp} />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">Digits</label>
          <input
            type="number" min={1} max={12} value={form.padding}
            onChange={(e) => set("padding", Math.min(12, Math.max(1, Number(e.target.value) || 1)))}
            className={inp}
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">Suffix</label>
          <input value={form.suffix} onChange={(e) => set("suffix", e.target.value.slice(0, 16))} placeholder="(optional)" className={inp} />
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-xs font-medium text-slate-500">Reset the count</label>
          <select value={form.reset_rule} onChange={(e) => set("reset_rule", e.target.value as NumberingRule["reset_rule"])} className={inp}>
            {RESETS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
          </select>
          <p className="mt-1 text-xs text-slate-400">{RESETS.find((r) => r.key === form.reset_rule)?.hint}</p>
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1.5 block text-xs font-medium text-slate-500">Next number</label>
          <input
            type="number" min={rule.next_seq} value={form.next_seq ?? rule.next_seq}
            onChange={(e) => set("next_seq", Math.max(1, Number(e.target.value) || 1))}
            className={inp}
          />
          {/* Moving it forward is how a school carries a series over from the ERP
              it is leaving. Backwards is refused by the server, because those
              numbers are on documents parents are holding. */}
          <p className="mt-1 text-xs text-slate-400">
            Can only move forward — it is at {rule.next_seq}. Use this to continue a series from
            your previous system.
          </p>
        </div>
      </div>
      {/* The year in the number is one choice of three, not two boxes that could
          both be ticked (BUG-313). */}
      <div className="mt-4 flex flex-wrap items-center gap-5">
        <span className="text-sm font-medium text-slate-700">Year in the number:</span>
        {([
          ["none", "None"],
          ["year", "Calendar year"],
          ["session", "Academic session"],
        ] as const).map(([v, label]) => (
          <label key={v} className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
            <input
              type="radio"
              name="year-in-number"
              checked={(form.include_session ? "session" : form.include_year ? "year" : "none") === v}
              onChange={() => setForm((f) => ({ ...f, include_year: v === "year", include_session: v === "session" }))}
              className="h-4 w-4 border-slate-300 text-brand-600 focus:ring-brand-200"
            />
            {label}
          </label>
        ))}
      </div>
      <div className="mt-4 flex flex-wrap gap-5">
        {([
          ["include_campus", "Include the campus code"],
          ["active", "Use this series"],
        ] as [keyof NumberingRuleInput, string][]).map(([key, label]) => (
          <label key={key} className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={Boolean(form[key])}
              onChange={(e) => set(key, e.target.checked as never)}
              className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200"
            />
            {label}
          </label>
        ))}
      </div>
      <div className="mt-5 flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
        <button onClick={onCancel} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
          Cancel
        </button>
        <button
          onClick={() => onSave(form)}
          disabled={busy}
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save format
        </button>
      </div>
    </Card>
  );
}
