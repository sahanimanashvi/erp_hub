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
import { withStaffRefreshLock } from "@/lib/office-frame";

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

const LS_TOKEN = "skolar.teacher.token";
const LS_USER = "skolar.teacher.user";
const LS_SCHOOL = "skolar.teacher.school";
// Kept so a session can outlive its 15-minute access token without a re-login.
const LS_REFRESH = "skolar.teacher.refresh";
// Set while the principal is looking through this portal as one of their staff
// ("Log in as"): who opened it. Cleared with the rest of the session.
const LS_IMPERSONATOR = "skolar.teacher.impersonator";
const ROLE = "teacher";

// Login must ALWAYS go through the real backend: the only accounts that can sign in
// are the seeded demo IDs and the logins a principal provisions. The old mock/demo
// auto-login bypass is hard-disabled so no other ID can ever get in.
const DEMO_MODE = false;
const DEMO_TOKEN = "demo-token";

const DEV_USER: UserOut = {
  id: "dev-teacher",
  email: "meera.iyer@greenvalley.edu",
  full_name: "Dev Teacher",
  is_active: true,
  is_verified: true,
  is_superadmin: false,
  auth_provider: "dev",
};

const DEV_SCHOOL: MyMembership = {
  school_id: "dev-school",
  school_name: "Dev School",
  school_slug: "dev-school",
  role: "teacher",
  status: "active",
};

// Pre-filled on the login form when DEMO_MODE is on.
export const DEMO_EMAIL = DEV_USER.email;
// Meera Iyer (EMP-001). Employee Search shows this same string under the key
// icon (staff.profile.initialPassword), so the two must stay in step.
export const DEMO_PASSWORD = "skolar123";

function save(token: string, user: UserOut, school: MyMembership) {
  localStorage.setItem(LS_TOKEN, token);
  localStorage.setItem(LS_USER, JSON.stringify(user));
  localStorage.setItem(LS_SCHOOL, JSON.stringify(school));
}
/**
 * Keys the embedded AI Tutor writes into this origin's storage.
 *
 * /ai-tutor iframes the Skolar-AI app, which is served same-origin at
 * /teacher-ai and so shares this localStorage. It stores its own bearer token
 * under its own name, outside every `skolar.teacher.*` key logout knew about —
 * so signing out left a LIVE token behind: decoded, a different subject from
 * the teacher who had just left, with days still to run on it. Anyone reaching
 * the browser profile after sign-out held a usable credential.
 *
 * Cleared here rather than fixed in the embed alone, because this side is what
 * owns the meaning of "signed out on this machine". Written as a prefix scan as
 * well as a name list: a second key, or a renamed one, must not survive logout
 * just because nobody updated a constant here.
 */
const FOREIGN_TOKEN_KEYS = ["eduai_teacher_token"];
const FOREIGN_TOKEN_PREFIXES = ["eduai_", "skolarai_", "teacher_ai_"];

function clearForeignTokens() {
  try {
    const doomed = new Set(FOREIGN_TOKEN_KEYS);
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && FOREIGN_TOKEN_PREFIXES.some((prefix) => key.startsWith(prefix))) doomed.add(key);
    }
    doomed.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Storage can throw (private mode, blocked site data). Signing out must
    // still complete — the session token itself is cleared below regardless.
  }
}

