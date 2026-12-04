"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, LazyMotion, MotionConfig, domAnimation, m, useReducedMotion } from "motion/react";
import {
  AlertCircle, ArrowLeft, ArrowRight, Eye, EyeOff, KeyRound, LayoutGrid, Loader2, Lock, School, ShieldCheck,
  Smartphone, User, UserRound, Users,
} from "lucide-react";
import type { ReactNode } from "react";
import { QRCodeSVG } from "qrcode.react";
import { LOGIN_ERRORS, PORTAL_REFUSAL, loginErrorMessage, portalUrl, safeReturnPath } from "@skolar/ui";
import { portals, type Portal } from "@/lib/portals";
import { SLUG, SUBDOMAINS, schoolOrigin, siteOfHost, type Site } from "@/lib/sites";
import { PortalTile, TONES, field } from "@/components/login-ui";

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
type Membership = { role: string; status: string; school_name?: string; school_status?: string; school_slug?: string };
/** A portal at one school: on the platform's own address, sign-in sends you to the school's. */
type Option = Portal & { school?: { slug: string; name: string } };
type Me = { full_name: string | null; email: string; is_superadmin: boolean };
/** A signed-in reply from /api/hub-login. */
type Signed = { pair: Pair; me: Me; memberships: Membership[]; portalUrls: Record<string, string> | null; server?: string | null };
/** A right password for an account that also needs its authenticator code. */
type SecondFactor = {
  challenge: string;
  setup: boolean;
  server: string | null;
  /** setup: the new authenticator, for the QR code and for typing in by hand. */
  secret?: string;
  uri?: string;
};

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

/** A portal's path ("/app"), whatever form its configured address takes. */
function portalPath(p: Portal): string {
  return p.href.startsWith("/") ? p.href : new URL(p.href).pathname;
}

/**
 * Every school at its own address (lib/sites.ts): from the platform's sign-in,
 * tie this session to the chosen school (/api/hub-bind, server-side), then open
 * its portal at the school's address. The session made here is spent doing so.
 */
async function goToSchool(option: Option, pair: Pair, server: string | null, email: string) {
  const school = option.school!;
  const bound = await call<Pair>("/api/hub-bind", {
    method: "POST",
    body: JSON.stringify({ refresh_token: pair.refresh_token, school_slug: school.slug, server, email }),
  });
  const hash = new URLSearchParams({ handoff: bound.access_token, refresh: bound.refresh_token });
  window.location.href = `${schoolOrigin(school.slug)}${portalPath(option)}/dashboard#${hash.toString()}`;
}

/** Each active membership's portal, at its school. */
function schoolOptions(memberships: Membership[]): Option[] {
  const out: Option[] = [];
  for (const m of memberships) {
    const portal = m.status === "active" ? ALL_PORTALS.find((p) => p.slug === PORTAL_FOR_ROLE[m.role]) : undefined;
    if (!portal || portal.slug === "super-admin" || !m.school_slug) continue;
    if (out.some((o) => o.slug === portal.slug && o.school?.slug === m.school_slug)) continue;
    out.push({ ...portal, school: { slug: m.school_slug, name: m.school_name || m.school_slug } });
  }
  return out;
}

// ── The card's look ─────────────────────────────────────────────────────────
// Brand tokens only (@skolar/config/tailwind): blue for links and focus, the
// orange accent for the one action on each step, navy ink for text.

/** Lucide's default is 24px; the form's icons are 18px. (Tailwind has no h-4.5.) */
const icon = "size-[18px] shrink-0";
const fieldIcon = `pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 ${icon}`;
const label = "block text-sm font-semibold text-slate-700";
/** A field the error is about: a red edge as well as the message under it. */
const invalid = "aria-[invalid=true]:border-rose-300 aria-[invalid=true]:focus:ring-rose-50";
const primary =
  "mt-6 inline-flex h-13 w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 text-base font-semibold text-white shadow-[0_16px_36px_-16px_rgba(248,80,0,.75)] transition-[transform,filter,box-shadow] duration-150 ease-out hover:brightness-95 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent-200 active:scale-[.97] active:duration-75 disabled:cursor-wait disabled:opacity-70 disabled:active:scale-100";
