"use client";

import Link from "@student/link";
import type { MouseEvent } from "react";
import { usePathname } from "@student/navigation";
import { useQuery } from "@tanstack/react-query";
import { api, getAccessToken, pageForInstitution, pageInPlan } from "@skolar/api";
import { useAuth } from "@student/lib/auth";
import { useInstitutionType, usePlanModules } from "@student/lib/plan-modules";
import { useTutorAllowed } from "@student/lib/hooks";
import {
  ArrowUpRight,
  BookOpen,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  ClipboardList,
  CreditCard,
  FileBadge,
  FolderOpen,
  GraduationCap,
  LayoutDashboard,
  Library,
  Megaphone,
  Newspaper,
  MessageSquare,
  NotebookPen,
  CalendarRange,
  Palmtree,
  Presentation,
  Star,
  Trophy,
  UserRound,
  Video,
  FlaskConical,
  Award,
  Briefcase,
  MessageSquareWarning, UsersRound,
  Sigma,
} from "lucide-react";
import { aiLabOffered, cn, shellAside, shellNavActive, shellNavIdle } from "@skolar/ui";
import { UnreadMessagesBadge } from "@/components/messages/unread";
import { SchoolMark } from "@/components/layout/SchoolMark";

// Skolar AI Labs (ai-lab/); listed only where there is a lab to open.
const AI_LAB_URL = process.env.NEXT_PUBLIC_AI_LAB_URL ?? "";

const nav = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  // Called subjects, as a pupil knows them (Student BUG-009); the route and
  // the LMS still call them courses.
  { href: "/courses", label: "My Subjects", icon: BookOpen },
  { href: "/study-material", label: "Study Material", icon: FolderOpen },
  { href: "/assignments", label: "Assignments", icon: ClipboardList },
  { href: "/diary", label: "Daily Diary", icon: NotebookPen },
  { href: "/online-exams", label: "Online Tests", icon: GraduationCap },
  { href: "/exams", label: "Date Sheet", icon: CalendarClock },
  { href: "/grades", label: "Results", icon: Trophy },
  { href: "/college/results", label: "Semester Results", icon: Award },
  { href: "/college/placements", label: "Placements", icon: Briefcase },
  { href: "/college/grievances", label: "Grievances", icon: MessageSquareWarning },
  { href: "/college/alumni", label: "Alumni", icon: GraduationCap },
  { href: "/assessment", label: "My Assessment", icon: Star },
  { href: "/timetable", label: "Timetable", icon: CalendarDays },
  { href: "/teachers", label: "My Teachers", icon: UsersRound },
  { href: "/attendance", label: "Attendance", icon: CalendarCheck },
  { href: "/live-classes", label: "Online Classes", icon: Video },
  { href: "/meetings", label: "Meetings", icon: CalendarClock },
  { href: "/fees", label: "Fees", icon: CreditCard },
  { href: "/library", label: "Library", icon: Library },
  { href: "/academic-calendar", label: "Academic Calendar", icon: CalendarRange },
  { href: "/holidays", label: "Holiday Calendar", icon: Palmtree },
  { href: "/certificates", label: "Certificates", icon: FileBadge },
  { href: "/announcements", label: "Announcements", icon: Megaphone },
  { href: "/newsletters", label: "School Newsletter", icon: Newspaper },
  { href: "/messages", label: "Messages", icon: MessageSquare },
  { href: "/ai-lab", label: "AI Lab", icon: FlaskConical },
  { href: "/profile", label: "Profile", icon: UserRound },
];

// Skolar Maths 10, the whole NCERT Class 10 maths book (maths-10/ in the repo),
// served on this origin at /maths-10/. Not a portal page, so a plain link: the
// portal's Link would put it under /student. It reads this portal's session
// from the shared storage, so the student arrives signed in and their progress
// is kept in their school account.
const MATHS10_URL = "/maths-10/";

/**
 * Whether a class name is Class 10: true, false, or null when it cannot be told
 * ("Class 10", "X-A", "Grade 10th" are; "Class 9", "XI", "UKG" are not). Schools
 * name classes freely, so an unreadable name counts as unknown, not as no.
 */
