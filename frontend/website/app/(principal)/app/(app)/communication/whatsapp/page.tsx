"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown } from "lucide-react";
import { api, type OutboundMessage } from "@skolar/api";
import Link from "@principal/link";
import { Toast, useToast } from "@principal/components/actions";
import { SendLog, SendOutcome } from "@principal/components/SendLog";
import { useStudentAudience } from "@principal/components/SendAudience";
import { sendResultText, useOutbound, useSendRange, useTemplates } from "@principal/lib/communication";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{o ?? ""}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}
export default function StudentWhatsAppCommunicationPage() {
  const [toast, notify] = useToast();
  const who = useStudentAudience();
  // Whether a WhatsApp provider is connected — said before sending, not after.
  const usageQ = useQuery({ queryKey: ["channel-usage", "whatsapp"], queryFn: () => api.channelUsage("whatsapp") });
  const connected = usageQ.data?.configured ?? false;
  const [template, setTemplate] = useState("");
  const [body, setBody] = useState("");
  // What WhatsApp did with the last send, kept under Send (sheet round 10, BUG-50).
  const [result, setResult] = useState<OutboundMessage | null>(null);

  // WhatsApp goes out on the school's approved SMS/DLT template text, so the
  // picker reads the templates Configuration actually holds rather than three
  // names nobody could edit.
  const templates = useTemplates("cfg-sms-template");
  // Recent sends, narrowed to the days picked (Principal BUG-355).
  const range = useSendRange();
  const outbound = useOutbound("whatsapp", range, "students");

  function applyTemplate(name: string) {
    setTemplate(name);
    setBody(templates.find((t) => t.name === name)?.body ?? "");
  }

  async function submit() {
    if (!connected) return notify("WhatsApp is not connected for this school yet");
    if (!template) return notify("Please select a WhatsApp template");
    if (!body.trim()) return notify("The selected template has no message text");
    if (!who.audience) return notify(who.error ?? "Please choose who this is for");
    try {
      const sent = await outbound.send.mutateAsync({
        channel: "whatsapp",
        ...who.audience,
        template,
        subject: template,
        body: body.trim(),
      });
      setResult(sent);
      notify(sendResultText(sent));
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't send the WhatsApp message");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"WhatsApp Messages"}</PageTitle>

      {/* Sheet round 9, BUG-50: Send waits for a WhatsApp provider instead of
          pretending. Round 10: the provider is Meta's WhatsApp Cloud API, connected
          on the server (WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID). */}
      {!usageQ.isLoading && !connected && (
        <div data-testid="whatsapp-not-connected" className="rounded-2xl border border-amber-100 bg-amber-50 p-4 text-sm text-amber-800">
          <p className="font-semibold">WhatsApp is not connected for this school yet.</p>
          <p className="mt-1">
            Sending on WhatsApp needs a WhatsApp Business account connected by your Skolar administrator. Until then nothing can be sent from here.
            To reach students and parents now, use{" "}
            <Link href="/communication/student" className="font-semibold text-brand-700 underline">Message Students</Link> (e-mail, SMS or the app bell).
          </p>
        </div>
      )}

      {connected && (
        <p data-testid="whatsapp-connected" className="rounded-2xl border border-emerald-100 bg-emerald-50 p-4 text-sm text-emerald-800">
          WhatsApp is connected. Messages go to the mobile numbers on the students&apos;, parents&apos; and employees&apos; records, once per number,
          {usageQ.data?.message_mode === "template"
            ? <> on the approved WhatsApp template <span className="font-semibold">{usageQ.data?.template_name}</span>, with your text as its message.</>
            : <> as a plain message. WhatsApp only delivers that to people who have messaged the school in the last 24 hours; the result below says who it refused.</>}
        </p>
      )}

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Send To</h2>
        {who.ui}
      </section>

      {/* Communication Type */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">WhatsApp Message</h2>

        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="w-full max-w-md">
            <Lbl>Select WhatsApp Template</Lbl>
            <Sel value={template} onChange={applyTemplate} options={templates.map((t) => t.name)} placeholder={templates.length ? "Select…" : "No templates saved yet"} />
          </div>
        </div>
        {template && (
          <div className="mt-4">
            <Lbl>Message that will be sent</Lbl>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="min-h-[140px] w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
            />
          </div>
        )}
      </section>

      {/* Send */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        <div className="flex justify-end">
          <button onClick={submit} disabled={outbound.send.isPending || !connected} title={connected ? undefined : "WhatsApp is not connected for this school yet"} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60">{outbound.send.isPending ? "Sending…" : "Send"}</button>
        </div>
        <SendOutcome m={result} />
      </section>

      <SendLog rows={outbound.rows} isLoading={outbound.isLoading} range={range} title="Recent WhatsApp sends" />

      <Toast message={toast} />
    </div>
  );
}
