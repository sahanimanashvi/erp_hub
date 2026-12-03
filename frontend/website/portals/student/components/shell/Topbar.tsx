"use client";

import Link from "@student/link";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "@student/navigation";
import { Check, ChevronDown, LogOut, School, Sparkles, Menu } from "lucide-react";
import { api } from "@skolar/api";
import { NotificationBell, portalUrl, shellIconBtn, shellTopbar } from "@skolar/ui";
import { accessToken, useAuth } from "@student/lib/auth";
import { useTutorAllowed } from "@student/lib/hooks";
import { useStudents } from "@student/lib/student";


// Which module a notification is about, so the bell can send the reader
// straight there instead of leaving them to find it. Unknown kinds return
// null — the row just marks itself read.
//
// Both spellings of the fee kind are listed on purpose: payment-service emits
// "fee" while the seeded data uses "fees". Kinds with no page in *this* portal
// (leave, feedback — staff concerns) are deliberately absent.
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
  grade: "/grades",
  result: "/grades",
  attendance: "/attendance",
  exam: "/exams",
  timetable: "/timetable",
  holiday: "/holidays",
  holiday_reminder: "/holidays",
  // A new event for this portal, and a school newsletter (sheet round 11, BUG-163 / BUG-162).
  event: "/academic-calendar",
  newsletter: "/newsletters",
  meeting: "/meetings",
  // The "Online class:" notice and its "Starts in N min" reminder.
  online_class: "/live-classes",
};

// Written exams and online exams share the "exam" kind, and only the title tells
// them apart: online_exams.py titles its own "Quiz scheduled: ..." or "Online exam
// scheduled: ...". Those open Quizzes & Exams; a written exam is on Exam Schedule.
function notificationHref(n: { kind: string; title: string }): string | null {
  if (n.kind === "exam" && /^(Quiz|Online exam) /.test(n.title)) return "/online-exams";
  return NOTIFICATION_ROUTES[n.kind] ?? null;
}

// Where the Skolar AI study app lives.
//
// NOT the only source, deliberately. scripts/local-apps.sh supplies this, but a
// portal started with `npm run dev` gets none of that script's environment —
// which is how this ran locally — and the button then quietly fell through to
// the in-portal /tutor, looking like a click that did nothing. portalUrl()
// below covers that case by port; this value is what a built deployment uses.
const EDUAI_STUDENT_URL = process.env.NEXT_PUBLIC_EDUAI_STUDENT_URL ?? "";
/** Its dev port, for a browser on localhost. scripts/local-apps.sh: STUDENT_AI_PORT. */
const EDUAI_STUDENT_PORT = 5175;

function fullName(s: { first_name: string; last_name?: string | null }): string {
  return `${s.first_name} ${s.last_name ?? ""}`.trim();
}
function initialsOf(s: string): string {
  return s.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase();
}

