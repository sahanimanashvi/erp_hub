/**
 * Persisted session, in expo-secure-store (Keychain / EncryptedSharedPreferences).
 *
 * The web portals keep three plain-localStorage keys — token, user, school
 * (frontend/parent/lib/auth.tsx:20-22) — and notably do NOT keep the refresh
 * token. That is exactly why a web session cannot survive its 15-minute access
 * token expiring: there is nothing to refresh with.
 *
 * Mobile stores four things. The refresh token and school id are the additions,
 * and they are what make a backgrounded app able to rebuild a working session on
 * resume without a re-login.
 */
import * as SecureStore from "expo-secure-store";
import type { MyMembership, UserOut } from "@skolar/api";

const K_ACCESS = "skolar.mobile.access";
const K_REFRESH = "skolar.mobile.refresh";
const K_USER = "skolar.mobile.user";
const K_SCHOOL = "skolar.mobile.school";

const ALL = [K_ACCESS, K_REFRESH, K_USER, K_SCHOOL];

/**
 * SecureStore throws on some devices (no keychain, locked device) rather than
 * returning null. A read failure should mean "no session", never a crash on
 * launch, so every getter degrades to null.
 */
async function get(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key);
  } catch {
    return null;
  }
}

async function set(key: string, value: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, value);
  } catch {
    // Non-fatal: the in-memory session still works for this app run.
  }
}

function parse<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export const storage = {
  getAccessToken: () => get(K_ACCESS),
  setAccessToken: (t: string) => set(K_ACCESS, t),

  getRefreshToken: () => get(K_REFRESH),
  setRefreshToken: (t: string) => set(K_REFRESH, t),

  async getUser(): Promise<UserOut | null> {
    return parse<UserOut>(await get(K_USER));
  },
  setUser: (u: UserOut) => set(K_USER, JSON.stringify(u)),

  async getSchool(): Promise<MyMembership | null> {
    return parse<MyMembership>(await get(K_SCHOOL));
  },
  setSchool: (s: MyMembership) => set(K_SCHOOL, JSON.stringify(s)),

  /** Persist a whole authenticated session in one go. */
  async saveSession(params: {
    accessToken: string;
    refreshToken: string;
    user: UserOut;
    school: MyMembership;
  }): Promise<void> {
    await Promise.all([
      set(K_ACCESS, params.accessToken),
      set(K_REFRESH, params.refreshToken),
      set(K_USER, JSON.stringify(params.user)),
      set(K_SCHOOL, JSON.stringify(params.school)),
    ]);
  },

  async clear(): Promise<void> {
    await Promise.all(
      ALL.map(async (k) => {
        try {
          await SecureStore.deleteItemAsync(k);
        } catch {
          // Already gone, or the store is unavailable — either way, nothing to do.
        }
      }),
    );
  },
};
