"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "@super-admin/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, cp } from "@skolar/api";
import { Loader2, Save, ServerCog, ShieldCheck, Wrench } from "lucide-react";
import { Card } from "@super-admin/components/ui";
import { Toast, useToast } from "@super-admin/components/actions";

/**
 * System Settings — the platform-wide switches that actually change something.
 *
 * Every control on this page used to be decorative: section "save" buttons that
 * wrote nothing, hard-coded keys and backup times, toggles that reset on
 * refresh. The tenancy route behind `putPlatformSetting` made them persist, but
 * persisting is not the same as taking effect. Platform Profile, Branding,
 * Domains, Academic Defaults and Feature Flags were stored and read by nothing —
 * no service, portal or app looks at those rows (one flag still named "Bulk
 * import", a feature since removed) — so they were dropped from here rather than
 * left as controls that change nothing. Their stored rows are untouched.
 *
 * What is left is Maintenance, which the backend's maintenance guard
 * (`server.py`) reads on every request, and the AI card, which reports the
 * gateway's own status.
 *
 * The save flow keeps what the multi-section version learned: the draft is
 * seeded once and not re-seeded by a background refetch (a reconnect used to
 * wipe a half-typed message), the save carries the stamp it started from so two
 * admins cannot silently overwrite each other, and the tenancy route records
 * every change in the audit trail linked from the header.
 */

const STORE_KEY = "maintenance";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

// The backend's reading of a field nobody has saved yet. `allow_superadmin` is
// ON unless it is explicitly false (server.py `maintenance_guard` and the
// tenancy `/maintenance` route both default it to True), so a never-saved
// setting has to show the switch on — showing it off invited an operator to
// "fix" it and lock themselves out of the switch that ends the outage.
const DEFAULTS: Record<string, unknown> = { enabled: false, allow_superadmin: true };
const effective = (value: Record<string, unknown> | undefined) => ({ ...DEFAULTS, ...(value ?? {}) });

const TOGGLES = [
  { name: "enabled", label: "Maintenance mode on — the platform stops serving" },
  {
    name: "allow_superadmin",
    label: "Keep super-admin access — switched off, you cannot turn maintenance back off from here",
  },
];

const errMsg = (e: unknown) =>
  e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "Something went wrong";

