"use client";

import type { OutboundMessage } from "@skolar/api";
import { fmtSentAt, sendResultText, type SendRange } from "@principal/lib/communication";

const TONE: Record<string, string> = {
  sent: "bg-emerald-50 text-emerald-700",
  partial: "bg-amber-50 text-amber-700",
  failed: "bg-rose-50 text-rose-700",
  not_configured: "bg-slate-100 text-slate-600",
  suppressed: "bg-slate-100 text-slate-600",
};
const WORD: Record<string, string> = {
  sent: "Sent",
  partial: "Partly sent",
  failed: "Failed",
  not_configured: "In-app only",
  suppressed: "Switched off",
};

/**
 * What the last send did, kept on screen under Send. The toast that said "Sent
 * to 0 of 0 recipients" was gone in three seconds and never said that no
 * e-mail had left the building (sheet round 9, BUG-42/44/51).
 */
export function SendOutcome({ m }: { m: OutboundMessage | null }) {
  if (!m) return null;
  const tone = m.provider_status === "sent" ? "border-emerald-100 bg-emerald-50 text-emerald-800"
    : m.provider_status === "partial" ? "border-amber-100 bg-amber-50 text-amber-800"
    : m.provider_status === "failed" ? "border-rose-100 bg-rose-50 text-rose-800"
    : "border-amber-100 bg-amber-50 text-amber-800";
  return (
    <p role="status" data-testid="send-outcome" className={`mt-4 rounded-xl border px-4 py-3 text-sm ${tone}`}>
      <span className="font-semibold">{WORD[m.provider_status] ?? m.provider_status}: </span>{sendResultText(m)}
    </p>
  );
}

/**
 * What a send left behind — who it went to, how many feeds it landed in, and
 * what the outbound gateway did with it.
 *
 * On screen for the same reason the endpoint records it: "I sent it" is not an
 * answer a school can give a parent, and a green toast that vanishes in three
 * seconds is not a record. The gateway status is shown plainly, so a school with
 * no SMS account sees "In-app only" rather than a tick that means nothing.
 */
export function SendLog({ rows, isLoading, title = "Recent sends", empty = "Nothing sent from this screen yet.", range }: {
  rows: OutboundMessage[];
  isLoading?: boolean;
  title?: string;
  empty?: string;
  /** The From–To filter (useSendRange): only the days picked are listed. */
  range?: SendRange;
}) {
  const dateInp =
    "h-10 rounded-xl border px-3 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-slate-100 pb-3">
        <h2 className="text-base font-bold text-ink-900">{title}</h2>
        {range && (
          // Principal BUG-355: a log of what was sent, so no day after today,
          // none more than five years back, and From no later than To. The
          // pickers stop there, and a typed date that breaks a rule (or is not
          // a real date) is named rather than quietly listing nothing.
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-semibold text-slate-500">
              From
              <input
                type="date"
                value={range.from}
                min={range.earliest}
                max={range.to && range.to < range.today ? range.to : range.today}
                onChange={(e) => range.setFrom(e.target.value)}
                aria-invalid={!!range.error}
                className={`mt-1 block ${dateInp} ${range.error ? "border-rose-300" : "border-slate-200"}`}
              />
            </label>
            <label className="text-xs font-semibold text-slate-500">
              To
              <input
                type="date"
                value={range.to}
                min={range.from && range.from > range.earliest ? range.from : range.earliest}
                max={range.today}
                onChange={(e) => range.setTo(e.target.value)}
                aria-invalid={!!range.error}
                className={`mt-1 block ${dateInp} ${range.error ? "border-rose-300" : "border-slate-200"}`}
              />
            </label>
            {(range.from || range.to) && (
              <button type="button" onClick={range.clear} className="h-10 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-50">
                Clear dates
              </button>
            )}
          </div>
        )}
      </div>
      {range?.error && (
        <p role="alert" className="mb-3 rounded-xl border border-rose-100 bg-rose-50 px-3.5 py-2 text-sm font-medium text-rose-700">{range.error}</p>
      )}
      <div className="overflow-x-auto rounded-xl border border-slate-100">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="px-4 py-3">Sent</th>
              <th className="px-4 py-3">To</th>
              <th className="px-4 py-3">Message</th>
              {/* The bell / app count: e-mail and SMS counts are in the gateway's note (sheet round 9, BUG-42). */}
              <th className="px-4 py-3">In app</th>
              <th className="px-4 py-3">Gateway</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-400">
                  {range?.error ? "Fix the dates above to see the log." : isLoading ? "Loading…" : range?.active ? "No messages in these dates." : empty}
                </td>
              </tr>
            ) : rows.map((m) => (
              <tr key={m.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                <td className="whitespace-nowrap px-4 py-3 text-ink-700">{fmtSentAt(m.created_at)}</td>
                <td className="px-4 py-3 text-ink-700">{m.audience_label || "Everyone"}</td>
                <td className="max-w-[22rem] truncate px-4 py-3 text-ink-700" title={m.body}>
                  {m.subject ? <span className="font-medium text-ink-800">{m.subject} — </span> : null}{m.body}
                </td>
                <td className="whitespace-nowrap px-4 py-3 text-ink-700">{m.delivered_count} / {m.recipient_count}</td>
                <td className="px-4 py-3">
                  <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[m.provider_status] ?? TONE.not_configured}`} title={m.provider_detail ?? ""}>
                    {WORD[m.provider_status] ?? m.provider_status}
                  </span>
                  {m.provider_detail && m.channel !== "app" && m.channel !== "diary" && (
                    <p className="mt-1 max-w-[20rem] text-xs text-slate-500">{m.provider_detail}</p>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
