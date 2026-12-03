"use client";

/**
 * PortalLoginCard — the single, shared login screen used by every portal app so
 * the sign-in looks identical to the website's demo login gate. Presentational:
 * the consuming app wires real auth (useAuth().login) via the props below.
 */

import * as React from "react";
import { ArrowLeft, ArrowUpRight, Eye, EyeOff, Loader2, Lock, Mail, School, ShieldCheck } from "lucide-react";

export type PortalMembership = { school_id: string; school_name: string; role: string };

export function PortalLoginCard({
  name,
  role,
  icon,
  tile,
  email,
  onEmail,
  password,
  onPassword,
  onSubmit,
  busy,
  error,
  demoEmail,
  demoPassword = "skolar123",
  demo = true,
  backHref,
  footerNote,
  needsSchool = false,
  memberships = [],
  onChooseSchool,
  onForgot,
  schoolName,
  autoSigningIn = false,
  onRetryAuto,
  onCancelAuto,
  signInAt,
}: {
  name: string;
  role: string;
  icon: React.ReactNode;
  tile: string; // gradient classes shared by the icon tile + Sign In button
  email: string;
  onEmail: (v: string) => void;
  password: string;
  onPassword: (v: string) => void;
  onSubmit: (e: React.FormEvent) => void;
  busy?: boolean;
  error?: string;
  demoEmail: string;
  demoPassword?: string;
  /**
   * Is this the demo door or the real one?
   *
   * The hub's /login lands here with `?direct=1` — somebody signing in to their
   * own school. Everything that makes this card a demo gate is wrong for them:
   * a seeded credential printed under the form is a security smell at best and
   * an invitation at worst, and "open the demo" is not what they came to do.
   * False strips all of it and leaves an ordinary sign-in.
   */
  demo?: boolean;
  backHref?: string;
  footerNote?: string;
  needsSchool?: boolean;
  memberships?: PortalMembership[];
  onChooseSchool?: (schoolId: string) => void;
  // When provided, shows a "Forgot password?" link that emails a new temp password.
  // Receives the entered email and resolves with a message to show the user.
  onForgot?: (email: string) => Promise<string>;
  // When this portal is served from a per-school subdomain (green-valley.skolarbot.com),
  // the resolved school name — shown as a banner so it's clear which school you sign in to.
  schoolName?: string;
  // Arriving from the demo hub, which signs in on its own. Show that it is
  // happening instead of a form nobody is meant to fill.
  autoSigningIn?: boolean;
  // What to do when that sign-in fails. Without these the page fell back to
  // the full form, which is the second login screen the hub exists to avoid —
  // so a rate-limited or briefly-offline backend looked like being asked to
  // sign in twice.
  onRetryAuto?: () => void;
  onCancelAuto?: () => void;
  /**
   * Where sign-in actually happens — the website's card.
   *
   * Set this and the portal stops offering a login form of its own: there is
   * one sign-in for the platform and it is not here. What remains on this
   * route is the handoff panel below, the school chooser (which is not a
   * login), and the auto sign-in screen for arrivals from the hub.
   *
   * The form is not merely hidden behind a redirect. A redirect fires in an
   * effect, after the first paint, so the form would flash on the way past —
   * which is the exact second sign-in screen this is removing.
   */
  signInAt?: string;
}) {
  const [show, setShow] = React.useState(false);
  const [forgotBusy, setForgotBusy] = React.useState(false);
  const [forgotMsg, setForgotMsg] = React.useState("");

  async function handleForgot() {
    setForgotMsg("");
    if (!email.trim()) { setForgotMsg("Enter your email above, then tap Forgot password."); return; }
    if (!onForgot) return;
    setForgotBusy(true);
    try {
      setForgotMsg(await onForgot(email.trim()));
    } catch {
      setForgotMsg("Couldn't send a reset right now. Please try again.");
    } finally {
      setForgotBusy(false);
    }
  }

  // Coming in from the hub, the sign-in is already under way: the credentials
  // are known, the request is in flight, and this screen exists only for the
  // second or two it takes. Showing the form here was the second sign-in screen
  // in a two-screen demo — the one nobody was meant to fill in.
  //
  // Same ground and the same lock-up as the card it replaces, so the step reads
  // as the page settling rather than as a different page.
  if (autoSigningIn) {
    return (
      <section className="relative grid min-h-screen place-items-center overflow-hidden bg-gradient-to-br from-brand-50/70 via-white to-brand-50/40 px-6 py-20">
        <div className="pointer-events-none absolute -left-40 top-10 h-96 w-96 rounded-full bg-brand-300/20 blur-3xl" />
        <div className="pointer-events-none absolute -right-32 bottom-0 h-96 w-96 rounded-full bg-brand-200/30 blur-3xl" />
        <div className="relative flex flex-col items-center text-center">
          <img
            src={`${process.env.__NEXT_ROUTER_BASEPATH ?? ""}/skolarbot-lockup.png`}
            alt="Skolar Bot — Education. Empowered."
            className="h-auto w-48"
          />
          <span className={`mt-8 grid h-14 w-14 place-items-center rounded-2xl ${tile} text-white shadow-sm`}>
            {icon}
          </span>
          <p className="mt-5 text-lg font-bold text-ink-900">{name}</p>
          <p className="mt-1 flex items-center gap-2 text-sm text-slate-500">
            {error ? null : <Loader2 className="h-4 w-4 animate-spin" />}
            {error ? "Could not sign you in" : "Signing you in…"}
          </p>
          {error ? (
            <div className="mt-6 w-full max-w-sm">
              <p className="rounded-xl bg-rose-50 px-4 py-2.5 text-center text-sm text-rose-700">
                {error}
              </p>
              {/* Stay here rather than dropping to the form. The commonest
                  cause is the login rate limit — five tries in a window — and
                  the answer to that is to wait a moment and press again, not
                  to retype credentials that were already correct. */}
              <div className="mt-3 flex items-center justify-center gap-3">
                {onRetryAuto ? (
                  <button
                    type="button"
                    onClick={onRetryAuto}
                    className={`inline-flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold text-white ${tile}`}
                  >
                    Try again
                  </button>
                ) : null}
                {signInAt ? (
                  // "Sign in manually" would be a lie when this portal has no
                  // form of its own: the way in is the website's card.
                  <a
                    href={signInAt}
                    className="text-sm font-semibold text-slate-500 underline-offset-2 hover:text-brand-600 hover:underline"
                  >
                    Go to sign in
                  </a>
                ) : onCancelAuto ? (
                  <button
                    type="button"
                    onClick={onCancelAuto}
                    className="text-sm font-semibold text-slate-500 underline-offset-2 hover:text-brand-600 hover:underline"
                  >
                    Sign in manually
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section className="relative grid min-h-screen place-items-center overflow-hidden bg-gradient-to-br from-brand-50/70 via-white to-brand-50/40 px-6 py-20">
      <div className="pointer-events-none absolute -left-40 top-10 h-96 w-96 rounded-full bg-brand-300/20 blur-3xl" />
      <div className="pointer-events-none absolute -right-32 bottom-0 h-96 w-96 rounded-full bg-brand-200/30 blur-3xl" />

      <div className="relative w-full max-w-md">
        {backHref && (
          <a href={backHref} className="mb-6 inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 transition hover:text-brand-600">
            <ArrowLeft className="h-4 w-4" /> {demo ? "All portals" : "Choose another portal"}
          </a>
        )}

        <div className="rounded-3xl border border-slate-100 bg-white p-8 shadow-xl">
          {/* Skolar Bot brand — prefix the basePath so the logo resolves when a
              portal is served under a path (green-valley.skolarbot.com/app). The
              ?? "" guard keeps the default (root) build byte-for-byte unchanged. */}
          <div className="mb-6 flex flex-col items-center">
            {/* Tagline is part of the artwork; nothing is added under it. */}
            <img src={`${process.env.__NEXT_ROUTER_BASEPATH ?? ""}/skolarbot-lockup.png`} alt="Skolar Bot — Education. Empowered." className="h-auto w-44" />
          </div>
          {/* Portal identity */}
          <div className="flex items-center gap-3">
            <span className={`grid h-14 w-14 shrink-0 place-items-center rounded-2xl ${tile} text-white shadow-sm`}>{icon}</span>
            <div>
              <h1 className="text-xl font-bold text-ink-900">{name}</h1>
              <p className="text-sm text-slate-500">{role}</p>
            </div>
          </div>

          {schoolName && (
            <div className="mt-4 flex items-center gap-2 rounded-xl border border-brand-100 bg-brand-50/70 px-3 py-2.5">
              <School className="h-4 w-4 shrink-0 text-brand-600" />
              <p className="text-sm text-ink-700">
                Signing in to <span className="font-semibold text-brand-800">{schoolName}</span>
              </p>
            </div>
          )}

          {signInAt && !needsSchool ? (
            <div className="mt-6">
              <p className="text-sm text-ink-700">
                Sign in on the Skolar Bot sign-in page — one sign-in opens every
                portal, so this one has none of its own.
              </p>
              <a
                href={signInAt}
                className={`mt-5 inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl ${tile} text-sm font-semibold text-white shadow-sm transition hover:brightness-95`}
              >
                Go to sign in <ArrowUpRight className="h-4 w-4" />
              </a>
            </div>
          ) : needsSchool ? (
            <div className="mt-6">
              <p className="text-sm font-semibold text-ink-900">Choose your school</p>
              <div className="mt-3 space-y-3">
                {memberships.map((m) => (
                  <button
                    key={m.school_id}
                    type="button"
                    disabled={busy}
                    onClick={() => onChooseSchool?.(m.school_id)}
                    className="flex w-full items-center gap-3 rounded-xl border border-slate-200 p-4 text-left transition hover:border-brand-300 hover:bg-brand-50 disabled:opacity-60"
                  >
                    <School className="h-5 w-5 text-brand-600" />
                    <span className="font-medium text-ink-800">{m.school_name}</span>
                    <span className="ml-auto text-xs capitalize text-slate-400">{m.role}</span>
                  </button>
                ))}
              </div>
              {/* A refused school (closed, or the membership gone) says why
                  here; the form, where errors were shown, is not on screen. */}
              {error && <p role="alert" className="mt-3 text-sm font-medium text-red-600">{error}</p>}
            </div>
          ) : (
            <>
              <p className="mt-6 text-sm text-ink-700">
                {demo ? `Sign in to open the ${name} demo.` : `Sign in to your ${name} account.`}
              </p>

              <form onSubmit={onSubmit} className="mt-5 space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-500">Email</label>
                  <div className="relative">
                    <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => onEmail(e.target.value)}
                      placeholder="you@school.edu"
                      className="w-full rounded-xl border border-slate-200 py-2.5 pl-10 pr-4 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-500">Password</label>
                  <div className="relative">
                    <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type={show ? "text" : "password"}
                      value={password}
                      onChange={(e) => onPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full rounded-xl border border-slate-200 py-2.5 pl-10 pr-10 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
                    />
                    <button type="button" onClick={() => setShow((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-ink-700" aria-label={show ? "Hide password" : "Show password"}>
                      {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                </div>

                {onForgot && (
                  <div className="flex justify-end -mt-1">
                    <button type="button" onClick={handleForgot} disabled={forgotBusy}
                      className="text-xs font-semibold text-brand-600 transition hover:text-brand-700 disabled:opacity-60">
                      {forgotBusy ? "Sending…" : "Forgot password?"}
                    </button>
                  </div>
                )}

                {forgotMsg && <p className="text-xs font-medium text-brand-700">{forgotMsg}</p>}
                {error && <p className="text-sm font-medium text-red-600">{error}</p>}

                <button
                  type="submit"
                  disabled={busy}
                  className={`inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl ${tile} text-sm font-semibold text-white shadow-sm transition hover:opacity-95 disabled:opacity-60`}
                >
                  {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Signing in…</> : <>Sign In <ArrowUpRight className="h-4 w-4" /></>}
                </button>
              </form>

              {/* Only on the demo door. A real sign-in must never print a
                  working credential under its own password box. */}
              {demo ? (
                <div className="mt-5 rounded-xl border border-brand-100 bg-brand-50/60 p-3.5 text-xs text-ink-700">
                  <p className="flex items-center gap-1.5 font-semibold text-brand-700"><ShieldCheck className="h-3.5 w-3.5" /> Demo credentials (pre-filled)</p>
                  <p className="mt-1.5 font-mono text-[11px] text-slate-500">{demoEmail} · {demoPassword}</p>
                </div>
              ) : (
                <p className="mt-5 flex items-start gap-1.5 text-xs text-slate-400">
                  <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0 text-brand-500" />
                  Your school issued these credentials. Lost them? Ask your school administrator.
                </p>
              )}
            </>
          )}
        </div>

        {/* The old default said "this is a demo login gate" on every portal,
            including the one a school signs in to. The note follows the door. */}
        {(footerNote ?? (demo ? "This is a demo login gate — no real account is required." : "")) ? (
          <p className="mt-5 text-center text-xs text-slate-400">
            {footerNote ?? "This is a demo login gate — no real account is required."}
          </p>
        ) : null}
      </div>
    </section>
  );
}
