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
import { STAFF_REFRESH_KEY, inStaffFrame, withStaffRefreshLock } from "@/lib/office-frame";
import { ApiClientError, api, setAccessToken, setUnauthorizedHandler, type MyMembership, type UserOut } from "@skolar/api";

type Status = "loading" | "unauthenticated" | "needs-school" | "authenticated";

interface AuthContextValue {
  status: Status;
  user: UserOut | null;
  memberships: MyMembership[];
  activeSchool: MyMembership | null;
  login: (email: string, password: string, preferredSlug?: string | null) => Promise<void>;
  chooseSchool: (schoolId: string) => Promise<void>;
  logout: () => void;
  /** After the school is renamed, show the new name without signing in again. */
  renameActiveSchool: (name: string) => void;
  /** Re-mint the scoped token now (a Designation grant changed); null if it could not. */
  renew: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const LS_TOKEN = "skolar.principal.token";
const LS_USER = "skolar.principal.user";
const LS_SCHOOL = "skolar.principal.school";
// The refresh token also travels as an httpOnly cookie scoped to /api/auth; this
// copy is the fallback for a cross-origin API base, where that cookie never
// reaches the browser's same-origin proxy. Rotated on every refresh.
const LS_REFRESH = "skolar.principal.refresh";
const ROLE = "principal";
// An employee whose Designation grant includes office modules (Fees, Transport,
// Admission...; skolar_common/module_access.py) uses this portal too, limited to
// those modules. These are the roles such a grant can apply to.
const OFFICE_ROLES = new Set(["teacher", "staff", "accountant", "hr"]);
// A session handed over from the staff portal ("School office" in its menu) has
// no refresh token of its own: two copies of one refresh token, renewed from two
// portals, would read as token reuse and sign the employee out. It renews with
// the staff portal's stored one instead, so the two share one chain.
const LS_REFRESH_VIA = "skolar.principal.refreshVia";
const STAFF_REFRESH = STAFF_REFRESH_KEY;

// Dev auto-login: when NEXT_PUBLIC_DEV_AUTOLOGIN=1 the portal boots straight into
// an authenticated session by performing a REAL login against the backend with the
// seeded dev principal (see scripts/seed/seed_login_accounts.py), then context-switching to a
// real scoped JWT — so every API call is genuinely authenticated. Never enable in prod.
const DEV_AUTOLOGIN = process.env.NEXT_PUBLIC_DEV_AUTOLOGIN === "1";
const DEV_EMAIL = process.env.NEXT_PUBLIC_DEV_EMAIL ?? "principal@greenvalley.edu";
const DEV_PASSWORD = process.env.NEXT_PUBLIC_DEV_PASSWORD ?? "skolar123";

// The demo principal the website's hub advertises and fills. The login screen
// and the hub auto sign-in must name the same account, so it is named once.
export const DEMO_EMAIL = "principal@greenvalley.edu";
export const DEMO_PASSWORD = "skolar123";

/**
 * Where this portal keeps its session. Normally localStorage. Inside the staff
 * portal's School office frame (lib/office-frame.ts) it is sessionStorage, which
 * belongs to that one tab: an employee's office session there must never take
 * the place of a principal signed in at /app in another tab of this browser.
 */
function store(): Storage {
  return inStaffFrame() ? sessionStorage : localStorage;
}
function save(token: string, user: UserOut, school: MyMembership) {
  store().setItem(LS_TOKEN, token);
  store().setItem(LS_USER, JSON.stringify(user));
  store().setItem(LS_SCHOOL, JSON.stringify(school));
}
function clear() {
  [LS_TOKEN, LS_USER, LS_SCHOOL, LS_REFRESH, LS_REFRESH_VIA].forEach((k) => store().removeItem(k));
}
/** Where this session's refresh token lives: its own key, or the staff portal's. */
function refreshSlot(): { storage: Storage; key: string } {
  return store().getItem(LS_REFRESH_VIA) === "staff"
    ? { storage: localStorage, key: STAFF_REFRESH }
    : { storage: store(), key: LS_REFRESH };
}
function storedRefresh(): string | null {
  const { storage, key } = refreshSlot();
  return storage.getItem(key);
}
function rememberRefresh(token: string | undefined | null) {
  if (!token) return;
  const { storage, key } = refreshSlot();
  storage.setItem(key, token);
}
function storedSchool(): MyMembership | null {
  try {
    const raw = store().getItem(LS_SCHOOL);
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

  // Re-mint a fresh scoped token when the current one expires mid-session. The
  // API client calls this on a 401 and retries the request with the new token,
  // so the session self-heals instead of erroring the page.
  //
  // The scoped token lives 15 minutes; the refresh token a week. So: trade this
  // session's stored refresh token for a fresh identity token, then re-scope it
  // to the active school. Re-scoping with the EXPIRED token — which is what this
  // used to do — could only ever 401 again, which is why an idle tab used to
  // bounce to /login and lose whatever was being typed.
  //
  // Never the refresh COOKIE. Every portal is a path on one origin, so that
  // cookie belongs to whoever last signed in or renewed in this browser — a
  // teacher in /staff, a student in /student. Spending it here renewed as THAT
  // person: the re-scope to this school as principal was refused, and the
  // unscoped identity token it had already installed answered every later call
  // with "Insufficient permissions" (datesheets, exams, attendance). It also
  // spent the other portal's refresh token, which then read as reuse and
  // signed that account out.
  async function renew(): Promise<string | null> {
      // The ref is empty while the boot-time api.me() is in flight, so fall back
      // to the persisted school: a reload after 15 idle minutes must survive too.
      const school = activeSchoolRef.current ?? storedSchool();
      if (!school) return null;
      try {
        let pair;
        try {
          // The staff portal's refresh token (a session from its School office)
          // is spent one renewal at a time with that portal; read it in turn.
          const spend = async () => {
            const stored = storedRefresh();
            if (!stored) throw new Error("No refresh token for this session");
            const next = await api.refreshTokens(stored);
            rememberRefresh(next.refresh_token);
            return next;
          };
          pair = refreshSlot().key === STAFF_REFRESH ? await withStaffRefreshLock(spend) : await spend();
        } catch (e) {
          // No usable refresh token. In dev auto-login the seeded password is at
          // hand, so a real login is a legitimate second route to an identity.
          if (!DEV_AUTOLOGIN) throw e;
          pair = await api.login(DEV_EMAIL, DEV_PASSWORD);
          rememberRefresh(pair.refresh_token);
        }
        // Re-scope the identity token without installing it: if this fails the
        // app keeps its expired token (a clean 401), never an unscoped one.
        const scoped = await api.switchContext(school.school_id, school.role, pair.access_token);
        setAccessToken(scoped.access_token);
        if (store().getItem(LS_USER)) store().setItem(LS_TOKEN, scoped.access_token);
        return scoped.access_token;
      } catch {
        return null;
      }
  }
  useEffect(() => {
    setUnauthorizedHandler(renew);
    return () => setUnauthorizedHandler(null);
    // renew reads only refs and storage, so the first one stays correct.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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
    // An employee arriving from the staff portal's "School office" links comes
    // the same way, through a one-time same-origin key (takeLoginAs).
    const fromStaff = takeLoginAs();
    const handoff = fromStaff ?? consumeSsoHandoff();
    if (handoff) {
      const u = handoff.user as UserOut;
      const school = handoff.school as MyMembership;
      clear();
      if (fromStaff && school.role !== ROLE) store().setItem(LS_REFRESH_VIA, "staff");
      save(handoff.token, u, school);
      // Keep the hand-off's refresh token: without it this session could only
      // renew from the browser's shared refresh cookie (see the 401 handler).
      rememberRefresh(handoff.refresh);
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

    if (DEV_AUTOLOGIN) {
      // Real login with the seeded dev principal → real scoped token.
      login(DEV_EMAIL, DEV_PASSWORD).catch(() => {
        clear();
        setAccessToken(null);
        setStatus("unauthenticated");
      });
      return;
    }
    // The demo door (?auto=1) outranks whatever this browser still holds, as a
    // hand-off does. Without this a stored session was restored first, and an
    // expired one failed /me and dropped the visitor on the login page instead
    // of signing the demo account in.
    if (hubAutoLoginRequested()) clear();
    const token = store().getItem(LS_TOKEN);
    const rawUser = store().getItem(LS_USER);
    const rawSchool = store().getItem(LS_SCHOOL);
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
        setStatus("authenticated");
      })
      .catch((err: unknown) => {
        // Only a rejected token ends the session. If the server simply could not
        // be reached (backend down, offline), keep the persisted session and let
        // the shell render — every widget shows its own error state and the user
        // keeps the page rather than being thrown at /login while nothing works.
        if (err instanceof ApiClientError && err.status === 0) {
          try {
            setUser(JSON.parse(rawUser));
            setActiveSchool(JSON.parse(rawSchool));
            setStatus("authenticated");
            return;
          } catch {
            /* corrupt cache: fall through and clear it */
          }
        }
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
    // A fresh sign-in keeps its own refresh token, never the staff portal's.
    store().removeItem(LS_REFRESH_VIA);
    // Kept for the 401 handler, which renews with it. Dropping it (as a
    // hub handoff used to) left the session to die at the first expiry.
    rememberRefresh(refresh);
    const u = await api.me();
    setUser(u);
    const everyMembership = await api.myMemberships();
    const mems = everyMembership.filter(
      (m) => m.role === ROLE && m.status === "active",
    );
    if (mems.length === 0) {
      // Not a principal: an employee may still have office modules here.
      const staffMems = everyMembership.filter((m) => OFFICE_ROLES.has(m.role) && m.status === "active");
      const pick = (preferredSlug && staffMems.find((m) => m.school_slug === preferredSlug)) || staffMems[0];
      if (pick) {
        await chooseSchoolInternal(pick, u, { quiet: true });
        const access = await api.myOfficeAccess().catch(() => null);
        if (access?.modules.length) {
          setMemberships([pick]);
          setStatus("authenticated");
          return;
        }
        clear();
        setAccessToken(null);
        setActiveSchool(null);
      }
    }
    setMemberships(mems);
    // On a per-school subdomain, lock the session to that school: pick the matching
    // membership automatically, and refuse if this account isn't a member there.
    if (preferredSlug) {
      const match = mems.find((m) => m.school_slug === preferredSlug);
      if (match) {
        await chooseSchoolInternal(match, u);
        return;
      }
      throw new SignInError("not_at_school", `This account isn't a principal at "${preferredSlug}".`);
    }
    const only = mems[0];
    if (mems.length === 1 && only) {
      await chooseSchoolInternal(only, u);
    } else if (mems.length === 0) {
      throw refusal(everyMembership, "no_principal_role");
    } else {
      setStatus("needs-school");
    }
  }

  async function chooseSchoolInternal(school: MyMembership, u: UserOut, opts?: { quiet?: boolean }) {
    const scoped = await api.switchContext(school.school_id, school.role);
    setAccessToken(scoped.access_token);
    setActiveSchool(school);
    save(scoped.access_token, u, school);
    // quiet: the caller still has a check to make before the shell may show.
    if (!opts?.quiet) setStatus("authenticated");
  }

  async function chooseSchool(schoolId: string) {
    const school = memberships.find((m) => m.school_id === schoolId);
    if (!school || !user) return;
    await chooseSchoolInternal(school, user);
  }

  function logout() {
    // Revoke THIS session's refresh token. Without it auth-service revokes
    // whatever the shared cookie holds, which may be another portal's sign-in.
    // Never without one: an empty body makes auth-service fall back to the
    // shared cookie's token, which may be another portal's sign-in.
    // A session handed over from the staff portal renews with that portal's
    // refresh token: leaving the office must not sign the employee out there.
    const ownRefresh = store().getItem(LS_REFRESH_VIA) === "staff" ? null : store().getItem(LS_REFRESH);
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

  // The membership carries the school's name from sign-in; a rename made
  // since then would otherwise show only after the next login.
  function renameActiveSchool(name: string) {
    const id = activeSchoolRef.current?.school_id;
    if (!id) return;
    setActiveSchool((s) => {
      if (!s) return s;
      const next = { ...s, school_name: name };
      store().setItem(LS_SCHOOL, JSON.stringify(next));
      return next;
    });
    setMemberships((ms) => ms.map((m) => (m.school_id === id ? { ...m, school_name: name } : m)));
  }

  return (
    <AuthContext.Provider
      value={{ status, user, memberships, activeSchool, login, chooseSchool, logout, renameActiveSchool, renew }}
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