function Toggle({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      role="switch"
      aria-checked={on}
      className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition ${on ? "bg-emerald-500" : "bg-slate-300"}`}
    >
      <span className={`h-5 w-5 rounded-full bg-white shadow transition ${on ? "translate-x-5" : "translate-x-0"}`} />
    </button>
  );
}

/** Mirror of the server's own cleaning: blank and unset fields are not stored,
 *  so a field typed into and then cleared again must not read as a change.
 *  Defaults are filled in first, so an unsaved `false` for "enabled" equals a
 *  missing one. */
function normalize(value: Record<string, unknown> | undefined): string {
  const full = effective(value);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(full).sort()) {
    const v = full[k];
    if (v === null || v === undefined) continue;
    if (typeof v === "string") {
      const t = v.trim();
      if (t) out[k] = t;
      continue;
    }
    out[k] = v;
  }
  return JSON.stringify(out);
}

export default function SettingsPage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();

  const [draft, setDraft] = useState<Record<string, unknown>>({});
  const [saving, setSaving] = useState(false);

  const settingQ = useQuery({
    queryKey: ["platform-setting", STORE_KEY],
    queryFn: () => api.getPlatformSetting(STORE_KEY),
  });

  const stored = settingQ.data?.value as Record<string, unknown> | undefined;
  const dirty = settingQ.data !== undefined && normalize(draft) !== normalize(stored);

  // Seed the draft once. Re-seeding on every `settingQ.data` identity change
  // would let a background refetch (a reconnect, say) wipe whatever was
  // half-typed; save() re-seeds explicitly from its own response.
  const seeded = useRef(false);
  useEffect(() => {
    if (!settingQ.data || seeded.current) return;
    seeded.current = true;
    setDraft(effective(settingQ.data.value as Record<string, unknown>));
  }, [settingQ.data]);

  // Closing the tab mid-edit should cost a prompt, not the edit.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const savedAt = useMemo(() => {
    const t = settingQ.data?.updated_at;
    if (!t) return null;
    const d = new Date(t);
    return Number.isNaN(d.getTime()) ? null : d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  }, [settingQ.data]);

  async function save() {
    if (saving) return;
    setSaving(true);
    try {
      // Send back the stamp this edit started from, verbatim, so a save that
      // lands after someone else's is refused rather than overwriting them.
      const saved = await api.putPlatformSetting(STORE_KEY, draft, settingQ.data?.updated_at ?? null);
      qc.setQueryData(["platform-setting", STORE_KEY], saved);
      setDraft(effective(saved.value as Record<string, unknown>));
      // The layout's banner polls once a minute; without this, switching
      // maintenance on or off left it saying the opposite for up to a minute.
      void qc.invalidateQueries({ queryKey: ["maintenance"] });
      notify("Maintenance settings saved");
    } catch (e) {
      // A 409 means someone else saved first. Keep the draft — losing the edit
      // to a conflict warning would be the very thing the check exists to stop.
      if (e instanceof ApiClientError && e.status === 409) {
        notify(e.error.message);
        await settingQ.refetch();
      } else {
        notify(errMsg(e));
      }
    } finally {
      setSaving(false);
    }
  }

  // The AI provider is the one integration the backend really reports on.
  const providerQ = useQuery({ queryKey: ["ai-provider"], queryFn: () => api.aiProvider() });
  // Whether calls would actually be answered. The provider's own `live` is
  // always true for the gateway, so the card said "Live" with no key set or the
  // default model switched off; the control plane's status checks both.
  const readyQ = useQuery({ queryKey: ["cp-ai-status"], queryFn: cp.aiStatus });

  const on = (name: string) => effective(draft)[name] === true;

  return (
    <>
      <div className="mb-8 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">System Settings</h1>
          <p className="mt-1 text-sm text-slate-500">Platform-wide switches, stored against the control plane.</p>
        </div>
        <Link
          href="/security"
          className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
        >
          <ShieldCheck className="h-4 w-4" /> Audit Trail
        </Link>
      </div>

      <div className="grid gap-6 xl:grid-cols-[1.4fr_1fr]">
        <Card>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="flex items-center gap-2 font-semibold text-ink-900">
              <Wrench className="h-5 w-5 text-brand-600" /> Maintenance Mode
            </h2>
            {dirty ? (
              <span className="text-xs font-semibold text-amber-600">Unsaved changes</span>
            ) : savedAt ? (
              <span className="text-xs text-slate-400">Last saved {savedAt}</span>
            ) : null}
          </div>
          <p className="mt-1 text-sm text-slate-500">Declare a maintenance window for the platform.</p>

          {settingQ.isLoading ? (
            <p className="flex items-center gap-2 py-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
          ) : settingQ.isError ? (
            <p className="py-10 text-sm text-slate-500">Couldn&apos;t load this setting: {errMsg(settingQ.error)}</p>
          ) : (
            <>
              {/* `banner` is the MESSAGE, not a switch. It is what every portal
                  shows and what the API returns with its 503, so it has to be
                  text someone wrote. */}
              <div className="mt-5 grid gap-2 sm:grid-cols-[180px_1fr] sm:items-center">
                <label htmlFor="maintenance-banner" className="text-sm text-slate-500">Message shown to everyone</label>
                <input
                  id="maintenance-banner"
                  value={String(draft.banner ?? "")}
                  placeholder="Skolar is down for scheduled maintenance until 06:00 IST."
                  onChange={(e) => setDraft((d) => ({ ...d, banner: e.target.value }))}
                  className={inp}
                />
              </div>

              <div className="mt-5 space-y-3">
                {TOGGLES.map((t) => (
                  <div key={t.name} className="flex items-center justify-between gap-3 rounded-xl border border-slate-100 px-4 py-3">
                    <span className="text-sm text-slate-700">{t.label}</span>
                    <Toggle on={on(t.name)} onClick={() => setDraft((d) => ({ ...d, [t.name]: !on(t.name) }))} />
                  </div>
                ))}
              </div>

              <button
                data-feedback="off"
                onClick={save}
                disabled={saving || !dirty}
                className="mt-6 inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Apply
              </button>

              <p className="mt-4 rounded-xl bg-slate-50 p-3 text-xs text-slate-500">
                This takes the platform offline. While it is on the backend answers ordinary API calls with 503 and the
                message above, so every portal shows it instead of a broken screen. The backend picks up a change
                within about 15 seconds. Super admins keep working while the second switch is on, so you can turn
                maintenance back off from here.
              </p>
            </>
          )}
        </Card>

        {/* Providers — only what the backend really reports */}
        <div className="space-y-6">
          <Card>
            <h2 className="flex items-center gap-2 font-semibold text-ink-900">
              <ServerCog className="h-5 w-5 text-brand-600" /> AI provider
            </h2>
            <p className="mt-1 text-sm text-slate-500">Reported by the AI service itself.</p>
            {providerQ.isLoading ? (
              <p className="mt-4 flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Checking…</p>
            ) : providerQ.isError ? (
              <p className="mt-4 text-sm text-slate-500">Couldn&apos;t reach the AI service.</p>
            ) : (
              <div className="mt-4 space-y-2.5 text-sm">
                <div className="flex justify-between"><span className="text-slate-500">Provider</span><span className="font-semibold text-ink-800">{providerQ.data?.provider ?? "—"}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Model</span><span className="font-mono text-xs text-ink-800">{providerQ.data?.model ?? "—"}</span></div>
                {readyQ.data?.default_model && (
                  <div className="flex justify-between"><span className="text-slate-500">Default model</span><span className="text-xs font-semibold text-ink-800">{readyQ.data.default_model}</span></div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">Status</span>
                  {readyQ.isLoading ? (
                    <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                  ) : readyQ.isError ? (
                    <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-semibold text-slate-600">Couldn&apos;t check</span>
                  ) : (
                    <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${readyQ.data?.ready ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"}`}>
                      {readyQ.data?.ready ? "Ready" : "Not ready"}
                    </span>
                  )}
                </div>
                {readyQ.data?.reason && <p className="text-xs text-amber-700">{readyQ.data.reason}</p>}
                <Link href="/ai" className="inline-block text-xs font-semibold text-brand-600 hover:underline">AI Models &amp; Keys</Link>
              </div>
            )}
          </Card>

          <Card>
            <h2 className="font-semibold text-ink-900">Not configurable here</h2>
            <p className="mt-2 text-sm text-slate-600">
              Email, SMS, WhatsApp and the payment gateway are selected by server environment variables and read at
              start-up, so a form here could not change them — it would only look like it had. Same for API keys and
              webhook secrets: nothing in the platform can rotate a credential.
            </p>
            <p className="mt-3 text-sm text-slate-600">
              The platform&apos;s name, branding and domains are set in the code and the server configuration, not
              here: the settings that once recorded them were read by nothing. Backups are handled outside the
              application.
            </p>
          </Card>
        </div>
      </div>

      <Toast message={toast} />
    </>
  );
}
