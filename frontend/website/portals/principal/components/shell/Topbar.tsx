"use client";

import { LogOut } from "lucide-react";
import { usePathname, useRouter } from "@principal/navigation";
import { NotificationBell, shellIconBtn, shellTopbar } from "@skolar/ui";
import { api } from "@skolar/api";
import { useAuth } from "@principal/lib/auth";
import { Avatar } from "@principal/components/ui";
import { useSchools } from "@principal/lib/schools";
import { useCurrentPageTitle } from "@principal/components/shell/PageTitle";
import { NavMenuButtons } from "@principal/components/shell/NavMenuButtons";
import { GlobalSearch } from "@principal/components/GlobalSearch";

// Which module a notification is about, so clicking one lands on the right
// page. This portal groups most modules under a parent segment that has no
// page of its own (/fees and /homework are 404s), so these point at the
// landing child instead. Unknown kinds just mark themselves read.
const NOTIFICATION_ROUTES: Record<string, string> = {
  assignment: "/homework/manage",
  homework: "/homework/manage",
  announcement: "/communication/notice-board",
  notice: "/communication/notice-board",
  // payment-service emits "fee"; the seeded principal notifications use "fees".
  fee: "/accounting",
  fees: "/accounting",
  payment: "/accounting",
  attendance: "/attendance",
  ptm: "/ptm-feedback",
  meeting: "/ptm-feedback",
  feedback: "/teacher-feedback",
  message_report: "/message-reports",
  leave: "/leave",
  exam: "/exam-management/manage-exam",
};

export function Topbar({ onMenu, collapsed = false, onToggleCollapse }: {
  onMenu?: () => void;
  /** Desktop: the sidebar is a narrow icon rail; the menu button widens it again. */
  collapsed?: boolean;
  onToggleCollapse?: () => void;
} = {}) {
  const router = useRouter();
  // The bell recounts on every page change (Parent TEST 2 BUG-02).
  const pathname = usePathname();
  const { user, logout } = useAuth();
  const title = useCurrentPageTitle();
  const { active } = useSchools();

  return (
    // bg-white/80 let the page text scroll through and smear under the bar; /95
    // keeps the frosted edge but is opaque enough to actually cover content.
    <header className={`sticky top-0 z-30 flex h-16 items-center justify-between gap-2 ${shellTopbar} px-4 sm:px-6`}>
      <div className="flex min-w-0 flex-1 items-center gap-2 text-sm text-slate-500">
        <NavMenuButtons openDrawer={() => onMenu?.()} collapsed={collapsed} toggleCollapsed={() => onToggleCollapse?.()} />
        {/* The page's own heading (see PageTitle). The school's name is in the
            sidebar, which below lg is a closed drawer, so it is repeated here. */}
        <div className="min-w-0">
          {active?.name && <p className="truncate text-xs text-slate-500 lg:hidden">{active.name}</p>}
          <h1 className="truncate text-base font-bold tracking-tight text-ink-900 sm:text-xl">{title}</h1>
        </div>
      </div>
      {/* The one search box (§41, RPT-110); "/" focuses it. Desktop only: below lg
          the bar holds the menu button, the title and the controls and no more. */}
      <GlobalSearch />
      {/* shrink-0: a long title gives way, not the controls. Letting this group
          shrink pushed Sign out past the edge of a phone screen. */}
      <div className="flex shrink-0 items-center gap-2 sm:gap-4">
        <NotificationBell
          fetchList={api.notifications}
          fetchUnread={api.notificationsUnread}
          markRead={api.markNotificationRead}
          markAll={api.markAllNotificationsRead}
          hrefFor={(n) => NOTIFICATION_ROUTES[n.kind] ?? null}
          onNavigate={(href) => router.push(href)}
          refreshKey={pathname}
        />
        {/* Names and emails are user data of unknown length — cap and truncate
            them so they can never push the avatar and sign-out off screen. */}
        <div className="hidden min-w-0 max-w-[45vw] text-right sm:block lg:max-w-xs">
          <p className="truncate text-sm font-medium text-ink-900">{user?.full_name ?? "Principal"}</p>
          <p className="truncate text-xs text-slate-500">{user?.email}</p>
        </div>
        <Avatar name={user?.full_name ?? "Principal"} seed={user?.email} className="h-10 w-10 shrink-0 text-sm" />
        <button
          onClick={logout}
          className={shellIconBtn}
          title="Sign out"
        >
          <LogOut className="h-5 w-5" />
        </button>
      </div>
    </header>
  );
}
