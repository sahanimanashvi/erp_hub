"use client";

/**
 * This portal for an employee who is not the principal.
 *
 * Employee → Designation can give a teacher or other employee office modules —
 * Fees, Transport, Admission and the rest that have no staff-portal page. They
 * sign in here (or arrive from the staff portal's "School office" links) and see
 * only those modules: the menu, the pages they may open and the page they land
 * on all come from GET /api/erp/staff/me/office-access, the same rule the server
 * uses to put the modules' permissions in their token.
 *
 * For the principal every page is open and nothing is fetched.
 */
import { useEffect, useRef, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { api, OFFICE_MODULES, officeModuleForPath, officePageAllowed } from "@skolar/api";
import Link from "@principal/link";
import { usePathname, useRouter } from "@principal/navigation";
import { useAuth } from "./auth";
import { useInStaffFrame } from "@/lib/office-frame";
import { officeMenuPages } from "@/lib/office-menu";

/** The staff portal, where an employee's own pages are. */
const STAFF_PORTAL = process.env.NEXT_PUBLIC_TEACHER_URL || "/staff";

export type OfficeAccess = {
  /** True for an employee's session, false for the principal's. */
  office: boolean;
  /** False until an employee's modules have loaded. */
  ready: boolean;
  /** May this session open this portal path? */
  allows: (href: string) => boolean;
  /** Where an employee lands: the first page of their first module. */
  home: string;
  /** The office modules open to an employee, in menu order. */
  modules: { key: string; label: string; href: string }[];
};

export function useOfficeAccess(): OfficeAccess {
  const { activeSchool, renew } = useAuth();
  const qc = useQueryClient();
  const office = !!activeSchool && activeSchool.role !== "principal";
  const q = useQuery({
    queryKey: ["office-access", activeSchool?.school_id, activeSchool?.role],
    queryFn: () => api.myOfficeAccess(),
    enabled: office,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  // A grant changed after this token was minted: renew it, so the server allows
  // what the menu now offers (and stops allowing what it no longer does).
  const renewing = useRef(false);
  useEffect(() => {
    if (!office || !q.data || q.data.token_current || renewing.current) return;
    renewing.current = true;
    renew()
      .then(() => qc.invalidateQueries({ queryKey: ["office-access"] }))
      .finally(() => {
        renewing.current = false;
      });
  }, [office, q.data, renew, qc]);

  const granted = new Set(q.data?.modules ?? []);
  // The pages ticked on Employee → Designation, not just their modules: a
  // module's other pages stay shut (grants saved before page ticks open the
  // whole module, as they always did).
  const grants = q.data ? (q.data.grants ?? null) : [];
  const allows = (href: string) => {
    if (!office) return true;
    const path = href.split(/[?#]/)[0] ?? href;
    // The module must be one the server opened for this token, and the page
    // one of its ticked pages.
    const key = officeModuleForPath(path);
    return !!key && granted.has(key) && officePageAllowed(grants, path, officeMenuPages());
  };
  const pages = office ? officeMenuPages().filter(allows) : [];
  const modules = OFFICE_MODULES.filter((m) => granted.has(m.key)).map((m) => ({
    key: m.key,
    label: m.label,
    href: pages.find((p) => officeModuleForPath(p) === m.key) ?? m.pages[0] ?? "/",
  }));
  return {
    office,
    ready: !office || q.isSuccess || q.isError,
    allows,
    home: pages[0] ?? modules[0]?.href ?? "/dashboard",
    modules,
  };
}

/**
 * Keeps an employee to their office modules: a page outside them shows a short
 * note instead (the server would refuse its data anyway), and the dashboard,
 * which is the whole school's, sends them to their first module instead.
 */
export function OfficeGuard({ children }: { children: ReactNode }) {
  const access = useOfficeAccess();
  const pathname = usePathname();
  const router = useRouter();
  const framed = useInStaffFrame();
  const blocked = access.office && access.ready && !access.allows(pathname);
  const toHome = blocked && access.modules.length > 0 && (pathname === "/" || pathname === "/dashboard");
  useEffect(() => {
    if (toHome) router.replace(access.home);
  }, [toHome, access.home, router]);

  if (!access.office) return <>{children}</>;
  if (!access.ready || toHome) {
    return (
      <div className="grid min-h-[40vh] place-items-center">
        <Loader2 className="h-6 w-6 animate-spin text-brand-600" />
      </div>
    );
  }
  if (!blocked) return <>{children}</>;
  const none = access.modules.length === 0;
  return (
    <div className="mx-auto max-w-lg rounded-2xl border border-slate-100 bg-white p-8 text-center shadow-sm">
      <p className="text-lg font-bold text-ink-900">{none ? "No school office modules" : "Not part of your access"}</p>
      <p className="mt-2 text-sm text-slate-500">
        {none
          ? "Your designation no longer gives you any office module. The principal sets this in Employee → Designation."
          : "This page is not one of the pages ticked for you. The principal sets this in Employee → Designation."}
      </p>
      <div className="mt-5 flex flex-wrap justify-center gap-3">
        {!none && (
          <Link href={access.home} className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700">
            Go to {access.modules[0]?.label}
          </Link>
        )}
        {/* Inside the staff portal's frame its menu is already beside this. */}
        {!framed && (
          <a href={STAFF_PORTAL} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-ink-700 hover:bg-slate-50">
            Back to the staff portal
          </a>
        )}
      </div>
    </div>
  );
}
