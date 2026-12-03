"use client";

import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Pencil, Plus, X, Send, Search, Eye, MoreVertical, RotateCcw } from "lucide-react";
import { Card, PageHeader, StatCard, StatsBar } from "@principal/components/ui";
import { api } from "@skolar/api";
import { useSchools } from "@principal/lib/schools";
import { useSetupSetting } from "@principal/lib/setup-settings";
import { ConfirmModal } from "@principal/components/actions";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

// The settings key the backend reads (skolar_common/notification_templates.py).
const SETTINGS_KEY = "notification_templates";

type Status = "Active" | "Archived";

// `name` is what the stored template holds, "{student_name}"; `label` is what the
// principal reads and writes, "[Student name]" (Principal BUG-040).
type Variable = { name: string; label: string; hint: string };

type EventDef = {
  key: string;
  // Must equal the backend Event label: a stored row is matched to its sender by
  // this name (compared without case or spacing).
  name: string;
  audience: string;
  category: string;
  sender: string;
  // Only the placeholders the sender really fills with a value. A placeholder the
  // sender does not pass goes out literally, e.g. "{class}".
  variables: Variable[];
  suggestedSubject: string;
  suggestedBody: string;
};

// Exactly the events a backend sender renders through render_event(), with the
// values each call site passes. Events the backend lists but nothing sends (new
// admission, absent alert, exam result, birthday) are not offered: wording saved
// for them would never reach anybody.
const EVENTS: EventDef[] = [
  {
    key: "fee_due_reminder", name: "Fee Due Reminder", audience: "Students & Parents", category: "Finance",
    sender: "Sent when the school sends a fee reminder for an unpaid invoice.",
    variables: [
      { name: "student_name", label: "Student name", hint: "Student's full name" },
      { name: "amount_due", label: "Amount due", hint: "Outstanding amount, with the ₹ sign" },
      { name: "due_date", label: "Due date", hint: "Invoice due date (YYYY-MM-DD), blank if none" },
      { name: "invoice_title", label: "Invoice title", hint: "The invoice's title" },
      { name: "invoice_no", label: "Invoice number", hint: "Invoice number, blank if none" },
      { name: "school_name", label: "School name", hint: "Your school's name" },
    ],
    suggestedSubject: "Fee reminder – {school_name}",
    suggestedBody: "{amount_due} is outstanding for {student_name} on '{invoice_title}'. Please pay at your earliest convenience.\n– {school_name}",
  },
  {
    key: "fee_received", name: "Fee Received", audience: "Students & Parents", category: "Finance",
    sender: "Sent when a fee payment is recorded against an invoice.",
    variables: [
      { name: "student_name", label: "Student name", hint: "Student's full name" },
      { name: "amount_paid", label: "Amount paid", hint: "Amount received, with the ₹ sign" },
      { name: "receipt_no", label: "Receipt number", hint: "Receipt number" },
      { name: "balance", label: "Balance", hint: "Amount still outstanding, with the ₹ sign" },
      { name: "invoice_title", label: "Invoice title", hint: "The invoice's title" },
    ],
    suggestedSubject: "Payment received: {amount_paid}",
    suggestedBody: "We have received {amount_paid} towards {student_name}'s fees for '{invoice_title}'. Receipt {receipt_no}. Balance outstanding: {balance}.",
  },
  {
    key: "ptm_reminder", name: "PTM Reminder", audience: "Students & Parents", category: "Events",
    sender: "Sent when a parent-teacher meeting is scheduled. A moved or cancelled meeting keeps its own wording.",
    variables: [
      { name: "date", label: "Meeting date", hint: "Meeting date and time, e.g. Wed 02 Sep, 4:30 PM" },
    ],
    suggestedSubject: "Parent-teacher meeting scheduled",
    suggestedBody: "A parent-teacher meeting has been scheduled for {date}. We look forward to seeing you.",
  },
  {
    key: "holiday_notice", name: "Holiday Notice", audience: "Everyone", category: "Events",
    sender: "Sent to the whole school when a holiday is added.",
    variables: [
      { name: "holiday_name", label: "Holiday name", hint: "The holiday's name" },
      { name: "date", label: "Holiday date", hint: "Holiday date, or its range for a multi-day holiday" },
    ],
    suggestedSubject: "Holiday: {holiday_name}",
    suggestedBody: "The school will remain closed for {holiday_name} on {date}.",
  },
  {
    key: "homework_assigned", name: "Homework Assigned", audience: "Students & Parents", category: "Academics",
    sender: "Sent to a section's students and parents when homework is published.",
    variables: [
      { name: "task_title", label: "Homework title", hint: "The homework's title" },
      { name: "due_date", label: "Due date", hint: "Due date (YYYY-MM-DD), blank if none" },
    ],
    suggestedSubject: "New homework: {task_title}",
    suggestedBody: "New homework has been assigned: {task_title}. Please check the portal for details.",
  },
];

