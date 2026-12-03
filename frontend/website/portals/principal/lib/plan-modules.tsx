"use client";

import { usePathname } from "@principal/navigation";
import { useQuery } from "@tanstack/react-query";
import { api, pageForInstitution, pageInPlan, type InstitutionType } from "@skolar/api";
import { NotInPlan } from "@skolar/ui";
import { inPortal } from "@/lib/portal-nav";
import { useAuth } from "@principal/lib/auth";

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

/**
 * What the picker below Class is called: a school's "Section", a college's
 * "Class (Year/Semester)". The college wording showed on schools' screens, which
 * read as two kinds of institution mixed together (bug sheet BUG-048).
 */
export const COLLEGE_SECTION_LABEL = "Class (Year/Semester)";
export function useSectionLabel(): string {
  return useInstitutionType() === "college" ? COLLEGE_SECTION_LABEL : "Section";
}

/** Replaces a page whose module the school's plan leaves out, or that belongs to the other kind of institution. */
export function PlanGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const modules = usePlanModules();
  const kind = useInstitutionType();
  if (!pageForInstitution("principal", pathname, kind)) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-slate-100 bg-white p-8 text-center shadow-sm">
        <p className="text-lg font-bold text-ink-900">This page is for {kind === "college" ? "schools" : "colleges"}</p>
        <p className="mt-2 text-sm text-slate-500">
          Your institution is set up as a {kind}. The platform&apos;s super admin decides this when the institution is created.
        </p>
      </div>
    );
  }
  if (pageInPlan("principal", pathname, modules)) return <>{children}</>;
  // The shared screen links to a plain path; this portal's dashboard lives under /app (PP-014).
  return <NotInPlan audience="principal" homeHref={inPortal("/app", "/dashboard")} />;
}
