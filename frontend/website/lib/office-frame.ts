"use client";

import { useSyncExternalStore } from "react";

/**
 * The staff portal's "School office": the office modules a designation gives an
 * employee (Admissions, Fees, Transport...) opened INSIDE the staff portal.
 *
 * Those screens are the principal portal's. Rather than send the employee off to
 * /app (a different portal, its own menu and top bar), the staff portal shows
 * them in a frame at /staff/office/<page>, under its own menu and top bar, and
 * the principal portal, finding itself in that frame, draws only the page.
 *
 *   /staff/office/admissions/enquiry  frames  /app/admissions/enquiry
 *
 * The two sides talk with postMessage, same origin only: the frame says where it
 * is (PATH), so the staff address and menu follow it; the staff menu says where
 * to go (GO), so a click there moves the frame without reloading it.
 */

/** The staff portal's path for the office, and the principal portal's path. */
export const OFFICE_BASE = "/staff/office";
export const PRINCIPAL_BASE = "/app";

/** frame -> staff: the principal-portal path (with ?query) now showing. */
export const OFFICE_PATH_MSG = "skolar:office-path";
/** staff -> frame: open this principal-portal path. */
export const OFFICE_GO_MSG = "skolar:office-go";

export type OfficeMessage = { type: typeof OFFICE_PATH_MSG | typeof OFFICE_GO_MSG; path: string };

/** A path this side may navigate to: a root path on this origin, nothing else. */
export function isLocalPath(path: unknown): path is string {
  return typeof path === "string" && path.startsWith("/") && !path.startsWith("//") && !path.includes("\\");
}

/** Is this page the principal portal inside the staff portal's office frame? */
export function inStaffFrame(): boolean {
  if (typeof window === "undefined" || window.parent === window) return false;
  try {
    // Reading the parent's address throws unless it is this origin.
    const p = window.parent.location.pathname;
    return p === OFFICE_BASE || p.startsWith(`${OFFICE_BASE}/`);
  } catch {
    return false;
  }
}

const noSubscribe = () => () => {};

/** inStaffFrame() for rendering: false on the server and through hydration. */
export function useInStaffFrame(): boolean {
  return useSyncExternalStore(noSubscribe, inStaffFrame, () => false);
}

/** Where the staff portal keeps its refresh token (portals/staff/lib/auth.tsx). */
export const STAFF_REFRESH_KEY = "skolar.teacher.refresh";

/**
 * Spend the staff portal's refresh token one renewal at a time.
 *
 * The office frame renews with the staff portal's refresh token, and the staff
 * page around it renews with the same one. Both tokens run out together, so two
 * renewals could read the same refresh token before either stored the new one,
 * and the server reads the second use as a stolen token and ends the session.
 * The lock, held across this browser's tabs and frames, makes the second wait
 * and then read the token the first one stored.
 */
export function withStaffRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== "undefined" ? navigator.locks : undefined;
  return locks ? (locks.request(STAFF_REFRESH_KEY, fn) as Promise<T>) : fn();
}
