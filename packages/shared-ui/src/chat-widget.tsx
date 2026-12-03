"use client";

import { useEffect, useRef, useState } from "react";
import { Bot, Loader2, Send, Sparkles, X } from "lucide-react";
import { cn } from "./lib/cn";
import { plainMath } from "./math-text";

type Msg = { role: "user" | "assistant"; content: string; at: string };

/** HH:MM, the same stamp the app puts under each bubble. */
const now = () => {
  const d = new Date();
  return `${`${d.getHours()}`.padStart(2, "0")}:${`${d.getMinutes()}`.padStart(2, "0")}`;
};

/**
 * The app's bubble treatment, ported exactly.
 *
 * These are the Flutter values (lib/core/theme.dart, Sk.cardBox / heroGradient)
 * written as CSS, not an approximation of them — the point is that an answer
 * looks the SAME on a phone and in a browser, and "close enough" in two places
 * drifts into two designs. Inline styles rather than Tailwind because a
 * four-layer shadow and a two-stop face are not utilities.
 *
 * The assistant's card is lit from above (white at the top edge falling to
 * #EFF4FD at the foot) and carries the app's chip-scale shadow stack plus the
 * zero-blur "lip" that is the card's own thickness. Yours is the hero gradient.
 */
const ASSISTANT_BUBBLE: React.CSSProperties = {
  background: "linear-gradient(to bottom, #FFFFFF, #EFF4FD)",
  border: "1px solid #FFFFFF",
  boxShadow: [
    "0 1px 3px rgba(0,6,43,0.13)",
    "0 5px 12px -2px rgba(0,6,43,0.21)",
    "0 12px 28px -6px rgba(0,6,43,0.20)",
    "0 3px 0 -1px #CFDFF6",
  ].join(", "),
};

const USER_BUBBLE: React.CSSProperties = {
  background: "linear-gradient(135deg, #1A6CF8, #0036AA)",
  boxShadow: "0 5px 12px -3px rgba(0,84,248,0.26)",
};

/**
 * Floating AI assistant widget, shared across every portal.
 *
 * Presentational + API-agnostic: the host passes `ask(question, conversationId)`
 * which calls the backend (`/api/ai/assistant/ask`) with the portal's persona.
 * The widget owns the open/closed state, message list, and conversation id.
 */
/** The assistant answers in Markdown; this renders the part of it a chat bubble
 *  actually needs.
 *
 *  It was printed raw, so a reply came out littered with `**`, `-` and `###`
 *  instead of headings and bullets — correct information that read as broken.
 *  Deliberately a small hand-rolled subset rather than a Markdown dependency:
 *  the bubble only ever needs headings, bold, lists and code, and building React
 *  nodes (never dangerouslySetInnerHTML) keeps model output unable to inject
 *  markup.
 */
/**
 * The colour a bolded figure should be, read off its own words.
 *
 * The assistant bolds the label WITH the number — "**\u20b93,983,520
 * collected**", "**12 absent**" — so the meaning is inside the run and does
 * not have to be guessed from the sentence around it. A run that says nothing
 * about good or bad ("**391 students**") stays brand blue, which is the honest
 * answer: it is a figure, not a verdict. So does a run carrying two verdicts
 * at once.
 *
 * Not a sentiment model — a fixed lexicon of the words this ERP's own tools
 * return, matched whole-word. Without the word boundary "up" matched inside
 * "unpaid" and a debt turned green.
 *
 * Plain red / green / orange rather than the emerald, amber and rose the
 * status chips use: those lean teal, brown and pink, and inside a sentence
 * they read as "some status" long before they read as good or bad. Each is the
 * darkest step of its hue that still looks like the hue, and all three clear
 * 4.5:1 on the white bubble. Kept identical to the Flutter app's tones, so an
 * answer looks the same on a phone and in a browser.
 */
const GOOD = new Set(["collected", "paid", "present", "cleared", "completed", "submitted", "approved", "passed", "on-time", "available", "active", "up"]);
const WATCH = new Set(["pending", "awaiting", "partial", "upcoming", "due", "unmarked", "draft", "scheduled", "requested"]);
const BAD = new Set(["outstanding", "overdue", "unpaid", "absent", "defaulters", "defaulter", "missing", "failed", "rejected", "late", "cancelled", "down", "suspended"]);

