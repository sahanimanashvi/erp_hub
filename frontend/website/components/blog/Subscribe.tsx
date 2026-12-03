"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, Check, Loader2, Mail } from "lucide-react";

/**
 * The "Stay updated" box under the blog. Saves the address with
 * POST /api/blog/subscribe; the super admin sees the list in /blog-admin.
 */
export function Subscribe({ siteName }: { siteName: string }) {
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState(""); // honeypot
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [err, setErr] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setState("busy"); setErr("");
    try {
      const res = await fetch("/api/blog/subscribe", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), website, source_path: window.location.pathname }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message || "Could not subscribe right now. Please try again.");
      }
      setState("done");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
      setState("idle");
    }
  }

  return (
    <div className="relative overflow-hidden rounded-[28px] border border-brand-600/10 bg-gradient-to-r from-[#F3F7FF] to-[#EAF1FF] px-6 py-8 sm:px-10">
      <div aria-hidden className="pointer-events-none absolute -bottom-16 -left-10 h-40 w-40 rounded-full bg-brand-600/[.06]" />
      <div aria-hidden className="pointer-events-none absolute -right-10 -top-16 h-40 w-40 rounded-full bg-brand-600/[.06]" />
      <div className="relative grid items-center gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,480px)]">
        <div className="flex items-center gap-5">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl bg-white text-brand-600 shadow-[0_8px_24px_rgba(0,84,248,.12)]">
            <Mail className="h-6 w-6" />
          </span>
          <span aria-hidden className="hidden h-16 w-px bg-brand-600/15 sm:block" />
          <div>
            <h2 className="text-[clamp(20px,2vw,26px)] font-bold tracking-[-.01em] text-site-navy">Stay updated with {siteName}</h2>
            <p className="mt-1 text-[15px] leading-[1.55] text-slate-600">Get the latest blog posts, product updates and AI-in-education insights straight to your inbox.</p>
          </div>
        </div>
        {state === "done" ? (
          <p role="status" className="inline-flex items-center gap-2 rounded-full bg-white px-5 py-3.5 text-[15px] font-semibold text-site-green shadow-sm">
            <Check className="h-5 w-5" /> You are subscribed. Thank you!
          </p>
        ) : (
          <form onSubmit={submit} className="flex flex-col gap-2">
            <div className="flex flex-col gap-2 sm:flex-row">
              <label className="flex min-w-0 flex-1 items-center gap-2 rounded-full border border-site-navy/10 bg-white px-4 focus-within:border-brand-600/50">
                <Mail className="h-4 w-4 shrink-0 text-site-navy/40" />
                <input id="blog-subscribe-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
                  placeholder="Enter your email address" aria-label="Your email address" autoComplete="email"
                  className="min-w-0 flex-1 bg-transparent py-3 text-[15px] text-site-navy outline-none placeholder:text-slate-400" />
              </label>
              {/* Hidden from people; a bot fills it in and is quietly ignored. */}
              <input type="text" tabIndex={-1} autoComplete="off" aria-hidden value={website} onChange={(e) => setWebsite(e.target.value)}
                className="absolute -left-[9999px] h-0 w-0 opacity-0" name="website" />
              <button type="submit" disabled={state === "busy"}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-full bg-brand-600 px-6 py-3 text-[15px] font-semibold text-white shadow-[0_12px_28px_-10px_rgba(0,84,248,.7)] transition hover:bg-brand-700 disabled:opacity-60">
                {state === "busy" ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Subscribe <ArrowRight className="h-4 w-4" />
              </button>
            </div>
            {err && <p role="alert" className="px-4 text-[13.5px] font-semibold text-red-600">{err}</p>}
          </form>
        )}
      </div>
    </div>
  );
}
