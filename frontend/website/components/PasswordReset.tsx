"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Eye, EyeOff, Loader2, Lock, MailCheck, ShieldCheck, User } from "lucide-react";
import { field } from "@/components/PortalLogin";

/**
 * Forgot password, on the website — the same card as /login.
 *
 * Two steps: /forgot-password asks for the address and mails a link (the
 * account is untouched until the link is used); the link opens
 * /reset-password#token=…&email=…, which sets the new password. The token is
 * in the fragment so it never reaches a server log; this page reads it and
 * takes it off the address bar at once.
 */

async function post(path: string, body: unknown): Promise<string> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  const data = (await res.json().catch(() => null)) as { message?: string; error?: { message?: string } } | null;
  if (!res.ok) throw new Error(data?.error?.message || "Something went wrong. Please try again.");
  return data?.message || "";
}

function Card({ title, lead, children }: { title: string; lead: string; children: React.ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-[560px]">
      <div className="text-center">
        <img
          src="/skolarbot-lockup.webp"
          width={1683}
          height={344}
          decoding="async"
          alt="Skolar Bot"
          className="mx-auto h-auto w-56 max-w-[75%]"
        />
      </div>
      <div className="mt-7 flex flex-col rounded-3xl border border-slate-200/70 bg-gradient-to-b from-white to-slate-50 p-6 shadow-lift sm:p-8">
        <h2 className="text-xl font-bold text-ink-900">{title}</h2>
        <p className="mt-1 text-sm text-slate-500">{lead}</p>
        {children}
        <div className="mt-6 border-t border-slate-100 pt-4 text-sm">
          <a href="/login" className="inline-flex items-center gap-1.5 font-semibold text-brand-600 hover:text-brand-700">
            <ArrowLeft className="h-4 w-4" /> Back to sign in
          </a>
        </div>
      </div>
      <p className="mt-6 flex items-center justify-center gap-2 text-center text-xs text-slate-400">
        <ShieldCheck className="h-4 w-4 shrink-0 text-brand-500" />
        Your data is secure with us. We never share your information.
      </p>
    </div>
  );
}

const submitClass =
  "mt-5 inline-flex h-13 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 py-3.5 text-base font-semibold text-white shadow-[0_16px_36px_-16px_rgba(248,80,0,.75)] transition hover:brightness-95 disabled:opacity-70";

function Alert({ children }: { children: React.ReactNode }) {
  return <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{children}</p>;
}

function Done({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="mt-5 flex items-start gap-2 rounded-xl bg-brand-50 px-3.5 py-3 text-sm text-ink-800">
      <MailCheck className="mt-0.5 h-4.5 w-4.5 shrink-0 text-brand-600" />
      <span>{children}</span>
    </p>
  );
}

export function ForgotPasswordCard() {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) {
      setError("Enter the email address you sign in with.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      setSent(await post("/api/password-reset", { email: email.trim() }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Forgot password?" lead="Enter the email you sign in with and we will email you a link to choose a new password.">
      {sent ? (
        <Done>{sent}</Done>
      ) : (
        <form onSubmit={submit}>
          <label className="mt-5 block text-sm font-semibold text-slate-700" htmlFor="forgot-email">
            Email
          </label>
          <div className="relative mt-1.5">
            <User className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
            <input
              id="forgot-email"
              type="email"
              autoComplete="username"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setError("");
              }}
              placeholder="you@school.edu"
              className={field}
            />
          </div>
          {error ? <Alert>{error}</Alert> : null}
          <button type="submit" disabled={busy} className={submitClass}>
            {busy ? (
              <>
                <Loader2 className="h-4.5 w-4.5 animate-spin" /> Sending…
              </>
            ) : (
              <>
                Send reset link <ArrowRight className="h-4.5 w-4.5" />
              </>
            )}
          </button>
        </form>
      )}
    </Card>
  );
}

export function ResetPasswordCard() {
  const [link, setLink] = useState<{ token: string; email: string } | null>(null);
  const [read, setRead] = useState(false);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  // Read the token from the fragment once, then clear it off the address bar
  // so it is not left in history or copied along with the URL.
  useEffect(() => {
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
    const token = params.get("token");
    const email = params.get("email");
    if (token && email) setLink({ token, email });
    if (window.location.hash) window.history.replaceState(null, "", window.location.pathname);
    setRead(true);
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!link) return;
    if (password.length < 8) {
      setError("Use at least 8 characters.");
      return;
    }
    if (password !== confirm) {
      setError("The two passwords don't match.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      setDone(await post("/api/password-reset/confirm", { ...link, new_password: password }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  if (!read) return <Card title="Choose a new password" lead="Checking your link…">{null}</Card>;

  if (!link) {
    return (
      <Card title="Choose a new password" lead="This page opens from the link in a password reset email.">
        <Alert>This reset link is incomplete. Open it again from the email, or ask for a new one.</Alert>
        <a href="/forgot-password" className="mt-4 self-start text-sm font-semibold text-brand-600 hover:text-brand-700">
          Ask for a new link
        </a>
      </Card>
    );
  }

  if (done) {
    return (
      <Card title="Password changed" lead={`For ${link.email}.`}>
        <Done>{done} You have been signed out everywhere else.</Done>
        <a href="/login" className={submitClass}>
          Sign in <ArrowRight className="h-4.5 w-4.5" />
        </a>
      </Card>
    );
  }

  return (
    <Card title="Choose a new password" lead={`For ${link.email}. The link works once.`}>
      <form onSubmit={submit}>
        <label className="mt-5 block text-sm font-semibold text-slate-700" htmlFor="reset-password">
          New password
        </label>
        <div className="relative mt-1.5">
          <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
          <input
            id="reset-password"
            type={show ? "text" : "password"}
            autoComplete="new-password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              setError("");
            }}
            placeholder="At least 8 characters"
            className={`${field} pr-12`}
          />
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            aria-label={show ? "Hide password" : "Show password"}
            className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-50 hover:text-slate-600"
          >
            {show ? <EyeOff className="h-4.5 w-4.5" /> : <Eye className="h-4.5 w-4.5" />}
          </button>
        </div>
        <label className="mt-4 block text-sm font-semibold text-slate-700" htmlFor="reset-confirm">
          Confirm new password
        </label>
        <div className="relative mt-1.5">
          <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
          <input
            id="reset-confirm"
            type={show ? "text" : "password"}
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => {
              setConfirm(e.target.value);
              setError("");
            }}
            placeholder="Type it again"
            className={field}
          />
        </div>
        {error ? <Alert>{error}</Alert> : null}
        <button type="submit" disabled={busy} className={submitClass}>
          {busy ? (
            <>
              <Loader2 className="h-4.5 w-4.5 animate-spin" /> Saving…
            </>
          ) : (
            <>
              Set new password <ArrowRight className="h-4.5 w-4.5" />
            </>
          )}
        </button>
      </form>
    </Card>
  );
}
