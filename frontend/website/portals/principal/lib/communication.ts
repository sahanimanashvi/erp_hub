"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type OutboundMessage } from "@skolar/api";
import { compareClasses } from "@principal/lib/class-order";

/**
 * Shared plumbing for the portal's send screens — Student, Employee, Student
 * App, WhatsApp and Daily Diary.
 *
 * All five shipped as compose boxes: Submit validated the form, raised a green
 * toast and posted nothing. These hooks give them the three things a real send
 * needs — the class/section the message is FOR, the saved templates it can be
 * built from, and the endpoint that resolves the audience, delivers it and
 * records the outcome.
 */

export type Audience = {
  audience_type: "school" | "role" | "section" | "students" | "staff";
  audience_value?: string | null;
  audience_label: string;
};

/** Real class → section tree, with the ids the send endpoint addresses. */
export function useSectionPicker() {
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });

  // The current session's classes: names repeat every session, and a message
  // is for the children in a class now.
  const current = (yearsQ.data?.items ?? []).find((y) => y.is_current)?.id ?? null;
  const classes = useMemo(
    () => [...(classesQ.data?.items ?? [])]
      .filter((c) => !current || !c.academic_year_id || c.academic_year_id === current)
      .sort(compareClasses),
    [classesQ.data, current],
  );
  const sectionsOf = useMemo(() => {
    const byClass = new Map<string, { id: string; name: string }[]>();
    for (const s of sectionsQ.data?.items ?? []) {
      const list = byClass.get(s.class_id) ?? [];
      list.push({ id: s.id, name: s.name });
      byClass.set(s.class_id, list);
    }
    for (const list of byClass.values()) list.sort((a, b) => a.name.localeCompare(b.name));
    return byClass;
  }, [sectionsQ.data]);

  return { classes, sectionsOf, isLoading: classesQ.isLoading || sectionsQ.isLoading };
}

export type Template = { name: string; body: string; subject?: string };

/**
 * The templates saved on the Configuration screens, so a send can actually use
 * one. These lists were hard-coded arrays ("Fee Reminder", "Holiday Notice",
 * "test") that no Configuration screen could add to or remove from — picking one
 * changed nothing, and a template a school had just written was not offered.
 */
export function useTemplates(module: "cfg-sms-template" | "cfg-email-template" | "cfg-system-sms-template") {
  const q = useQuery({ queryKey: ["records", module], queryFn: () => api.moduleRecords(module) });
  return useMemo<Template[]>(() => {
    const rows = (q.data ?? []) as { data: Record<string, unknown> }[];
    return rows
      // A template saved before Enabled existed has no flag and stays on offer.
      .filter((r) => r.data.enabled !== false)
      .map((r) => ({
        name: String(r.data.name ?? "").trim(),
        body: String(r.data.smsBody ?? r.data.body ?? ""),
        subject: r.data.subject == null ? undefined : String(r.data.subject),
      }))
      .filter((t) => t.name);
  }, [q.data]);
}

/** Today on this device's calendar, as YYYY-MM-DD. */
function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** How far back the Recent sends filter reaches (the API keeps the same floor). */
export const SEND_LOG_YEARS_BACK = 5;

/** The earliest day the filter offers: today, SEND_LOG_YEARS_BACK years ago. */
export function sendLogEarliest(today: string = localToday()): string {
  const [y, m, d] = today.split("-");
  const back = `${Number(y) - SEND_LOG_YEARS_BACK}-${m}-${d}`;
  // 29 Feb five years back is 28 Feb.
  return m === "02" && d === "29" ? back.replace(/-29$/, "-28") : back;
}

/** A real calendar day written YYYY-MM-DD: a four-digit year, and no 31 June. */
function isRealDay(iso: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const d = new Date(`${iso}T00:00:00`);
  return !isNaN(d.getTime()) && d.toLocaleDateString("en-CA") === iso;
}

/**
 * Why a From–To pick on Recent sends cannot be meant, or null when it can
 * (Principal BUG-355). The log is of messages already sent, so neither day may
 * be in the future, From cannot come after To, and neither reaches further
 * back than SEND_LOG_YEARS_BACK years (a year typed as 0202 or 20255 was taken
 * and compared as text, so 20255 counted as before today). The server refuses
 * the same.
 */
export function sendRangeError(from: string, to: string, today: string = localToday()): string | null {
  const earliest = sendLogEarliest(today);
  if (from && !isRealDay(from)) return "The From date is not a real date. Pick it from the calendar.";
  if (to && !isRealDay(to)) return "The To date is not a real date. Pick it from the calendar.";
  if (from && from > today) return "The From date cannot be in the future.";
  if (to && to > today) return "The To date cannot be in the future.";
  if (from && from < earliest) return `The From date can be at most ${SEND_LOG_YEARS_BACK} years back.`;
  if (to && to < earliest) return `The To date can be at most ${SEND_LOG_YEARS_BACK} years back.`;
  if (from && to && from > to) return "The From date cannot be after the To date.";
  return null;
}

