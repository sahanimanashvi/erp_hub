"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Eye, EyeOff, KeyRound, Loader2, Lock, School, ShieldCheck, User, UserRound } from "lucide-react";
import { LOGIN_ERRORS, PORTAL_REFUSAL, loginErrorMessage, portalUrl, safeReturnPath } from "@skolar/ui";
import { portals, type Portal } from "@/lib/site";
import { PortalTile, TONES, field } from "@/components/PortalLogin";

/**
 * The real sign-in, for schools using the product — /demo is the showroom.
 *
 * The demo card cannot take a real account: it ignores what is typed and
 * opens the portal with ?auto=1, which signs the DEMO account in. This page
 * checks the password against the ERP here, reads which roles the account
 * holds, and opens the portal that role belongs to. Each portal is its own app
 * with its own session, so the tokens travel in the URL fragment (never sent to
 * a server) and the portal finishes the sign-in — see takeHubHandoff in
 * @skolar/ui.
 */

type Pair = { access_token: string; refresh_token: string };
type Membership = { role: string; status: string; school_name?: string; school_status?: string };
type Me = { full_name: string | null; email: string; is_superadmin: boolean };

/** Not on the public demo hub, but a real platform admin still signs in here. */
const superAdminPortal: Portal = {
  ...portals[0]!,
  slug: "super-admin",
  name: "Super Admin",
  role: "Platform Control Plane",
  href: process.env.NEXT_PUBLIC_SUPER_ADMIN_URL ?? "http://localhost:3005",
  localPort: 3005,
};

/** Which portal serves each membership role. Mirrors each portal's own filter. */
const PORTAL_FOR_ROLE: Record<string, string> = {
  principal: "principal",
  teacher: "teacher",
  staff: "teacher",
  librarian: "teacher",
  accountant: "teacher",
  hr: "teacher",
  student: "student",
  parent: "parent",
  admin: "super-admin",
};

const ALL_PORTALS = [...portals, superAdminPortal];

/** "Principal · School ERP" reads as "Principal Portal" in a sentence. */
function portalLabel(p: Portal): string {
  return p.slug === "principal" ? "Principal Portal" : p.name;
}

/**
 * Why an account's memberships are blocked, or null when nothing is. A closed
 * school says so (memberships/me reports the school's state as the
 * membership's status, and its own state as school_status). A school that is
 * open but suspended this person names the role and school, so they know whom
 * to ask — "no active role" read as a broken account.
 */
function blockedReason(memberships: Membership[]): string | null {
  const closed = (st: string) => memberships.find((m) => m.school_status === st || (!m.school_status && m.status === st));
  const shut = closed("suspended");
  if (shut) return shut.school_name ? `${shut.school_name} is suspended. Contact your school's administrator.` : LOGIN_ERRORS.school_suspended;
  const gone = closed("archived");
  if (gone) return gone.school_name ? `${gone.school_name} is no longer on Skolar. Contact your school's administrator.` : LOGIN_ERRORS.school_archived;
  const held = memberships.find((m) => m.status === "suspended");
  if (held) {
    return held.school_name
      ? `Your ${held.role} access at ${held.school_name} is suspended. Contact your school's administrator.`
      : LOGIN_ERRORS.membership_suspended;
  }
  return null;
}

/** Why an account cannot open the portal it asked for. */
function refusalFor(slug: string, memberships: Membership[]): string {
  return blockedReason(memberships) ?? LOGIN_ERRORS[PORTAL_REFUSAL[slug] ?? "sign_in_failed"];
}

/** The body the gateway sends with every error: `{ error: { message } }`. */
async function call<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(body?.error?.message || "Sign-in failed. Please try again.");
  }
  return (await res.json()) as T;
}

/** Portal slug -> the key a school server's portal addresses use. */
const SERVER_PORTAL_KEY: Record<string, string> = {
  principal: "principal", teacher: "teacher", student: "student", parent: "parent",
};

