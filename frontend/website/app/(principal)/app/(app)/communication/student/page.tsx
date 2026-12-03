"use client";

import { useState } from "react";
import {
  ChevronDown,
  Image as ImageIcon,
  Printer,
  Minus,
} from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { SendLog, SendOutcome } from "@principal/components/SendLog";
import { useStudentAudience } from "@principal/components/SendAudience";
import { sendResultText, unfilledVariables, useChannelReady, useOutbound, useSendRange, useTemplates } from "@principal/lib/communication";
import type { OutboundMessage } from "@skolar/api";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

// "Bell / App only" rings the portal and app bell and sends no SMS or e-mail:
// without it every class message cost a real text or mail, so there was no way
// to tell a class something on the portal alone (XP-051).
const CHANNELS = ["Email", "SMS", "Bell / App only"] as const;
const API_CHANNEL = { Email: "email", SMS: "sms", "Bell / App only": "app" } as const;
type Channel = (typeof CHANNELS)[number];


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
function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}
function Radio({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-full border-2 transition ${checked ? "border-emerald-500" : "border-slate-300"}`}>
        {checked && <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />}
      </span>
      <input type="radio" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

export default function StudentCommunicationPage() {
  const [toast, notify] = useToast();
  const [channel, setChannel] = useState<Channel>("SMS");

  // Who the message is for — exactly the people picked (see SendAudience).
  const who = useStudentAudience();
  const smsTemplates = useTemplates("cfg-sms-template");
  const emailTemplates = useTemplates("cfg-email-template");

  // SMS
  const [smsTemplate, setSmsTemplate] = useState("");
  const [smsBody, setSmsBody] = useState("");

  // Email
  const [emailTemplate, setEmailTemplate] = useState("");
  const [subject, setSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");

  // Bell / App only
  const [appTitle, setAppTitle] = useState("");
  const [appBody, setAppBody] = useState("");

  const chars = smsBody.length;
  const sms = Math.max(1, Math.ceil(chars / 160));

  // Recent sends, narrowed to the days picked (Principal BUG-355).
  const range = useSendRange();
  const outbound = useOutbound(API_CHANNEL[channel], range, "students");
  // Said before Send, not after (sheet round 9, BUG-42).
  const emailReady = useChannelReady("email");
  const smsReady = useChannelReady("sms");
  const ready = channel === "Email" ? emailReady : channel === "SMS" ? smsReady : null;
  const [result, setResult] = useState<OutboundMessage | null>(null);

  /** Apply a saved template's text — picking one used to change nothing. */
  function applySms(name: string) {
    setSmsTemplate(name);
    const t = smsTemplates.find((x) => x.name === name);
    if (t?.body) setSmsBody(t.body);
  }
  function applyEmail(name: string) {
    setEmailTemplate(name);
    const t = emailTemplates.find((x) => x.name === name);
    if (t?.body) setEmailBody(t.body);
    if (t?.subject && !subject.trim()) setSubject(t.subject);
  }

  async function submit() {
    if (channel === "SMS") {
      if (!smsBody.trim()) return notify("Please enter an SMS message");
    } else if (channel === "Bell / App only") {
      if (!appTitle.trim()) return notify("Please enter a title");
      if (!appBody.trim()) return notify("Please enter a message");
    } else {
      if (!emailBody.trim()) return notify("Please enter an email message body");
      if (!subject.trim()) return notify("Please enter a subject");
    }
    // A template's {student_name} is not filled in per person: the message goes
    // to everyone exactly as written (sheet round 11, BUG-156).
    const left = channel === "SMS" ? unfilledVariables(smsBody) : channel === "Email" ? unfilledVariables(`${subject} ${emailBody}`) : [];
    if (left.length) return notify(`Replace ${left.join(", ")} with the actual words first: the message goes out exactly as written.`);
    if (!who.audience) return notify(who.error ?? "Please choose who this is for");
    try {
      const sent = await outbound.send.mutateAsync({
        channel: API_CHANNEL[channel],
        // A section or chosen students bring their guardians along — which is
        // who a class message is actually for.
        ...who.audience,
        template: (channel === "SMS" ? smsTemplate : channel === "Email" ? emailTemplate : "") || null,
        subject: channel === "Email" ? subject.trim() : channel === "Bell / App only" ? appTitle.trim() : null,
        body: (channel === "SMS" ? smsBody : channel === "Email" ? emailBody : appBody).trim(),
      });
      setResult(sent);
      notify(sendResultText(sent));
      if (channel === "SMS") setSmsBody("");
      else if (channel === "Email") setEmailBody("");
      else { setAppTitle(""); setAppBody(""); }
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't send the message");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Message Students"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Send To</h2>
        {who.ui}
      </section>

      {/* Communication Type */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Communication Type</h2>
        <div className="mb-5 flex flex-wrap items-center gap-8">
          {CHANNELS.map((c) => (
            <Radio key={c} label={c} checked={channel === c} onChange={() => { setChannel(c); setResult(null); }} />
          ))}
        </div>
        {ready && !ready.loading && !ready.configured && (
          <p data-testid="provider-missing" className="mb-4 rounded-xl border border-amber-100 bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {channel === "Email"
              ? "No e-mail provider is set up on this server, so an e-mail sent here goes out on the bell and app only. Ask your Skolar administrator to connect one (SMTP or Microsoft 365)."
              : "No SMS gateway is set up on this server, so an SMS sent here goes out on the bell and app only. Ask your Skolar administrator to connect your SMS provider."}
          </p>
        )}

        {channel === "SMS" && (
          <div className="space-y-4">
            <div className="max-w-md">
              <Lbl>Select Sms Template</Lbl>
              <Sel value={smsTemplate} onChange={applySms} options={smsTemplates.map((t) => t.name)} placeholder={smsTemplates.length ? "Select…" : "No SMS templates saved yet"} />
            </div>
            <p className="text-sm font-semibold text-red-500">Note: Without DLT approved template sms will not deliver to students.*</p>
            <div>
              <textarea
                value={smsBody}
                onChange={(e) => setSmsBody(e.target.value)}
                placeholder="Type your message"
                className="min-h-[220px] w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              />
              <p className="mt-1.5 text-xs font-medium text-slate-400">{chars} Char / {sms} SMS</p>
            </div>
          </div>
        )}

        {channel === "Bell / App only" && (
          <div className="space-y-4">
            <p className="text-sm text-slate-500">Rings the bell on the portal and the app. No SMS or e-mail is sent.</p>
            <div className="max-w-md"><Lbl req>Title</Lbl><input value={appTitle} onChange={(e) => setAppTitle(e.target.value)} placeholder="e.g. Uniform reminder" className={inp} /></div>
            <div>
              <Lbl req>Message</Lbl>
              <textarea
                value={appBody}
                onChange={(e) => setAppBody(e.target.value)}
                placeholder="Type your message"
                className="min-h-[160px] w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              />
            </div>
          </div>
        )}

        {channel === "Email" && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Lbl>Select Email Template</Lbl><Sel value={emailTemplate} onChange={applyEmail} options={emailTemplates.map((t) => t.name)} placeholder={emailTemplates.length ? "Select…" : "No email templates saved yet"} /></div>
              <div><Lbl req>Subject</Lbl><input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Enter Subject" className={inp} /></div>
            </div>

            <div>
              <Lbl req>Email Message Body</Lbl>
              <textarea
                value={emailBody}
                onChange={(e) => setEmailBody(e.target.value)}
                placeholder="Type something"
                className="min-h-[220px] w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              />
            </div>
          </div>
        )}
      </section>

      {/* Send */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        <div className="flex justify-end">
          <button onClick={submit} disabled={outbound.send.isPending} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{outbound.send.isPending ? "Sending…" : "Send"}</button>
        </div>
        <SendOutcome m={result} />
      </section>

      <SendLog rows={outbound.rows} isLoading={outbound.isLoading} range={range} />

      <Toast message={toast} />
    </div>
  );
}
