"use client";

/**
 * Client-side mirror of skolar_common/rbac.py — for UI gating only. The
 * backend's can_access()/require() dependencies are the real enforcement
 * boundary; this hook just decides what to show.
 *
 * Only a super admin can sign in to this console (auth.tsx refuses everyone
 * else, a principal included), and Role.SUPERADMIN bypasses every permission
 * check server-side (Principal.has() / Principal.is_superadmin) — so can()
 * mirrors that bypass rather than re-deriving individual grants. It still
 * answers false without a super admin, so a stale or half-loaded session shows
 * nothing rather than everything.
 */
import { useAuth } from "./auth";

export function usePermissions() {
  const { user } = useAuth();

  function can(_key: string): boolean {
    return user?.is_superadmin === true;
  }

  // No school-level module toggle system exists on the backend yet.
  function moduleEnabled(_mod: string): boolean {
    return true;
  }

  return { can, moduleEnabled };
}
