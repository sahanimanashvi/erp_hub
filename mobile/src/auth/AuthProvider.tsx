/**
 * Session state machine, ported from frontend/parent/lib/auth.tsx.
 *
 * The Status union and the login sequence are deliberately identical to the web
 * portals so behaviour stays consistent. Three things differ, all mobile-driven:
 *
 *   1. SecureStore instead of localStorage — these are credentials.
 *   2. The refresh token and school are persisted, so a resumed app can rebuild
 *      a session (the web version stores neither and cannot).
 *   3. One app serves several roles, so the membership filter is a set, not a
 *      hardcoded single role.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { MyMembership, UserOut } from "@skolar/api";
import { endpoints } from "../api/endpoints";
import { setSessionExpiredHandler, setToken } from "../api/client";
import { isSupportedRole, type SupportedRole } from "../api/contract-check";
import { storage } from "./storage";

export type Status = "loading" | "unauthenticated" | "needs-school" | "authenticated";

interface AuthContextValue {
  status: Status;
  user: UserOut | null;
  memberships: MyMembership[];
  activeSchool: MyMembership | null;
  /** Role of the active membership — drives which navigator renders. */
  role: SupportedRole | null;
  login: (email: string, password: string) => Promise<void>;
  chooseSchool: (schoolId: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<Status>("loading");
  const [user, setUser] = useState<UserOut | null>(null);
  const [memberships, setMemberships] = useState<MyMembership[]>([]);
  const [activeSchool, setActiveSchool] = useState<MyMembership | null>(null);

  // Login holds the identity refresh token between steps: it arrives with the
  // token pair but is only persisted once a school is chosen and the session is
  // actually usable.
  const pendingRefresh = useRef<string | null>(null);

  const resetState = useCallback(() => {
    setToken(null);
    setUser(null);
    setActiveSchool(null);
    setMemberships([]);
    pendingRefresh.current = null;
  }, []);

  /**
   * Restore on cold start. The stored access token is very likely expired (15
   * minutes), and that is fine: the first request 401s, the client's re-auth
   * chain runs, and it self-heals. We only give up if there is nothing stored,
   * or the chain itself fails — which is what a thrown error here means.
   */
  useEffect(() => {
    let cancelled = false;

    (async () => {
      const [token, storedUser, storedSchool] = await Promise.all([
        storage.getAccessToken(),
        storage.getUser(),
        storage.getSchool(),
      ]);

      if (!token || !storedUser || !storedSchool) {
        if (!cancelled) setStatus("unauthenticated");
        return;
      }

      setToken(token);

      // Render immediately from cache so a resume is not gated on the network.
      if (!cancelled) {
        setUser(storedUser);
        setActiveSchool(storedSchool);
        setStatus("authenticated");
      }

      try {
        const fresh = await endpoints.me();
        if (!cancelled) setUser(fresh);
      } catch {
        // The re-auth chain already ran and failed; the session is gone.
        await storage.clear();
        if (!cancelled) {
          resetState();
          setStatus("unauthenticated");
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [resetState]);

  /** The transport calls this when re-auth is unrecoverable mid-session. */
  useEffect(() => {
    setSessionExpiredHandler(() => {
      resetState();
      setStatus("unauthenticated");
    });
    return () => setSessionExpiredHandler(null);
  }, [resetState]);

  const activate = useCallback(
    async (school: MyMembership, u: UserOut) => {
      // Trade the identity token for a school-scoped one. Only this token is
      // accepted by ERP/LMS/payments/comm routes.
      const scoped = await endpoints.switchContext(school.school_id, school.role);
      setToken(scoped.access_token);

      const refreshToken = pendingRefresh.current;
      if (refreshToken) {
        await storage.saveSession({
          accessToken: scoped.access_token,
          refreshToken,
          user: u,
          school,
        });
      } else {
        // Re-selecting a school within a live session: the refresh token on disk
        // is still valid, so only the parts that changed are rewritten.
        await Promise.all([
          storage.setAccessToken(scoped.access_token),
          storage.setUser(u),
          storage.setSchool(school),
        ]);
      }

      setActiveSchool(school);
      setUser(u);
      setStatus("authenticated");
    },
    [],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const pair = await endpoints.login(email, password);
      setToken(pair.access_token);
      pendingRefresh.current = pair.refresh_token;

      const u = await endpoints.me();
      setUser(u);

      // Only roles with a mobile navigator count. An account whose every
      // membership is web-only (superadmin, accountant, HR, staff) is a valid
      // login with nothing to show, and should say so plainly.
      const mine = (await endpoints.myMemberships()).filter(
        (m) => m.status === "active" && isSupportedRole(m.role),
      );
      setMemberships(mine);

      const only = mine[0];
      if (mine.length === 1 && only) {
        await activate(only, u);
      } else if (mine.length === 0) {
        setToken(null);
        pendingRefresh.current = null;
        throw new Error(
          "This account has no student, teacher, parent or principal access. Please use the web portal.",
        );
      } else {
        setStatus("needs-school");
      }
    },
    [activate],
  );

  const chooseSchool = useCallback(
    async (schoolId: string) => {
      const school = memberships.find((m) => m.school_id === schoolId);
      if (!school || !user) return;
      await activate(school, user);
    },
    [memberships, user, activate],
  );

  const logout = useCallback(async () => {
    // Best-effort server-side revocation; local teardown happens regardless.
    try {
      await endpoints.logout();
    } catch {
      // Offline, or the token already expired. Either way the local clear below
      // is what actually ends the session.
    }
    await storage.clear();
    resetState();
    setStatus("unauthenticated");
  }, [resetState]);

  const role = useMemo<SupportedRole | null>(() => {
    const r = activeSchool?.role;
    return r && isSupportedRole(r) ? r : null;
  }, [activeSchool]);

  const value = useMemo<AuthContextValue>(
    () => ({ status, user, memberships, activeSchool, role, login, chooseSchool, logout }),
    [status, user, memberships, activeSchool, role, login, chooseSchool, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