export function Topbar({ onMenu }: { onMenu?: () => void } = {}) {
  const router = useRouter();
  // The bell recounts on every page change (Parent TEST 2 BUG-02).
  const pathname = usePathname();
  const { activeSchool, user, logout } = useAuth();
  // Only a school whose plan includes the Student AI tutor gets the button.
  const tutorAllowed = useTutorAllowed();

  // Hand the student over to Skolar AI already signed in. A new tab, because
  // the study app is a place to sit in, not a page to glance at and come back
  // from. The name and email are hints for the display only — Skolar AI takes
  // the identity from the signed token, never from these.
  const openSkolarAi = () => {
    // On localhost this answers the local app whatever the environment says —
    // the same rule the website's demo doors follow. Off localhost it answers
    // the configured address, and an empty one means there is nothing to open,
    // so the portal's own tutor takes the click rather than nothing happening.
    const base = portalUrl(EDUAI_STUDENT_URL, EDUAI_STUDENT_PORT);
    if (!base) {
      router.push("/tutor");
      return;
    }
    // Against this page: on one origin the base is a path ("/ai-tutor/").
    const url = new URL(base, window.location.href);
    // #sso= signs the student straight into their OWN school record: Skolar AI
    // has no sign-in of its own, so this handoff is the only way in. In the
    // fragment, not the query: a fragment never reaches a server, an access log
    // or the next request's Referer (the platform's rule, shared-ui/sso.ts).
    const token = accessToken();
    const hand = new URLSearchParams();
    if (token) hand.set("sso", token);
    if (user?.full_name) hand.set("name", user.full_name);
    if (user?.email) hand.set("email", user.email);
    if (token) url.hash = hand.toString();
    // A blocked popup returns null, and the click then looks like it did
    // nothing at all — which is the one failure this button must not have.
    // Same tab in that case: arriving is what matters, not the new tab.
    //
    // But `window.open` also returns null for every SUCCESSFUL open made with
    // `noopener`/`noreferrer` — the spec says so — and this call used to pass
    // both. So the fallback fired every time: the student got the new tab and
    // the portal page they were on was navigated away underneath them, leaving
    // two identical AI Tutor tabs and nothing but Back to return with (SP-016).
    // Opened plainly, so the handle means what it looks like, and the opener is
    // cut afterwards, which is what `noopener` was there for.
    const opened = window.open(url.toString(), "_blank");
    if (!opened) {
      window.location.assign(url.toString());
      return;
    }
    try {
      opened.opener = null;
    } catch {
      // A cross-origin Skolar AI (SINGLE_ORIGIN=0) refuses the write; there is
      // nothing to cut in that case, because it cannot reach back either.
    }
  };
  const { students, selected, setSelected } = useStudents();
  const [open, setOpen] = useState(false);
  const pickerRef = useRef<HTMLDivElement | null>(null);

  function closeMenu() {
    setOpen(false);
  }

  // Dismiss on a click anywhere outside the picker, and on Escape.
  //
  // This used to be a `<div className="fixed inset-0 z-10">` catcher. The
  // sticky <header> carries `backdrop-filter: blur(12px)`, which per spec makes
  // it a containing block for position:fixed descendants — so the "full screen"
  // overlay was clipped to the header's own 63px strip. Clicking the page body
  // never reached it and the panel stayed open. A document listener has no
  // geometry to get wrong.
  useEffect(() => {
    if (!open) return;
    // `Event`, not `MouseEvent | TouchEvent`: only `target` is read, and every
    // event has one.
    function onPointerDown(e: Event) {
      if (!pickerRef.current?.contains(e.target as Node)) closeMenu();
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") closeMenu();
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const name = selected ? fullName(selected) : "Student";
  const email = selected?.admission_no ? `Adm. no. ${selected.admission_no}` : "—";

  return (
    <header className={`sticky top-0 z-30 flex h-16 items-center justify-between gap-2 ${shellTopbar} px-4 sm:px-6`}>
      <div className="flex min-w-0 flex-1 items-center gap-2 text-sm text-slate-500 sm:gap-3">
        <button
          onClick={onMenu}
          aria-label="Open navigation"
          className={`-ml-1 ${shellIconBtn} lg:hidden`}
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="hidden min-w-0 items-center gap-1.5 sm:flex">
          <School className="h-4 w-4 shrink-0 text-brand-600" />
          <span className="truncate font-medium text-slate-700">{activeSchool?.school_name ?? "—"}</span>
        </div>

        {/* Profile picker.

            The search box that used to sit here queried
            GET /api/erp/students?q=…, a staff-scoped route that answers 403 for
            every student token. It could never return a result for any query,
            and the 403 rendered as the ordinary "No students match" empty
            state, so a permanently broken control was indistinguishable from a
            genuine no-match. A student has exactly one profile — their own — so
            there is nothing to search. The panel now just confirms whose data
            is on screen, and only renders as a menu when there is a real choice
            to make (a staff/demo login that legitimately holds several). */}
        <div className="relative" ref={pickerRef}>
          <button
            onClick={() => setOpen((v) => !v)}
            aria-haspopup={students.length > 1 ? "menu" : undefined}
            aria-expanded={open}
            className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-left transition hover:border-brand-300"
          >
            <span className="grid h-6 w-6 place-items-center rounded-full bg-brand-100 text-[10px] font-bold text-brand-700">
              {initialsOf(name)}
            </span>
            <span className="hidden text-xs sm:block">
              <span className="text-[10px] uppercase tracking-wide text-slate-400">Viewing</span>
              <span className="block font-semibold text-ink-800">{name}</span>
            </span>
            <ChevronDown className="h-4 w-4 text-slate-400" />
          </button>

          {open && (
            <div
              role="menu"
              className="absolute left-0 top-full z-20 mt-2 flex max-h-[26rem] w-72 flex-col rounded-xl border border-slate-100 bg-white shadow-xl"
            >
              <p className="border-b border-slate-100 px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                {students.length > 1 ? "Choose student profile" : "Signed in as"}
              </p>
              <div className="flex-1 overflow-y-auto py-1.5">
                {students.length === 0 ? (
                  <p className="px-3 py-6 text-center text-sm text-slate-400">
                    Your login isn&apos;t linked to a student record yet. Please ask the school office.
                  </p>
                ) : (
                  students.map((s) => {
                    const on = s.id === selected?.id;
                    const nm = fullName(s);
                    return (
                      <button
                        key={s.id}
                        role="menuitem"
                        onClick={() => { setSelected(s); closeMenu(); }}
                        className={`flex w-full items-center gap-2.5 px-3 py-2 text-left transition hover:bg-slate-50 ${on ? "bg-brand-50/60" : ""}`}
                      >
                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-100 text-[11px] font-bold text-brand-700">
                          {initialsOf(nm)}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold text-ink-800">{nm}</span>
                          <span className="block truncate text-xs text-slate-400">{s.admission_no ?? "—"}</span>
                        </span>
                        {on && <Check className="h-4 w-4 shrink-0 text-brand-600" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2 sm:gap-4">
        <NotificationBell
          fetchList={api.notifications}
          fetchUnread={api.notificationsUnread}
          markRead={api.markNotificationRead}
          markAll={api.markAllNotificationsRead}
          hrefFor={notificationHref}
          onNavigate={(href) => router.push(href)}
          refreshKey={pathname}
        />
        {/* The in-portal AI Tutor. This used to open the separate Skolar AI
            study app in a new tab, with the ERP token in its URL. */}
        {/* "AI Tutor" opens Skolar AI — the study app, which is the product
            that name belongs to. It signs the student in on arrival: the
            school-scoped token goes across as #sso=, Skolar AI verifies it
            against the shared ERP secret, matches the school by its `sch`
            claim, builds the learner profile from the ERP record and strips
            the parameter from the address bar. It is the only way in: Skolar
            AI has no sign-in of its own. Shown only when the school's plan
            includes the Student AI tutor.

            Where Skolar AI has no address configured it falls back to the
            portal's own assistant at /tutor, which the sidebar also points
            at — a button that opens nothing is worse than the near thing. */}
        {tutorAllowed && (
          <button
            type="button"
            onClick={openSkolarAi}
            title="Open the Skolar AI Tutor — signs you in automatically"
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-3.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2"
          >
            <Sparkles className="h-4 w-4" />
            <span className="hidden sm:inline">AI Tutor</span>
          </button>
        )}
        <Link
          href="/profile"
          title="View profile"
          className="flex items-center gap-3 rounded-xl px-1 py-1 transition hover:bg-slate-50"
        >
          <span className="hidden text-right sm:block">
            <span className="block text-sm font-medium text-ink-900">{name}</span>
            <span className="block text-xs text-slate-500">{email}</span>
          </span>
          <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-100 text-sm font-bold text-brand-700">
            {initialsOf(name)}
          </span>
        </Link>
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