function open(portal: Portal, pair: Pair, portalUrls: Record<string, string> | null, next: string | null = null) {
  // A school on another server opens that server's portal; this site's own
  // server keeps portalUrl, which also maps localhost for development. The
  // super admin console always lives here, on the central server.
  const remote = portalUrls && portal.slug !== "super-admin" ? portalUrls[SERVER_PORTAL_KEY[portal.slug] ?? ""] : null;
  const target = (remote || portalUrl(portal.href, portal.localPort)).replace(/\/$/, "");
  const hash = new URLSearchParams({ handoff: pair.access_token, refresh: pair.refresh_token });
  // Back to the app that sent a student here (Maths 10), once the student
  // portal has kept the session. Only on this origin: a portal on another
  // server keeps its session there, where the app cannot read it.
  if (next && portal.slug === "student" && target.startsWith("/")) hash.set("next", next);
  window.location.href = `${target}/dashboard#${hash.toString()}`;
}

export function RealLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Set when one account can open more than one portal — the visitor picks.
  // `refusal` is set when it follows the portal they asked for turning them away.
  const [choice, setChoice] = useState<{ pair: Pair; name: string; options: Portal[]; portalUrls: Record<string, string> | null; refusal?: string } | null>(null);

  // The portal the visitor was trying to open (/app sends ?portal=principal).
  // Set, sign-in opens that portal or refuses — it never quietly opens another.
  const [wanted, setWanted] = useState<Portal | null>(null);
  // An app on this origin to come back to (/login?portal=student&next=/maths-10/).
  const [next, setNext] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    // A portal that could not finish a handed-over sign-in sends a CODE back.
    // Only text from LOGIN_ERRORS is ever shown: printing the address's own
    // text made this card say whatever a phishing link wanted it to.
    const reason = loginErrorMessage(params.get("error"));
    if (reason) setError(reason);
    const slug = params.get("portal");
    const portal = slug && slug in PORTAL_REFUSAL ? ALL_PORTALS.find((p) => p.slug === slug) : undefined;
    if (portal) setWanted(portal);
    setNext(safeReturnPath(params.get("next")));
  }, []);

  /** Back to the plain sign-in, which opens whichever portal the account has. */
  function forgetWanted() {
    setWanted(null);
    setError("");
    const url = new URL(window.location.href);
    url.searchParams.delete("portal");
    url.searchParams.delete("error");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError("Enter your email and password.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      // Server-side: it finds which school server holds this account, checks
      // the password there, and says where that server's portals are.
      const { pair, me, memberships, portalUrls } = await call<{
        pair: Pair; me: Me; memberships: Membership[]; portalUrls: Record<string, string> | null;
      }>("/api/hub-login", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const slugs = new Set(
        memberships.filter((m) => m.status === "active").map((m) => PORTAL_FOR_ROLE[m.role]).filter(Boolean),
      );
      if (me.is_superadmin) slugs.add("super-admin");
      const options = ALL_PORTALS.filter((p) => slugs.has(p.slug));
      if (wanted) {
        // Asked for one portal: open it, or say why not. Opening the account's
        // own portal instead read as being let in somewhere else, silently.
        if (!options.some((p) => p.slug === wanted.slug)) {
          const refusal = refusalFor(wanted.slug, memberships);
          if (options.length === 0) throw new Error(refusal);
          // The password was right and they do have a portal: name it, and let
          // them choose it, rather than leaving them at a refusal.
          setChoice({ pair, name: me.full_name || me.email, options, portalUrls, refusal });
          setBusy(false);
          return;
        }
        open(wanted, pair, portalUrls, next);
        return;
      }
      if (options.length === 0) {
        throw new Error(
          blockedReason(memberships) ??
            "This account has no active role in any school. Ask your school administrator for access.",
        );
      }
      if (options.length === 1) {
        open(options[0]!, pair, portalUrls, next);
        return;
      }
      setChoice({ pair, name: me.full_name || me.email, options, portalUrls });
      setBusy(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1040px]">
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

      <div className="mx-auto mt-7 max-w-[560px]">
        {/* ── School ERP: a real account ── */}
        <form
          onSubmit={submit}
          className="flex h-full flex-col rounded-3xl border border-slate-200/70 bg-gradient-to-b from-white to-slate-50 p-6 shadow-lift transition duration-300 hover:shadow-lift-lg sm:p-8"
        >
          <h2 className="text-xl font-bold text-ink-900">School ERP</h2>
          <p className="mt-1 text-sm text-slate-500">
            {wanted
              ? `Sign in to open the ${portalLabel(wanted)}.`
              : "Sign in with the account your school gave you. We open your portal."}
          </p>

          {choice ? (
            <>
              {choice.refusal ? (
                <p role="alert" className="mt-5 rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{choice.refusal}</p>
              ) : null}
              <p className="mt-5 text-sm text-slate-700">
                Signed in as <span className="font-semibold text-ink-900">{choice.name}</span>. Where do you want to go?
              </p>
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {choice.options.map((p) => (
                  <PortalTile
                    key={p.slug}
                    title={p.name.split(" · ")[0]!}
                    caption={p.role}
                    icon={p.slug === "principal" ? <School className="h-5 w-5" /> : p.slug === "super-admin" ? <ShieldCheck className="h-5 w-5" /> : <UserRound className="h-5 w-5" />}
                    tone={TONES[Math.max(0, portals.findIndex((x) => x.slug === p.slug)) % TONES.length]!}
                    selected={false}
                    onPick={() => open(p, choice.pair, choice.portalUrls, next)}
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  setChoice(null);
                  setPassword("");
                }}
                className="mt-4 self-start text-sm font-semibold text-brand-600 hover:text-brand-700"
              >
                Use a different account
              </button>
            </>
          ) : (
            <>
              <label className="mt-5 block text-sm font-semibold text-slate-700" htmlFor="login-email">
                Email
              </label>
              <div className="relative mt-1.5">
                <User className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
                <input
                  id="login-email"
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

              <label className="mt-4 block text-sm font-semibold text-slate-700" htmlFor="login-password">
                Password
              </label>
              <div className="relative mt-1.5">
                <Lock className="pointer-events-none absolute left-3.5 top-1/2 h-4.5 w-4.5 -translate-y-1/2 text-slate-400" />
                <input
                  id="login-password"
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

              <div className="mt-2 flex justify-end">
                <a href="/forgot-password" className="text-sm font-semibold text-brand-600 hover:text-brand-700">
                  Forgot password?
                </a>
              </div>

              {error ? (
                <p role="alert" className="mt-3 rounded-xl bg-rose-50 px-3.5 py-2.5 text-sm text-rose-700">{error}</p>
              ) : null}

              <button
                type="submit"
                disabled={busy}
                className="mt-5 inline-flex h-13 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 py-3.5 text-base font-semibold text-white shadow-[0_16px_36px_-16px_rgba(248,80,0,.75)] transition hover:brightness-95 disabled:opacity-70"
              >
                {busy ? (
                  <>
                    <Loader2 className="h-4.5 w-4.5 animate-spin" /> Signing in…
                  </>
                ) : (
                  <>
                    Sign In <ArrowRight className="h-4.5 w-4.5" />
                  </>
                )}
              </button>

              {wanted ? (
                <p className="mt-4 text-center text-xs text-slate-400">
                  Not the {portalLabel(wanted)}?{" "}
                  <button type="button" onClick={forgetWanted} className="font-semibold text-brand-600 hover:text-brand-700">
                    Open my own portal instead
                  </button>
                </p>
              ) : (
                <p className="mt-4 text-center text-xs text-slate-400">
                  Principals, staff, students and parents all sign in here.
                </p>
              )}
            </>
          )}

          <div className="mt-auto border-t border-slate-100 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <a href="/#contact" className="inline-flex items-center gap-1.5 font-semibold text-brand-600 hover:text-brand-700">
                <KeyRound className="h-4 w-4" /> Need access?
              </a>
              <a href="/demo" className="inline-flex items-center gap-1.5 text-slate-500 hover:text-ink-900">
                Try the live demo <ArrowRight className="h-4 w-4" />
              </a>
            </div>
          </div>
        </form>

      </div>

      <p className="mt-6 flex items-center justify-center gap-2 text-center text-xs text-slate-400">
        <ShieldCheck className="h-4 w-4 shrink-0 text-brand-500" />
        Your data is secure with us. We never share your information.
      </p>
    </div>
  );
}
