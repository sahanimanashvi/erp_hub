"use client";

import Link from "@staff/link";
import { useEffect } from "react";
import { usePathname, useRouter } from "@staff/navigation";
import { Loader2, Lock, Sparkles } from "lucide-react";
import { useAiAccess, useModuleAccess } from "@staff/lib/hooks";
import { firstOpenHref, navItemForPath } from "@staff/lib/nav";

/**
 * Enforces the principal's per-employee module grants on the PAGE, not just the
 * sidebar link. Hiding a link only removes the signpost: the route stayed fully
 * reachable by URL, browser history, or any in-page link, so revoking a module in
 * Employee Designation looked like it "did nothing".
 *
 * Fail-open, deliberately, matching useModuleAccess: while the staff record and
 * privilege settings are still loading — or when the employee has no override and
 * no matching designation — everything renders. Nobody is locked out by a slow
 * request, and the lockout panel never flashes on a normal page load.
 */
export function ModuleGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { allowed, isLibrarian, ready } = useModuleAccess();
  const ai = useAiAccess();
  const item = navItemForPath(pathname);
  const router = useRouter();
  // Where "back" goes, and where a closed Dashboard sends you: the Dashboard
  // when it is open, else the first page this employee's grant opens.
  const home = ready ? firstOpenHref(allowed) : "/dashboard";
  const dashboardClosed = ready && item?.href === "/dashboard" && !allowed(item.module, item.href);
  useEffect(() => {
    if (dashboardClosed) router.replace(home);
  }, [dashboardClosed, home, router]);

  if (!ready || dashboardClosed || (item?.ai && !ai.ready)) {
    return (
      <div className="grid min-h-[50vh] place-items-center">
        <Loader2 className="h-7 w-7 animate-spin text-brand-600" />
      </div>
    );
  }

  // The school's subscription decides AI, before any per-employee grant: a
  // tool the plan leaves out is closed for every teacher in the school.
  if (item?.ai && !ai.allows(item.ai)) {
    const off = ai.policy && !ai.policy.enabled;
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-slate-100 text-slate-500">
          <Sparkles className="h-6 w-6" />
        </div>
        <h1 className="mt-5 text-lg font-bold text-ink-900">
          {off ? "AI is switched off for your school" : `${item.label} isn't in your school's plan`}
        </h1>
        <p className="mt-2 text-sm text-slate-500">
          {(off && ai.policy?.reason) ||
            "Your school's subscription decides which AI tools are available. Ask your principal to contact Skolar to change the plan."}
        </p>
        <Link
          href={home}
          className="mt-6 inline-flex items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-95"
        >
          {home === "/dashboard" ? "Back to Dashboard" : "Back"}
        </Link>
      </div>
    );
  }

  const blocked = !!item && (!allowed(item.module, item.href) || (item.librarianOnly && !isLibrarian));
  if (!blocked) return <>{children}</>;

  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-slate-100 text-slate-500">
        <Lock className="h-6 w-6" />
      </div>
      <h1 className="mt-5 text-lg font-bold text-ink-900">{item.label} isn&apos;t available to you</h1>
      <p className="mt-2 text-sm text-slate-500">
        Your school hasn&apos;t granted you access to this module. Ask your principal to enable it
        under Employee → Designation.
      </p>
      <Link
        href={home}
        className="mt-6 inline-flex items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-95"
      >
        {home === "/dashboard" ? "Back to Dashboard" : "Back"}
      </Link>
    </div>
  );
}
