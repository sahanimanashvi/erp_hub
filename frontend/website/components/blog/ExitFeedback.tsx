"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, Loader2, MessageSquareText, X } from "lucide-react";
import { visitorId } from "@/lib/track";

/**
 * "Why are you leaving?" — the form that opens when a reader goes back from a
 * blog post. Saves the reason with POST /api/blog/exit-feedback;
 * skolarbot.com/admin lists the answers.
 *
 * Two ways in:
 *
 * * The browser's Back button. On the reader's first click, tap or key press
 *   the page adds one history entry for itself, so Back lands on that same
 *   page and opens this form instead of leaving. After an answer (or "Skip")
 *   the form steps back for them, so Back still ends up where they meant to
 *   go. The entry waits for an interaction because browsers skip entries a
 *   page adds before the reader has done anything.
 * * On a computer, the pointer leaving through the top of the window, towards
 *   the tabs and the Back button. Closing it there just closes it.
 *
 * Once per post per tab session, and never again for a post the reader has
 * already answered about.
 */
const REASONS = [
  { key: "found_it", label: "I found what I needed" },
  { key: "not_relevant", label: "It wasn't what I was looking for" },
  { key: "too_long", label: "It was too long or hard to follow" },
  { key: "need_more", label: "I wanted more detail or examples" },
  { key: "later", label: "I'll come back to it later" },
  { key: "other", label: "Something else" },
] as const;

const MARK = "skolarBlogExit";
const ASKED_KEY = "skolar.blogExit.asked";   // sessionStorage: posts asked this session
const ANSWERED_KEY = "skolar.blogExit.answered"; // localStorage: posts answered
const INTENT_AFTER_MS = 8000;

