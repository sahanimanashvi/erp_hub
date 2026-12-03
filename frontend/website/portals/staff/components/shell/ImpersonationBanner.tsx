"use client";

import { LogOut, UserCheck } from "lucide-react";
import { getAccessToken } from "@skolar/api";
import { useAuth } from "@staff/lib/auth";

/** When the current token runs out, as "4:35 pm", read from its own `exp`. */
function endsAt(): string | null {
  try {
    const token = getAccessToken();
    const part = token?.split(".")[1];
    if (!part) return null;
    const claims = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/"))) as { exp?: number };
    if (!claims.exp) return null;
    return new Date(claims.exp * 1000).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });
  } catch {
    return null;
  }
}

/**
 * The strip across the top while the principal is looking through this portal
 * as one of their staff ("Log in as" on Employee Search).
 *
 * It says whose portal this is and who opened it, because everything done here
 * is done as that teacher: attendance marked, marks entered, messages sent. Exit
 * ends the visit here and closes the tab the principal portal opened.
 */
export function ImpersonationBanner() {
  const { impersonator, user, logout } = useAuth();
  if (!impersonator) return null;
  const who = user?.full_name || user?.email || "this staff member";
  const until = endsAt();

  function exit() {
    logout();
    // The principal portal opened this tab, so the browser lets it close it.
    // If it will not (opened some other way), the sign-in screen remains.
    window.close();
  }

  return (
    <div role="status" className="flex min-h-10 flex-wrap items-center justify-between gap-x-4 gap-y-1 bg-accent-500 px-4 py-2 text-white sm:px-6">
      <p className="flex min-w-0 items-center gap-2 text-sm">
        <UserCheck className="h-4 w-4 shrink-0" />
        <span className="min-w-0" title={`Everything done here is done as ${who}.`}>
          <span className="font-semibold">Signed in as {who}</span>
          <span className="text-white/90">
            {" "}· opened by {impersonator}{until ? ` · ends at ${until}` : ""}
          </span>
        </span>
      </p>
      <button
        type="button"
        onClick={exit}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-sm font-semibold transition hover:bg-white/25"
      >
        <LogOut className="h-4 w-4" /> Exit
      </button>
    </div>
  );
}