function clear() {
  [LS_TOKEN, LS_USER, LS_SCHOOL, LS_REFRESH, LS_IMPERSONATOR].forEach((k) => localStorage.removeItem(k));
  clearForeignTokens();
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
  // Latest active school, readable from the (once-registered) refresh handler.
  const activeSchoolRef = useRef<MyMembership | null>(null);
  useEffect(() => { activeSchoolRef.current = activeSchool; }, [activeSchool]);

  // Re-mint a scoped token when the current one expires mid-session. The API
  // client calls this on a 401 and retries with the new token, so the session
  // self-heals instead of failing the request.
  //
  // The principal and super-admin portals have always done this; this one did
  // not, so every screen here reported an expired token as its own local
  // failure — "Could not save the changes", "Couldn't load students" — and the
  // teacher was told to check details that were perfectly fine.
  //
  // Re-scoping with the expired token alone can only 401 again, which signed
  // every teacher out 15 minutes after sign-in. So, as the student portal does:
  // spend the refresh token (a week, rotated on use) for a fresh identity token,
  // then re-scope that to the school this session is in.
  useEffect(() => {
    setUnauthorizedHandler(async () => {
      // The ref is empty while the boot-time api.me() is in flight, so fall back
      // to the persisted school: a reload after 15 idle minutes must survive too.
      let school = activeSchoolRef.current;
      if (!school) {
        try {
          const raw = localStorage.getItem(LS_SCHOOL);
          school = raw ? (JSON.parse(raw) as MyMembership) : null;
        } catch {
          school = null;
        }
      }
      const refresh = localStorage.getItem(LS_REFRESH);
      // A "Log in as" session has no refresh token by design: when its token
      // runs out the visit is over. End it cleanly, at the sign-in screen,
      // rather than leaving every screen failing on a dead token.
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
        // One renewal at a time with the School office frame, which renews with
        // this same refresh token, and read it again once it is this one's turn.
        const pair = await withStaffRefreshLock(async () => {
          const next = await api.refreshTokens(localStorage.getItem(LS_REFRESH) || refresh);
          localStorage.setItem(LS_REFRESH, next.refresh_token);
          return next;
        });
        // Re-scope the identity token without installing it: if this fails the
        // app keeps its expired token (a clean 401), never an unscoped one that
        // answers every call with "Insufficient permissions".
        const scoped = await api.switchContext(school.school_id, school.role, pair.access_token);
        setAccessToken(scoped.access_token);
        // Keep the stored token in step, but only for a session that was
        // actually persisted — otherwise this would resurrect a logged-out one.
        if (localStorage.getItem(LS_USER)) localStorage.setItem(LS_TOKEN, scoped.access_token);
        return scoped.access_token;
      } catch {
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
    // A "Log in as" session from the principal portal (same origin, one-time
    // storage key) is taken the same way as a hand-off.
    const handoff = takeLoginAs() ?? consumeSsoHandoff();
    if (handoff) {
      const u = handoff.user as UserOut;
      const school = handoff.school as MyMembership;
      save(handoff.token, u, school);
      // A session the principal opened ("Log in as") comes without a refresh
      // token, so it ends with its token. Any refresh token this browser still
      // holds belongs to whoever signed in here before; left in place, it would
      // renew this session as THAT person once the token ran out.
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

    if (DEMO_MODE) {
      // Restore a prior demo session; otherwise show the (pre-filled) login form.
      if (localStorage.getItem(LS_TOKEN) === DEMO_TOKEN) {
        setAccessToken(DEMO_TOKEN);
        setUser(DEV_USER);
        setMemberships([DEV_SCHOOL]);
        setActiveSchool(DEV_SCHOOL);
        setStatus("authenticated");
      } else {
        setStatus("unauthenticated");
      }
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
    if (DEMO_MODE) {
      // Demo sign-in: accept the pre-filled credentials without a backend call.
      setAccessToken(DEMO_TOKEN);
      setUser(DEV_USER);
      setMemberships([DEV_SCHOOL]);
      setActiveSchool(DEV_SCHOOL);
      save(DEMO_TOKEN, DEV_USER, DEV_SCHOOL);
      setStatus("authenticated");
      return;
    }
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
    // The Staff Portal serves all employees — teachers plus general staff
    // (librarian, etc.), so admit staff/accountant/hr memberships too.
    const STAFF_ROLES = new Set([ROLE, "principal", "staff", "librarian", "accountant", "hr"]);
    const everyMembership = await api.myMemberships();
    const mems = everyMembership.filter(
      (m) => STAFF_ROLES.has(m.role) && m.status === "active",
    );
    setMemberships(mems);
    // On a per-school subdomain, lock the session to that school.
    if (preferredSlug) {
      const match = mems.find((m) => m.school_slug === preferredSlug);
      if (match) {
        await chooseSchoolInternal(match, u);
        return;
      }
      throw new SignInError("not_at_school", `This account isn't a staff member at "${preferredSlug}".`);
    }
    const only = mems[0];
    if (mems.length === 1 && only) {
      await chooseSchoolInternal(only, u);
    } else if (mems.length === 0) {
      throw refusal(everyMembership, "no_staff_role");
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