function readList(store: Storage, key: string): string[] {
  try {
    const v = JSON.parse(store.getItem(key) || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function addTo(store: Storage, key: string, slug: string) {
  try {
    const list = readList(store, key);
    if (!list.includes(slug)) store.setItem(key, JSON.stringify([...list, slug].slice(-200)));
  } catch { /* ignore */ }
}
function alreadyAsked(slug: string): boolean {
  try {
    return readList(sessionStorage, ASKED_KEY).includes(slug) || readList(localStorage, ANSWERED_KEY).includes(slug);
  } catch {
    return true; // storage blocked: we could not remember, so do not ask
  }
}

export function ExitFeedback({ slug }: { slug: string }) {
  // "back": opened by the Back button, so finishing it carries on going back.
  const [mode, setMode] = useState<null | "back" | "intent">(null);
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [err, setErr] = useState("");
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    if (navigator.webdriver || alreadyAsked(slug)) return;
    const shownAt = Date.now();

    function ask(how: "back" | "intent") {
      if (modeRef.current || alreadyAsked(slug)) return false;
      addTo(sessionStorage, ASKED_KEY, slug);
      setMode(how);
      return true;
    }

    // Back button: add our entry on the first real interaction.
    function arm() {
      window.removeEventListener("pointerdown", arm, true);
      window.removeEventListener("keydown", arm, true);
      if (alreadyAsked(slug)) return;
      const st = window.history.state;
      if (st && typeof st === "object" && st[MARK] === slug) return; // already there (came back to it)
      window.history.pushState({ ...(st && typeof st === "object" ? st : {}), [MARK]: slug }, "", window.location.href);
    }
    const here = window.location.pathname;
    function onPop(e: PopStateEvent) {
      const st = e.state;
      // A jump to an in-page #heading fires popstate too, with no state.
      if (!st || typeof st !== "object") return;
      // Landing ON our entry (Forward, or Back from a #heading) is not leaving.
      if (st[MARK] === slug) return;
      // Back went straight to another page (no entry of ours yet): too late to
      // ask, and answering would step back a second time.
      if (window.location.pathname !== here) return;
      ask("back");
    }
    // Exit intent: the pointer leaves through the top edge of the window.
    function onOut(e: MouseEvent) {
      if (e.relatedTarget || e.clientY > 0) return;
      if (Date.now() - shownAt < INTENT_AFTER_MS) return;
      ask("intent");
    }

    window.addEventListener("pointerdown", arm, true);
    window.addEventListener("keydown", arm, true);
    window.addEventListener("popstate", onPop);
    document.addEventListener("mouseout", onOut);
    return () => {
      window.removeEventListener("pointerdown", arm, true);
      window.removeEventListener("keydown", arm, true);
      window.removeEventListener("popstate", onPop);
      document.removeEventListener("mouseout", onOut);
    };
  }, [slug]);

  useEffect(() => {
    if (!mode) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") keepReading(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode]);

  function finish() {
    const wasBack = modeRef.current === "back";
    setMode(null);
    if (wasBack) window.history.back();
  }
  function keepReading() {
    setMode(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!reason) { setErr("Please pick a reason."); return; }
    if (reason === "other" && !detail.trim()) { setErr("Please tell us the reason."); return; }
    setState("busy"); setErr("");
    try {
      const res = await fetch("/api/blog/exit-feedback", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug, reason, detail: detail.trim(), visitor_id: visitorId(), website }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message || "Could not send right now. Please try again.");
      }
      try { addTo(localStorage, ANSWERED_KEY, slug); } catch { /* ignore */ }
      setState("done");
      setTimeout(finish, 1200);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
      setState("idle");
    }
  }

  if (!mode) return null;
  return (
    <div className="fixed inset-0 z-[1000] grid place-items-center bg-site-navy/50 px-4 backdrop-blur-[2px]"
      onMouseDown={(e) => { if (e.target === e.currentTarget) keepReading(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="blog-exit-title"
        className="relative max-h-[calc(100vh-32px)] w-full max-w-[460px] overflow-y-auto rounded-[24px] bg-white p-6 font-[family-name:var(--font-poppins)] shadow-[0_30px_80px_rgba(2,12,40,.35)] sm:p-7">
        <button type="button" onClick={keepReading} aria-label="Close"
          className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700">
          <X className="h-5 w-5" />
        </button>
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-site-blue-tint text-site-blue">
          <MessageSquareText className="h-6 w-6" />
        </span>
        {state === "done" ? (
          <p role="status" className="mt-5 inline-flex items-center gap-2 text-[16px] font-semibold text-site-green">
            <Check className="h-5 w-5" /> Thank you for telling us.
          </p>
        ) : (
          <form onSubmit={submit}>
            <h2 id="blog-exit-title" className="mt-4 text-[20px] font-bold tracking-[-.01em] text-site-navy">Before you go, why are you leaving?</h2>
            <p className="mt-1.5 text-[14.5px] leading-[1.55] text-slate-600">One click helps us write better articles.</p>
            <fieldset className="mt-5 space-y-2">
              <legend className="sr-only">Your reason</legend>
              {REASONS.map((r) => (
                <label key={r.key}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-2.5 text-[14.5px] transition ${reason === r.key ? "border-site-blue bg-site-blue-tint font-semibold text-site-navy" : "border-site-navy/10 text-slate-700 hover:border-site-blue/40"}`}>
                  <input type="radio" name="exit-reason" value={r.key} checked={reason === r.key}
                    onChange={() => { setReason(r.key); setErr(""); }} className="h-4 w-4 accent-site-blue" />
                  {r.label}
                </label>
              ))}
            </fieldset>
            <label className="mt-3 block">
              <span className="sr-only">Tell us more</span>
              <textarea value={detail} onChange={(e) => setDetail(e.target.value)} maxLength={1000} rows={3}
                placeholder={reason === "other" ? "Tell us the reason" : "Anything else? (optional)"}
                className="w-full resize-none rounded-xl border border-site-navy/10 px-4 py-3 text-[14.5px] text-site-navy outline-none placeholder:text-slate-400 focus:border-site-blue focus:ring-2 focus:ring-site-blue/15" />
            </label>
            {/* Hidden from people; a bot fills it in and is quietly ignored. */}
            <input type="text" tabIndex={-1} autoComplete="off" aria-hidden value={website} onChange={(e) => setWebsite(e.target.value)}
              className="absolute -left-[9999px] h-0 w-0 opacity-0" name="website" />
            {err && <p role="alert" className="mt-2 text-[13.5px] font-semibold text-red-600">{err}</p>}
            <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <button type="button" onClick={mode === "back" ? finish : keepReading}
                className="rounded-full px-5 py-2.5 text-[14.5px] font-semibold text-slate-500 hover:text-site-navy">
                {mode === "back" ? "Skip" : "Keep reading"}
              </button>
              <button type="submit" disabled={state === "busy"}
                className="inline-flex items-center justify-center gap-2 rounded-full bg-site-blue px-6 py-2.5 text-[14.5px] font-semibold text-white transition hover:bg-site-navy disabled:opacity-60">
                {state === "busy" && <Loader2 className="h-4 w-4 animate-spin" />} Send
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
