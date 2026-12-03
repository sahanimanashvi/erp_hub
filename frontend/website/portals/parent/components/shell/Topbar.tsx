"use client";

import { ChevronDown, LogOut, School, Sparkles, Menu } from "lucide-react";
import { usePathname, useRouter } from "@parent/navigation";
import { NotificationBell, openAssistant, shellIconBtn, shellTopbar } from "@skolar/ui";
import { api } from "@skolar/api";
import { useAuth } from "@parent/lib/auth";
import { useChildren } from "@parent/lib/children";

// Which module a notification is about, so clicking one lands on the right
// page. Both spellings of the fee kind are here: payment-service emits "fee",
// the seeded data uses "fees". Unknown kinds just mark themselves read.
const NOTIFICATION_ROUTES: Record<string, string> = {
  assignment: "/assignments",
  homework: "/assignments",
  announcement: "/announcements",
  notice: "/announcements",
  // A class's Daily Diary (sheet round 11, BUG-159).
  diary: "/diary",
  fee: "/fees",
  fees: "/fees",
  payment: "/fees",
  message: "/messages",
  attendance: "/attendance",
  ptm: "/meetings",
  meeting: "/meetings",
  grade: "/grades",
  result: "/grades",
  exam: "/exams",
  timetable: "/timetable",
  leave: "/leave-requests",
  // A parent has no Holidays page: holidays are on the School Calendar.
  holiday: "/calendar",
  holiday_reminder: "/calendar",
  // A new event for this portal, and a school newsletter (sheet round 11, BUG-163 / BUG-162).
  event: "/calendar",
  newsletter: "/newsletters",
  // The "Online class:" notice and its "Starts in N min" reminder.
  online_class: "/live-classes",
};

export function Topbar({ onMenu }: { onMenu?: () => void } = {}) {
  const router = useRouter();
  // The bell recounts on every page change (Parent TEST 2 BUG-02).
  const pathname = usePathname();
  const { user, activeSchool, logout } = useAuth();
  const { children, activeChild, setActiveChildId } = useChildren();

  return (
    <header className={`sticky top-0 z-30 flex h-16 items-center justify-between gap-2 ${shellTopbar} px-4 sm:px-6`}>
      <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-4">
          <button
            onClick={onMenu}
            aria-label="Open navigation"
            className={`-ml-1 ${shellIconBtn} lg:hidden`}
          >
            <Menu className="h-5 w-5" />
          </button>
        <div className="hidden min-w-0 items-center gap-2 text-sm text-slate-500 sm:flex">
          <School className="h-4 w-4 shrink-0 text-brand-600" />
          <span className="truncate font-medium text-slate-700">{activeSchool?.school_name ?? "—"}</span>
        </div>
        {/* min-w-0 down to the select, so on a phone the switcher shrinks and
            truncates instead of spilling over the assistant button (PAI-019). */}
        {children.length > 0 && (
          <div className="relative min-w-0">
            <label className="sr-only">Viewing child</label>
            <div className="flex min-w-0 items-center gap-2 rounded-xl border border-brand-100 bg-brand-50 pl-3 pr-2 py-1.5">
              <span className="hidden text-xs text-brand-500 sm:inline">Viewing</span>
              <select
                value={activeChild?.id ?? ""}
                onChange={(e) => setActiveChildId(e.target.value)}
                aria-label="Viewing child"
                className="min-w-0 max-w-full appearance-none truncate bg-transparent pr-4 text-sm font-semibold text-brand-700 outline-none"
              >
                {children.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.first_name} {c.last_name ?? ""}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none -ml-4 h-4 w-4 text-brand-500" />
            </div>
          </div>
        )}
      </div>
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
        {/* The portal's own assistant, which answers from this family's
            records. It used to open the separate Skolar AI app in a new tab. */}
        <button
          type="button"
          onClick={openAssistant}
          title="Ask the AI Assistant"
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-3.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2"
        >
          <Sparkles className="h-4 w-4" />
          <span className="hidden sm:inline">AI Assistant</span>
        </button>
        <div className="hidden text-right sm:block">
          <p className="text-sm font-medium text-ink-900">{user?.full_name ?? "Parent"}</p>
          <p className="text-xs text-slate-500">{user?.email}</p>
        </div>
        <span className="hidden h-10 w-10 place-items-center rounded-full sm:grid bg-brand-100 text-sm font-bold text-brand-700">
          {(user?.full_name || user?.email || "P").split(" ").map((w) => w.charAt(0)).slice(0, 2).join("").toUpperCase()}
        </span>
        {/* Sign out, said in words. It was a grey icon alone (an arrow leaving a
            box) with only a hover title, and read as an arrow that did nothing
            on every page (Parent TEST 2 BUG-12). On a phone there is no room
            for the word, and the icon alone is that same unexplained arrow, so
            it is not shown there: Sign out is at the foot of the menu drawer. */}
        <button
          type="button"
          onClick={logout}
          aria-label="Sign out"
          title="Sign out"
          data-testid="topbar-sign-out"
          className="hidden h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-2.5 text-sm font-semibold text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-200 sm:inline-flex sm:px-3"
        >
          <LogOut className="h-4 w-4" />
          <span className="hidden sm:inline">Sign out</span>
        </button>
      </div>
    </header>
  );
}
