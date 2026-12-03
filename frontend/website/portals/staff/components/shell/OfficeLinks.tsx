"use client";

/**
 * "School office" in the staff menu: the principal-portal pages the principal
 * ticked for this employee on Employee → Designation (Fees, Transport,
 * Admissions...), laid out as the principal portal's own menu lays them out -
 * the same groups, names and order (lib/office-menu.ts) - and only the pages
 * ticked.
 *
 * Their screens are the principal portal's, shown here inside this portal at
 * /staff/office/<page> (OfficeFrame, lib/office-frame.ts), so the employee keeps
 * this menu and top bar.
 *
 * The server adds the modules' permissions to the employee's token
 * (skolar_common/module_access.py), so the pages work rather than refuse.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Briefcase, ChevronDown } from "lucide-react";
import { api, officePageAllowed, pageForInstitution, pageInPlan } from "@skolar/api";
import { cn, shellNavActive, shellNavIdle } from "@skolar/ui";
import Link from "@staff/link";
import { usePathname } from "@staff/navigation";
import { useAuth } from "@staff/lib/auth";
import { useInstitutionType, usePlanModules } from "@staff/lib/plan-modules";
import { officeMenuGroups, officeMenuPages, type OfficePage } from "@/lib/office-menu";
import { officeHref } from "./OfficeFrame";

/** The longest menu entry this office page sits under. */
function activeHref(page: string, pages: OfficePage[]): string | undefined {
  let best: string | undefined;
  for (const p of pages) {
    if ((page === p.href || page.startsWith(`${p.href}/`)) && (!best || p.href.length > best.length)) best = p.href;
  }
  return best;
}

export function OfficeLinks({ onNavigate }: { onNavigate?: () => void }) {
  const { status, activeSchool } = useAuth();
  const pathname = usePathname();
  const planModules = usePlanModules();
  const institution = useInstitutionType();
  const q = useQuery({
    queryKey: ["office-access", activeSchool?.school_id],
    queryFn: () => api.myOfficeAccess(),
    enabled: status === "authenticated",
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const data = q.data;
  const groups = useMemo(() => {
    if (!data) return [];
    const open = new Set(data.modules);
    const grants = data.grants ?? null;
    const menu = officeMenuPages();
    return officeMenuGroups()
      .map((g) => ({
        label: g.label,
        // The pages the principal ticked, that this school's plan and kind
        // (school or college) have at all.
        pages: g.pages.filter(
          (p) =>
            open.has(p.key) &&
            officePageAllowed(grants, p.href, menu) &&
            pageInPlan("principal", p.href, planModules) &&
            pageForInstitution("principal", p.href, institution),
        ),
      }))
      .filter((g) => g.pages.length > 0);
  }, [data, planModules, institution]);

  // The office page showing now, if this is one ("/office/fees" -> "/fees").
  const inOffice = pathname === "/office" || pathname.startsWith("/office/");
  const page = inOffice ? pathname.slice("/office".length) || "/" : null;
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  if (!groups.length) return null;

  return (
    <div className="mt-4 space-y-0.5 border-t border-slate-100 pt-4" data-testid="office-links">
      <p className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">School office</p>
      {groups.map((g) => {
        const on = page ? activeHref(page, g.pages) : undefined;
        const inside = !!on;
        if (g.pages.length === 1) {
          const only = g.pages[0]!;
          return (
            <Link
              key={g.label}
              href={officeHref(only.href)}
              onClick={onNavigate}
              className={cn("flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition", inside ? shellNavActive : shellNavIdle)}
            >
              <Briefcase className="h-5 w-5 shrink-0" />
              {g.label === only.label ? g.label : `${g.label}: ${only.label}`}
            </Link>
          );
        }
        const isOpen = expanded[g.label] ?? inside;
        let lastStage: string | undefined;
        return (
          <div key={g.label} className="space-y-0.5">
            <button
              type="button"
              onClick={() => setExpanded((o) => ({ ...o, [g.label]: !isOpen }))}
              aria-expanded={isOpen}
              className={cn(
                "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition",
                inside ? shellNavActive : shellNavIdle,
              )}
            >
              <Briefcase className="h-5 w-5 shrink-0" />
              <span className="flex-1 text-left">{g.label}</span>
              <ChevronDown className={cn("h-4 w-4 shrink-0 text-slate-400 transition-transform", isOpen && "rotate-180")} />
            </button>
            {isOpen && (
              <div className="mt-0.5 space-y-0.5 border-l border-brand-100 pl-3">
                {g.pages.map((p) => {
                  const active = p.href === on;
                  // The principal menu's stage captions (Set up, Collect, Reports...).
                  const caption = p.stage && p.stage !== lastStage ? p.stage : undefined;
                  if (p.stage) lastStage = p.stage;
                  return (
                    <div key={p.href}>
                      {caption && <p className="px-3 pb-0.5 pt-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">{caption}</p>}
                      <Link
                        href={officeHref(p.href)}
                        onClick={onNavigate}
                        className={cn(
                          "flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-[13px] transition",
                          active ? "font-semibold text-brand-700" : "text-slate-500 hover:bg-brand-50 hover:text-brand-700",
                        )}
                      >
                        <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", active ? "bg-brand-600" : "bg-slate-300")} />
                        {p.label}
                      </Link>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

