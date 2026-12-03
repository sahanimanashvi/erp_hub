"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type AdmissionApplication, type OutboundMessage } from "@skolar/api";
import { CheckCircle2, Info, MessageCircle, X } from "lucide-react";
import { useSchools } from "@principal/lib/schools";

/**
 * Message the families of the selected enquiries. They are not users yet, so the message goes to the phone or
 * e-mail on each enquiry: by SMS or e-mail through the school's gateway (and the result says plainly if none is
 * configured), or by WhatsApp as click-to-chat links with the message filled in, one per family. {child},
 * {parent}, {class} and {school} are filled in for each family.
 */

type Channel = "sms" | "email" | "whatsapp";
const TAGS = ["{child}", "{parent}", "{class}", "{school}"];
const inp = "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** A WhatsApp number from an Indian phone as typed: 10 digits get the country code. */
const waNumber = (phone: string) => {
  const d = phone.replace(/\D/g, "");
  return d.length === 10 ? `91${d}` : d.replace(/^0+/, "");
};

export function ProspectMessageModal({ rows, onClose }: { rows: AdmissionApplication[]; onClose: () => void }) {
  const qc = useQueryClient();
  const { active } = useSchools();
  const [channel, setChannel] = useState<Channel>("sms");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("Dear {parent}, thank you for your interest in {school} for {child} ({class}). ");
  const [markContacted, setMarkContacted] = useState(true);
  const [result, setResult] = useState<OutboundMessage | null>(null);
  const [err, setErr] = useState("");

  const fill = (t: string, r: AdmissionApplication) =>
    t.replaceAll("{child}", r.applicant_name || "your child").replaceAll("{parent}", r.parent_name || "Parent")
      .replaceAll("{class}", r.class_applied || "the class applied for").replaceAll("{school}", active.name);
  const reach = rows.filter((r) => (channel === "email" ? r.email : r.phone));
  const first = reach[0];

  const send = useMutation({
    mutationFn: () => api.sendToProspects({ application_ids: rows.map((r) => r.id), channel: channel as "sms" | "email", subject: subject || undefined, body, mark_contacted: markContacted }),
    onSuccess: (r) => {
      setResult(r);
      setErr("");
      qc.invalidateQueries({ queryKey: ["admissions"] });
    },
    onError: (e) => setErr(e instanceof ApiClientError ? e.error.message : "Could not send"),
  });

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40" role="dialog" aria-modal="true" aria-label="Message enquiries">
      <div className="h-full w-full overflow-y-auto bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-ink-900">Message {rows.length} {rows.length === 1 ? "family" : "families"}</h2>
            <p className="text-sm text-slate-500">To the phone or e-mail on each enquiry.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {(["sms", "email", "whatsapp"] as Channel[]).map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={channel === c}
              onClick={() => { setChannel(c); setResult(null); }}
              className={`h-9 rounded-xl border px-4 text-sm font-medium ${channel === c ? "border-brand-500 bg-brand-50/50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}
            >
              {c === "sms" ? "SMS" : c === "email" ? "E-mail" : "WhatsApp"}
            </button>
          ))}
        </div>
        <p className="mt-2 text-xs text-slate-500">
          {reach.length} of {rows.length} have {channel === "email" ? "an e-mail address" : "a phone number"}.
        </p>

        {channel === "email" && (
          <input value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={200} placeholder={`Subject (default: From ${active.name})`} className={`${inp} mt-3`} />
        )}
        <textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={2000} className={`${inp} mt-3`} />
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          Insert:
          {TAGS.map((t) => (
            <button key={t} type="button" onClick={() => setBody(body + t)} className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-slate-600 hover:bg-slate-200">
              {t}
            </button>
          ))}
          {channel === "sms" && <span className="ml-auto">{body.length} characters</span>}
        </div>
        {first && (
          <div className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700">
            <p className="text-xs font-semibold text-slate-400">Preview for {first.applicant_name}</p>
            <p className="mt-0.5 whitespace-pre-line">{fill(body, first)}</p>
          </div>
        )}

        {channel === "whatsapp" ? (
          <div className="mt-4">
            <p className="flex gap-2 text-xs text-slate-500">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" /> No WhatsApp Business account is connected, so each link opens WhatsApp with the message ready to send from your phone or WhatsApp Web.
            </p>
            <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
              {reach.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 hover:bg-slate-50">
                  <span className="text-sm text-ink-800">
                    {r.applicant_name} <span className="text-slate-400">· {r.parent_name ?? "Parent"} · {r.phone}</span>
                  </span>
                  <a
                    href={`https://wa.me/${waNumber(r.phone!)}?text=${encodeURIComponent(fill(body, r))}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <MessageCircle className="h-3.5 w-3.5" /> Open chat
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            <label className="mt-4 flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={markContacted} onChange={(e) => setMarkContacted(e.target.checked)} /> Move enquiries still at &quot;New&quot; to &quot;Contacted&quot; once sent
            </label>
            {err && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err}</p>}
            {result && (
              <p className={`mt-3 flex gap-2 rounded-xl px-3 py-2 text-sm ${result.provider_status === "sent" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-800"}`}>
                {result.provider_status === "sent" ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <Info className="mt-0.5 h-4 w-4 shrink-0" />}
                {result.provider_detail}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={onClose} className="h-10 rounded-xl px-4 text-sm font-semibold text-slate-600 hover:bg-slate-100">
                {result ? "Close" : "Cancel"}
              </button>
              <button
                type="button"
                disabled={send.isPending || !body.trim() || reach.length === 0 || !!result}
                onClick={() => send.mutate()}
                className="h-10 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
              >
                {send.isPending ? "Sending…" : `Send ${channel === "sms" ? "SMS" : "e-mail"} to ${reach.length}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
