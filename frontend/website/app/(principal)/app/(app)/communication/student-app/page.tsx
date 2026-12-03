"use client";

import { useState } from "react";
import { Toast, useToast } from "@principal/components/actions";
import { SendLog } from "@principal/components/SendLog";
import { useStudentAudience } from "@principal/components/SendAudience";
import { useOutbound, useSendRange } from "@principal/lib/communication";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** The bell shows this much of a notification's message. */
const BELL_CHARS = 280;

function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}

/**
 * Student App Communication — an in-app notification to the students (and, for
 * a class or chosen students, their parents) picked here. The app and the
 * portals read the same notification feed, so this is a real push to every
 * recipient who can sign in.
 */
export default function StudentAppCommunicationPage() {
  const [toast, notify] = useToast();
  const who = useStudentAudience();
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  // Recent sends, narrowed to the days picked (Principal BUG-355).
  const range = useSendRange();
  const outbound = useOutbound("app", range, "students");

  async function submit() {
    if (!title.trim()) return notify("Please enter a notification title");
    if (!message.trim()) return notify("Please enter a notification message");
    if (!who.audience) return notify(who.error ?? "Please choose who this is for");
    try {
      const sent = await outbound.send.mutateAsync({
        channel: "app",
        ...who.audience,
        subject: title.trim(),
        body: message.trim(),
      });
      notify(`Notification delivered to ${sent.delivered_count} of ${sent.recipient_count} recipients`);
      setMessage("");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't send the notification");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Student App Communication"}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Send To</h2>
        {who.ui}
      </section>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">App Notification</h2>
        <div className="space-y-4">
          <div>
            <Lbl>Notification Title [Eg: Holiday Notification, School Closed]</Lbl>
            <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} placeholder="Enter Notification Title" className={inp} />
          </div>
          <div>
            <Lbl>Notification Message</Lbl>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Type your message"
              className="min-h-[220px] w-full rounded-xl border border-slate-200 px-3.5 py-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
            />
            <p className={`mt-1.5 text-xs font-medium ${message.length > BELL_CHARS ? "text-amber-700" : "text-slate-400"}`}>
              {message.length} characters{message.length > BELL_CHARS ? ` — the notification shows the first ${BELL_CHARS}` : ` · the notification shows up to ${BELL_CHARS}`}
            </p>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        <div className="flex justify-end">
          <button onClick={submit} disabled={outbound.send.isPending} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{outbound.send.isPending ? "Sending…" : "Send"}</button>
        </div>
      </section>

      <SendLog rows={outbound.rows} isLoading={outbound.isLoading} range={range} title="Recent app notifications" />
      <Toast message={toast} />
    </div>
  );
}
