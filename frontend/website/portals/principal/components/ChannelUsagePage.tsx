"use client";

/**
 * SMS / WhatsApp usage — what this school has actually sent on a channel.
 *
 * These two screens were "balance" pages with the same numbers for every school
 * (2,082 SMS subscribed, sender id EDDESK). There is no credit ledger on this
 * platform: messages go out through the school's own gateway account, so the
 * honest figures are whether that gateway is connected and what went through it.
 * Both come from the communication log (`outbound_messages`).
 */

import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { api } from "@skolar/api";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { StatCard, statGrid } from "@principal/components/ui";

export function ChannelUsagePage({ channel, title, sendHref }: {
  channel: "sms" | "whatsapp"; title: string; sendHref: string;
}) {
  const q = useQuery({ queryKey: ["channel-usage", channel], queryFn: () => api.channelUsage(channel) });
  const u = q.data;
  const noun = channel === "sms" ? "SMS" : "WhatsApp";
  const stats = u ? [
    { value: u.this_month.messages.toLocaleString("en-IN"), label: "Sent this month", desc: `${u.this_month.recipients.toLocaleString("en-IN")} recipients` },
    { value: u.all_time.messages.toLocaleString("en-IN"), label: "Sent in total", desc: `${u.all_time.recipients.toLocaleString("en-IN")} recipients` },
    { value: u.all_time.delivered.toLocaleString("en-IN"), label: "Reached in the app", desc: "Landed in a portal or app notification feed" },
    { value: u.sender_id ?? "—", label: "Sender ID", desc: u.configured ? `${noun} goes out as this sender.` : `No ${noun} gateway is connected.` },
  ] : [];

  return (
    <div className="w-full space-y-6">
      <PageTitle>{title}</PageTitle>

      {q.isLoading ? (
        <div className="flex justify-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-300" /></div>
      ) : q.isError ? (
        <p className="rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">{q.error instanceof Error ? q.error.message : "Couldn’t load usage."}</p>
      ) : (
        <>
          <div className={`rounded-2xl border p-4 text-sm ${u!.configured ? "border-emerald-100 bg-emerald-50 text-emerald-800" : "border-amber-100 bg-amber-50 text-amber-800"}`}>
            {u!.configured
              ? `${noun} is connected. Messages you send from Communication go out through your gateway and are logged here.`
              : `${noun} is not connected on this server, so messages sent as ${noun} are delivered to the school's app and portals only. Ask your Skolar administrator to connect a ${noun} provider.`}
          </div>
          <div className={statGrid}>
            {stats.map((s) => <StatCard key={s.label} label={s.label} value={s.value} hint={s.desc} />)}
          </div>
          <p className="text-sm text-slate-500">
            Send a message, and see each one with who it reached, from{" "}
            <Link href={sendHref} className="font-semibold text-brand-700 hover:underline">{noun} Communication</Link>.
          </p>
        </>
      )}
    </div>
  );
}
