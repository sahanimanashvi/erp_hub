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
  takeLoginAs,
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
  /** Who opened this session from the principal portal ("Log in as"), or null. */
  impersonator: string | null;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const LS_TOKEN = "skolar.student.token";
const LS_USER = "skolar.student.user";
const LS_SCHOOL = "skolar.student.school";
// Kept so a session can outlive its 15-minute access token without a re-login.
const LS_REFRESH = "skolar.student.refresh";
// Set while the principal is looking through this portal as one of their
// students ("Log in as"): who opened it. Cleared with the rest of the session.
const LS_IMPERSONATOR = "skolar.student.impersonator";

/**
 * The portal's current SCHOOL-SCOPED access token, or null before sign-in.
 *
 * This is the one carrying `sch` and `role`, which is what Skolar AI's
 * /auth/erp-sso verifies — the plain identity token from /api/auth/login has
 * neither and that endpoint answers 403 to it. Exported so the Skolar AI
 * handoff can read it without a second copy of the storage key; nothing else
 * should need it, because the API client attaches it on its own.
 */
export function accessToken(): string | null {
  try {
    return localStorage.getItem(LS_TOKEN);
  } catch {
    return null; // private mode
  }
}

// Demo mode pre-fills the login form, but the sign-in is REAL — it authenticates
// against the backend and context-switches to a scoped token, so the portal reads
// live data. Never enable in production.
//
// This named student@greenvalley.edu, an account that does not exist in the
// database — so the form pre-filled a credential that could only ever answer
// "Invalid email or password", on a screen the visitor had not touched. It is
// now the seeded student login.
//
// The trade-off, deliberately taken: greenvalley was a demo account behind a
// student-facing email, carrying staff read perms so the topbar's "view any
// student" picker could list the roster. A real student login cannot, and
// should not — that picker will 403 until the greenvalley account is seeded
// (scripts/seed/seed_login_accounts.py) or the picker is limited to staff.
export const DEMO_EMAIL = "student@greenvalley.edu";
export const DEMO_PASSWORD = "skolar123";

function safeParse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try { return JSON.parse(raw) as T; } catch { return null; }
}

