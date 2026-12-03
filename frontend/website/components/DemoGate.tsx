"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Loader2, Mail, School, Sparkles, User } from "lucide-react";

/**
 * The door in front of the demo.
 *
 * Every visitor to the demo signs into the SAME seeded account, which is right
 * for showing the product and useless for telling two people apart: the portal's
 * user id is one value shared by everybody who has ever opened the site. So the
 * AI's four free credits were four credits for the whole internet between them,
 * and we had no idea who had been trying the product.
 *
 * Asking for a name and an email fixes both at once. The visitor gets their own
 * allowance; you get a list of who came. It is deliberately two fields — every
 * extra one is a visitor who closes the tab instead of trying the product.
 *
 * What it is NOT is a login. The token it returns grants no access to anything;
 * the portal sign-in behind this is unchanged and is still what lets anyone in.
 */

const KEY = "skolar.demo.visitor";

export type Visitor = {
  identity_token: string;
  visitor_id: string;
  name: string;
  email: string;
};

/** The remembered visitor, if this browser has been through the door before. */
export function storedVisitor(): Visitor | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Visitor) : null;
  } catch {
    // Private mode, or storage disabled. Not a reason to refuse entry.
    return null;
  }
}

function remember(v: Visitor) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(v));
  } catch {
    /* in-memory for this visit is enough */
  }
}

export function forgetVisitor() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* nothing to forget */
  }
}

const field =
  "h-12 w-full rounded-xl border border-slate-200 bg-white pl-11 pr-4 text-sm text-ink-900 outline-none transition placeholder:text-slate-400 focus:border-brand-400 focus:ring-4 focus:ring-brand-50";

export function DemoGate({ onDone }: { onDone: (v: Visitor | null) => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [school, setSchool] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // A returning visitor should not be asked twice. Done in an effect rather than
  // in initial state because localStorage does not exist while Next renders this
  // on the server, and reading it there is a hydration mismatch.
  useEffect(() => {
    const v = storedVisitor();
    if (v?.identity_token) onDone(v);
  }, [onDone]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (!name.trim() || !email.trim()) {
      setError("Your name and email, and you're in.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/demo-visitor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, school_name: school }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error || "Something went wrong. Please try again.");
        setBusy(false);
        return;
      }
      if (data?.identity_token) {
        const v: Visitor = data;
        remember(v);
        onDone(v);
        return;
      }
      // The backend could not record them (see the proxy route). Let them in
      // anyway on the shared allowance rather than holding the door shut.
      onDone(null);
    } catch {
      onDone(null);
    }
  }

  return (
    <div className="mx-auto max-w-md">
      <form
        onSubmit={submit}
        className="rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_12px_28px_-6px_rgba(0,6,43,0.12)] sm:p-8"
      >
        <div className="flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 text-white">
            <Sparkles className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-lg font-bold text-ink-900">Try the live demo</h2>
            <p className="text-[13px] text-slate-500">
              Tell us who you are and every portal opens.
            </p>
          </div>
        </div>

        <div className="mt-6 space-y-3">
          <label className="relative block">
            <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              autoComplete="name"
              className={field}
            />
          </label>
          <label className="relative block">
            <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Work email"
              type="email"
              autoComplete="email"
              className={field}
            />
          </label>
          <label className="relative block">
            <School className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              value={school}
              onChange={(e) => setSchool(e.target.value)}
              placeholder="School name (optional)"
              className={field}
            />
          </label>
        </div>

        {error && <p className="mt-3 text-[13px] text-rose-600">{error}</p>}

        <button
          type="submit"
          disabled={busy}
          className="mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 text-sm font-bold text-white transition hover:brightness-95 disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          {busy ? "Opening the demo…" : "Open the demo"}
          {!busy && <ArrowRight className="h-4 w-4" />}
        </button>

        <p className="mt-4 text-center text-[11.5px] leading-relaxed text-slate-400">
          We use this to tell demo sessions apart and to say hello — not to send
          you anything you didn&apos;t ask for.
        </p>
      </form>
    </div>
  );
}
