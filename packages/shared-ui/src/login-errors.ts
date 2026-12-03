/**
 * Why a sign-in was refused, as a CODE that can travel in an address.
 *
 * A portal that cannot finish a sign-in sends the visitor back to the website's
 * /login with the reason. That reason used to be the message itself
 * (`/login?error=<text>`), and /login printed whatever arrived in its red error
 * box — so anyone could mail a link that made skolarbot.com say "Your account
 * is locked. Call 00000" in an official-looking box. Now only a code crosses
 * the address, /login looks it up here, and anything not in this table shows
 * nothing at all.
 *
 * The portals still show the full message (with the school's name) on their
 * own screens: `SignInError.message` stays rich, only `code` is sent on.
 */

export const LOGIN_ERRORS = {
  no_principal_role: "This account has no active principal role.",
  no_staff_role: "This account has no active staff role.",
  no_parent_role: "This account has no active parent enrollment.",
  no_student_role: "This account has no active enrollment.",
  no_admin_role: "This account has no active admin role.",
  not_superadmin:
    "The Super Admin console is for Skolar's platform team only. Principals and school staff: sign in to your own portal from the Skolar sign-in page.",
  not_at_school: "This account isn't a member of this school.",
  membership_suspended: "Your access has been suspended by your school. Contact your school's administrator.",
  school_suspended: "Your school is suspended. Contact your school's administrator.",
  school_archived: "Your school is no longer on Skolar. Contact your school's administrator.",
  sign_in_failed: "Could not sign you in. Please try again.",
} as const;

export type LoginErrorCode = keyof typeof LOGIN_ERRORS;

/** A refusal a portal can explain: `code` for the address, `message` for its own screen. */
export class SignInError extends Error {
  readonly code: LoginErrorCode;
  constructor(code: LoginErrorCode, message?: string) {
    super(message ?? LOGIN_ERRORS[code]);
    this.name = "SignInError";
    this.code = code;
  }
}

/** The code to send to /login for any failure: an unexplained one is generic. */
export function signInErrorCode(err: unknown): LoginErrorCode {
  return err instanceof SignInError ? err.code : "sign_in_failed";
}

/** The text for a code read from an address. Unknown codes, and free text, give "". */
export function loginErrorMessage(code: string | null | undefined): string {
  if (!code || !Object.prototype.hasOwnProperty.call(LOGIN_ERRORS, code)) return "";
  return LOGIN_ERRORS[code as LoginErrorCode];
}

/**
 * The refusal for an account that holds no role a portal admits, keyed by the
 * portal slugs the website uses (`teacher` is the staff portal).
 */
export const PORTAL_REFUSAL: Record<string, LoginErrorCode> = {
  principal: "no_principal_role",
  teacher: "no_staff_role",
  parent: "no_parent_role",
  student: "no_student_role",
  "super-admin": "not_superadmin",
};
