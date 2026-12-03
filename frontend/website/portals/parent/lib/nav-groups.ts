/**
 * The parent portal's sidebar, as groups of pages that belong together (Parent
 * BUG-094 to BUG-096). Thirty entries became fifteen: pages that answered one
 * question from two places now sit under one entry, as tabs at the top of each
 * page. Every page keeps its own address, so nothing is lost and old links,
 * bookmarks and notifications still open where they did; Bus Tracker was the
 * one page folded into another outright (/bus-tracker opens Transport).
 *
 * A tab is shown only when the school's plan and kind (school or college)
 * include that page, the same rule the sidebar applies to each entry.
 */
export type NavPage = { href: string; label: string };
export type NavGroup = { key: string; label: string; icon: string; pages: NavPage[] };

export const NAV_GROUPS: NavGroup[] = [
  { key: "home", label: "Dashboard", icon: "home", pages: [{ href: "/dashboard", label: "Overview" }, { href: "/my-children", label: "My Children" }, { href: "/announcements", label: "Announcements" }, { href: "/newsletters", label: "Newsletter" }] },
  { key: "attendance", label: "Attendance & Leave", icon: "attendance", pages: [{ href: "/attendance", label: "Attendance" }, { href: "/leave-requests", label: "Leave Requests" }] },
  { key: "assignments", label: "Assignments", icon: "assignments", pages: [{ href: "/assignments", label: "Assignments" }, { href: "/diary", label: "Daily Diary" }] },
  { key: "learning", label: "Learning", icon: "learning", pages: [{ href: "/courses", label: "Courses" }, { href: "/study-material", label: "Study Material" }] },
  { key: "timetable", label: "Timetable & Online Classes", icon: "timetable", pages: [{ href: "/timetable", label: "Timetable" }, { href: "/live-classes", label: "Online Classes" }] },
  { key: "exams", label: "Exams & Results", icon: "exams", pages: [{ href: "/exams", label: "Exams & Report Cards" }, { href: "/grades", label: "Results" }] },
  { key: "college", label: "Semester Results", icon: "college", pages: [{ href: "/college/results", label: "Semester Results" }] },
  { key: "portfolio", label: "Portfolio & Assessment", icon: "portfolio", pages: [{ href: "/portfolio", label: "Portfolio" }, { href: "/assessment", label: "Assessment" }] },
  { key: "teachers", label: "Teachers & Messages", icon: "teachers", pages: [{ href: "/teachers", label: "Teachers" }, { href: "/messages", label: "Messages" }, { href: "/meetings", label: "Parent Meetings (PTM)" }] },
  { key: "fees", label: "Fees & Payments", icon: "fees", pages: [{ href: "/fees", label: "Fees & Payments" }] },
  { key: "transport", label: "Transport", icon: "transport", pages: [{ href: "/transport", label: "Transport" }] },
  { key: "calendar", label: "Calendar", icon: "calendar", pages: [{ href: "/calendar", label: "School Calendar" }, { href: "/academic-calendar", label: "Academic Calendar" }] },
  { key: "documents", label: "Documents & Certificates", icon: "documents", pages: [{ href: "/documents", label: "Documents" }, { href: "/certificates", label: "Certificates" }] },
  { key: "account", label: "Account", icon: "account", pages: [{ href: "/account", label: "Account" }] },
];

const at = (pathname: string, href: string) => pathname === href || pathname.startsWith(href + "/");

/** The group the current page belongs to, if any. */
export function groupOf(pathname: string): NavGroup | null {
  return NAV_GROUPS.find((g) => g.pages.some((p) => at(pathname, p.href))) ?? null;
}

export const isAt = at;
