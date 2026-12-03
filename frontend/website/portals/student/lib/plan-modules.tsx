"use client";

import { usePathname } from "@student/navigation";
import { useQuery } from "@tanstack/react-query";
import { api, pageForInstitution, pageInPlan, type InstitutionType } from "@skolar/api";
import { NotInPlan } from "@skolar/ui";
import { inPortal } from "@/lib/portal-nav";
import { useAuth } from "@student/lib/auth";

/**
 * The ERP modules the active school's plan includes; null = every module.
 *
 * Read live from /api/tenancy/memberships/me rather than only from the stored
 * membership, which is saved at sign-in and would keep a plan change hidden
 * until the next one. Until the live answer arrives the stored one is used.
 */
export function usePlanModules(): string[] | null {
  const { activeSchool } = useAuth();
  const schoolId = activeSchool?.school_id;
  const q = useQuery({
    queryKey: ["plan-modules", schoolId],
    queryFn: api.myMemberships,
    enabled: !!schoolId,
    staleTime: 60_000,
  });
  const live = q.data?.find((m) => m.school_id === schoolId);
  return (live ?? activeSchool)?.modules ?? null;
}

/**
 * School or college, as the super admin set it. Read live like the plan, so a change
 * on the super admin's side shows without signing in again.
 */
export function useInstitutionType(): InstitutionType {
  const { activeSchool } = useAuth();
  const schoolId = activeSchool?.school_id;
  const q = useQuery({
    queryKey: ["plan-modules", schoolId],
    queryFn: api.myMemberships,
    enabled: !!schoolId,
    staleTime: 60_000,
  });
  const live = q.data?.find((m) => m.school_id === schoolId);
  return (live ?? activeSchool)?.institution_type === "college" ? "college" : "school";
}

/** Replaces a page whose module the school's plan leaves out, or that belongs to the other kind of institution. */
export function PlanGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const modules = usePlanModules();
  const kind = useInstitutionType();
  if (!pageForInstitution("student", pathname, kind)) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-100 bg-white p-8 text-center shadow-sm">
        <p className="text-lg font-bold text-ink-900">This page is for {kind === "college" ? "schools" : "colleges"}</p>
        <p className="mt-2 text-sm text-slate-500">Your institution is set up as a {kind}.</p>
      </div>
    );
  }
  if (pageInPlan("student", pathname, modules)) return <>{children}</>;
  // The shared screen links to a plain path; this portal's dashboard lives under /student (PP-014).
  return <NotInPlan audience="school" homeHref={inPortal("/student", "/dashboard")} />;
}
