"use client";

import { useState } from "react";
import {
  ArrowLeft, ArrowRight, Eye, EyeOff, Loader2, Lock, PlayCircle,
  School, ShieldCheck, User, UserRound,
} from "lucide-react";
import { portalUrl, ssoFragment } from "@skolar/ui";
import { PortalTile, TONES } from "./PortalTile";
import { portals, site, type Portal } from "@/lib/site";

/**
 * The platform's only login screen.
 *
 * Pick your portal, type your credentials, press Sign In, and you land on that
 * portal's dashboard already signed in. There is no second form on the portal —
 * this is the whole sign-in.
 *
 * How it can be, given that each portal is its own app on its own origin: the
 * authentication runs here (through /api/portal-login, server-side, so the
 * password never crosses an origin) and the finished SESSION is handed to the
 * portal on the URL fragment. See sso.ts in @skolar/ui for why the fragment and
 * not a query parameter or a cookie.
 *
 * Two states, not two pages: the school chooser appears in place when an
 * account holds memberships at more than one school, carrying the identity
 * token forward so the password is typed once.
 */

type Membership = {
  school_id: string;
  school_name: string;
  school_slug: string;
  role: string;
  status: string;
};

const field =
  "h-12 w-full rounded-xl border border-slate-200 bg-white pl-11 pr-4 text-sm text-ink-900 outline-none transition placeholder:text-slate-400 focus:border-brand-400 focus:ring-4 focus:ring-brand-50";

