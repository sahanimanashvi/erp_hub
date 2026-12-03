import {
  Bus,
  BarChart3,
  Bot,
  ClipboardCheck,
  FileQuestion,
  MonitorPlay,
  PenSquare,
  BookOpen,
  CalendarCheck,
  CalendarDays,
  CalendarOff,
  ClipboardList,
  FileText,
  FolderOpen,
  LayoutDashboard,
  Megaphone,
  Newspaper,
  MessageSquare,
  NotebookPen,
  Library,
  ScanLine,
  CalendarPlus,
  CalendarRange,
  ListChecks,
  Star,
  Video,
  Wallet,
  Sparkles,
  StickyNote,
  Trophy,
  Users,
  UsersRound,
  UserRound,
  FlaskConical,
  GraduationCap, PenLine
} from "lucide-react";
import type { AiFeatureGroup } from "@skolar/api";

export type NavItem = {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
  module?: string;
  librarianOnly?: boolean;
  /** Shown only to staff set as the driver of a bus route (Transport > Drivers & Alerts). */
  driverOnly?: boolean;
  /** Shown only to members of the college's student grievance committee. */
  grievanceOnly?: boolean;
  /** Renders indented under the entry above it — a sub-page of that module. */
  child?: boolean;
  /**
   * A group label rather than a link: the module's name above its own pages.
   * `href` is still the module root (used as a key and by the route guard), but
   * nothing navigates to it — the children are where the screens are.
   */
  header?: boolean;
  /**
   * An AI tool: shown only when the school's subscription includes this feature
   * group ("any" = at least one teacher AI tool). A school with AI off loses the
   * whole AI Studio, link and page alike.
   */
  ai?: AiFeatureGroup | "any";
};