const link =
  "rounded-md font-semibold text-brand-600 transition-colors duration-150 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300 focus-visible:ring-offset-2";
const back = `${link} mt-5 inline-flex items-center gap-1.5 self-start text-sm`;

// ── Motion ──────────────────────────────────────────────────────────────────
// frontend-atlas "Tech snappy" preset (motion-principles #21): short, out-quint,
// small travel. Sign-in is product UI: one entrance, one step change, no more.
const MOTION = {
  ease: [0.22, 1, 0.36, 1] as const, // out-quint
  step: 0.32, // s, the card resizing between steps
  enter: 0.24, // s, a step coming in; it leaves in 0.75x that
  distance: 6, // px
};

/**
 * The page's one entrance, in CSS: it runs from the first paint, before the
 * page's JavaScript has loaded, so the card is never hidden waiting for it.
 * Reduced motion keeps the fade and drops the travel.
 */
const enter =
  "animate-in fade-in slide-in-from-bottom-1.5 fill-mode-both duration-500 [animation-timing-function:cubic-bezier(0.22,1,0.36,1)] motion-reduce:slide-in-from-bottom-0";

/**
 * The panel's surface: brand navy with two static pools of the brand blues
 * (frontend-atlas backgrounds #1, dark variant: pools darker than the text over
 * them) and a still grain tile on top (#3) so the gradient does not band.
 */
const MESH = [
  "radial-gradient(60% 55% at 88% 8%, rgba(0, 84, 248, 0.55), transparent 70%)", // brand-600, top right
  "radial-gradient(60% 60% at 6% 100%, rgba(0, 54, 170, 0.8), transparent 72%)", // brand-700, bottom left
  "radial-gradient(40% 40% at 40% 45%, rgba(26, 108, 248, 0.16), transparent 70%)", // brand-500, a lift behind the headline
].join(", ");
const GRAIN =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='256' height='256'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.8' numOctaves='3' stitchTiles='stitch'/%3E%3CfeColorMatrix type='saturate' values='0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E\")";

/**
 * The card's body between steps (password -> authenticator code -> portal
 * choice). The card's height follows its content on a zero-bounce spring and
 * the new step comes in as the old one leaves, so the card changes rather than
 * jumps. Height is animated on a wrapper (not a scale), so text never
 * stretches; it clips only while it moves, so focus rings are not cut off.
 */