// One row of the stored document. The backend reads `name`, `status`, `subject`
// and `emailBody` (falling back to `smsBody`, then `pushBody`); the same message
// goes out on every channel, so it is written to both body fields.
type StoredRow = {
  key: string;
  name: string;
  status: Status;
  subject: string;
  emailBody: string;
  smsBody: string;
  updatedAt?: string;
};

type Doc = { events?: Record<string, unknown>[] };

// Same comparison the backend uses to match a stored row to an event.
const normalise = (s: string) => (s || "").toLowerCase().replace(/[^a-z0-9]+/g, "");

function fromDocument(doc: Doc): Record<string, StoredRow> {
  const out: Record<string, StoredRow> = {};
  for (const raw of doc.events ?? []) {
    if (!raw || typeof raw !== "object") continue;
    const n = normalise(String(raw.name ?? ""));
    const ev = EVENTS.find((e) => n === normalise(e.name) || n === normalise(e.key));
    if (!ev || out[ev.key]) continue; // the backend uses the first matching row
    const body = String(raw.emailBody ?? "").trim() || String(raw.smsBody ?? "").trim() || String(raw.pushBody ?? "").trim();
    out[ev.key] = {
      key: ev.key,
      name: ev.name,
      // Only "archived" is skipped by the backend; anything else (including an
      // old "Draft") is sent, so it is shown as what it is.
      status: String(raw.status ?? "Active").trim().toLowerCase() === "archived" ? "Archived" : "Active",
      subject: String(raw.subject ?? "").trim(),
      emailBody: body,
      smsBody: body,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : undefined,
    };
  }
  return out;
}

/** Sample values the preview fills in, so it reads like the message parents get (BUG-325). */
const SAMPLE: Record<string, string> = {
  student_name: "Rahul Sharma", amount_due: "₹5,000", due_date: "2026-12-10", invoice_title: "Term 2 Tuition",
  invoice_no: "INV-2026-0042", amount_paid: "₹2,500", receipt_no: "RCPT-0187", balance: "₹2,500",
  date: "Wed 02 Sep, 4:30 PM", holiday_name: "Diwali", task_title: "Fractions worksheet",
};
function fillSample(text: string, schoolName: string): string {
  return text.replace(/\{([a-z_]+)\}/g, (m, k: string) => (k === "school_name" ? schoolName : SAMPLE[k] ?? m));
}

/** What is wrong with the placeholders in a text, or null (BUG-324, BUG-326):
 *  one this event does not fill, a brace left open, or one set inside a word
 *  ("Ple{school_name}ase"). */
function placeholderProblem(text: string, allowed: string[]): string | null {
  const bad = unknownPlaceholders(text, allowed);
  if (bad.length) return `${bad.join(", ")} ${bad.length === 1 ? "is" : "are"} not filled in for this event and would be sent as written. Use only: ${allowed.map((a) => `{${a}}`).join(", ")}.`;
  const opens = (text.match(/\{/g) ?? []).length, closes = (text.match(/\}/g) ?? []).length;
  if (opens !== closes || /\{[^}]*\{/.test(text) || /\}[^{]*\}/.test(text.replace(/\{[^{}]*\}/g, "")))
    return "A { or } is left unpaired. Add details with the buttons below instead of typing braces.";
  const glued = GLUED.exec(text);
  if (glued) return `${glued[0]}: a variable sits inside a word. Put a space around it, or use Fix spacing.`;
  return null;
}