function verdict(text: string) {
  const words = new Set(text.toLowerCase().split(/[^a-z-]+/).filter(Boolean));
  const hits = [
    [...GOOD].some((w) => words.has(w)),
    [...WATCH].some((w) => words.has(w)),
    [...BAD].some((w) => words.has(w)),
  ];
  // More than one verdict in one stretch of text is not a verdict.
  if (hits.filter(Boolean).length !== 1) return null;
  if (hits[0]) return "text-[#15803D]";   // green-700
  if (hits[1]) return "text-[#C2410C]";   // orange-700
  return "text-[#D41F1F]";
}

/**
 * The tone for a bold run, from the run itself or from the label in front of it.
 *
 * The run's own words win. But the model does not always put the label inside
 * the bold — it writes "Collected: **\u20b93,983,520**" as readily as
 * "**\u20b93,983,520 collected**" — and in the first form the run is a bare
 * number, so reading only the run left a fees answer entirely blue with the
 * meaning sitting one word to its left, unstyled. `before` is the text
 * preceding the run ON THE SAME LINE, which is where a label lives; it must not
 * cross a line, or one bullet inherits the verdict of the bullet above it.
 */
function toneOf(text: string, before = "") {
  return verdict(text) ?? verdict(before.slice(-60)) ?? "text-brand-600";
}

function inline(text: string, keyBase: string) {
  // **bold**, *italic* and `code`, in one pass so nesting cannot mis-pair.
  const parts: React.ReactNode[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyBase}-i${n++}`;
    if (tok.startsWith("**")) {
      const inner = tok.slice(2, -2);
      // tabular-nums so figures stacked across wrapped lines line up on the
      // digit rather than drifting with the glyph widths.
      parts.push(<strong key={key} className={cn("font-bold tabular-nums", toneOf(inner, text.slice(0, m.index)))}>{inner}</strong>);
    }
    else if (tok.startsWith("`")) parts.push(<code key={key} className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.8em] text-ink-800">{tok.slice(1, -1)}</code>);
    else parts.push(<em key={key}>{tok.slice(1, -1)}</em>);
    last = m.index + tok.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts.length ? parts : text;
}

