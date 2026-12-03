"use client";

import Link from "@parent/link";
import { usePathname } from "@parent/navigation";
import { pageForInstitution, pageInPlan } from "@skolar/api";
import { useInstitutionType, usePlanModules } from "@parent/lib/plan-modules";
import { NAV_GROUPS, isAt } from "@parent/lib/nav-groups";
import {
  Award, BookOpen, Bus, Calendar, CalendarCheck, CalendarDays, ClipboardList, FileBarChart, FolderOpen,
  GraduationCap, Home, LogOut, Presentation, UserRound, Wallet,
} from "lucide-react";
import { cn, shellAside, shellNavActive, shellNavIdle } from "@skolar/ui";
import { UnreadMessagesBadge } from "@/components/messages/unread";
import { SchoolMark } from "@/components/layout/SchoolMark";
import { useAuth } from "@parent/lib/auth";

/** One icon per sidebar group (portals/parent/lib/nav-groups.ts). */
const ICONS: Record<string, typeof Home> = {
  home: Home, attendance: CalendarCheck, assignments: ClipboardList, learning: BookOpen, timetable: CalendarDays,
  exams: FileBarChart, college: Award, portfolio: GraduationCap, teachers: Presentation, fees: Wallet,
  transport: Bus, calendar: Calendar, documents: FolderOpen, account: UserRound,
};

export function Sidebar({
  open = false,
  onClose,
}: {
  /** Mobile drawer state. On lg+ the sidebar is always visible and these are unused. */
  open?: boolean;
  onClose?: () => void;
} = {}) {
  const pathname = usePathname();
  const planModules = usePlanModules();
  const institution = useInstitutionType();
  const { logout, activeSchool } = useAuth();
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
          `fixed inset-y-0 left-0 z-50 flex w-64 flex-col ${shellAside} print:hidden`,
          "transition-transform duration-200 lg:translate-x-0 lg:transition-none",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
      <div className="flex h-16 items-center gap-2.5 px-6">
        {/* The school's own logo and name once it has saved a logo, as the
            principal portal shows; the Skolar mark until then (sheet round 11, BUG-164). */}
        <SchoolMark portal="Parent Portal" schoolName={activeSchool?.school_name} />
      </div>
      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4">
        {NAV_GROUPS.map((g) => {
          // A group shows when any of its pages is in the school's plan and
          // kind; it opens the first such page.
          const pages = g.pages.filter((p) => pageInPlan("parent", p.href, planModules) && pageForInstitution("parent", p.href, institution));
          if (pages.length === 0) return null;
          const active = g.pages.some((p) => isAt(pathname, p.href));
          const Icon = ICONS[g.icon] ?? Home;
          return (
            <Link
              key={g.key}
              href={pages[0]!.href}
              className={cn(
                "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition",
                active ? shellNavActive : shellNavIdle,
              )}
            >
              <Icon className="h-5 w-5" />
              {g.label}
              {/* Messages lives in this group: its unread count (Teacher BUG-001). */}
              {g.pages.some((p) => p.href === "/messages") && <UnreadMessagesBadge />}
            </Link>
          );
        })}
      </nav>
      {/* Sign out on a phone, where the top bar has no room to say it
          (Parent TEST 2 BUG-12); from sm up it is in the top bar. */}
      <div className="border-t border-slate-200/70 px-3 py-3 sm:hidden">
        <button
          type="button"
          onClick={logout}
          data-testid="drawer-sign-out"
          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-rose-50 hover:text-rose-600"
        >
          <LogOut className="h-5 w-5" />
          Sign out
        </button>
      </div>
      </aside>
    </>
  );
}