function StepFrame({ step, children }: { step: string; children: ReactNode }) {
  const reduce = useReducedMotion();
  const inner = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | "auto">("auto");
  const [moving, setMoving] = useState(false);

  useLayoutEffect(() => {
    const el = inner.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setHeight(el.offsetHeight));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const travel = reduce ? 0 : MOTION.distance;
  return (
    <m.div
      initial={false}
      animate={{ height }}
      transition={reduce ? { duration: 0 } : { type: "spring", visualDuration: MOTION.step, bounce: 0 }}
      onAnimationStart={() => setMoving(true)}
      onAnimationComplete={() => setMoving(false)}
      // Clip only the bottom edge, the one that moves: overflow-hidden would also
      // cut the tiles' rings and the fields' focus rings at the sides.
      className={moving ? "[clip-path:inset(-12px_-12px_0_-12px)]" : undefined}
    >
      <div ref={inner} className="flex flex-col">
        <AnimatePresence mode="wait" initial={false}>
          <m.div
            key={step}
            className="flex flex-col"
            initial={{ opacity: 0, y: travel, filter: reduce ? "blur(0px)" : "blur(2px)" }}
            animate={{ opacity: 1, y: 0, filter: "blur(0px)", transitionEnd: { filter: "none" } }}
            exit={{ opacity: 0, y: -travel / 2, transition: { duration: MOTION.enter * 0.75, ease: MOTION.ease } }}
            transition={{ duration: MOTION.enter, ease: MOTION.ease }}
          >
            {children}
          </m.div>
        </AnimatePresence>
      </div>
    </m.div>
  );
}

/** A message the visitor must read: announced, and tied to the field it is about. */
function Alert({ id, children }: { id?: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className="mt-4 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm leading-snug text-rose-700">
      <AlertCircle aria-hidden className="mt-px size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/**
 * The left half from lg up: who this sign-in is for, on the brand's navy. The
 * lockup's lettering is navy too, so here the mark sits on a white tile and the
 * name is set as text. Phones get the lockup above the card instead.
 */
function BrandPanel({ site, schoolName }: { site: Site; schoolName: string | null | undefined }) {
  const admin = site.kind === "admin";
  const headline = admin
    ? "Skolar administrators"
    : site.kind === "school" && schoolName
      ? `Welcome to ${schoolName}`
      : "Your whole school, one sign-in.";
  const lede = admin
    ? "For the platform's administrators. Schools sign in at their own address."
    : "Sign in once and we open the portal your account belongs to.";
  return (
    <aside
      className="relative hidden overflow-hidden bg-brand-900 p-12 text-white lg:flex lg:flex-col lg:justify-between xl:p-16"
      style={{ backgroundImage: MESH }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-[0.07] [background-size:256px_256px]"
        style={{ backgroundImage: GRAIN }}
      />

      <div className={`relative flex items-center gap-3 ${enter} [animation-delay:60ms]`}>
        <span className="grid size-12 place-items-center rounded-2xl bg-white shadow-lift-sm">
          <img src="/skolarbot-mark-portal.png" width={384} height={384} alt="" className="size-8" />
        </span>
        <span>
          <span className="block text-lg font-bold tracking-tight">Skolar Bot</span>
          <span className="block text-[11px] font-semibold uppercase tracking-[0.2em] text-brand-100">Education. Empowered.</span>
        </span>
      </div>

      <div className={`relative max-w-md ${enter} [animation-delay:120ms]`}>
        <h2 className="text-balance text-4xl font-bold leading-[1.15] tracking-tight xl:text-[2.75rem]">{headline}</h2>
        <p className="mt-4 text-pretty text-base leading-relaxed text-brand-100">{lede}</p>
        {admin ? null : (
          <ul className="mt-10 space-y-5">
            {[
              { Icon: Users, text: "Principals, staff, students and parents all sign in here." },
              { Icon: LayoutGrid, text: "One account, the right portal: no addresses to remember." },
            ].map(({ Icon, text }) => (
              <li key={text} className="flex items-start gap-3.5">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-white/10 ring-1 ring-white/15">
                  <Icon aria-hidden className="size-5 text-brand-100" />
                </span>
                <span className="pt-2 text-[15px] leading-snug text-white/90">{text}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <p className={`relative flex items-center gap-2 text-sm text-brand-100 ${enter} [animation-delay:180ms]`}>
        <ShieldCheck aria-hidden className={icon} />
        Your data is secure with us. We never share your information.
      </p>
    </aside>
  );
}

export function RealLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Set when one account can open more than one portal — the visitor picks.
  // `refusal` is set when it follows the portal they asked for turning them away.
  const [choice, setChoice] = useState<{ pair: Pair; name: string; options: Option[]; portalUrls: Record<string, string> | null; server: string | null; refusal?: string } | null>(null);
  // Which address this page is on (lib/sites.ts); "other" while that is off.
  // Read after mount: the server render cannot know the visitor's host.
  const [site, setSite] = useState<Site>({ kind: "other", slug: null });
  // The school whose address this is: undefined while loading, null if none.
  const [schoolName, setSchoolName] = useState<string | null | undefined>(undefined);
  const [code, setCode] = useState("");
  // Set once the password is right for an account that needs its authenticator.
  const [mfa, setMfa] = useState<SecondFactor | null>(null);
  const [otp, setOtp] = useState("");
  // Caps Lock, read from the password field's key events: a wrong password with
  // it on reads as a forgotten one.
  const [caps, setCaps] = useState(false);

  // The portal the visitor was trying to open (/app sends ?portal=principal).
  // Set, sign-in opens that portal or refuses — it never quietly opens another.
  const [wanted, setWanted] = useState<Portal | null>(null);
  // An app on this origin to come back to (/login?portal=student&next=/maths-10/).
  const [next, setNext] = useState<string | null>(null);

  useEffect(() => {
    if (!SUBDOMAINS) return;
    const here = siteOfHost(window.location.host);
    setSite(here);
    if (here.kind !== "school") return;
    fetch(`/api/tenancy/schools/by-slug/${encodeURIComponent(here.slug!)}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ name: string }>) : null))
      .then((s) => setSchoolName(s?.name ?? null))
      .catch(() => setSchoolName(null));
  }, []);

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

  /** A school code typed on the platform's sign-in: that school's own page. */
  function goToCode() {
    const slug = code.trim().toLowerCase();
    if (!SLUG.test(slug)) {
      setError("Enter your school's code: letters, digits and hyphens, as in green-valley.");
      return;
    }
    window.location.href = `${schoolOrigin(slug)}/login`;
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
      const reply = await call<Signed | { mfa: { challenge: string; setup: boolean }; server: string | null }>(
        "/api/hub-login",
        { method: "POST", body: JSON.stringify({ email: email.trim(), password }) },
      );
      if ("mfa" in reply) {
        await startSecondFactor({ ...reply.mfa, server: reply.server ?? null });
        return;
      }
      await proceed(reply);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed. Please try again.");
      setBusy(false);
    }
  }

  /** The password was right; now the authenticator (a new one, the first time). */
  async function startSecondFactor(step: SecondFactor) {
    if (step.setup) {
      const { setup } = await call<{ setup: { secret: string; otpauth_uri: string } }>("/api/hub-login", {
        method: "POST",
        body: JSON.stringify({ challenge: step.challenge, setup: true, server: step.server, email: email.trim() }),
      });
      step = { ...step, secret: setup.secret, uri: setup.otpauth_uri };
    }
    setPassword("");
    setOtp("");
    setMfa(step);
    setBusy(false);
  }

  /** Back to the start, when the five minutes are up or it is someone else. */
  function forgetSecondFactor() {
    setMfa(null);
    setOtp("");
    setPassword("");
    setError("");
  }

  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    if (!mfa) return;
    if (!/^\d{6}$/.test(otp.replace(/\s+/g, ""))) {
      setError("Enter the 6-digit code from your authenticator app.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const signed = await call<Signed>("/api/hub-login", {
        method: "POST",
        body: JSON.stringify({ challenge: mfa.challenge, code: otp, server: mfa.server, email: email.trim() }),
      });
      await proceed(signed);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Sign-in failed. Please try again.";
      if (/expired/i.test(message)) forgetSecondFactor();
      setOtp("");
      setError(message);
      setBusy(false);
    }
  }

  /** Signed in: open the portal this account belongs in (or let them choose). */
  async function proceed({ pair, me, memberships, portalUrls, server = null }: Signed) {
    {
      // The platform's own address: nobody works here. Send them on to their
      // school's address, choosing first if they belong to several. (A school on
      // another server keeps that server's own portal addresses, as before.)
      if (site.kind === "platform" && !portalUrls) {
        let options = schoolOptions(memberships);
        if (wanted) options = options.filter((o) => o.slug === wanted.slug);
        if (options.length === 0) {
          throw new Error(
            (wanted ? refusalFor(wanted.slug, memberships) : blockedReason(memberships)) ??
              "This account has no active role in any school. Ask your school administrator for access.",
          );
        }
        if (options.length === 1) {
          await goToSchool(options[0]!, pair, server, email.trim());
          return;
        }
        setChoice({ pair, name: me.full_name || me.email, options, portalUrls, server });
        setBusy(false);
        return;
      }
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
          setChoice({ pair, name: me.full_name || me.email, options, portalUrls, server, refusal });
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
      setChoice({ pair, name: me.full_name || me.email, options, portalUrls, server });
      setBusy(false);
    }
  }

  const eyebrow = choice ? "Choose a portal" : mfa ? "Two-step sign-in" : site.kind === "admin" ? "Administrators" : "Sign in";
  const heading =
    site.kind === "school" ? schoolName || "School ERP" : site.kind === "admin" ? "Skolar administrators" : "School ERP";
  const intro =
    site.kind === "school" && schoolName === null
      ? "No school uses this address. Check the address your school gave you."
      : site.kind === "admin"
        ? "For the platform's administrators. Schools sign in at their own address."
        : wanted
          ? `Sign in to open the ${portalLabel(wanted)}.`
          : site.kind === "school"
            ? `Sign in with the account ${schoolName || "your school"} gave you.`
            : "Sign in with the account your school gave you. We open your portal.";
  // The error, when there is one, describes the fields of the step showing it.
  const described = error ? { "aria-invalid": true, "aria-describedby": "login-error" } : {};

  // Which body the card shows; StepFrame animates between them.
  const step = choice ? "choice" : mfa ? "mfa" : "password";

  return (
    // Motion's DOM-animation features only (LazyMotion + m): the smallest
    // bundle that can animate height and presence. reducedMotion="user" drops
    // the travel when the visitor asks for less motion.
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">
        <div className="grid min-h-screen lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
          <BrandPanel site={site} schoolName={schoolName} />

          <div className="flex flex-col px-4 py-10 sm:px-6 sm:py-14 lg:px-12">
            <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center">
              <img
                src="/skolarbot-lockup.webp"
                width={1683}
                height={344}
                decoding="async"
                alt="Skolar Bot"
                className={`mx-auto mb-8 h-auto w-52 max-w-[70%] lg:hidden ${enter}`}
              />

              {/* ── School ERP: a real account ── */}
              <form
                onSubmit={mfa && !choice ? submitCode : submit}
                noValidate
                className={`flex flex-col rounded-3xl border border-slate-200/70 bg-white p-6 shadow-lift sm:p-8 ${enter}`}
              >
                <p className="inline-flex items-center gap-1.5 self-start rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">
                  {mfa && !choice ? <Smartphone aria-hidden className="size-3.5" /> : <Lock aria-hidden className="size-3.5" />}
                  {eyebrow}
                </p>
                <h1 className="mt-3 text-balance text-2xl font-bold tracking-tight text-ink-900">{heading}</h1>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-500">{intro}</p>

                <StepFrame step={step}>
                  {choice ? (
                    <>
                      {choice.refusal ? <Alert>{choice.refusal}</Alert> : null}
                      <p className="mt-5 text-sm text-slate-700">
                        Signed in as <span className="font-semibold text-ink-900">{choice.name}</span>. Where do you want to go?
                      </p>
                      <div className="mt-4 grid grid-cols-2 gap-3">
                        {choice.options.map((p) => (
                          <PortalTile
                            key={`${p.slug}:${p.school?.slug ?? ""}`}
                            title={p.name.split(" · ")[0]!}
                            caption={p.school?.name ?? p.role}
                            icon={p.slug === "principal" ? <School className="size-5" /> : p.slug === "super-admin" ? <ShieldCheck className="size-5" /> : <UserRound className="size-5" />}
                            tone={TONES[Math.max(0, portals.findIndex((x) => x.slug === p.slug)) % TONES.length]!}
                            selected={false}
                            onPick={() => {
                              if (!p.school) return open(p, choice.pair, choice.portalUrls, next);
                              setBusy(true);
                              goToSchool(p, choice.pair, choice.server, email.trim()).catch((err) => {
                                setChoice(null);
                                setPassword("");
                                setError(err instanceof Error ? err.message : "Sign-in failed. Please try again.");
                                setBusy(false);
                              });
                            }}
                          />
                        ))}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setChoice(null);
                          setPassword("");
                        }}
                        className={back}
                      >
                        <ArrowLeft aria-hidden className="size-4" /> Use a different account
                      </button>
                    </>
                  ) : mfa ? (
                    <>
                      {mfa.setup ? (
                        <>
                          <p className="mt-5 text-sm leading-relaxed text-slate-700">
                            <span className="font-semibold text-ink-900">Set up two-step sign-in.</span> Scan this with
                            Google Authenticator, Microsoft Authenticator or any authenticator app. It then shows a new
                            6-digit code every 30 seconds.
                          </p>
                          {mfa.uri ? (
                            <div className="mt-4 flex justify-center">
                              <div className="rounded-2xl border border-slate-200 bg-white p-3 shadow-lift-sm">
                                <QRCodeSVG value={mfa.uri} size={184} level="M" aria-label="QR code for your authenticator app" />
                              </div>
                            </div>
                          ) : null}
                          {mfa.secret ? (
                            <p className="mt-3 text-center text-xs leading-relaxed text-slate-500">
                              Can&apos;t scan it? Add this key by hand:{" "}
                              <code className="select-all break-all rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[13px] text-ink-900">
                                {mfa.secret.replace(/(.{4})/g, "$1 ").trim()}
                              </code>
                            </p>
                          ) : null}
                        </>
                      ) : (
                        <p className="mt-5 text-sm text-slate-700">
                          Enter the 6-digit code your authenticator app shows for this account.
                        </p>
                      )}

                      <label className={`mt-5 ${label}`} htmlFor="login-otp">
                        {mfa.setup ? "Code from the app" : "Authenticator code"}
                      </label>
                      <div className="relative mt-1.5">
                        <Smartphone aria-hidden className={fieldIcon} />
                        <input
                          id="login-otp"
                          inputMode="numeric"
                          autoComplete="one-time-code"
                          autoFocus
                          maxLength={7}
                          value={otp}
                          onChange={(e) => {
                            setOtp(e.target.value.replace(/[^\d ]/g, ""));
                            setError("");
                          }}
                          placeholder="123 456"
                          {...described}
                          className={`${field} ${invalid} text-base tracking-[0.3em]`}
                        />
                      </div>

                      {error ? <Alert id="login-error">{error}</Alert> : null}

                      <button type="submit" disabled={busy} aria-busy={busy} className={primary}>
                        {busy ? (
                          <>
                            <Loader2 aria-hidden className={`${icon} animate-spin`} /> Checking…
                          </>
                        ) : (
                          <>
                            {mfa.setup ? "Turn on and sign in" : "Verify"} <ArrowRight aria-hidden className={icon} />
                          </>
                        )}
                      </button>
                      <button type="button" onClick={forgetSecondFactor} className={back}>
                        <ArrowLeft aria-hidden className="size-4" /> Use a different account
                      </button>
                    </>
                  ) : (
                    <>
                      <label className={`mt-6 ${label}`} htmlFor="login-email">
                        Email
                      </label>
                      <div className="relative mt-1.5">
                        <User aria-hidden className={fieldIcon} />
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
                          {...described}
                          className={`${field} ${invalid}`}
                        />
                      </div>

                      <div className="mt-4 flex items-baseline justify-between gap-3">
                        <label className={label} htmlFor="login-password">
                          Password
                        </label>
                        <a href="/forgot-password" className={`${link} text-sm`}>
                          Forgot password?
                        </a>
                      </div>
                      <div className="relative mt-1.5">
                        <Lock aria-hidden className={fieldIcon} />
                        <input
                          id="login-password"
                          type={show ? "text" : "password"}
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => {
                            setPassword(e.target.value);
                            setError("");
                          }}
                          onKeyDown={(e) => setCaps(e.getModifierState("CapsLock"))}
                          onKeyUp={(e) => setCaps(e.getModifierState("CapsLock"))}
                          onBlur={() => setCaps(false)}
                          placeholder="Enter password"
                          {...described}
                          className={`${field} ${invalid} pr-14`}
                        />
                        <button
                          type="button"
                          onClick={() => setShow((v) => !v)}
                          aria-label={show ? "Hide password" : "Show password"}
                          aria-pressed={show}
                          className="absolute right-1.5 top-1/2 grid size-10 -translate-y-1/2 place-items-center rounded-lg text-slate-500 transition-colors duration-200 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
                        >
                          {show ? <EyeOff aria-hidden className={icon} /> : <Eye aria-hidden className={icon} />}
                        </button>
                      </div>
                      {caps ? (
                        <p className="mt-2 text-xs font-medium text-amber-700" aria-live="polite">
                          Caps Lock is on.
                        </p>
                      ) : null}

                      {error ? <Alert id="login-error">{error}</Alert> : null}

                      <button type="submit" disabled={busy} aria-busy={busy} className={primary}>
                        {busy ? (
                          <>
                            <Loader2 aria-hidden className={`${icon} animate-spin`} /> Signing in…
                          </>
                        ) : (
                          <>
                            Sign in <ArrowRight aria-hidden className={icon} />
                          </>
                        )}
                      </button>

                      {wanted ? (
                        <p className="mt-4 text-center text-sm text-slate-500">
                          Not the {portalLabel(wanted)}?{" "}
                          <button type="button" onClick={forgetWanted} className={link}>
                            Open my own portal instead
                          </button>
                        </p>
                      ) : site.kind === "admin" ? null : (
                        // The brand panel says this from lg up.
                        <p className="mt-4 text-center text-sm text-slate-500 lg:hidden">
                          Principals, staff, students and parents all sign in here.
                        </p>
                      )}

                      {site.kind === "platform" ? (
                        // Straight to a school's own sign-in page, for someone who knows
                        // its address. Not a <form>: this sits inside the sign-in form.
                        <div className="mt-6 border-t border-slate-100 pt-5">
                          <label className={label} htmlFor="school-code">
                            Or go to your school&apos;s sign-in page
                          </label>
                          <div className="mt-1.5 flex gap-2">
                            <div className="relative flex-1">
                              <School aria-hidden className={fieldIcon} />
                              <input
                                id="school-code"
                                value={code}
                                onChange={(e) => setCode(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key !== "Enter") return;
                                  e.preventDefault();
                                  goToCode();
                                }}
                                placeholder="School code, e.g. green-valley"
                                autoCapitalize="none"
                                className={field}
                              />
                            </div>
                            <button
                              type="button"
                              onClick={goToCode}
                              className="h-12 shrink-0 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-ink-800 transition-colors duration-200 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-300"
                            >
                              Go
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </>
                  )}
                </StepFrame>

                {/* Accounts are made by the school (or, for a school's principal,
                    by Skolar): there is no sign-up or contact page on this site. */}
                {site.kind === "admin" ? null : (
                  <p className="mt-6 flex items-center gap-2 border-t border-slate-100 pt-5 text-sm text-slate-500">
                    <KeyRound aria-hidden className="size-4 shrink-0" /> No account? Ask your school&apos;s office.
                  </p>
                )}
              </form>

              <p className={`mx-auto mt-6 flex max-w-[18rem] items-start gap-2 text-xs leading-relaxed text-slate-500 lg:hidden ${enter} [animation-delay:120ms]`}>
                <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-500" />
                <span>Your data is secure with us. We never share your information.</span>
              </p>
            </div>
          </div>
        </div>
      </MotionConfig>
    </LazyMotion>
  );
}