export type SendRange = {
  from: string;
  to: string;
  setFrom: (v: string) => void;
  setTo: (v: string) => void;
  clear: () => void;
  today: string;
  /** The earliest day either end may be (SEND_LOG_YEARS_BACK years ago). */
  earliest: string;
  error: string | null;
  /** Either end picked (and valid): the log shows those days only. */
  active: boolean;
  /** What the log is asked for, or null for every send. */
  query: { from?: string; to?: string } | null;
};

/** The date filter on a send screen's Recent sends. */
export function useSendRange(): SendRange {
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const today = localToday();
  const error = sendRangeError(from, to, today);
  const active = !error && !!(from || to);
  return {
    from, to, setFrom, setTo, today, error, active,
    earliest: sendLogEarliest(today),
    clear: () => { setFrom(""); setTo(""); },
    query: active ? { ...(from ? { from } : {}), ...(to ? { to } : {}) } : null,
  };
}

/** A send to employees (the Employee Communication screen's audiences). */
export function isStaffSend(m: Pick<OutboundMessage, "audience_type" | "audience_value">): boolean {
  return m.audience_type === "staff" || (m.audience_type === "role" && m.audience_value === "staff");
}

/** The send endpoint plus this channel's log, which is the proof it happened.
 *  ``who`` keeps each screen's log to its own sends: Employee Communication
 *  listed the e-mails sent to a class, which read as the employee send having
 *  gone to the wrong people (sheet round 9, BUG-51). */
export function useOutbound(channel: "sms" | "email" | "app" | "whatsapp" | "diary", range?: SendRange, who?: "students" | "staff") {
  const qc = useQueryClient();
  const log = useQuery({
    queryKey: ["outbound", channel, range?.query ?? null],
    queryFn: () => api.outboundMessages(channel, range?.query ?? undefined),
    // A range that cannot be meant is not asked for: the filter says why.
    enabled: !range?.error,
  });
  const send = useMutation({
    mutationFn: (body: Parameters<typeof api.sendOutbound>[0]) => api.sendOutbound(body),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["outbound"] }),
  });
  const rows = useMemo(() => {
    const all = (log.data?.items ?? []) as OutboundMessage[];
    return who ? all.filter((m) => isStaffSend(m) === (who === "staff")) : all;
  }, [log.data, who]);
  return { rows, isLoading: log.isLoading, send };
}

/** Whether this server has a provider for a channel. Said before a send, so a
 *  school does not learn it from a toast after (sheet round 9, BUG-42/50). */
export function useChannelReady(channel: "sms" | "email" | "whatsapp") {
  const q = useQuery({ queryKey: ["channel-usage", channel], queryFn: () => api.channelUsage(channel) });
  return { loading: q.isLoading, configured: q.data?.configured ?? false };
}

/** The template variables still in a message: `{student_name}` as the SMS
 *  Template's variable picker writes them, and DLT's own `{#var#}`. A send to
 *  many people goes out exactly as written, so a variable left in it reached
 *  every parent as "{student_name}" (sheet round 11, BUG-156). */
export function unfilledVariables(body: string): string[] {
  return Array.from(new Set(body.match(/\{#var#\}|\{[a-z][a-z0-9_]*\}/gi) ?? []));
}

/** What a send did, for the toast and the box under Send: the provider's own
 *  words for e-mail / SMS. "Sent to 0 of 0 recipients" was all the screen said
 *  while no e-mail had gone anywhere (sheet round 9, BUG-42). */
export function sendResultText(m: OutboundMessage): string {
  const inApp = `${m.delivered_count} of ${m.recipient_count} ${m.recipient_count === 1 ? "person" : "people"} who can sign in`;
  if (m.channel === "app" || m.channel === "diary") return `Delivered in the app to ${inApp}.`;
  if (m.provider_status === "suppressed") return m.provider_detail ?? "Switched off in Notification Configuration.";
  return `${m.provider_detail ?? ""} Bell and app: ${inApp}.`.trim();
}

/** What a principal needs to read off a send: reached, and what the gateway did. */
export function sendSummary(m: OutboundMessage): string {
  const reached = `${m.delivered_count} of ${m.recipient_count} recipient${m.recipient_count === 1 ? "" : "s"}`;
  if (m.provider_status === "not_configured") return `Delivered in-app to ${reached}. ${m.provider_detail ?? ""}`.trim();
  return `Delivered to ${reached}. ${m.provider_detail ?? ""}`.trim();
}

export function fmtSentAt(iso: string): string {
  try {
    return new Date(iso).toLocaleString("en-GB", {
      day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false,
    });
  } catch {
    return iso;
  }
}
