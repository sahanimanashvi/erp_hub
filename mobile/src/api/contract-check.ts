/**
 * Phase 0 smoke test: proves @skolar/api resolves and typechecks from the mobile
 * app across the pnpm symlink, with Metro's package-exports resolution.
 *
 * This is a compile-time check only — nothing here runs. If `pnpm typecheck`
 * passes, the read-only contract import works and the whole architecture holds.
 */
import {
  ApiClientError,
  ROLES,
  type MyMembership,
  type Page,
  type Role,
  type ScopedToken,
  type StudentRecord,
  type TokenPair,
  type UserOut,
} from "@skolar/api";

// The auth flow's three token shapes.
export type _Pair = TokenPair;
export type _Scoped = ScopedToken;
export type _User = UserOut;
export type _Membership = MyMembership;

// The pagination envelope every list endpoint returns.
export type _StudentPage = Page<StudentRecord>;

// The error envelope — reused rather than redefined, so mobile and web report
// backend failures identically.
export type _Err = ApiClientError;

// Roles come from the shared enum, not a local copy that could drift.
export const MOBILE_ROLES = ROLES;
export type MobileRole = Role;

/**
 * Roles with a mobile navigator. The principal stack is an oversight dashboard
 * — read-only KPIs, attendance, people and fees. The full ERP (setup tree,
 * CRUD, report builder) stays on the web portal. superadmin stays web-only.
 */
export const SUPPORTED_ROLES = ["student", "teacher", "parent", "principal"] as const;
export type SupportedRole = (typeof SUPPORTED_ROLES)[number];

export function isSupportedRole(role: string): role is SupportedRole {
  return (SUPPORTED_ROLES as readonly string[]).includes(role);
}