export function Markdown({ text }: { text: string }) {
  // The model's LaTeX as plain fractions and signs, before any Markdown is read.
  const lines = plainMath(text).split("\n");
  const out: React.ReactNode[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;

  const flush = () => {
    if (!list) return;
    const items = list.items.map((it, i) => <li key={i} className="leading-[1.42]">{inline(it, `li${out.length}-${i}`)}</li>);
    out.push(list.ordered
      ? <ol key={`l${out.length}`} className="my-1 list-decimal space-y-0.5 pl-5 marker:font-bold marker:text-brand-600">{items}</ol>
      : <ul key={`l${out.length}`} className="my-1 list-disc space-y-0.5 pl-5 marker:text-brand-600">{items}</ul>);
    list = null;
  };

  // A Markdown table, rendered as a real table.
  //
  // Figures compared across classes or routes are a grid, and prose flattens a
  // grid: "Class 3 A has 60.9% with 3 failing, Class 10 B has 61.2% with 0…"
  // buries the comparison the principal opened the chat to make. The bubble is
  // narrow, so it scrolls sideways rather than wrapping cells into mush.
  const readTable = (start: number): { node: React.ReactNode; next: number } | null => {
    const head = lines[start] ?? "";
    const rule = lines[start + 1] ?? "";
    if (!head.includes("|") || !/^\s*\|?[\s:|-]+\|[\s:|-]*$/.test(rule)) return null;
    const cells = (r: string) => r.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
    const header = cells(head);
    const body: string[][] = [];
    let i = start + 2;
    while (i < lines.length && (lines[i] ?? "").includes("|")) { body.push(cells(lines[i]!)); i++; }
    if (!body.length) return null;
    return {
      next: i,
      node: (
        <div key={`t${start}`} className="-mx-1 my-1 overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              {/* A tinted head band, so the table reads as a table before a
                  word of it is read — the same treatment the app's tables
                  carry, so an answer looks the same in both places. */}
              <tr className="border-b border-brand-100 bg-brand-50">
                {header.map((h, j) => (
                  <th key={j} className="whitespace-nowrap px-2 py-1 font-bold text-brand-700">{inline(h, `th${start}-${j}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {body.map((row, r) => (
                <tr key={r} className="border-b border-slate-100 last:border-0">
                  {row.map((c, j) => (
                    // Numbers right-aligned and tabular so columns of figures line up.
                    <td key={j} className={cn("whitespace-nowrap px-2 py-1 text-slate-700",
                      /^[₹$]?[\d.,]+%?$/.test(c) && "text-right tabular-nums")}>
                      {inline(c, `td${start}-${r}-${j}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ),
    };
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const table = readTable(idx);
    if (table) { flush(); out.push(table.node); idx = table.next - 1; continue; }
    const raw = lines[idx]!;
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    // "1. - Simplify…": the model sometimes doubles the markers, and the dash
    // was printed after the number (TAI-027).
    const numbered = line.match(/^\s*\d+[.)]\s+(?:[-*•]\s+)?(.*)$/);
    const heading = line.match(/^(#{1,3})\s+(.*)$/);

    if (bullet) {
      if (!list || list.ordered) { flush(); list = { ordered: false, items: [] }; }
      list.items.push(bullet[1]!);
      continue;
    }
    if (numbered) {
      if (!list || !list.ordered) { flush(); list = { ordered: true, items: [] }; }
      list.items.push(numbered[1]!);
      continue;
    }
    flush();
    if (!line.trim()) continue;                       // blank lines are spacing, not <p>
    if (heading) {
      out.push(<p key={`h${out.length}`} className="mt-2 font-bold text-brand-700 first:mt-0">{inline(heading[2]!, `h${out.length}`)}</p>);
      continue;
    }
    out.push(<p key={`p${out.length}`} className="leading-[1.42]">{inline(line, `p${out.length}`)}</p>);
  }
  flush();
  return <div className="space-y-1.5">{out}</div>;
}

/**
 * The caller's credit standing in this portal, as the backend reports it.
 *
 * One credit is one question. What a question costs US varies by roughly 2.5x
 * depending on how much data it reads; that variance is carried in the ledger,
 * not in the number a person is asked to count down.
 */
export type Quota = {
  used: number;
  limit: number;
  remaining: number;   // -1 when the plan has no ceiling
  locked: boolean;
  unlimited: boolean;
  plan: string;
};

/** Window event that opens the portal's assistant from anywhere on the page. */
export const OPEN_ASSISTANT_EVENT = "skolar:open-assistant";

/**
 * Open this portal's assistant. For a button elsewhere in the shell (a top-bar
 * "AI Assistant", a sidebar promo) that should lead to the chat rather than to
 * a separate app. Safe to call during SSR — it does nothing there.
 */
export function openAssistant() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(OPEN_ASSISTANT_EVENT));
}

export function ChatWidget({
  ask,
  loadQuota,
  submitLead,
  title = "Skolar Assistant",
  greeting = "Hi! Ask me about your school data — attendance, assignments, timetable, and more.",
  suggestions = [],
  launcher = true,
}: {
  ask: (question: string, conversationId: string | null) => Promise<{ answer: string; conversation_id: string; quota?: Quota }>;
  /**
   * Reads the credit balance WITHOUT spending one.
   *
   * Separate from `ask` because the counter has to be on screen before the
   * first question, not after it. Deriving it only from an answer meant the
   * header said "AI · answers from your data" until something had already been
   * spent — a limit that first announces itself by blocking you reads as a bug
   * rather than as a plan.
   */
  loadQuota?: () => Promise<Quota>;
  /**
   * Records a Book-a-demo / Get-Plus request from the trial wall.
   *
   * Passed in rather than called directly, for the same reason `ask` is: this
   * component knows no URLs. Omit it and the wall still explains itself, it
   * just has no form behind the buttons.
   */
  submitLead?: (lead: { intent: "demo" | "plus"; name: string; phone: string; school_name?: string }) => Promise<unknown>;
  title?: string;
  greeting?: string;
  suggestions?: string[];
  /**
   * The round floating button. A portal whose top bar already has an "AI
   * Assistant" button passes false: two buttons opened the same chat, and the
   * floating one sat over the Messages page's Send button (Parent BUG-008,
   * BUG-057). The panel then opens from the top-bar button and closes on its X.
   */
  launcher?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [quota, setQuota] = useState<Quota | null>(null);
  const convId = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [msgs, busy, open]);

  const locked = !!quota && quota.locked;

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(OPEN_ASSISTANT_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_ASSISTANT_EVENT, onOpen);
  }, []);

  // On first open, not on mount: a widget nobody has touched should not cost a
  // request on every page load of every portal.
  const askedForQuota = useRef(false);
  useEffect(() => {
    if (!open || !loadQuota || askedForQuota.current) return;
    askedForQuota.current = true;
    loadQuota()
      .then(setQuota)
      // A counter that cannot be read is not a reason to block the chat; the
      // header simply falls back to its subtitle.
      .catch(() => {});
  }, [open, loadQuota]);

  // The wall's form: which button was pressed, the two fields it needs, and
  // whether it has been sent. Kept in the widget so a portal adopting the trial
  // does not have to build a modal of its own.
  const [intent, setIntent] = useState<"demo" | "plus" | null>(null);
  const [lead, setLead] = useState({ name: "", phone: "", school_name: "" });
  const [leadState, setLeadState] = useState<"idle" | "sending" | "sent" | "error">("idle");

  async function sendLead(e: React.FormEvent) {
    e.preventDefault();
    if (!intent || !submitLead || leadState === "sending") return;
    if (!lead.name.trim() || !lead.phone.trim()) return;
    setLeadState("sending");
    try {
      await submitLead({ intent, ...lead });
      setLeadState("sent");
    } catch {
      setLeadState("error");
    }
  }

  async function send(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    setInput("");
    setMsgs((m) => [...m, { role: "user", content: q, at: now() }]);
    setBusy(true);
    try {
      const res = await ask(q, convId.current);
      convId.current = res.conversation_id || convId.current;
      if (res.quota) setQuota(res.quota);
      setMsgs((m) => [...m, { role: "assistant", content: res.answer || "…", at: now() }]);
    } catch {
      setMsgs((m) => [...m, { role: "assistant", content: "Sorry — I couldn't reach the assistant just now. Please try again.", at: now() }]);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {/* Launcher */}
      {launcher && <button
        onClick={() => setOpen((o) => !o)}
        aria-label="Open assistant"
        className={cn(
          // z-40: above the page and the sticky topbar (z-30), below modals (z-50) —
          // at z-[60] the button floated over every dialog and its backdrop.
          // print:hidden: a printed page (a portfolio, a receipt) is the page alone.
          "fixed bottom-5 right-5 z-40 grid h-14 w-14 place-items-center rounded-full text-white shadow-lg transition print:hidden",
          "bg-gradient-to-br from-brand-600 to-brand-800 hover:scale-105 active:scale-95",
        )}
      >
        {open ? <X className="h-6 w-6" /> : <Bot className="h-7 w-7" />}
      </button>}

      {/* Panel */}
      <div
        className={cn(
          launcher ? "bottom-24" : "bottom-5",
          "fixed right-5 z-40 flex w-[calc(100vw-2.5rem)] max-w-sm flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl transition-all duration-200 print:hidden",
          open ? "pointer-events-auto translate-y-0 opacity-100" : "pointer-events-none translate-y-3 opacity-0",
        )}
        style={{ height: "min(70vh, 560px)" }}
      >
        {/* Header */}
        <div className="flex items-center gap-2.5 bg-gradient-to-br from-brand-600 to-brand-800 px-4 py-3 text-white">
          <span className="grid h-8 w-8 place-items-center rounded-lg bg-white/15"><Sparkles className="h-4 w-4" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold leading-tight">{title}</p>
            <p className="text-[11px] text-brand-100">
              {quota && !quota.unlimited
                ? quota.remaining <= 0
                  ? "No credits left"
                  : `${quota.remaining} of ${quota.limit} credits left`
                : "AI · answers from your data"}
            </p>
          </div>
          <button onClick={() => setOpen(false)} aria-label="Close the assistant" className="text-white/80 hover:text-white"><X className="h-5 w-5" /></button>
        </div>

        {/* Messages */}
        <div ref={scrollRef} className="flex-1 space-y-3 overflow-y-auto bg-slate-50/60 p-4">
          {msgs.length === 0 && (
            <div className="rounded-2xl px-3.5 py-2.5 text-sm text-ink-700" style={ASSISTANT_BUBBLE}>{greeting}</div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={cn("flex", m.role === "user" ? "justify-end" : "justify-start")}>
              <div
                // rounded-2xl on every corner, matching the app — the squared
                // tail corner this used to have is a speech bubble, and the
                // app draws these as cards.
                className={cn(
                  "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm",
                  m.role === "user" ? "whitespace-pre-wrap text-white" : "text-ink-900",
                )}
                style={m.role === "user" ? USER_BUBBLE : ASSISTANT_BUBBLE}
              >
                {/* Only the assistant writes Markdown; a person's own message is
                    shown exactly as they typed it. */}
                {m.role === "user" ? m.content : <Markdown text={m.content} />}
                <p className={cn("mt-0.5 text-right text-[10px] leading-none",
                  m.role === "user" ? "text-white/75" : "text-slate-400")}>{m.at}</p>
              </div>
            </div>
          ))}
          {busy && (
            <div className="flex justify-start">
              <div className="flex items-center gap-2 rounded-2xl px-3.5 py-2.5 text-sm text-slate-400" style={ASSISTANT_BUBBLE}>
                <Loader2 className="h-4 w-4 animate-spin" /> Thinking…
              </div>
            </div>
          )}
          {msgs.length === 0 && suggestions.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {suggestions.map((s) => (
                <button key={s} onClick={() => send(s)} className="rounded-full border border-brand-200 bg-white px-3 py-1 text-xs font-medium text-brand-700 transition hover:bg-brand-50">{s}</button>
              ))}
            </div>
          )}
        </div>

        {/* The same accuracy caveat the full AI Tutor page carries. This widget
            answers from the school's own records, which makes it read as
            authoritative — all the more reason to say it can be wrong. */}
        <p className="border-t border-slate-100 bg-white px-3 pt-2 text-center text-[10px] leading-tight text-slate-400">
          AI responses may not always be 100% accurate. Please verify important information.
        </p>

        {/* The trial wall. It REPLACES the composer rather than sitting above a
            live one: leaving the box typeable would invite a fifth question the
            backend has already decided not to answer. */}
        {locked ? (
          <div className="border-t border-slate-100 bg-white p-3">
            {leadState === "sent" ? (
              <p className="py-2 text-center text-xs font-semibold text-emerald-700">
                Thanks — we&apos;ll be in touch shortly.
              </p>
            ) : intent && submitLead ? (
              <form onSubmit={sendLead} className="space-y-2">
                <input
                  autoFocus
                  value={lead.name}
                  onChange={(e) => setLead((l) => ({ ...l, name: e.target.value }))}
                  placeholder="Your name"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-brand-500"
                />
                <input
                  value={lead.phone}
                  onChange={(e) => setLead((l) => ({ ...l, phone: e.target.value }))}
                  placeholder="Phone number"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-brand-500"
                />
                <input
                  value={lead.school_name}
                  onChange={(e) => setLead((l) => ({ ...l, school_name: e.target.value }))}
                  placeholder="School name (optional)"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs outline-none focus:border-brand-500"
                />
                {leadState === "error" && (
                  <p className="text-[11px] text-rose-600">Could not send that. Please try again.</p>
                )}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => { setIntent(null); setLeadState("idle"); }}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={leadState === "sending" || !lead.name.trim() || !lead.phone.trim()}
                    className="flex-1 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-3 py-2 text-xs font-semibold text-white transition hover:brightness-95 disabled:opacity-40"
                  >
                    {leadState === "sending" ? "Sending…" : intent === "demo" ? "Request a demo" : "Talk to us about Plus"}
                  </button>
                </div>
              </form>
            ) : (
              <>
                <p className="text-center text-xs font-semibold text-ink-900">
                  All {quota?.limit ?? 4} free credits used
                </p>
                <p className="mt-0.5 text-center text-[11px] leading-snug text-slate-500">
                  One credit is one question. Take a membership for more, across every portal.
                </p>
                <div className="mt-2.5 flex gap-2">
                  <button
                    onClick={() => setIntent("demo")}
                    className="flex-1 rounded-xl border border-brand-200 bg-white px-3 py-2 text-xs font-semibold text-brand-700 transition hover:bg-brand-50"
                  >
                    Book a demo
                  </button>
                  <button
                    onClick={() => setIntent("plus")}
                    className="flex-1 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-3 py-2 text-xs font-semibold text-white transition hover:brightness-95"
                  >
                    Get Plus
                  </button>
                </div>
              </>
            )}
          </div>
        ) : (
          <form
            onSubmit={(e) => { e.preventDefault(); send(input); }}
            className="flex items-center gap-2 bg-white p-2.5"
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask anything…"
              className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 text-white transition hover:brightness-95 disabled:opacity-40"
            >
              <Send className="h-4 w-4" />
            </button>
          </form>
        )}
      </div>
    </>
  );
}
