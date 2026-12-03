/**
 * Receiving the demo visitor's identity from the website.
 *
 * The website and each portal are separate ORIGINS, so localStorage on
 * skolarbot.com is not readable on student.skolarbot.com. The only moment they
 * can share anything is the hand-off itself, so the website puts the visitor's
 * token on the launch URL as `?vid=` and this stores it on arrival.
 *
 * The token names a person for metering the AI's free credits. It grants no
 * access — the portal's own sign-in still does that — which is why a query
 * parameter is an acceptable carrier here and would not be for a session token.
 */

const VISITOR_KEY = "skolar.demo.visitor";

/**
 * Take `?vid=` off the URL, keep it, and strip it from the address bar.
 *
 * Call once as a portal boots. Removing the parameter afterwards matters: it
 * stops the token being copied into a shared link or a bug report, and stops a
 * refresh re-applying a token the visitor has since replaced.
 */
export function captureVisitorFromUrl(): void {
  if (typeof window === "undefined") return;
  try {
    const url = new URL(window.location.href);
    const vid = url.searchParams.get("vid");
    if (!vid) return;

    window.localStorage.setItem(VISITOR_KEY, JSON.stringify({ identity_token: vid }));

    url.searchParams.delete("vid");
    window.history.replaceState({}, "", url.toString());
  } catch {
    // Storage disabled, or a URL we cannot parse. The visitor falls back to the
    // shared allowance, which is the strict bucket — never a reason to fail boot.
  }
}
