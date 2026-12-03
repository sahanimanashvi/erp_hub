"use client";

import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { Loader2, Send } from "lucide-react";
import { RecordsModule, type Field } from "@principal/components/RecordsModule";
import { Card } from "@principal/components/ui";

const FIELDS: Field[] = [
  { key: "audience", label: "Send To", type: "select", options: ["Parents", "Students", "Staff", "All"], required: true },
  { key: "event", label: "Trigger", type: "select", options: ["Absent", "Late", "Early Out", "Below Threshold"], required: true },
  { key: "channel", label: "Channel", type: "select", options: ["SMS", "Email", "App Push", "WhatsApp"] },
  { key: "message", label: "Message Template", type: "textarea", placeholder: "e.g. Your ward {name} was marked absent on {date}." },
  { key: "status", label: "Status", type: "select", options: ["Active", "Paused"] },
];

/** Alerts these rules fired are logged under this template name by the marking API. */
const TEMPLATE = "student_absent";

const STATUS_BADGE: Record<string, string> = {
  sent: "bg-emerald-50 text-emerald-700",
  partial: "bg-amber-50 text-amber-700",
  not_configured: "bg-slate-100 text-slate-600",
  suppressed: "bg-slate-100 text-slate-600",
  failed: "bg-rose-50 text-rose-700",
};
const STATUS_LABEL: Record<string, string> = {
  sent: "Sent", partial: "Partly sent", not_configured: "In-app only", suppressed: "Suppressed", failed: "Failed",
};
const when = (s: string) =>
  new Date(s).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * What the rules above actually sent. An alert the school cannot see is an
 * alert it cannot answer the parent about, so every absence notification is
 * written to the same communication log the send screens use and read back
 * here — with who it went to, on which channel, and what the provider did.
 */
function SentAlerts() {
  const logQ = useQuery({
    queryKey: ["outbound", TEMPLATE],
    queryFn: () => api.outboundMessages(),
    refetchOnWindowFocus: true,
  });
  const rows = (logQ.data?.items ?? []).filter((m) => m.template === TEMPLATE);

  return (
    <Card className="p-0">
      <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3">
        <Send className="h-4 w-4 text-brand-600" />
        <h2 className="font-semibold text-ink-900">Alerts sent</h2>
        <span className="ml-auto text-xs text-slate-400">{rows.length} in the communication log</span>
      </div>
      {logQ.isLoading ? (
        <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
      ) : rows.length === 0 ? (
        <p className="py-12 text-center text-sm text-slate-400">
          No alerts sent yet. Mark a pupil absent with an active Absent rule above and it will be logged here.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs uppercase tracking-wide text-slate-400">
                <th className="px-5 py-3 font-semibold">Sent To</th>
                <th className="px-5 py-3 font-semibold">Message</th>
                <th className="px-5 py-3 font-semibold">Channel</th>
                <th className="px-5 py-3 font-semibold">Delivered</th>
                <th className="px-5 py-3 font-semibold">Outcome</th>
                <th className="px-5 py-3 font-semibold">When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((m) => (
                <tr key={m.id} className="hover:bg-slate-50/50">
                  <td className="px-5 py-3 font-semibold text-ink-800">{m.audience_label || "—"}</td>
                  <td className="max-w-md px-5 py-3 text-ink-700">{m.body}</td>
                  <td className="px-5 py-3 uppercase text-ink-700">{m.channel}</td>
                  <td className="px-5 py-3 text-ink-700">{m.delivered_count} of {m.recipient_count}</td>
                  <td className="px-5 py-3">
                    <span title={m.provider_detail ?? undefined} className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${STATUS_BADGE[m.provider_status] ?? "bg-slate-100 text-slate-600"}`}>
                      {STATUS_LABEL[m.provider_status] ?? m.provider_status}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-xs text-slate-400">{when(m.created_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export default function Page() {
  return (
    <div className="w-full space-y-6">
      <RecordsModule dateFilter={false}
        module="attendance-notifications"
        title="Absence Alerts"
        addLabel="Add Rule"
        fields={FIELDS}
        columns={["audience", "event", "channel", "status"]}
      />
      <SentAlerts />
    </div>
  );
}
