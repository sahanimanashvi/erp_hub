"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  hubUrl,
  hubAutoLoginRequested,
  onPortalLoginPage,
  rememberHubOrigin,
  clearHubAutoParam,
  takeHubHandoff,
  rememberDemoSession,
  forgetDemoSession,
  consumeSsoHandoff,
  SignInError,
  signInErrorCode,
  type LoginErrorCode,
} from "@skolar/ui";
import { api, setAccessToken, setUnauthorizedHandler, type MyMembership, type UserOut } from "@skolar/api";

type Status = "loading" | "unauthenticated" | "needs-school" | "authenticated";

interface AuthContextValue {
  status: Status;
  user: UserOut | null;
  memberships: MyMembership[];
  activeSchool: MyMembership | null;
  login: (email: string, password: string, preferredSlug?: string | null) => Promise<void>;
  chooseSchool: (schoolId: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const LS_TOKEN = "skolar.parent.token";
const LS_USER = "skolar.parent.user";
const LS_SCHOOL = "skolar.parent.school";
// Kept so a session can outlive its 15-minute access token without a re-login.
const LS_REFRESH = "skolar.parent.refresh";
const ROLE = "parent";

// Demo mode pre-fills the login form with the seeded parent's credentials, but
// the sign-in is REAL — it authenticates against the backend and context-switches
// to a scoped token, so every API call (fees, online payment, history) is
// genuinely authorised. Previously this used a mock token with no backend, which
// made the fee-payment flow impossible to exercise. Never enable in production.
export const DEMO_EMAIL = "sunita.joshi@greenvalley.edu";
// Sunita Joshi, guardian of two Green Valley pupils. The
// account in the database, each portal's login gate and this
// constant must agree — when they drifted, the deploy re-seeded the accounts
// and the student and parent gates started failing with a flat 401.
export const DEMO_PASSWORD = "skolar123";

function save(token: string, user: UserOut, school: MyMembership) {
  localStorage.setItem(LS_TOKEN, token);
  localStorage.setItem(LS_USER, JSON.stringify(user));
  localStorage.setItem(LS_SCHOOL, JSON.stringify(school));
}
function clear() {
  [LS_TOKEN, LS_USER, LS_SCHOOL, LS_REFRESH].forEach((k) => localStorage.removeItem(k));
}
function storedSchool(): MyMembership | null {
  try {
    const raw = localStorage.getItem(LS_SCHOOL);
    return raw ? (JSON.parse(raw) as MyMembership) : null;
  } catch {
    return null;
  }
}

/**
 * Why a sign-in was refused, said accurately.
 *
 * A membership in a suspended or archived tenant now reports THAT tenant's
 * status, which is what turns "Suspend" from a directory label into a real
 * sign-in block. But it means the generic "no active role" message could be
 * shown to someone who very much has a role — at a school the platform has
 * closed. Telling them that is both true and actionable; telling them their
 * account is wrong is neither.
 */
function refusal(all: MyMembership[], code: LoginErrorCode): SignInError {
  // Any membership at all in a closed tenant explains the refusal better than
  // the generic message does — the portals admit different role sets, so this
  // deliberately does not filter by role.
  const closed = all.find(
    (m) => m.school_status === "suspended" || m.school_status === "archived",
  );
  if (closed?.school_status === "suspended") {
    return new SignInError("school_suspended", `${closed.school_name} is suspended. Contact your school's administrator.`);
  }
  if (closed?.school_status === "archived") {
    return new SignInError("school_archived", `${closed.school_name} is no longer on Skolar. Contact your school's administrator.`);
  }
  // The school is open but this person's own access was suspended by it.
  // Saying "no active role" read as a broken account; this says who to ask.
  const held = all.find((m) => m.status === "suspended");
  if (held) {
    return new SignInError("membership_suspended", `Your ${held.role} access at ${held.school_name} is suspended. Contact your school's administrator.`);
  }
  return new SignInError(code);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<UserOut | null>(null);
  const [memberships, setMemberships] = useState<MyMembership[]>([]);
  const [activeSchool, setActiveSchool] = useState<MyMembership | null>(null);
  // Latest active school, readable from the (once-registered) refresh handler.
  const activeSchoolRef = useRef<MyMembership | null>(null);
  useEffect(() => { activeSchoolRef.current = activeSchool; }, [activeSchool]);

  // Re-mint a token when the current one expires mid-session. The API client
  // calls this on a 401 and retries with what comes back. Without it the
  // scoped token's 15 minutes were the whole session: the next reload's /me
  // 401'd and dropped the parent on the login screen.
  //
  // Two steps, as in the student portal: the refresh token (a week, rotated on
  // use) buys a fresh identity token, which is re-scoped to the school.
  useEffect(() => {
    setUnauthorizedHandler(async () => {
      // The ref is empty while the boot-time api.me() is in flight, so fall back
      // to the persisted school: a reload after 15 idle minutes must survive too.
      const school = activeSchoolRef.current ?? storedSchool();
      const refresh = localStorage.getItem(LS_REFRESH);
      if (!school || !refresh) return null;
      try {
        const pair = await api.refreshTokens(refresh);
        localStorage.setItem(LS_REFRESH, pair.refresh_token);
        // Re-scope the identity token without installing it: if this fails the
        // app keeps its expired token (a clean 401), never an unscoped one that
        // answers every call with "Insufficient permissions".
        const scoped = await api.switchContext(school.school_id, school.role, pair.access_token);
        setAccessToken(scoped.access_token);
        // Only for a persisted session — otherwise this would resurrect a logged-out one.
        if (localStorage.getItem(LS_USER)) localStorage.setItem(LS_TOKEN, scoped.access_token);
        return scoped.access_token;
      } catch {
        // The refresh token is spent or revoked — only a real sign-in gets back.
        return null;
      }
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  useEffect(() => {
    // A sign-in handed over from the website's login screen, if there is one.
    //
    // FIRST, before any other branch: an arriving hand-off is a fresh sign-in
    // and outranks whatever this origin happens to still be holding — otherwise
    // signing in as somebody else would silently restore the previous account.
    // consumeSsoHandoff() also scrubs the token off the URL as it reads it, so
    // this must run whether or not a stored session exists.
    //
    // No network call. The website already did the login, the /me lookup and
    // the context switch; what arrives is the finished session, so trusting it
    // here is trusting our own server, and re-validating would only add a round
    // trip between the click and the dashboard. The token is an ordinary scoped
    // JWT — forged or stale, the first API call 401s exactly as any other bad
    // token does.
    const handoff = consumeSsoHandoff();
    if (handoff) {
      const u = handoff.user as UserOut;
      const school = handoff.school as MyMembership;
      save(handoff.token, u, school);
      if (handoff.refresh) localStorage.setItem(LS_REFRESH, handoff.refresh);
      setAccessToken(handoff.token);
      setUser(u);
      setActiveSchool(school);
      setMemberships([school]);
      setStatus("authenticated");
      return;
    }

    // Arrived from the website's /login with a real account already signed in.
    // Like the SSO hand-off above, it outranks a session this browser still
    // holds: checked only when nothing was stored, signing in to a new school
    // silently restored the previous account (and the previous school's name).
    const hub = takeHubHandoff();
    if (hub) {
      clear();
      adopt(hub.access, hub.refresh).catch((err) => {
        clear();
        setAccessToken(null);
        // A code, never the message: /login shows only text it knows (LOGIN_ERRORS).
        window.location.replace(hubUrl(`/login?error=${signInErrorCode(err)}`));
      });
      return;
    }

    // The demo door (?auto=1) outranks whatever this browser still holds, as a
    // hand-off does. Without this a stored session was restored first, and an
    // expired one failed /me and dropped the visitor on the login page instead
    // of signing the demo account in.
    if (hubAutoLoginRequested()) clear();
    const token = localStorage.getItem(LS_TOKEN);
    const rawUser = localStorage.getItem(LS_USER);
    const rawSchool = localStorage.getItem(LS_SCHOOL);
    if (!token || !rawUser || !rawSchool) {
      // Arrived from the website's demo hub. Sign in here, now, instead of
      // sending the visitor to /login to do it: status stays "loading", so
      // what shows is this portal's own dashboard spinner — the same thing an
      // ordinary refresh shows — rather than a second, separately branded
      // sign-in page between the hub and the dashboard.
      //
      // A failure still has somewhere to go: /login?auto=1 owns the "Could not
      // sign you in / Try again / Sign in manually" screen, and the commonest
      // cause is the login rate limit rather than a bad credential. The path is
      // built off the current one so it survives a basePath deployment.
      if (hubAutoLoginRequested() && !onPortalLoginPage()) {
        rememberHubOrigin();
        // This branch is only ever reached from the hub's /demo door — the
        // real sign-in at /login lands on this portal's own form and never
        // auto-fires. So arriving here IS the definition of a demo session,
        // and recording it is what puts the banner on every screen past this.
        rememberDemoSession();
        login(DEMO_EMAIL, DEMO_PASSWORD)
          .then(clearHubAutoParam)
          .catch(() => {
            const base = window.location.pathname.replace(/\/dashboard\/?$/, "");
            window.location.replace(`${base}/login?auto=1`);
          });
        return;
      }
      setStatus("unauthenticated");
      return;
    }
    setAccessToken(token);
    api
      .me()
      .then((u) => {
        setUser(u);
        const stored = JSON.parse(rawSchool) as MyMembership;
        setActiveSchool(stored);
        setStatus("authenticated");
        // The stored membership carries the school's name from sign-in. Read it
        // again, so a name the school changed shows on the next refresh rather
        // than only after signing in again (Parent BUG-001).
        api.myMemberships()
          .then((all) => {
            const fresh = all.find((m) => m.school_id === stored.school_id && m.role === stored.role);
            if (!fresh) return;
            setMemberships(all.filter((m) => m.role === ROLE && m.status === "active"));
            if (fresh.school_name === stored.school_name && fresh.school_slug === stored.school_slug) return;
            const next = { ...stored, ...fresh };
            setActiveSchool(next);
            localStorage.setItem(LS_SCHOOL, JSON.stringify(next));
          })
          .catch(() => { /* the stored name stays until the next sign-in */ });
      })
      .catch(() => {
        clear();
        setAccessToken(null);
        setStatus("unauthenticated");
      });
  }, []);

  async function login(email: string, password: string, preferredSlug?: string | null) {
    const pair = await api.login(email, password);
    await adopt(pair.access_token, pair.refresh_token, preferredSlug);
  }

  /** Finish a sign-in from an identity token — a password login here, or one
   *  handed over from the website's /login page. */
  async function adopt(access: string, refresh: string | null, preferredSlug?: string | null) {
    setAccessToken(access);
    if (refresh) localStorage.setItem(LS_REFRESH, refresh);
    const u = await api.me();
    setUser(u);
    const everyMembership = await api.myMemberships();
    const mems = everyMembership.filter(
      (m) => m.role === ROLE && m.status === "active",
    );
    setMemberships(mems);
    // On a per-school subdomain, lock the session to that school.
    if (preferredSlug) {
      const match = mems.find((m) => m.school_slug === preferredSlug);
      if (match) {
        await chooseSchoolInternal(match, u);
        return;
      }
      throw new SignInError("not_at_school", `This account isn't a parent at "${preferredSlug}".`);
    }
    const only = mems[0];
    if (mems.length === 1 && only) {
      await chooseSchoolInternal(only, u);
    } else if (mems.length === 0) {
      throw refusal(everyMembership, "no_parent_role");
    } else {
      setStatus("needs-school");
    }
  }

  async function chooseSchoolInternal(school: MyMembership, u: UserOut) {
    const scoped = await api.switchContext(school.school_id, school.role);
    setAccessToken(scoped.access_token);
    setActiveSchool(school);
    save(scoped.access_token, u, school);
    setStatus("authenticated");
  }

  async function chooseSchool(schoolId: string) {
    const school = memberships.find((m) => m.school_id === schoolId);
    if (!school || !user) return;
    await chooseSchoolInternal(school, user);
  }

  function logout() {
    // Never without one: an empty body makes auth-service fall back to the
    // shared cookie's token, which may be another portal's sign-in.
    const ownRefresh = localStorage.getItem(LS_REFRESH);
    if (ownRefresh) api.logout(ownRefresh).catch(() => {});
    // Came in from the website's demo hub? Go back to it. A real school user
    // has no business being thrown at the marketing site on sign-out, so this
    // only fires for the flag the hub's auto-login sets.
    let backToHub = false;
    try {
      backToHub = sessionStorage.getItem("skolar.fromHub") === "1";
      if (backToHub) sessionStorage.removeItem("skolar.fromHub");
    } catch {
      /* private mode: fall through to the normal login screen */
    }
    clear();
    // The banner goes with the session. Without this, signing out of the demo
    // and signing back in with real credentials in the same tab would leave a
    // school looking at "Demo mode" over its own data.
    forgetDemoSession();
    setAccessToken(null);
    setUser(null);
    setActiveSchool(null);
    setMemberships([]);
    // Navigate FIRST when we are going back to the hub. Flipping status to
    // "unauthenticated" re-renders this app at its /login screen, and the
    // browser then paints that card for the moment before the location
    // change lands — so signing out of the demo flashed the very gate the
    // demo is meant not to show. The redirect is synchronous; the state
    // below it only matters if it somehow does not happen.
    if (backToHub) {
      window.location.href = hubUrl();
      return;
    }
    setStatus("unauthenticated");
  }

  return (
    <AuthContext.Provider value={{ status, user, memberships, activeSchool, login, chooseSchool, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
