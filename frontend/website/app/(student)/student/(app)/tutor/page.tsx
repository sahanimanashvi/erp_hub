"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError } from "@skolar/api";
import { Bot, Loader2, Send, Sparkles, UserRound, BookOpen } from "lucide-react";
import { ChatMarkdown } from "@skolar/ui";
import { Card, PageHeader } from "@student/components/ui";

/**
 * The AI Tutor chat.
 *
 * This page used to be a transcript: a scripted "conversation" with canned
 * answers, suggested topics nobody had studied, and a send button that appended
 * to a local array. It now posts to /api/ai/tutor/ask and shows what the tutor
 * actually replies, including its citations when it has them.
 */
type Msg = { from: "me" | "ai"; text: string; at: string; sources?: string[] };

/** The course material an answer drew on, each title once. */
const sourceTitles = (sources?: { title: string }[] | null) =>
  [...new Set((sources ?? []).map((s) => (s.title || "").trim()).filter(Boolean))];

const SUGGESTIONS = [
  "Explain photosynthesis in simple words",
  "How do I solve a quadratic equation?",
  "Summarise the causes of the French Revolution",
  "Give me three tips to improve my essay writing",
];

const now = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const TRY_AGAIN = "The tutor couldn\u2019t answer just then. Try again.";

export default function TutorPage() {
  const qc = useQueryClient();
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState("");
  const [conversationId, setConversationId] = useState<string | undefined>();
  // Why the last question went unanswered, or "" when it did not fail.
  const [failure, setFailure] = useState("");
  const endRef = useRef<HTMLDivElement>(null);

  // Past conversations, so the page opens on real history rather than a script.
  const historyQ = useQuery({ queryKey: ["tutor-conversations"], queryFn: () => api.tutorConversations() });
  const history = useMemo(() => historyQ.data?.items ?? [], [historyQ.data]);

  // Reopening a past conversation.
  //
  // The history list used to be plain <li>s: eight real titles a student could
  // read but never open, so they could see that they had asked "What's my
  // attendance?" three weeks ago and had no way to read the answer. The
  // transcript is fetched here and replayed into the thread, and the follow-up
  // question then continues that same conversation rather than starting a new
  // one.
  const openConversation = useMutation({
    mutationFn: (id: string) => api.tutorMessages(id),
    onSuccess: (page, id) => {
      setFailure("");
      setConversationId(id);
      setMessages(
        (page.items ?? []).map((m) => ({
          from: m.role === "user" ? ("me" as const) : ("ai" as const),
          text: m.content,
          sources: sourceTitles(m.sources),
          at: new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        })),
      );
    },
    onError: () => setFailure(TRY_AGAIN),
  });

  /** Drop back to a blank thread so the next question starts fresh. */
  function newConversation() {
    setConversationId(undefined);
    setMessages([]);
    setFailure("");
  }

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const ask = useMutation({
    mutationFn: (question: string) => api.tutorAsk({ question, conversation_id: conversationId }),
    onSuccess: (res) => {
      setFailure("");
      if (res.conversation_id) setConversationId(res.conversation_id);
      setMessages((m) => [...m, { from: "ai", text: res.answer ?? "(no answer)", at: now(), sources: sourceTitles(res.sources) }]);
      // A new conversation belongs in "Your conversations" straight away, not after a reload.
      qc.invalidateQueries({ queryKey: ["tutor-conversations"] });
    },
    // A refusal by the school's AI policy - the month's allowance used up
    // (429), AI switched off or not in the plan (403) - is written for the
    // person asking, so it is shown as the server words it. "Try again" sent a
    // student back to a question that would be refused until the 1st (SAI-090).
    onError: (e) => setFailure(
      e instanceof ApiClientError && e.error.code.startsWith("ai_") && e.message ? e.message : TRY_AGAIN,
    ),
  });

  function send(text: string) {
    const q = text.trim();
    if (!q || ask.isPending) return;
    setMessages((m) => [...m, { from: "me", text: q, at: now() }]);
    setDraft("");
    ask.mutate(q);
  }

  return (
    <>
      <PageHeader title="AI Tutor" subtitle="Ask anything about what you're studying — it answers from your course material where it can." />

      <div className="grid gap-6 lg:grid-cols-[1fr_300px]">
        <Card className="flex min-h-[60vh] flex-col p-0">
          <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3.5">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-brand-100 text-brand-600"><Bot className="h-5 w-5" /></span>
            <div>
              <p className="text-sm font-bold text-ink-900">Skolar AI Tutor</p>
              <p className="text-xs text-slate-500">{ask.isPending ? "Thinking…" : "Ready"}</p>
            </div>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
            {messages.length === 0 ? (
              <div className="py-10 text-center">
                <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-brand-50 text-brand-600"><Sparkles className="h-6 w-6" /></span>
                <p className="mt-3 text-sm font-semibold text-ink-900">Ask your first question</p>
                <p className="mt-1 text-sm text-slate-500">Try one of these to start.</p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      onClick={() => send(s)}
                      className="rounded-full bg-slate-50 px-3.5 py-2 text-xs font-medium text-ink-700 ring-1 ring-slate-100 transition hover:bg-brand-50 hover:text-brand-700"
                    >{s}</button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((m, i) => (
                <div key={i} className={`flex gap-3 ${m.from === "me" ? "justify-end" : ""}`}>
                  {m.from === "ai" && (
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600"><Bot className="h-4 w-4" /></span>
                  )}
                  <div className={`max-w-[75%] rounded-2xl px-4 py-2.5 text-sm ${
                    m.from === "me" ? "bg-brand-600 text-white" : "bg-slate-50 text-ink-800"
                  }`}>
                    {/* The tutor answers in Markdown with LaTeX maths; printed as it
                        came, a child saw "## Step 3" and "\frac{7}{8}" (SAI-020). ChatMarkdown
                        turns the maths into 7/8 itself. */}
                    {m.from === "ai" ? <ChatMarkdown text={m.text} /> : <p className="whitespace-pre-wrap">{m.text}</p>}
                    {/* Which of the school's notes the answer came from. The API
                        sent them all along and the bubble dropped them (SAI-028). */}
                    {m.from === "ai" && m.sources && m.sources.length > 0 && (
                      <div className="mt-2 border-t border-slate-200 pt-2 text-xs text-slate-600" data-testid="tutor-sources">
                        <p className="flex items-center gap-1 font-semibold text-slate-500"><BookOpen className="h-3.5 w-3.5" /> From your course material</p>
                        <ul className="mt-1 space-y-0.5">{m.sources.map((t) => <li key={t}>{t}</li>)}</ul>
                      </div>
                    )}
                    <p className={`mt-1 text-[10px] ${m.from === "me" ? "text-white/70" : "text-slate-400"}`}>{m.at}</p>
                  </div>
                  {m.from === "me" && (
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-500"><UserRound className="h-4 w-4" /></span>
                  )}
                </div>
              ))
            )}
            {ask.isPending && (
              <p className="flex items-center gap-2 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Thinking…</p>
            )}
            {failure && (
              <p className="rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{failure}</p>
            )}
            <div ref={endRef} />
          </div>

          {/* The accuracy caveat. A tutor that answers academic questions — and
              quotes the student's own school data back at them — has to say it
              can be wrong. This had been dropped from the shipped build. */}
          <p className="border-t border-slate-100 px-5 py-2 text-center text-[11px] text-slate-400">
            AI responses may not always be 100% accurate. Please verify important information.
          </p>

          <form
            onSubmit={(e) => { e.preventDefault(); send(draft); }}
            className="flex items-center gap-2 border-t border-slate-100 p-3"
          >
            <input
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Ask anything about your subjects…"
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
            />
            <button
              type="submit"
              disabled={!draft.trim() || ask.isPending}
              className="inline-flex h-11 shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
            >
              <Send className="h-4 w-4" /> Ask
            </button>
          </form>
        </Card>

        <Card>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-ink-900">Your conversations</h2>
            {messages.length > 0 && (
              <button
                onClick={newConversation}
                className="shrink-0 text-xs font-semibold text-brand-600 transition hover:text-brand-700"
              >
                New chat
              </button>
            )}
          </div>
          {historyQ.isLoading ? (
            <p className="flex items-center gap-2 py-6 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
          ) : history.length === 0 ? (
            <p className="py-6 text-sm text-slate-500">Nothing yet. Your questions will be listed here.</p>
          ) : (
            <ul className="space-y-2">
              {history.slice(0, 10).map((c) => {
                const on = c.id === conversationId;
                return (
                  <li key={c.id}>
                    <button
                      onClick={() => openConversation.mutate(c.id)}
                      aria-current={on ? "true" : undefined}
                      className={`flex w-full items-center gap-2 rounded-xl border px-3 py-2 text-left text-sm transition ${
                        on
                          ? "border-brand-200 bg-brand-50 text-brand-800"
                          : "border-slate-100 text-ink-700 hover:border-brand-200 hover:bg-brand-50/50"
                      }`}
                    >
                      <span className="min-w-0 flex-1 truncate">{c.title || "Untitled conversation"}</span>
                      {openConversation.isPending && openConversation.variables === c.id && (
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-slate-400" />
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