/** A letter, digit or vowel sign (so a Hindi word counts as a word too). */
const WORD_CHAR = /[\p{L}\p{N}\p{M}]/u;
/** A variable with a word character straight before or after it: "Ple{school_name}ase". */
const GLUED = /[\p{L}\p{N}\p{M}]\{[a-z_]+\}|\{[a-z_]+\}[\p{L}\p{N}\p{M}]/u;
const isWord = (c: string | undefined) => !!c && WORD_CHAR.test(c);

/**
 * Whether a saved title or message would reach parents broken, a variable inside
 * a word or a brace left open: the senders then send the built-in wording for it
 * instead (skolar_common.notification_templates.broken, BUG-324). A variable this
 * event does not fill is still sent as written, so the school sees its typo.
 */
function arrivesBroken(text: string): boolean {
  const rest = text.replace(/\{[a-z_][a-z0-9_]*\}/g, "");
  return rest.includes("{") || rest.includes("}") || GLUED.test(text);
}

/**
 * Takes each variable out of the word it was dropped into and puts it after
 * that word, spaced off: "Ple{school_name}ase pay" becomes "Please
 * {school_name} pay", "Dear{student_name}" becomes "Dear {student_name}"
 * (BUG-324). It only changes the text in the editor; nothing is saved until
 * Save Template, so a saved template that is already broken is mended by the
 * school, not rewritten behind its back.
 */
function unglueVariables(text: string): string {
  return text.replace(/([\p{L}\p{N}\p{M}]*)\{([a-z_]+)\}([\p{L}\p{N}\p{M}]*)/gu, (m, l: string, v: string, r: string) => {
    if (!l && !r) return m;
    if (l && r) return `${l}${r} {${v}}`;
    return l ? `${l} {${v}}` : `{${v}} ${r}`;
  });
}

/**
 * Where an inserted variable goes and what spaces it needs (BUG-324): at the
 * caret, or the end of the text when there is no caret; a caret inside a word
 * moves to the end of that word, and a selection that cuts into a word is not
 * replaced but treated the same way, so the variable never splits a word.
 */
function placeVariable(value: string, token: string, caret: { start: number; end: number } | null): { text: string; at: number } {
  let start = caret ? Math.max(0, Math.min(caret.start, value.length)) : value.length;
  let end = caret ? Math.max(start, Math.min(caret.end, value.length)) : value.length;
  const cutsWord = (i: number) => isWord(value[i - 1]) && isWord(value[i]);
  if (start !== end && (cutsWord(start) || cutsWord(end))) start = end;
  if (start === end) {
    while (end < value.length && cutsWord(end)) end++;
    start = end;
  }
  const before = value.slice(0, start), after = value.slice(end);
  const pre = before && !/\s$/.test(before) ? " " : "";
  const post = after && !/^[\s.,!?;:)'"’-]/.test(after) ? " " : "";
  return { text: before + pre + token + post + after, at: start + pre.length + token.length };
}

function unknownPlaceholders(text: string, allowed: string[]): string[] {
  const bad = new Set<string>();
  for (const m of text.matchAll(/\{([^{}]*)\}/g)) {
    if (!allowed.includes(m[1] ?? "")) bad.add(m[0]);
  }
  return Array.from(bad);
}

/* ---- Readable variables (Principal BUG-040) ----
   The stored template keeps "{student_name}", which erp-service fills in; the
   principal reads and writes "[Student name]". */
