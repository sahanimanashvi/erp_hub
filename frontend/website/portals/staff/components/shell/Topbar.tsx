"use client";

import Link from "@staff/link";
import { ArrowUpRight, LogOut, School, Menu, Sparkles } from "lucide-react";
import { usePathname, useRouter } from "@staff/navigation";
import { NotificationBell, shellIconBtn, shellTopbar } from "@skolar/ui";
import { api } from "@skolar/api";
import { useAuth } from "@staff/lib/auth";
import { useAiAccess } from "@staff/lib/hooks";

// Which module a notification is about, so clicking one lands on the right
// page. Both spellings of the fee kind appear because payment-service emits
// "fee" while the seeded data uses "fees" — though staff have no fees page,
// so neither is mapped here. Unknown kinds just mark themselves read.
const NOTIFICATION_ROUTES: Record<string, string> = {
  assignment: "/assignments",
  homework: "/assignments",
  announcement: "/announcements",
  notice: "/announcements",
  message: "/messages",
  attendance: "/attendance",
  ptm: "/meetings",
  meeting: "/meetings",
  leave: "/leave",
  grade: "/gradebook",
  result: "/gradebook",
  exam: "/exams",
  timetable: "/timetable",
  holiday: "/academic-calendar?show=holiday",
  holiday_reminder: "/academic-calendar?show=holiday",
  // A new event for this portal, and a school newsletter (sheet round 11, BUG-163 / BUG-162).
  event: "/academic-calendar?show=event",
  newsletter: "/newsletters",
  // Sheet round 9, BUG-121/125: salary paid, and salary loans, open My Payslips.
  salary: "/payslips",
  loan: "/payslips#loans",
};

export function Topbar({ onMenu }: { onMenu?: () => void } = {}) {
  const router = useRouter();
  // The bell recounts on every page change (Parent TEST 2 BUG-02).
  const pathname = usePathname();
  const { user, activeSchool, logout } = useAuth();
  // Shown only when the school's subscription includes some AI tool.
  const aiStudio = useAiAccess().allows("any");
  const initials = (user?.full_name || user?.email || "T")
    .split(" ")
    .map((w) => w.charAt(0))
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <header className={`sticky top-0 z-30 flex h-16 items-center justify-between gap-2 ${shellTopbar} px-4 sm:px-6`}>
      <div className="flex min-w-0 flex-1 items-center gap-2 text-sm text-slate-500">
          <button
            onClick={onMenu}
            aria-label="Open navigation"
            className={`-ml-1 ${shellIconBtn} lg:hidden`}
          >
            <Menu className="h-5 w-5" />
          </button>
        <School className="hidden h-4 w-4 shrink-0 text-brand-600 sm:block" />
        <span className="hidden truncate font-medium text-slate-700 sm:block">{activeSchool?.school_name ?? "—"}</span>
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:gap-4">
        {aiStudio && (
          <Link
            href="/skolar-ai"
            title="Open Skolar AI"
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-3.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2"
          >
            <Sparkles className="h-4 w-4" />
            <span className="hidden sm:inline">Skolar AI</span>
            <ArrowUpRight className="h-4 w-4 opacity-80" />
          </Link>
        )}
        <NotificationBell
          fetchList={api.notifications}
          fetchUnread={api.notificationsUnread}
          markRead={api.markNotificationRead}
          markAll={api.markAllNotificationsRead}
          hrefFor={(n) => NOTIFICATION_ROUTES[n.kind] ?? null}
          onNavigate={(href) => router.push(href)}
          refreshKey={pathname}
        />
        <div className="hidden text-right sm:block">
          <p className="text-sm font-medium text-ink-900">{user?.full_name ?? "Teacher"}</p>
          <p className="text-xs text-slate-500">{user?.email}</p>
        </div>
        <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-100 text-sm font-bold text-brand-700">
          {initials}
        </span>
        {/* Sign out, said in words. It was a grey icon alone (an arrow leaving a
            box) with only a hover title, and read as an arrow that did nothing
            on every page (Parent TEST 2 BUG-12). */}
        <button
          type="button"
          onClick={logout}
          aria-label="Sign out"
          title="Sign out"
          data-testid="topbar-sign-out"
          className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-semibold text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-200 sm:px-3"
        >
          <LogOut className="h-4 w-4" />
          <span className="hidden sm:inline">Sign out</span>
        </button>
      </div>
    </header>
  );
}
