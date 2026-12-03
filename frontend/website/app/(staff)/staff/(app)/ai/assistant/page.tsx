"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type TrialQuota } from "@skolar/api";
import { ChatMarkdown } from "@skolar/ui";
import { Loader2, MessageSquarePlus, SendHorizontal, Sparkles } from "lucide-react";
import { Card } from "@staff/components/ui";
import { aiErrorText } from "@staff/components/ai-kit";

type Turn = { role: "user" | "assistant"; content: string };

const STARTERS = [
  "Which of my classes has the most overdue assignments?",
  "Plan a 40-minute lesson on the topic I'm teaching next.",
  "Explain photosynthesis for Class 7 with an everyday analogy.",
  "Write three exit-ticket questions on fractions.",
  "Which students in my classes were absent most this month?",
  "Draft a note to parents about the upcoming unit test.",
];

/**
 * AI Assistant — the teacher's assistant as a full page.
 *
 * The same assistant as the floating chat (persona "teacher"): it answers from
 * the teacher's own ERP data — timetable, classes, assignments, attendance —
 * through read-only tools scoped to what this teacher may see, and it plans,
 * explains and drafts like any teaching assistant. Conversations are kept, so
 * a thread can be picked up later.
 */
export default function AiAssistantPage() {
  const qc = useQueryClient();
  const [conversationId, setConversationId] = useState<string | undefined>();
  const [turns, setTurns] = useState<Turn[]>([]);
  const [draft, setDraft] = useState("");
  // The latest quota the server reported, else the one read when the page opened.
  const [liveQuota, setQuota] = useState<TrialQuota | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const historyQ = useQuery({ queryKey: ["assistant-threads"], queryFn: () => api.tutorConversations() });
  const quotaQ = useQuery({ queryKey: ["assistant-quota"], queryFn: () => api.assistantQuota("teacher") });
  const quota = liveQuota ?? quotaQ.data ?? null;

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: "smooth" }); }, [turns]);

  const askMut = useMutation({
    mutationFn: (question: string) => api.assistantAsk({ question, persona: "teacher", conversation_id: conversationId }),
    onSuccess: (res) => {
      setConversationId(res.conversation_id);
      setTurns((t) => [...t, { role: "assistant", content: res.answer }]);
      if (res.quota) setQuota(res.quota);
      qc.invalidateQueries({ queryKey: ["assistant-threads"] });
    },
    onError: (e) => setTurns((t) => [...t, { role: "assistant", content: aiErrorText(e) }]),
  });

  function ask(text?: string) {
    const q = (text ?? draft).trim();
    if (!q || askMut.isPending) return;
    setTurns((t) => [...t, { role: "user", content: q }]);
    setDraft("");
    askMut.mutate(q);
  }

  async function openThread(id: string) {
    try {
      const page = await api.tutorMessages(id);
      setConversationId(id);
      setTurns(page.items.map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.content })));
    } catch {
      setTurns([{ role: "assistant", content: "That conversation could not be opened." }]);
    }
  }

  function newChat() {
    setConversationId(undefined);
    setTurns([]);
  }

  const locked = quota?.locked ?? false;
  return (
    <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
      <Card className="h-fit p-4">
        <button onClick={newChat} className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 text-sm font-semibold text-white hover:brightness-95">
          <MessageSquarePlus className="h-4 w-4" /> New chat
        </button>
        <p className="mb-2 mt-5 text-xs font-semibold uppercase tracking-wide text-slate-400">Recent</p>
        {historyQ.isLoading ? (
          <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-300" />
        ) : !(historyQ.data?.items ?? []).length ? (
          <p className="text-sm text-slate-400">No conversations yet.</p>
        ) : (
          <ul className="max-h-[60vh] space-y-1 overflow-y-auto">
            {(historyQ.data?.items ?? []).map((c) => (
              <li key={c.id}>
                <button
                  onClick={() => openThread(c.id)}
                  className={`w-full truncate rounded-lg px-2.5 py-2 text-left text-sm ${c.id === conversationId ? "bg-brand-50 font-semibold text-brand-700" : "text-ink-700 hover:bg-slate-50"}`}
                  title={c.title}
                >
                  {c.title}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="flex min-h-[70vh] min-w-0 flex-col p-0">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h1 className="flex items-center gap-2 text-lg font-bold text-ink-900"><Sparkles className="h-5 w-5 text-brand-600" /> AI Assistant</h1>
            <p className="text-xs text-slate-500">Answers from your timetable, classes and assignments — and helps you plan, explain and draft.</p>
          </div>
          {quota && !quota.unlimited && (
            <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${locked ? "bg-rose-50 text-rose-700" : "bg-slate-100 text-slate-600"}`}>
              {locked ? "No free questions left" : `${quota.remaining} of ${quota.limit} free questions left`}
            </span>
          )}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5">
          {!turns.length ? (
            <div className="mx-auto max-w-2xl py-6">
              <p className="mb-3 text-center text-sm font-semibold text-slate-500">Try asking</p>
              <div className="grid gap-2 sm:grid-cols-2">
                {STARTERS.map((s) => (
                  <button key={s} onClick={() => ask(s)} disabled={locked} className="rounded-xl border border-slate-200 px-3 py-2.5 text-left text-sm text-ink-700 transition hover:border-brand-200 hover:bg-brand-50/50 disabled:opacity-50">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            turns.map((t, i) => (
              <div key={i} className={`flex ${t.role === "user" ? "justify-end" : "justify-start"}`}>
                <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${t.role === "user" ? "bg-brand-600 text-white" : "border border-slate-100 bg-slate-50 text-ink-800"}`}>
                  {t.role === "user" ? <p className="whitespace-pre-wrap">{t.content}</p> : <ChatMarkdown text={t.content} />}
                </div>
              </div>
            ))
          )}
          {askMut.isPending && (
            <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Thinking…</div>
          )}
          <div ref={endRef} />
        </div>

        <form
          onSubmit={(e) => { e.preventDefault(); ask(); }}
          className="flex items-end gap-2 border-t border-slate-100 p-4"
        >
          <textarea
            rows={2}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); ask(); } }}
            placeholder={locked ? "Your free questions are used up." : "Ask anything about your classes or teaching…"}
            disabled={locked}
            className="min-h-[44px] flex-1 resize-none rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100 disabled:bg-slate-50"
          />
          <button type="submit" disabled={!draft.trim() || askMut.isPending || locked} className="grid h-11 w-11 place-items-center rounded-xl bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-50" aria-label="Send">
            <SendHorizontal className="h-4 w-4" />
          </button>
        </form>
      </Card>
    </div>
  );
}