const labelKey = (s: string) => s.toLowerCase().replace(/[\s_]+/g, " ").trim();
/** "{student_name}" as the principal reads it, "[Student name]"; one this event does not fill stays as written. */
function toReadable(text: string, vars: Variable[]): string {
  return text.replace(/\{([a-z_]+)\}/g, (m, k: string) => {
    const v = vars.find((x) => x.name === k);
    return v ? `[${v.label}]` : m;
  });
}
/** Back to the stored form: "[Student name]" (any case, or "[student_name]") becomes "{student_name}". */
function toStored(text: string, vars: Variable[]): string {
  return text.replace(/\[([^[\]\n]{1,60})\]/g, (m, inner: string) => {
    const k = labelKey(inner);
    const v = vars.find((x) => labelKey(x.label) === k || labelKey(x.name) === k);
    return v ? `{${v.name}}` : m;
  });
}
/** What is wrong with a template as the principal wrote it, said in the same words, or null. */
function readableProblem(text: string, vars: Variable[]): string | null {
  const stored = toStored(text, vars);
  const odd = [...new Set(stored.match(/\[[^[\]\n]*\]/g) ?? [])];
  if (odd.length) return `${odd.join(", ")} ${odd.length === 1 ? "is" : "are"} not a detail this message fills in and would be sent as written. Use only: ${vars.map((v) => `[${v.label}]`).join(", ")}.`;
  if ((stored.match(/\[/g) ?? []).length !== (stored.match(/\]/g) ?? []).length) return "A [ or ] is left unpaired. Add details with the buttons below.";
  const why = placeholderProblem(stored, vars.map((v) => v.name));
  return why ? toReadable(why, vars) : null;
}