export function SignInChooser() {
  const [picked, setPicked] = useState<Portal | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Set once we are navigating away, so the button keeps saying so through the
  // second or two the portal takes to paint.
  const [leaving, setLeaving] = useState(false);
  // The multi-school step. Holding the identity token here is what lets the
  // second request skip straight to the context switch.
  const [choices, setChoices] = useState<Membership[] | null>(null);
  const [carried, setCarried] = useState<{ identity: string; refresh: string; server?: string } | null>(null);

  /** Land on the portal's dashboard with the finished session in the fragment. */
  function handOff(portal: Portal, handoff: Parameters<typeof ssoFragment>[0], remote?: string | null) {
    setLeaving(true);
    // portalUrl, not portal.href: href is compiled in from an env var that
    // ecosystem.dev.config.js points at the PRODUCTION subdomain, so a build
    // made on this machine would otherwise sign you into the live portal.
    // A school on another server opens that server's portal instead.
    const target = (remote || portalUrl(portal.href, portal.localPort)).replace(/\/$/, "");
    window.location.href = `${target}/dashboard${ssoFragment(handoff)}`;
  }

  async function send(payload: Record<string, unknown>) {
    if (!picked) {
      setError("Choose your portal above, then sign in.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/portal-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ portal: picked.slug, ...payload }),
      });
      const data = await res.json();

      if (data?.needsSchool) {
        setChoices(data.memberships as Membership[]);
        setCarried({ identity: data.identity, refresh: data.refresh, server: data.server });
        setBusy(false);
        return;
      }
      if (!res.ok || !data?.ok) {
        setError(data?.error || "Sign-in failed. Please try again.");
        // A wrong portal is the one error worth acting on for them.
        const suggested = portals.find((p) => p.slug === data?.suggest);
        if (suggested) setPicked(suggested);
        setBusy(false);
        return;
      }
      handOff(picked, data.handoff, data.portalUrl);
      // Deliberately NOT clearing `busy`: the navigation is under way and the
      // button must not flick back to "Sign In" while the portal loads.
    } catch {
      setError("Can't reach the server. Please try again.");
      setBusy(false);
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    void send({ email: email.trim(), password });
  }

  const working = busy || leaving;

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

      {/* One card, not two. The demo screen shows two products because a visitor
          is choosing what to look at; someone signing in already knows which
          portal is theirs, and EduAI has its own sign-in (mobile + OTP) that
          this page cannot stand in for. */}
      <form
        onSubmit={submit}
        className="mt-7 rounded-3xl border border-slate-200/70 bg-gradient-to-b from-white to-slate-50 p-6 shadow-lift sm:p-8"
      >
        {choices ? (
          /* ── the school step ──────────────────────────────────────────── */
          <>
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white">
                <School className="h-5 w-5" />
              </span>
              <div>
                <h1 className="text-xl font-bold text-ink-900">Choose your school</h1>
                <p className="text-sm text-slate-500">This account belongs to more than one.</p>
              </div>
            </div>

            <div className="mt-6 space-y-3">
              {choices.map((m) => (
                <button
                  key={`${m.school_id}:${m.role}`}
                  type="button"
                  disabled={working}
                  onClick={() => void send({ ...carried, email: email.trim(), school_id: m.school_id, role: m.role })}
                  className="flex w-full items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-left transition hover:border-brand-300 hover:bg-brand-50 disabled:cursor-wait disabled:opacity-60"
                >
                  <School className="h-5 w-5 shrink-0 text-brand-600" />
                  <span className="min-w-0 flex-1 truncate font-medium text-ink-800">{m.school_name}</span>
                  <span className="shrink-0 text-xs capitalize text-slate-400">{m.role}</span>
                </button>
              ))}
            </div>

            {error ? (
              <p className="mt-4 rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{error}</p>
            ) : null}

            <button
              type="button"
              onClick={() => {
                setChoices(null);
                setCarried(null);
                setError("");
              }}
              className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 transition hover:text-brand-600"
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
          </>
        ) : (
          /* ── the sign-in ──────────────────────────────────────────────── */
          <>
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-white">
                <Lock className="h-5 w-5" />
              </span>
              <div>
                <h1 className="text-xl font-bold text-ink-900">Sign in</h1>
                <p className="text-sm text-slate-500">Choose your portal, then enter your credentials.</p>
              </div>
            </div>

            {/* The portal comes first because it is the question a visitor can
                answer without thinking, and because the error we most want to
                prevent — the right credentials at the wrong portal — is one
                they make here, not in the password box. */}
            <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
              {portals.map((p, i) => (
                <PortalTile
                  key={p.slug}
                  title={p.name.split(" · ")[0]!}
                  caption={p.role}
                  icon={p.slug === "principal" ? <School className="h-5 w-5" /> : <UserRound className="h-5 w-5" />}
                  tone={TONES[i % TONES.length]!}
                  selected={picked?.slug === p.slug}
                  busy={working && picked?.slug === p.slug}
                  onPick={() => {
                    setPicked(p);
                    setError("");
                  }}
                />
              ))}
            </div>

            <label className="mt-6 block text-sm font-semibold text-slate-700" htmlFor="signin-email">
              Email
            </label>
            <div className="relative mt-1.5">
              <User className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
              <input
                id="signin-email"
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

            <label className="mt-4 block text-sm font-semibold text-slate-700" htmlFor="signin-password">
              Password
            </label>
            <div className="relative mt-1.5">
              <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
              <input
                id="signin-password"
                type={show ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  setError("");
                }}
                placeholder="Enter password"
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

            {error ? (
              <p className="mt-4 rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{error}</p>
            ) : null}

            <button
              type="submit"
              disabled={working}
              aria-busy={working}
              className={`mt-5 inline-flex h-13 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 py-3.5 text-base font-semibold text-white shadow-[0_16px_36px_-16px_rgba(248,80,0,.75)] transition hover:brightness-95 ${
                working ? "cursor-wait opacity-90" : ""
              }`}
            >
              {leaving ? (
                <>Opening {picked?.name.split(" · ")[0]}… <Loader2 className="h-4.5 w-4.5 animate-spin" /></>
              ) : busy ? (
                <>Signing you in… <Loader2 className="h-4.5 w-4.5 animate-spin" /></>
              ) : (
                <>
                  {picked ? `Sign in to ${picked.name.split(" · ")[0]}` : "Sign In"}
                  <ArrowRight className="h-4.5 w-4.5" />
                </>
              )}
            </button>

            <p className="mt-3 text-center text-xs text-slate-400">
              {picked
                ? `Signs you straight in to the ${picked.name.split(" · ")[0]} — no second login.`
                : "Staff of every kind — teachers, accounts, library — use the Staff Portal."}
            </p>

            <div className="mt-6 border-t border-slate-100 pt-4 text-center text-sm">
              <p className="text-slate-500">
                No credentials yet?{" "}
                <a href="/#contact" className="font-semibold text-brand-600 hover:text-brand-700">
                  Talk to us
                </a>{" "}
                — or ask your school administrator.
              </p>
            </div>
          </>
        )}
      </form>

      <p className="mt-6 flex items-center justify-center gap-2 text-center text-xs text-slate-400">
        <ShieldCheck className="h-4 w-4 shrink-0 text-brand-500" />
        Your data is secure with {site.name}. We never share your information.
      </p>

      <p className="mt-4 text-center text-sm text-slate-500">
        Just looking?{" "}
        <a href="/demo" className="font-semibold text-brand-600 hover:text-brand-700">
          <PlayCircle className="inline h-3.5 w-3.5" /> Try the live demo
        </a>
      </p>
    </div>
  );
}