export function isClassTen(name: string | null | undefined): boolean | null {
  if (!name) return null;
  const words = name.toLowerCase().replace(/\b(class|grade|std|standard)\b\.?/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
  const first = words.split(" ")[0];
  if (!first) return null;
  if (["10", "10th", "x", "ten", "tenth"].includes(first)) return true;
  if (/^\d+(st|nd|rd|th)?$/.test(first) || /^[ivxl]+$/.test(first) || /^(nursery|lkg|ukg|kg|pre)/.test(first)) return false;
  return null;
}

// The Skolar AI study app, where the AI teaches the student a lesson. It opens
// in a new tab already signed in:
// the ERP access token goes along as #sso= (the fragment, which no server or
// log sees), and Skolar AI exchanges it
// (POST /auth/erp-sso) for the student's account in their school's tenant,
// created on first use. Unset, the link is left out rather than pointing nowhere.
const AI_TUTOR_URL = process.env.NEXT_PUBLIC_AI_TUTOR_URL;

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
  // The alumni record is for graduates only; the question is asked only of a college's students.
  const alumni = useQuery({ queryKey: ["alumni", "me"], queryFn: api.myAlumniRecord, enabled: institution === "college", retry: false, staleTime: 5 * 60_000 });
  const isAlumnus = alumni.data?.graduated === true;
  const { user, status, activeSchool } = useAuth();
  // The AI Tutor comes with the school's plan only when it includes the
  // Student AI tutor; a school without it does not see it.
  const tutorAllowed = useTutorAllowed();
  const showAiTutor = !!AI_TUTOR_URL && tutorAllowed;
  // Maths 10 is for Class 10: shown when the student's class is Class 10, or
  // cannot be told (no section yet, a name like "Senior A"); not to a college.
  // Shares the Profile page's query, so it is one call for both.
  const profileQ = useQuery({
    queryKey: ["student-me-profile"],
    queryFn: () => api.myStudentProfile(),
    enabled: status === "authenticated" && institution !== "college",
    retry: false,
    staleTime: 5 * 60_000,
  });
  const showMaths10 = institution !== "college" && isClassTen(profileQ.data?.class_name) !== false;

  const maths10Link = (
    <a
      key="maths-10"
      href={MATHS10_URL}
      target="_blank"
      rel="noopener"
      title="Maths 10: the whole NCERT Class 10 maths book, with practice (opens in a new tab)"
      onClick={() => onClose?.()}
      className={cn("flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition", shellNavIdle)}
    >
      <Sigma className="h-5 w-5" />
      <span className="flex-1">Maths 10</span>
      <ArrowUpRight className="h-4 w-4 opacity-60" />
    </a>
  );

  const aiTutorLink = (
    <a
      key="ai-tutor"
      href={AI_TUTOR_URL}
      onClick={openAiTutor}
      target="_blank"
      rel="noopener noreferrer"
      title="AI Tutor: the AI teaches you a lesson (opens in a new tab)"
      className={cn("flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition", shellNavIdle)}
    >
      <Presentation className="h-5 w-5" />
      <span className="flex-1">AI Tutor</span>
      <ArrowUpRight className="h-4 w-4 opacity-60" />
    </a>
  );

  // Built on click, so the token is the current one rather than one captured at render.
  function openAiTutor(e: MouseEvent<HTMLAnchorElement>) {
    const token = getAccessToken();
    if (!token) return; // no session: the plain link opens the app's own sign-in
    e.preventDefault();
    const params = new URLSearchParams({ sso: token });
    if (user?.full_name) params.set("name", user.full_name);
    if (user?.email) params.set("email", user.email);
    window.open(`${AI_TUTOR_URL}#${params.toString()}`, "_blank", "noopener,noreferrer");
    onClose?.();
  }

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
      <div className="flex h-16 shrink-0 items-center gap-2.5 px-6">
        {/* Says which portal this is, as the parent and staff portals do (Student BUG-002). */}
        {/* The school's own logo and name once it has saved a logo, as the
            principal portal shows; the Skolar mark until then (sheet round 11, BUG-164). */}
        <SchoolMark portal="Student Portal" schoolName={activeSchool?.school_name} />
      </div>
      {/* Scrolls independently: the nav list plus the pinned AI Tutor card can
          outgrow a short viewport, and the rail is `fixed` so the window
          scrollbar cannot reach it. min-h-0 lets this flex child shrink below
          its content height — without it `flex-1` refuses to and nothing scrolls. */}
      <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain px-3 py-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {nav.filter((item) => pageInPlan("student", item.href, planModules) && pageForInstitution("student", item.href, institution) && (item.href !== "/college/alumni" || isAlumnus) && (item.href !== "/ai-lab" || aiLabOffered(AI_LAB_URL))).map((item) => {
          const active = pathname === item.href || pathname.startsWith(item.href + "/");
          const link = (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition",
                active
                  ? shellNavActive
                  : shellNavIdle,
              )}
            >
              <item.icon className="h-5 w-5" />
              {item.label}
              {/* Unread messages (Teacher BUG-001, for every portal). */}
              {item.href === "/messages" && <UnreadMessagesBadge />}
            </Link>
          );
          // The AI Tutor sits under Messages, where the in-portal one used to be.
          if (item.href === "/messages" && showAiTutor) return [link, aiTutorLink];
          // Maths 10 after the AI Lab, just above Profile.
          if (item.href === "/profile" && showMaths10) return [maths10Link, link];
          return link;
        })}
      </nav>
      </aside>
    </>
  );
}