function formatWhen(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, { day: "2-digit", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
}

const statusPill: Record<"Custom" | "Paused" | "Built-in", string> = {
  Custom: "bg-emerald-100 text-emerald-700",
  Paused: "bg-amber-100 text-amber-700",
  "Built-in": "bg-slate-100 text-slate-500",
};

function wordingState(row: StoredRow | undefined): "Custom" | "Paused" | "Built-in" {
  if (!row) return "Built-in";
  return row.status === "Archived" ? "Paused" : "Custom";
}

export default function NotificationTemplatesPage() {
  const { active } = useSchools();
  const [rows, setRows] = useState<Record<string, StoredRow>>({});
  const [editing, setEditing] = useState<EventDef | null>(null);
  const [selectedKey, setSelectedKey] = useState(EVENTS[0]!.key);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"All" | "Custom" | "Built-in">("All");
  const [toast, setToast] = useState("");
  const [menu, setMenu] = useState<{ key: string; x: number; y: number } | null>(null);
  const [pendingReset, setPendingReset] = useState<EventDef | null>(null);

  const cfg = useSetupSetting<Doc>(SETTINGS_KEY, (v) => setRows(fromDocument(v)));
  // Same query the hook runs (shared cache), read here for the document's real
  // last-saved time.
  const doc = useQuery({ queryKey: ["setting", SETTINGS_KEY], queryFn: () => api.getSetting<Doc>(SETTINGS_KEY) });
  const lastSaved = formatWhen(doc.data?.updated_at);

  function flash(m: string) { setToast(m); window.setTimeout(() => setToast(""), 1800); }

  /** Resolves to the API's refusal, or null once saved. */
  async function persist(next: Record<string, StoredRow>, done: string): Promise<string | null> {
    if (!cfg.loaded) { flash("Still loading your templates"); return "Still loading your templates"; }
    const prev = rows;
    setRows(next);
    try {
      await cfg.save({ events: EVENTS.map((e) => next[e.key]).filter((r): r is StoredRow => !!r) });
      flash(done);
      return null;
    } catch (e) {
      setRows(prev);
      const why = e instanceof Error && e.message ? e.message : "Could not save the template";
      flash(why);
      return why;
    }
  }

  // The editor closes only once the save has gone through; a refusal is said
  // inside it, with the wording kept, so mending an old broken template (BUG-324)
  // is never lost to a toast.
  async function saveTemplate(ev: EventDef, subject: string, message: string): Promise<string | null> {
    const prior = rows[ev.key];
    const why = await persist(
      { ...rows, [ev.key]: { key: ev.key, name: ev.name, status: prior?.status ?? "Active", subject, emailBody: message, smsBody: message, updatedAt: new Date().toISOString() } },
      "Template saved",
    );
    if (!why) setEditing(null);
    return why ? toReadable(why, ev.variables) : null;
  }

  function setPaused(key: string, paused: boolean) {
    const row = rows[key];
    if (!row) return;
    void persist({ ...rows, [key]: { ...row, status: paused ? "Archived" : "Active", updatedAt: new Date().toISOString() } }, paused ? "Built-in wording will be used" : "Your wording will be used");
  }

  function resetToBuiltIn(key: string) {
    const next = { ...rows };
    delete next[key];
    void persist(next, "Reset to built-in wording");
  }

  const selected = EVENTS.find((e) => e.key === selectedKey) ?? EVENTS[0]!;
  const selectedRow = rows[selected.key];

  // Send the selected template to yourself only, into your own bell, filled in
  // with the preview's sample values: it went out with "{school_name}" left in.
  // A title or message that arrives broken is not what parents get (the built-in
  // wording goes instead, BUG-324), so it is not sent as a test either.
  async function sendTest() {
    if (!selectedRow) return flash(`“${selected.name}” uses the built-in wording. Edit it to test your own.`);
    if (selectedBroken.subject || selectedBroken.body) return flash(`Fix “${selected.name}” first: until it is fixed, parents get the built-in wording.`);
    try {
      await api.sendTestNotification(fillSample(selectedRow.subject, active.name) || selected.name, fillSample(selectedRow.emailBody, active.name));
      flash(`Test of “${selected.name}” sent to your notifications`);
    } catch (e) {
      flash(e instanceof Error ? e.message : "Couldn't send the test");
    }
  }

  const customCount = EVENTS.filter((e) => wordingState(rows[e.key]) === "Custom").length;
  const stats = [
    { label: "Notified Events", value: EVENTS.length },
    { label: "Using Your Wording", value: customCount },
    { label: "Using Built-in Wording", value: EVENTS.length - customCount },
  ];

  const filtered = EVENTS.filter((e) => {
    const s = wordingState(rows[e.key]);
    if (tab === "Custom" && s !== "Custom") return false;
    if (tab === "Built-in" && s === "Custom") return false;
    if (query && !e.name.toLowerCase().includes(query.toLowerCase())) return false;
    return true;
  });

  const previewSubject = fillSample(selectedRow ? selectedRow.subject : selected.suggestedSubject, active.name);
  const previewBody = fillSample(selectedRow ? selectedRow.emailBody : selected.suggestedBody, active.name);
  // A template saved before these checks may already be broken; say so where it shows.
  const rawProblem = selectedRow ? placeholderProblem(`${selectedRow.subject}\n${selectedRow.emailBody}`, selected.variables.map((v) => v.name)) : null;
  const selectedProblem = rawProblem && toReadable(rawProblem, selected.variables);
  // What the senders will not send as saved (BUG-324): the built-in wording goes instead.
  const selectedBroken = { subject: !!selectedRow && arrivesBroken(selectedRow.subject), body: !!selectedRow && arrivesBroken(selectedRow.emailBody) };

  return (
    <>
      <PageHeader title="Notification Templates" />

      {/* KPIs, with the page's actions beside them */}
      <StatsBar
        actions={
          <div className="flex items-center gap-2">
            <button data-feedback="off" onClick={sendTest} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Send className="h-4 w-4" /> Test Notification</button>
          </div>
        }
      >
        {stats.map((s) => <StatCard key={s.label} label={s.label} value={cfg.loaded ? s.value : "–"} />)}
      </StatsBar>

      <div className="mt-6 grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        {/* Main */}
        <Card>
          {/* Filters */}
          <div className="mb-5 flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search event" className="w-full rounded-xl border border-slate-200 py-2.5 pl-9 pr-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
            </div>
            <div className="flex rounded-xl border border-slate-200 p-0.5">
              {(["All", "Custom", "Built-in"] as const).map((s) => (
                <button key={s} data-feedback="off" onClick={() => setTab(s)} className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${tab === s ? "bg-brand-50 text-brand-700" : "text-slate-500 hover:text-slate-700"}`}>{s}</button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="py-3 pr-3">Event</th><th className="py-3 pr-3">Audience</th><th className="py-3 pr-3">Category</th>
                  <th className="py-3 pr-3">Wording</th><th className="py-3 pr-3">Last Updated</th><th className="py-3 pr-1 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {!cfg.loaded && <tr><td colSpan={6} className="py-8 text-center text-sm text-slate-400">Loading templates…</td></tr>}
                {cfg.loaded && filtered.map((e) => {
                  const row = rows[e.key];
                  const state = wordingState(row);
                  const broken = !!row && !!placeholderProblem(`${row.subject}\n${row.emailBody}`, e.variables.map((v) => v.name));
                  return (
                    <tr key={e.key} className={`transition ${e.key === selectedKey ? "bg-brand-50/50" : "hover:bg-slate-50/60"}`}>
                      <td className="py-3.5 pr-3"><p className="font-semibold text-ink-800">{e.name}</p><p className="mt-0.5 text-xs text-slate-400">{e.sender}</p></td>
                      <td className="py-3.5 pr-3 text-ink-700">{e.audience}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{e.category}</td>
                      <td className="py-3.5 pr-3">
                        <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ${statusPill[state]}`}>{state === "Custom" ? "Your wording" : state === "Paused" ? "Paused" : "Built-in"}</span>
                        {/* A saved wording that would reach parents broken (BUG-324). */}
                        {broken && <button type="button" data-feedback="off" onClick={() => { setSelectedKey(e.key); setEditing(e); }} className="mt-1 flex items-center gap-1 whitespace-nowrap rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100"><Pencil className="h-3 w-3" /> Needs fixing</button>}
                      </td>
                      <td className="py-3.5 pr-3 text-slate-500">{formatWhen(row?.updatedAt)}</td>
                      <td className="py-3.5 pr-1">
                        <div className="flex items-center justify-end gap-1">
                          <button data-feedback="off" onClick={() => { setSelectedKey(e.key); setEditing(e); }} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"><Pencil className="h-3.5 w-3.5" /> Edit</button>
                          <button data-feedback="off" onClick={() => setSelectedKey(e.key)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50"><Eye className="h-3.5 w-3.5" /> Preview</button>
                          {row && (
                            <button data-feedback="off" onClick={(ev) => { const b = ev.currentTarget.getBoundingClientRect(); setMenu(menu?.key === e.key ? null : { key: e.key, x: b.right, y: b.bottom }); }} className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100"><MoreVertical className="h-4 w-4" /></button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {cfg.loaded && filtered.length === 0 && <tr><td colSpan={6} className="py-8 text-center text-sm text-slate-400">No events match.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex items-start gap-2.5 text-xs text-slate-400">
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-400 text-[11px] font-bold">i</span>
            <p>Each event lands on the app notification bell, and goes out by push, e-mail and SMS where those are set up for this installation. The same title and message are used on every channel. An event you have not reworded, or whose wording is paused, uses Skolar&apos;s built-in wording.</p>
          </div>
        </Card>

        {/* Preview rail */}
        <Card className="self-start">
          <h3 className="mb-4 text-base font-bold text-ink-900">Template Preview</h3>
          <div className="space-y-4">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Selected Event</label>
              <select value={selectedKey} onChange={(e) => setSelectedKey(e.target.value)} className={inp}>
                {EVENTS.map((e) => <option key={e.key} value={e.key}>{e.name}</option>)}
              </select>
            </div>
            {cfg.loaded && !selectedRow && (
              <p className="rounded-xl bg-slate-50 px-3.5 py-2.5 text-xs text-slate-500">Not reworded yet, so Skolar&apos;s built-in wording is sent. Below is a suggested starting point; it is used only once you save it with Edit.</p>
            )}
            {selectedProblem && (
              <div className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
                <p>This saved wording has a problem: {selectedProblem}</p>
                {(selectedBroken.subject || selectedBroken.body) && (
                  <p className="mt-1">Until it is fixed, parents get Skolar&apos;s built-in wording for {selectedBroken.subject && selectedBroken.body ? "the title and the message" : selectedBroken.subject ? "the title" : "the message"} instead of this.</p>
                )}
                <button type="button" data-feedback="off" onClick={() => setEditing(selected)} className="mt-2 inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100"><Pencil className="h-3 w-3" /> Fix this template</button>
              </div>
            )}
            <p className="text-[11px] text-slate-400">Shown with sample values; each message carries the real ones.</p>
            {selectedRow?.status === "Archived" && (
              <p className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-xs text-amber-700">Paused: the built-in wording is sent instead of this until you resume it.</p>
            )}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Title</label>
              <div className="rounded-xl border border-slate-200 bg-slate-50/60 px-3.5 py-2.5 text-sm text-slate-700">{previewSubject || <span className="text-slate-400">Built-in title</span>}</div>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Message</label>
              <div className="whitespace-pre-line rounded-xl border border-slate-200 px-3.5 py-3 text-sm leading-relaxed text-slate-700">{previewBody || <span className="text-slate-400">Built-in message</span>}</div>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Details filled in for each message</label>
              <ul className="space-y-1.5">
                {selected.variables.map((v) => (
                  <li key={v.name} className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 ring-1 ring-brand-100">{v.label}</span>
                    <span className="text-xs text-slate-500">{v.hint}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </Card>
      </div>

      {editing && <EditTemplateModal event={editing} row={rows[editing.key]} schoolName={active.name} onClose={() => setEditing(null)} onSave={saveTemplate} />}

      {menu && rows[menu.key] && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setMenu(null)} />
          <div className="fixed z-50 w-56 rounded-xl border border-slate-100 bg-white py-1 shadow-xl" style={{ top: menu.y + 4, left: Math.max(8, menu.x - 224) }}>
            {rows[menu.key]!.status === "Archived" ? (
              <button onClick={() => { const k = menu.key; setMenu(null); setPaused(k, false); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Resume my wording</button>
            ) : (
              <button onClick={() => { const k = menu.key; setMenu(null); setPaused(k, true); }} className="block w-full px-3.5 py-2 text-left text-sm text-slate-700 transition hover:bg-slate-50">Pause my wording</button>
            )}
            <button onClick={() => { const ev = EVENTS.find((x) => x.key === menu.key) ?? null; setMenu(null); setPendingReset(ev); }} className="flex w-full items-center gap-2 px-3.5 py-2 text-left text-sm font-medium text-red-600 transition hover:bg-red-50"><RotateCcw className="h-3.5 w-3.5" /> Reset to built-in</button>
          </div>
        </>
      )}

      {pendingReset && (
        <ConfirmModal
          title="Reset to built-in wording"
          message={<>Discard your wording for <span className="font-semibold text-ink-800">{pendingReset.name}</span>? Skolar&apos;s built-in wording will be sent instead.</>}
          confirmLabel="Reset"
          tone="danger"
          onClose={() => setPendingReset(null)}
          onConfirm={() => { resetToBuiltIn(pendingReset.key); setPendingReset(null); }}
        />
      )}

      {toast && <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-medium text-white shadow-lg">{toast}</div>}
    </>
  );
}

function EditTemplateModal({ event, row, schoolName, onClose, onSave }: { event: EventDef; row?: StoredRow; schoolName: string; onClose: () => void; onSave: (ev: EventDef, subject: string, message: string) => Promise<string | null> }) {
  const vars = event.variables;
  // Edited as the principal reads it, "[Student name]"; saved as "{student_name}" (BUG-040).
  const [subject, setSubject] = useState(() => toReadable(row ? row.subject : event.suggestedSubject, vars));
  const [message, setMessage] = useState(() => toReadable(row ? row.emailBody : event.suggestedBody, vars));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [target, setTarget] = useState<"subject" | "message">("message");
  const subjectRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  // The last caret seen in each field, kept as it moves (click, keys, typing).
  // A field that was never clicked into has none, and a variable goes at its
  // end: its selectionStart then reads 0, or wherever an earlier render left
  // it, which is how "{school_name}" landed three letters into "Please" (BUG-324).
  const caret = useRef<{ subject: { start: number; end: number } | null; message: { start: number; end: number } | null }>({ subject: null, message: null });
  const track = (field: "subject" | "message") => (e: React.SyntheticEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const el = e.currentTarget;
    caret.current[field] = { start: el.selectionStart ?? el.value.length, end: el.selectionEnd ?? el.value.length };
  };
  const live = readableProblem(`${subject}\n${message}`, vars);
  const glued = GLUED.test(toStored(subject, vars)) || GLUED.test(toStored(message, vars));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!subject.trim() && !message.trim()) return setError("Write a title or a message.");
    const why = readableProblem(`${subject.trim()}\n${message.trim()}`, vars);
    if (why) return setError(why);
    const s = toStored(subject.trim(), vars);
    const m = toStored(message.trim(), vars);
    setSaving(true);
    const refused = await onSave(event, s, m);
    setSaving(false);
    if (refused) setError(refused);
  }

  // Into whichever field was last focused, at its real caret (BUG-324).
  function insert(v: Variable) {
    const token = `[${v.label}]`;
    const el = target === "subject" ? subjectRef.current : messageRef.current;
    const value = target === "subject" ? subject : message;
    const set = target === "subject" ? setSubject : setMessage;
    const focused = !!el && typeof document !== "undefined" && document.activeElement === el;
    const at0 = focused && el ? { start: el.selectionStart ?? value.length, end: el.selectionEnd ?? value.length } : caret.current[target];
    const { text, at } = placeVariable(value, token, at0);
    set(text);
    caret.current[target] = { start: at, end: at };
    setError("");
    window.setTimeout(() => { el?.focus(); el?.setSelectionRange(at, at); }, 0);
  }

  /** Mends variables dropped inside words, in the editor only (BUG-324). */
  function fixSpacing() {
    setSubject((v) => toReadable(unglueVariables(toStored(v, vars)), vars));
    setMessage((v) => toReadable(unglueVariables(toStored(v, vars)), vars));
    caret.current = { subject: null, message: null };
    setError("");
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      {/* A click outside does not close it: what was written is not thrown away (BUG-327). */}
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" />
      <form onSubmit={submit} className="relative z-10 max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
          <div><h2 className="text-lg font-bold text-ink-900">Edit Template</h2><p className="mt-0.5 text-sm text-slate-500">{event.name} · {event.audience}</p></div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 px-6 py-5">
          <p className="text-xs text-slate-500">{event.sender}</p>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Title</label>
            <input ref={subjectRef} value={subject} onFocus={() => setTarget("subject")} onSelect={track("subject")} onKeyUp={track("subject")} onClick={track("subject")} onChange={(e) => { setSubject(e.target.value); track("subject")(e); setError(""); }} placeholder="Leave blank to keep the built-in title" className={inp} />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Message</label>
            <textarea ref={messageRef} value={message} onFocus={() => setTarget("message")} onSelect={track("message")} onKeyUp={track("message")} onClick={track("message")} onChange={(e) => { setMessage(e.target.value); track("message")(e); setError(""); }} rows={5} placeholder="Leave blank to keep the built-in message" className={`${inp} resize-none`} />
          </div>
          <div className="rounded-xl bg-slate-50 px-3.5 py-3">
            <p className="mb-1.5 text-xs font-medium text-slate-500">Add a detail, filled in for each message (into the {target === "subject" ? "Title" : "Message"}, at the cursor, or at the end if you have not clicked into it)</p>
            <div className="flex flex-wrap gap-1.5">
              {vars.map((v) => (
                <button key={v.name} type="button" data-feedback="off" title={v.hint} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(v)} className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-xs font-medium text-brand-700 shadow-sm ring-1 ring-slate-200 transition hover:bg-brand-50"><Plus className="h-3 w-3" /> {v.label}</button>
              ))}
            </div>
          </div>
          {/* How it reads, with sample values, as it is typed (BUG-040). */}
          {!live && (subject.trim() || message.trim()) && (
            <div className="rounded-xl border border-slate-200 px-3.5 py-3">
              <p className="mb-1 text-xs font-medium text-slate-500">How it reads (sample values)</p>
              {subject.trim() && <p className="text-sm font-semibold text-ink-800">{fillSample(toStored(subject.trim(), vars), schoolName)}</p>}
              {message.trim() && <p className="mt-0.5 whitespace-pre-line text-sm leading-relaxed text-slate-700">{fillSample(toStored(message.trim(), vars), schoolName)}</p>}
            </div>
          )}
          {/* Said as it is typed, not only on Save (BUG-326). */}
          {(error || live) && <p role="alert" className="text-sm font-medium text-red-600">{error || live}</p>}
          {glued && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700">
              <span>A detail sits inside a word. Fix spacing moves each one after its word, then check the wording and save.</span>
              <button type="button" data-feedback="off" onClick={fixSpacing} className="shrink-0 rounded-lg bg-white px-2.5 py-1 font-semibold text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100">Fix spacing</button>
            </div>
          )}
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-6 py-4">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="submit" disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">{saving ? "Saving\u2026" : "Save Template"}</button>
        </div>
      </form>
    </div>
  );
}
