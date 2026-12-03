"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { api, createSessionStore, setAccessToken, type MyMembership, type UserOut } from "@skolar/api";
import { SignInError, hubUrl, signInErrorCode, takeHubHandoff } from "@skolar/ui";

type Status = "loading" | "unauthenticated" | "needs-school" | "authenticated";

interface AuthContextValue {
  /** "needs-school" is never reached any more (see `adopt`); it stays in the
   *  type because the login page still renders a school chooser for it. */
  status: Status;
  user: UserOut | null;
  /** Always empty: only a super admin gets in, and they need no membership. */
  memberships: MyMembership[];
  activeSchool: MyMembership | null;
  login: (email: string, password: string) => Promise<void>;
  chooseSchool: (schoolId: string) => Promise<void>;
  /**
   * Super-admin only: act inside one school, or return to platform scope.
   *
   * The backend decides which school a write lands in from the `sch` claim on
   * the token — never from the request body — so targeting a school means
   * exchanging the token, which is what /context/switch does. A superadmin may
   * switch into ANY school (no membership needed) and the minted token KEEPS
   * role=superadmin, so the platform-only pages keep working while scoped.
   *
   * Passing null returns to platform scope by renewing: a refresh mints a plain
   * identity token, and for a superadmin that IS platform scope.
   */
  switchSchool: (school: MyMembership | null) => Promise<void>;
  switching: boolean;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

// Persistence, renewal and cross-tab sync all live in @skolar/api so every
// portal behaves identically — see packages/shared-api/src/session.ts. The
// namespace keeps the existing `skolar.admin.*` storage keys.
const session = createSessionStore("admin");

/**
 * Who may operate this console: super admins, and nobody else.
 *
 * It used to admit a "delegated operator" — any active principal membership —
 * scoped into their school. But every page here is the platform's (AI keys,
 * content bank, plans, servers), the API behind them answers super admins only,
 * and `permissions.can()` is true for nobody else, so a principal signed in to a
 * console of 403s and empty pages. A principal's place is the Principal Portal;
 * the refusal says so.
 */
// No credentials live in this module. The login form pre-fills the demo
// account; those values live on the login page, where they are on screen anyway.

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<UserOut | null>(null);
  const [memberships, setMemberships] = useState<MyMembership[]>([]);
  const [activeSchool, setActiveSchool] = useState<MyMembership | null>(null);
  const [switching, setSwitching] = useState(false);

  useEffect(() => {
    // install() registers the 401 handler, schedules renewal ahead of the token's
    // expiry and listens for sibling tabs.
    //
    // What used to sit here re-authenticated with the hardcoded DEMO_EMAIL /
    // DEMO_PASSWORD on ANY 401 — so an expired token silently became a fresh
    // login as the platform super-admin, whoever was actually sitting there.
    // Renewal now spends this session's own refresh token and nothing else.
    const teardown = session.install({
      onExpired: () => {
        setUser(null);
        setActiveSchool(null);
        setMemberships([]);
        setStatus("unauthenticated");
      },
    });

    // Arrived from the website's /login with a real account already signed in.
    const handoff = takeHubHandoff();
    if (handoff) {
      adopt(handoff.access, handoff.refresh).catch((err) => {
        session.clear();
        setAccessToken(null);
        // A code, never the message: /login shows only text it knows (LOGIN_ERRORS).
        window.location.replace(hubUrl(`/login?error=${signInErrorCode(err)}`));
      });
      return teardown;
    }

    session
      .restore()
      .then((r) => {
        if (!r.ok) {
          setStatus("unauthenticated");
          return;
        }
        // A session saved before this console became super-admin only (a
        // principal's, from the old delegated sign-in) is not let back in.
        if (!r.user.is_superadmin) {
          void session.logout();
          setAccessToken(null);
          setStatus("unauthenticated");
          return;
        }
        // A null school is legitimate here — that is platform scope.
        setUser(r.user);
        setActiveSchool(r.school);
        setStatus("authenticated");
      })
      .catch(() => setStatus("unauthenticated"));

    return teardown;
  }, []);

  async function login(email: string, password: string) {
    const pair = await api.login(email, password);
    await adopt(pair.access_token, pair.refresh_token);
  }

  /** Finish a sign-in from an identity token — a password login here, or one
   *  handed over from the website's /login page. */
  async function adopt(access: string, refresh: string | null) {
    setAccessToken(access);
    session.setRefresh(refresh);
    let u: UserOut;
    try {
      u = await api.me();
    } catch (e) {
      // The credentials were right but the identity could not be read. Don't
      // leave a usable refresh token behind for an account that never got in.
      session.clear();
      setAccessToken(null);
      throw e;
    }
    if (!u.is_superadmin) {
      // Right password, wrong console. Revoke the refresh token just issued
      // rather than leave a session behind for an account that never got in.
      await session.logout();
      setAccessToken(null);
      throw new SignInError("not_superadmin");
    }
    setUser(u);
    setMemberships([]);
    setActiveSchool(null);
    session.save({ token: access, user: u, school: null });
    setStatus("authenticated");
  }

  // Enter (or leave) a school as the super admin.
  async function switchSchool(school: MyMembership | null) {
    if (!user || switching) return;
    setSwitching(true);
    const previous = session.read();
    try {
      if (school) {
        const scoped = await api.switchContext(school.school_id);
        setAccessToken(scoped.access_token);
        setActiveSchool(school);
        session.save({ token: scoped.access_token, user, school });
        return;
      }
      // No "unswitch" endpoint exists. Clear the stored school first so renewal
      // does not re-scope, then renew — the identity token that comes back is
      // platform scope. The old path re-logged in with hardcoded credentials.
      if (previous) session.save({ token: previous.token, user, school: null });
      const token = await session.renew();
      if (!token) {
        if (previous) session.save({ token: previous.token, user, school: previous.school });
        throw new Error("Could not return to platform scope. Please try again.");
      }
      setActiveSchool(null);
    } finally {
      setSwitching(false);
    }
  }

  // The login page's chooser calls this; with `memberships` always empty it
  // has nothing to offer, and a super admin picks a school with switchSchool.
  async function chooseSchool(schoolId: string) {
    const school = memberships.find((m) => m.school_id === schoolId);
    if (school) await switchSchool(school);
  }

  function logout() {
    // Revokes the refresh token server-side, then clears local state.
    void session.logout();
    setUser(null);
    setActiveSchool(null);
    setMemberships([]);
    setStatus("unauthenticated");
  }

  return (
    <AuthContext.Provider
      value={{ status, user, memberships, activeSchool, login, chooseSchool, switchSchool, switching, logout }}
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