// Two tiers of navigation:
//  • BASELINE (no `module`) — always available to every staff member in the portal:
//    the shell + basic comms + self-service. Never restricted.
//  • AI (`ai` set) — only when the school's subscription includes that AI tool.
//  • GOVERNED (`module` set) — the important, functional modules that appear ONLY when
//    the principal grants them to this employee (Employee Designation → Privileges in
//    the principal portal, either the per-teacher override or the designation default).
//    The `module` key matches that privilege tree's module keys.
// Ordered by day-to-day importance for a teacher.
//
// This list is the single source of truth for BOTH the sidebar and the route guard
// (see ModuleGuard). Keeping them on one list is what makes revoking a module
// actually close the page rather than only hide its link — when the two lived
// apart, a revoked module stayed reachable by typing its URL.
export const NAV: NavItem[] = [
  // Core teaching workflow (most important first)
  // Governed by Home -> Dashboard on the designation: unticked, the menu item
  // goes and the guard sends the employee to their first open page instead
  // (sheet round 9, BUG-78, BUG-105). Every seeded grant ticks it.
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, module: "home" },
  { href: "/timetable", label: "Timetable", icon: CalendarDays, module: "timetable" },
  // One entry for the module, with tabs Mark (daily) / Period / Records on the page
  // (attendance/layout.tsx). Period Attendance and Attendance Records were menu
  // items of their own (Teacher TEST 2 BUG-004, BUG-005); their routes still open
  // their tab, and the guard reads /attendance's module for both.
  { href: "/attendance", label: "Attendance", icon: CalendarCheck, module: "attendance" },
  // A college's teaching: the courses this teacher is assigned, their classes and marks. Colleges only.
  { href: "/college", label: "College", icon: GraduationCap, header: true },
  { href: "/college/courses", label: "My College Courses", icon: BookOpen, child: true },
  { href: "/college/attendance", label: "Class Attendance", icon: ListChecks, child: true },
  { href: "/college/marks", label: "Marks Entry", icon: Trophy, child: true },
  { href: "/college/duties", label: "Exam Duties", icon: ClipboardCheck, child: true },
  { href: "/college/grievances", label: "Student Grievances", icon: MessageSquare, child: true, grievanceOnly: true },
  { href: "/students", label: "Students", icon: Users, module: "student" },
  { href: "/gradebook", label: "Gradebook", icon: Trophy, module: "result" },
  { href: "/student-ratings", label: "Student Assessment", icon: Star },
  { href: "/assignments", label: "Assignments", icon: ClipboardList, module: "homework" },
  { href: "/exams", label: "Exams & Report Cards", icon: FileText, module: "exam" },
  { href: "/marks", label: "Marks Entry", icon: PenLine, module: "exam" },
  { href: "/lesson-plans", label: "Lesson Plans", icon: NotebookPen, module: "class" },
  { href: "/notes", label: "My Notes", icon: StickyNote, module: "class" },
  // The subjects a teacher teaches and their syllabus: Class Management's
  // (subject mapping, syllabus), not Homework's (sheet round 9, BUG-112).
  { href: "/subjects", label: "My Subjects", icon: BookOpen, module: "class" },
  // AI Studio — the teacher's AI tools, native to the ERP. Each follows the
  // module its output belongs to: a quiz is an online exam, an assignment and
  // its marking are homework. The assistant is baseline, like the chat widget.
  { href: "/ai-studio", label: "AI Studio", icon: Sparkles, header: true, ai: "any" },
  // No "Overview": it was a page of buttons to the tools listed here, so the
  // menu lists the tools and /ai opens the first one (Teacher TEST 2 BUG-011).
  { href: "/ai/assistant", label: "AI Assistant", icon: Bot, child: true, ai: "assistant" },
  { href: "/ai/quiz", label: "AI Quiz Builder", icon: FileQuestion, child: true, module: "exam", ai: "quiz" },
  { href: "/ai/assignments", label: "AI Assignments", icon: PenSquare, child: true, module: "homework", ai: "assignment" },
  { href: "/ai/check", label: "AI Assignment Check", icon: ClipboardCheck, child: true, module: "homework", ai: "grading" },
  // Skolar AI Labs, the virtual STEM lab — its own app (ai-lab/), shown in a frame.
  { href: "/ai/lab", label: "AI Lab", icon: FlaskConical, child: true, ai: "any" },
  { href: "/online-class", label: "Online Classes", icon: Video, header: true },
  // Scheduling and the list of your classes are one page (Teacher BUG-003);
  // /online-class/all opens it.
  { href: "/online-class/schedule", label: "Schedule & My Classes", icon: CalendarPlus, child: true },
  // The teaching board, on its own (a projector in class) or taken live. Not an
  // AI tool, so it stays when a school's plan has no AI; only its AI buttons go.
  { href: "/ai/board", label: "Smart Board", icon: MonitorPlay, child: true },
  { href: "/resources", label: "Resources", icon: FolderOpen, module: "class" },
  // The platform's own syllabus and notes, shared by every school on the
  // board — distinct from Lesson Plans / My Notes / Resources above, which
  // are this school's own uploads.
  { href: "/syllabus", label: "Syllabus & Notes", icon: Library, module: "class" },
  { href: "/meetings", label: "Parent Meetings (PTM)", icon: UsersRound, module: "communication" },
  // The class's day for its students and parents (sheet round 11, BUG-159).
  { href: "/diary", label: "Daily Diary", icon: NotebookPen, module: "communication" },
  { href: "/reports", label: "Reports", icon: BarChart3, module: "reports" },
  // Self-service: the employee's own days and the late / early entries the
  // office logged (Principal BUG-63). Never restricted, like the rest of self-service.
  { href: "/my-attendance", label: "My Attendance", icon: CalendarCheck },
  { href: "/leave", label: "My Leave", icon: CalendarOff, module: "leave" },
  { href: "/payslips", label: "My Salary", icon: Wallet, module: "salary" },
  { href: "/academic-calendar", label: "Academic Calendar", icon: CalendarRange, module: "holiday" },
  // Holidays are one filter of the Academic Calendar, as on the parent portal
  // (Teacher TEST 2 BUG-018); /holidays redirects to it.
  // Communication — baseline
  { href: "/announcements", label: "Announcements", icon: Megaphone },
  { href: "/newsletters", label: "Newsletter", icon: Newspaper },
  { href: "/messages", label: "Messages", icon: MessageSquare },
  // Librarian-only (hidden for teachers)
  { href: "/library/catalog", label: "Books", icon: Library, module: "operations", librarianOnly: true },
  { href: "/library/issue", label: "Quick Issue (Scan)", icon: ScanLine, module: "operations", librarianOnly: true },
  // A route's driver runs trips from here; nobody else sees it.
  { href: "/driver", label: "My Bus Route", icon: Bus, driverOnly: true },
  // Tools & self-service — baseline
  // Profile and Settings are one page (Teacher TEST 2 BUG-024); /profile and
  // /settings redirect to its tabs.
  { href: "/account", label: "My Profile", icon: UserRound },
];

/**
 * Where an employee lands when a page they reach (the Dashboard after sign-in,
 * a revoked module) is not theirs: the first plain menu page their grant opens.
 * The baseline pages (Announcements, Messages, Account) are always open, so
 * there is always one.
 */
export function firstOpenHref(allowed: (moduleKey?: string, href?: string) => boolean): string {
  const item = NAV.find((i) => !i.header && !i.child && !i.ai && !i.librarianOnly && !i.driverOnly && !i.grievanceOnly
    && !i.href.startsWith("/college") && allowed(i.module, i.href));
  return item?.href ?? "/account";
}

/**
 * The nav entry governing a pathname, or undefined for a route no entry covers
 * (those stay open — the guard only enforces what the privilege tree describes).
 *
 * Matches on the LONGEST href so nested routes resolve to their own entry:
 * /library/issue is its own item, not the /library prefix, and detail routes like
 * /courses/<id> inherit the module of /courses.
 */
export function navItemForPath(pathname: string): NavItem | undefined {
  // Headers are excluded: they are labels, so a page under one must resolve to
  // its own entry (and its own module) rather than to the group name.
  return NAV.filter((i) => !i.header)
    .filter((i) => pathname === i.href || pathname.startsWith(i.href + "/"))
    .sort((a, b) => b.href.length - a.href.length)[0];
}
