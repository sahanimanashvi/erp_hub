"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type AdmissionCampaign, type CampaignChannel } from "@skolar/api";
import { Plus, X } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { btnGhost, btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, money, Panel, Select } from "@principal/lib/ledger-ui";

/**
 * Admission Campaigns: each push for enquiries (a newspaper ad, a hoarding, a school fair, a social media drive), its
 * dates and what it cost. An enquiry is tagged with the campaign it came from (New Enquiry, or Update follow-up), and
 * each campaign shows its leads and admissions against its cost.
 */

const CHANNEL_LABEL: Record<CampaignChannel, string> = {
  newspaper: "Newspaper", hoarding: "Hoarding / banner", social: "Social media", search: "Search / online ads",
  event: "Event / fair", referral: "Referral drive", sms: "SMS / WhatsApp", other: "Other",
};

type Draft = { id?: string; name: string; channel: CampaignChannel; start_on: string; end_on: string; cost: string; notes: string; active: boolean };
const blank: Draft = { name: "", channel: "newspaper", start_on: "", end_on: "", cost: "", notes: "", active: true };

export default function CampaignsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useQuery({ queryKey: ["admission-campaigns"], queryFn: () => api.admissionCampaigns() });
  const [draft, setDraft] = useState<Draft | null>(null);
  const save = useMutation({
    mutationFn: (d: Draft) =>
      api.saveAdmissionCampaign(
        { name: d.name.trim(), channel: d.channel, start_on: d.start_on || null, end_on: d.end_on || null, cost: Number(d.cost) || 0, notes: d.notes || null, active: d.active },
        d.id,
      ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["admission-campaigns"] });
      setDraft(null);
      notify("Campaign saved");
    },
    onError: (e) => notify(errText(e, "Could not save the campaign")),
  });
  const list = q.data ?? [];
  const spend = list.reduce((s, c) => s + c.cost, 0);
  const leads = list.reduce((s, c) => s + c.leads, 0);
  const admitted = list.reduce((s, c) => s + c.enrolled, 0);

  return (
    <div className="w-full space-y-5">
      {/* The menu entry, this heading and the button that opens the form all
          use one name (Principal BUG-010): the menu said "Campaigns", the
          heading "Admission Campaigns", the form "New campaign". */}
      <Heading
        title="Admission Campaigns"
        action={
          <button type="button" onClick={() => setDraft({ ...blank })} className={btnPrimary}>
            <Plus className="h-4 w-4" /> New Campaign
          </button>
        }
      />
      {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : (
        <>
          <div className="grid gap-3 sm:grid-cols-4">
            {[
              ["Campaigns", String(list.length)],
              ["Spent", money(spend)],
              ["Leads", String(leads)],
              ["Cost per admission", admitted && spend ? money(spend / admitted) : "—"],
            ].map(([k, v]) => (
              <div key={k} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
                <p className="text-xs font-medium text-slate-500">{k}</p>
                <p className="mt-1 text-xl font-bold text-ink-900">{v}</p>
              </div>
            ))}
          </div>
          <Panel>
            {list.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">No campaigns yet. Add one, then tag enquiries with it.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[860px] text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                      <th className="rounded-l-xl px-3 py-3">Campaign</th>
                      <th className="px-3 py-3">Runs</th>
                      <th className="px-3 py-3 text-right">Cost</th>
                      <th className="px-3 py-3 text-right">Leads</th>
                      <th className="px-3 py-3 text-right">Admitted</th>
                      <th className="px-3 py-3 text-right">Per lead</th>
                      <th className="px-3 py-3 text-right">Per admission</th>
                      <th className="rounded-r-xl px-3 py-3" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {list.map((c: AdmissionCampaign) => (
                      <tr key={c.id} className={c.active ? "" : "opacity-60"}>
                        <td className="px-3 py-2.5">
                          <span className="font-semibold text-ink-900">{c.name}</span>
                          <span className="block text-xs text-slate-400">
                            {CHANNEL_LABEL[c.channel]}
                            {!c.active && " · ended"}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">
                          {c.start_on ? fmtDay(c.start_on) : "—"}
                          {c.end_on && ` to ${fmtDay(c.end_on)}`}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{money(c.cost)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{c.leads}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{c.enrolled}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{c.cost_per_lead === null ? "—" : money(c.cost_per_lead)}</td>
                        <td className="px-3 py-2.5 text-right tabular-nums">{c.cost_per_admission === null ? "—" : money(c.cost_per_admission)}</td>
                        <td className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => setDraft({ id: c.id, name: c.name, channel: c.channel, start_on: c.start_on ?? "", end_on: c.end_on ?? "", cost: String(c.cost || ""), notes: c.notes ?? "", active: c.active })}
                            className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                          >
                            Edit
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs text-slate-500">
              The cost here is for comparing campaigns. Record the actual spending as a payment voucher to Advertising &amp; Admission Marketing so it reaches the books.
            </p>
          </Panel>
        </>
      )}

      {draft && (
        <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" role="dialog" aria-modal="true" aria-label={draft.id ? "Edit Campaign" : "New Campaign"}>
          <form
            className="h-full w-full overflow-y-auto bg-white p-6 shadow-xl"
            onSubmit={(e) => {
              e.preventDefault();
              if (!draft.name.trim()) return notify("Give the campaign a name");
              save.mutate(draft);
            }}
          >
            <div className="mb-5 flex items-center justify-between">
              <h2 className="text-lg font-bold text-ink-900">{draft.id ? "Edit Campaign" : "New Campaign"}</h2>
              <button type="button" onClick={() => setDraft(null)} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="space-y-4">
              <Field label="Name">
                <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} maxLength={120} placeholder="e.g. Times of India, Oct 2026" className={inp} />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Channel">
                  <Select value={draft.channel} onChange={(v) => setDraft({ ...draft, channel: v as CampaignChannel })}>
                    {(Object.keys(CHANNEL_LABEL) as CampaignChannel[]).map((c) => (
                      <option key={c} value={c}>
                        {CHANNEL_LABEL[c]}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Cost (₹)">
                  <input type="number" min={0} value={draft.cost} onChange={(e) => setDraft({ ...draft, cost: e.target.value })} className={inp} />
                </Field>
                <Field label="Starts">
                  <input type="date" value={draft.start_on} onChange={(e) => setDraft({ ...draft, start_on: e.target.value })} className={inp} />
                </Field>
                <Field label="Ends">
                  <input type="date" value={draft.end_on} min={draft.start_on || undefined} onChange={(e) => setDraft({ ...draft, end_on: e.target.value })} className={inp} />
                </Field>
              </div>
              <Field label="Notes">
                <textarea value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} rows={2} maxLength={1000} className={`${inp} h-auto py-2.5`} />
              </Field>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} /> Running (offered when tagging enquiries)
              </label>
            </div>
            <div className="mt-6 flex justify-end gap-2">
              <button type="button" onClick={() => setDraft(null)} className={btnGhost}>
                Cancel
              </button>
              <button type="submit" disabled={save.isPending} className={btnPrimary}>
                {save.isPending ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </div>
      )}
      <Toast message={toast} />
    </div>
  );
}