function save(token: string, user: UserOut, school: MyMembership) {
  localStorage.setItem(LS_TOKEN, token);
  localStorage.setItem(LS_USER, JSON.stringify(user));
  localStorage.setItem(LS_SCHOOL, JSON.stringify(school));
}
function clear() {
  [LS_TOKEN, LS_USER, LS_SCHOOL, LS_REFRESH, LS_IMPERSONATOR].forEach((k) => localStorage.removeItem(k));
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
  const [impersonator, setImpersonator] = useState<string | null>(null);
  // Latest active school, readable from the handler below — which is registered
  // once, so it cannot close over the state directly.
  const activeSchoolRef = useRef<MyMembership | null>(null);
  useEffect(() => { activeSchoolRef.current = activeSchool; }, [activeSchool]);

  // Re-mint a token when the current one expires mid-session. The API client
  // calls this on a 401 and retries the request with what comes back, so a
  // session self-heals instead of ending.
  //
  // Two steps, and both are needed: the refresh token buys a fresh *identity*
  // token, which carries no school — every ERP call needs the *scoped* one, so
  // it is immediately re-scoped to the school this session is already in. The
  // refresh token is rotated on use, so the new one replaces the stored one or
  // the next expiry has nothing left to spend.
  useEffect(() => {
    setUnauthorizedHandler(async () => {
      const school = activeSchoolRef.current ?? safeParse<MyMembership>(localStorage.getItem(LS_SCHOOL));
      const refresh = localStorage.getItem(LS_REFRESH);
      // A "Log in as" session has no refresh token by design: when its token
      // runs out the visit is over. End it at the sign-in screen rather than
      // leaving every screen failing on a dead token.
      if (!refresh && localStorage.getItem(LS_IMPERSONATOR)) {
        clear();
        setAccessToken(null);
        setUser(null);
        setActiveSchool(null);
        setImpersonator(null);
        setStatus("unauthenticated");
        return null;
      }
      if (!school || !refresh) return null;
      try {
        const pair = await api.refreshTokens(refresh);
        localStorage.setItem(LS_REFRESH, pair.refresh_token);
        // Re-scope the identity token without installing it: if this fails the
        // app keeps its expired token (a clean 401), never an unscoped one that
        // answers every call with "Insufficient permissions".
        const scoped = await api.switchContext(school.school_id, school.role, pair.access_token);
        setAccessToken(scoped.access_token);
        localStorage.setItem(LS_TOKEN, scoped.access_token);
        return scoped.access_token;
      } catch {
        // The refresh token is spent or revoked — a real re-login is the only
        // way back, so let the 401 stand rather than looping on it.
        return null;
      }
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  // Restore a persisted session on mount.
  useEffect(() => {
    // A sign-in handed over from the website's login screen, if there is one.
    //
    // FIRST, before the stored session is read: an arriving hand-off is a fresh
    // sign-in and outranks whatever this origin happens to still be holding —
    // otherwise signing in as somebody else would silently restore the previous
    // account. consumeSsoHandoff() also scrubs the token off the URL as it
    // reads it, so this must run whether or not a stored session exists.
    //
    // No network call. The website already did the login, the /me lookup and
    // the context switch; what arrives is the finished session, so trusting it
    // here is trusting our own server, and re-validating would only add a
    // round trip between the click and the dashboard. The token is a normal
    // scoped JWT — if it were forged or stale, the first API call fails 401
    // exactly as any other bad token does.
    // A "Log in as" session from the principal portal (same origin, one-time
    // storage key) is taken the same way as a hand-off.
    const handoff = takeLoginAs() ?? consumeSsoHandoff();
    if (handoff) {
      const u = handoff.user as UserOut;
      const school = handoff.school as MyMembership;
      save(handoff.token, u, school);
      // A "Log in as" session comes without a refresh token, so it ends with its
      // token; a refresh token left here by an earlier sign-in would otherwise
      // renew it as THAT person.
      if (handoff.refresh) localStorage.setItem(LS_REFRESH, handoff.refresh);
      else localStorage.removeItem(LS_REFRESH);
      if (handoff.impersonator) localStorage.setItem(LS_IMPERSONATOR, handoff.impersonator);
      else localStorage.removeItem(LS_IMPERSONATOR);
      setImpersonator(handoff.impersonator || null);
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
      adopt(hub.access, hub.refresh)
        .then((done) => {
          // Sent here by an app on this origin (Maths 10): back to it, now
          // that the session is kept where it reads it.
          if (done && hub.next) window.location.replace(hub.next);
        })
        .catch((err) => {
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
    // Validate the token is still good.
    api
      .me()
      .then((u) => {
        setUser(u);
        setActiveSchool(JSON.parse(rawSchool));
        setImpersonator(localStorage.getItem(LS_IMPERSONATOR));
        setStatus("authenticated");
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
  async function adopt(access: string, refresh: string | null, preferredSlug?: string | null): Promise<boolean> {
    setAccessToken(access);
    // Kept for the handler below. Without it the session simply ended after 15
    // minutes and dropped the student back on the login screen mid-lesson.
    if (refresh) localStorage.setItem(LS_REFRESH, refresh);
    const u = await api.me();
    setUser(u);
    // Only student memberships belong in the Student Portal — the demo account
    // also holds a principal membership in the same school, which must never be a
    // login option here (and switching into it would mint a principal token).
    const everyMembership = await api.myMemberships();
    const mems = everyMembership.filter(
      (m) => m.status === "active" && m.role === "student",
    );
    setMemberships(mems);
    // On a per-school subdomain, lock the session to that school.
    if (preferredSlug) {
      const match = mems.find((m) => m.school_slug === preferredSlug);
      if (match) {
        await chooseSchoolInternal(match, u);
        return true;
      }
      throw new SignInError("not_at_school", `This account isn't enrolled at "${preferredSlug}".`);
    }
    const only = mems[0];
    if (mems.length === 1 && only) {
      await chooseSchoolInternal(only, u);
      return true;
    } else if (mems.length === 0) {
      throw refusal(everyMembership, "no_student_role");
    } else {
      setStatus("needs-school");
      return false;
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
    // Revoke THIS session's refresh token, and never call without one: an
    // empty body makes auth-service fall back to the shared cookie's token,
    // which may be another portal's sign-in.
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
    setImpersonator(null);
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
    <AuthContext.Provider
      value={{ status, user, memberships, activeSchool, login, chooseSchool, logout, impersonator }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
