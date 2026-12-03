"use client";

import { useMemo, useState } from "react";
import Link from "@staff/link";
import { usePathname } from "@staff/navigation";
import { pageForInstitution, pageInPlan } from "@skolar/api";
import { useInstitutionType, usePlanModules } from "@staff/lib/plan-modules";
import { useAuth } from "@staff/lib/auth";
import { ChevronDown } from "lucide-react";
import { aiLabOffered, cn, shellAside, shellNavActive, shellNavIdle } from "@skolar/ui";
import { useAiAccess, useIsDriver, useIsGrievanceMember, useModuleAccess } from "@staff/lib/hooks";
import { NAV, navItemForPath, type NavItem } from "@staff/lib/nav";
import { UnreadMessagesBadge } from "@/components/messages/unread";
import { SchoolMark } from "@/components/layout/SchoolMark";
import { OfficeLinks } from "./OfficeLinks";

// Skolar AI Labs (ai-lab/); listed only where there is a lab to open.
const AI_LAB_URL = process.env.NEXT_PUBLIC_AI_LAB_URL ?? "";

/** A plain entry, or a module that expands to its own pages. */
type Row =
  | { kind: "item"; item: NavItem }
  | { kind: "group"; head: NavItem; children: NavItem[] };

/**
 * Fold the flat NAV into rows for rendering: a `header` entry takes ownership of
 * the `child` entries that follow it.
 *
 * The list stays flat because the route guard reads it that way — one list is
 * what keeps a revoked module closing the page and not just hiding the link.
 * The nesting is a rendering concern, so it is resolved here.
 */
function toRows(items: NavItem[]): Row[] {
  const rows: Row[] = [];
  for (const item of items) {
    if (item.header) {
      rows.push({ kind: "group", head: item, children: [] });
      continue;
    }
    const last = rows[rows.length - 1];
    if (item.child && last?.kind === "group") {
      last.children.push(item);
      continue;
    }
    rows.push({ kind: "item", item });
  }
  return rows;
}

export function Sidebar({
  open = false,
  onClose,
}: {
  /** Mobile drawer state. On lg+ the sidebar is always visible and these are unused. */
  open?: boolean;
  onClose?: () => void;
} = {}) {
  const pathname = usePathname();
  const { activeSchool } = useAuth();
  const { allowed, isLibrarian } = useModuleAccess();
  const isDriver = useIsDriver();
  const isGrievanceMember = useIsGrievanceMember();
  const current = navItemForPath(pathname);
  const ai = useAiAccess();
  const planModules = usePlanModules();
  const institution = useInstitutionType();
  const items = NAV.filter(
    (item) =>
      pageInPlan("teacher", item.href, planModules) && pageForInstitution("teacher", item.href, institution) &&
      allowed(item.module, item.href) && (!item.librarianOnly || isLibrarian) && (!item.driverOnly || isDriver) && (!item.grievanceOnly || isGrievanceMember) && ai.allows(item.ai) &&
      (item.href !== "/ai/lab" || aiLabOffered(AI_LAB_URL)),
  );
  const rows = useMemo(() => toRows(items), [items]);
  // Which modules are expanded. Unset falls back to "open if you are inside it",
  // so landing on a sub-page shows you where you are without a click.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  return (
    <>
      {/* Backdrop — mobile only. Tapping it dismisses the drawer. */}
      <div
        onClick={onClose}
        aria-hidden
        className={cn(
          "fixed inset-0 z-40 bg-slate-900/40 transition-opacity lg:hidden",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      <aside
        className={cn(
          // Below lg this is an off-canvas drawer; from lg it is the static rail
          // the layout already reserves space for with `lg:pl-64`.
          `fixed inset-y-0 left-0 z-50 flex w-64 flex-col ${shellAside}`,
          "transition-transform duration-200 lg:translate-x-0 lg:transition-none",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
      <div className="flex h-16 items-center gap-2.5 px-6">
        {/* The school's own logo and name once it has saved a logo, as the
            principal portal shows; the Skolar mark until then (sheet round 11, BUG-164). */}
        <SchoolMark portal="Staff" schoolName={activeSchool?.school_name} />
      </div>
      {/* Scrolls independently of the page: the governed list can outgrow a short
          viewport, and the rail is fixed so the window scrollbar can't reach it. */}
      <nav className="flex-1 space-y-1 overflow-y-auto overscroll-contain px-3 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {rows.map((row) => {
          if (row.kind === "item") {
            const item = row.item;
            // Longest match wins, the same rule the route guard uses: on
            // /library/issue only that entry lights up, not its parent too.
            const active = current?.href === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={onClose}
                className={cn(
                  "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition",
                  active ? shellNavActive : shellNavIdle,
                )}
              >
                <item.icon className="h-5 w-5 shrink-0" />
                {item.label}
                {/* Unread messages, so a parent's message shows here too (Teacher BUG-001). */}
                {item.href === "/messages" && <UnreadMessagesBadge />}
              </Link>
            );
          }

          // A module that expands to its own pages. Open by default when you are
          // already inside it, so a sub-page shows its context without a click.
          const inside = row.children.some((c) => c.href === current?.href);
          const isOpen = expanded[row.head.label] ?? inside;
          return (
            <div key={row.head.href} className="space-y-0.5">
              <button
                onClick={() => setExpanded((o) => ({ ...o, [row.head.label]: !isOpen }))}
                aria-expanded={isOpen}
                className={cn(
                  "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition",
                  inside ? shellNavActive : shellNavIdle,
                )}
              >
                <row.head.icon className="h-5 w-5 shrink-0" />
                <span className="flex-1 text-left">{row.head.label}</span>
                <ChevronDown className={cn("h-4 w-4 shrink-0 text-slate-400 transition-transform", isOpen && "rotate-180")} />
              </button>
              {isOpen && (
                <div className="mt-0.5 space-y-0.5 border-l border-brand-100 pl-3">
                  {row.children.map((c) => {
                    const on = c.href === current?.href;
                    return (
                      <Link
                        key={c.href}
                        href={c.href}
                        onClick={onClose}
                        className={cn(
                          "flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-[13px] transition",
                          on ? "font-semibold text-brand-700" : "text-slate-500 hover:bg-brand-50 hover:text-brand-700",
                        )}
                      >
                        <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", on ? "bg-brand-600" : "bg-slate-300")} />
                        {c.label}
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
        {/* Office modules the principal granted (Employee → Designation). */}
        <OfficeLinks onNavigate={onClose} />
      </nav>
      </aside>
    </>
  );
}
