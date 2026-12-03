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
import { useStaffAudience } from "@principal/components/SendAudience";
import { sendResultText, unfilledVariables, useChannelReady, useOutbound, useSendRange, useTemplates } from "@principal/lib/communication";
import type { OutboundMessage } from "@skolar/api";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const COMM_TYPES = ["Email", "SMS"] as const;
type CommType = (typeof COMM_TYPES)[number];


function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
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


export default function EmployeeCommunicationPage() {
  const [toast, notify] = useToast();
  // Exactly the employees picked: all, a department, a designation, or ticked by name.
  const who = useStaffAudience();
  const [commType, setCommType] = useState<CommType>("Email");

  const [emailTemplate, setEmailTemplate] = useState("");
  const [subject, setSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");

  const [smsTemplate, setSmsTemplate] = useState("");
  const [smsBody, setSmsBody] = useState("");

  const chars = smsBody.length;

  const emailTemplates = useTemplates("cfg-email-template");
  const smsTemplates = useTemplates("cfg-sms-template");
  // Recent sends, narrowed to the days picked (Principal BUG-355).
  const range = useSendRange();
  // Only sends to employees: the log listed class e-mails too (sheet round 9, BUG-51).
  const outbound = useOutbound(commType === "Email" ? "email" : "sms", range, "staff");
  const ready = useChannelReady(commType === "Email" ? "email" : "sms");
  const [result, setResult] = useState<OutboundMessage | null>(null);

  function applyEmail(name: string) {
    setEmailTemplate(name);
    const t = emailTemplates.find((x) => x.name === name);
    if (t?.body) setEmailBody(t.body);
    if (t?.subject && !subject.trim()) setSubject(t.subject);
  }
  function applySms(name: string) {
    setSmsTemplate(name);
    const t = smsTemplates.find((x) => x.name === name);
    if (t?.body) setSmsBody(t.body);
  }

  // No provider for the channel: nothing can go out by it, so nothing is sent
  // (sheet round 11, BUG-158). It used to go to the bell alone and read as sent.
  const blocked = !ready.loading && !ready.configured;

  async function send() {
    const body = commType === "Email" ? emailBody : smsBody;
    if (blocked) {
      return notify(commType === "Email"
        ? "Not sent: no e-mail provider is set up on this server."
        : "Not sent: no SMS gateway is set up on this server.");
    }
    if (!body.trim()) return notify("Please enter a message body");
    const left = unfilledVariables(`${commType === "Email" ? subject : ""} ${body}`);
    if (left.length) return notify(`Replace ${left.join(", ")} with the actual words first: the message goes out exactly as written.`);
    if (commType === "Email" && !subject.trim()) return notify("Please enter a subject");
    if (!who.audience) return notify(who.error ?? "Please choose who this is for");
    try {
      const sent = await outbound.send.mutateAsync({
        channel: commType === "Email" ? "email" : "sms",
        ...who.audience,
        template: (commType === "Email" ? emailTemplate : smsTemplate) || null,
        subject: commType === "Email" ? subject.trim() : null,
        body: body.trim(),
        // The server refuses it too, should this page's check be stale.
        require_channel: true,
      });
      setResult(sent);
      notify(sendResultText(sent));
      if (commType === "Email") setEmailBody(""); else setSmsBody("");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't send the message");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Message Staff"}</PageTitle>

      {/* Select Employee */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Select Employee</h2>
        {who.ui}
      </section>

      {/* Communication Type */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Communication Type</h2>
        <div className="mb-5 flex flex-wrap items-center gap-8">
          {COMM_TYPES.map((t) => (
            <Radio key={t} label={t} checked={commType === t} onChange={() => { setCommType(t); setResult(null); }} />
          ))}
        </div>
        {blocked && (
          <p data-testid="provider-missing" role="alert" className="mb-4 rounded-xl border border-rose-100 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">
            {commType === "Email"
              ? "E-mail cannot be sent: no e-mail provider is set up on this server, so Send is off for e-mail. Ask your Skolar administrator to connect one (SMTP or Microsoft 365)."
              : "SMS cannot be sent: no SMS gateway is set up on this server, so Send is off for SMS. Ask your Skolar administrator to connect your SMS provider."}
          </p>
        )}

        {commType === "Email" && (
          <div className="space-y-4">
            <div className="max-w-md">
              <Lbl>Select Email Template</Lbl>
              <Sel value={emailTemplate} onChange={applyEmail} options={emailTemplates.map((t) => t.name)} placeholder={emailTemplates.length ? "Select…" : "No email templates saved yet"} />
            </div>
            <div>
              <Lbl req>Subject</Lbl>
              <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className={inp} />
            </div>
            <div>
              <Lbl req>Email Message Body</Lbl>
                            <textarea
                value={emailBody}
                onChange={(e) => setEmailBody(e.target.value)}
                placeholder="Type something"
                className="min-h-[320px] w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              />
            </div>
          </div>
        )}

        {commType === "SMS" && (
          <div className="space-y-4">
            <div className="max-w-md">
              <Lbl>Select Sms Template</Lbl>
              <Sel value={smsTemplate} onChange={applySms} options={smsTemplates.map((t) => t.name)} placeholder={smsTemplates.length ? "Select…" : "No SMS templates saved yet"} />
            </div>
            <p className="text-sm font-semibold text-rose-500">Note: Without a DLT-approved template, SMS will not be delivered to employees.*</p>
            <div>
              <textarea
                value={smsBody}
                onChange={(e) => setSmsBody(e.target.value)}
                placeholder="Type something"
                className="min-h-[200px] w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              />
              <p className="mt-2 text-sm font-medium text-slate-500">{chars} Char / {Math.max(1, Math.ceil(chars / 160))} SMS</p>
            </div>
          </div>
        )}
      </section>

      {/* Send bar */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        <div className="flex justify-end">
          <button onClick={send} disabled={outbound.send.isPending || blocked} title={blocked ? `No ${commType === "Email" ? "e-mail provider" : "SMS gateway"} is set up on this server` : undefined} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60">{outbound.send.isPending ? "Sending…" : "Send"}</button>
        </div>
        <SendOutcome m={result} />
      </section>

      <SendLog rows={outbound.rows} isLoading={outbound.isLoading} range={range} />

      <Toast message={toast} />
    </div>
  );
}
