import type { LucideIcon } from "lucide-react";
import { GraduationCap, Presentation, School, UserRound } from "lucide-react";

/** The four school portals the sign-in can open (components/RealLogin.tsx). */
export type Portal = {
  slug: string;
  name: string;
  role: string;
  blurb: string;
  href: string;
  /**
   * The dev port this portal runs on locally. `href` is compiled in from an
   * env var that ecosystem.dev.config.js points at the PRODUCTION subdomain, so
   * a build made on this machine cannot link to a local portal from `href`
   * alone — see portalUrl() in @skolar/ui, which swaps in this port whenever
   * the page is being served from localhost or a LAN address.
   */
  localPort: number;
  icon: LucideIcon;
  tile: string;
  emoji: string;
  demoEmail: string;
  /**
   * Which membership roles may sign in here.
   *
   * The single login screen authenticates on the website and has to decide, for
   * the portal you picked, whether your account belongs in it — the job each
   * portal's own `lib/auth.tsx` used to do for itself after its own login. These
   * lists MUST stay in step with the filters there; a role listed here that the
   * portal rejects hands somebody a session its shell will bounce.
   *
   * Optional: absent means "not reachable from /login", and /api/portal-login
   * only ever looks a slug up in `portals`.
   */
  loginRoles?: string[];
  points: string[];
};

/**
 * School ERP + SMS portals — the Skolar Bot platform. URLs are env-configurable
 * (production subdomains) and fall back to local dev ports. Every portal runs dev
 * auto-login — no credentials.
 */
export const portals: Portal[] = [
  {
    slug: "principal",
    loginRoles: ["principal"],
    // principal@demo.skolarbot.com is NOT a seeded account — it 401s. The
    // principal demo signs in as the Greenvalley account, and the hub must
    // advertise the credential it actually fills.
    demoEmail: "principal@greenvalley.edu",
    name: "Principal · School ERP",
    role: "For School Admins",
    blurb: "The full write-access School ERP — 28 modules from admissions to accounting.",
    href: process.env.NEXT_PUBLIC_PRINCIPAL_URL ?? "http://localhost:3004",
    localPort: 3004,
    icon: School,
    tile: "bg-gradient-to-br from-amber-500 to-orange-600",
    emoji: "🏫",
    points: ["Dashboard & analytics", "Admission management", "Staff & role management", "Reports & insights"],
  },

  {
    slug: "teacher",
    loginRoles: ["teacher", "principal", "staff", "librarian", "accountant", "hr"],
    demoEmail: "meera.iyer@greenvalley.edu",
    name: "Staff Portal",
    role: "For All Staff",
    blurb: "One portal for every employee — teachers, admin, accounts, library and more: classes, attendance, assignments, leave, salary and communication.",
    href: process.env.NEXT_PUBLIC_TEACHER_URL ?? "http://localhost:3002",
    localPort: 3002,
    icon: Presentation,
    tile: "bg-gradient-to-br from-cyan-500 to-sky-600",
    emoji: "🧑‍💼",
    points: ["Classes, subjects & timetable", "Mark & view attendance", "Assignments, exams & results", "Leave, salary & communication"],
  },

  {
    slug: "student",
    loginRoles: ["student"],
    demoEmail: "student@greenvalley.edu",
    name: "Student Portal",
    role: "For Students",
    blurb: "Courses, timetable, homework, exams, AI tutor, and results — the learner's home base.",
    href: process.env.NEXT_PUBLIC_STUDENT_URL ?? "http://localhost:3001",
    localPort: 3001,
    icon: GraduationCap,
    tile: "bg-gradient-to-br from-blue-500 to-sky-600",
    emoji: "🎓",
    points: ["Access classes & assignments", "Track homework & exams", "Check results & performance", "Receive notifications"],
  },

  {
    slug: "parent",
    loginRoles: ["parent"],
    demoEmail: "sunita.joshi@greenvalley.edu",
    name: "Parent Portal",
    role: "For Parents",
    blurb: "Real-time updates on your child's performance, attendance, fees, and communication.",
    href: process.env.NEXT_PUBLIC_PARENT_URL ?? "http://localhost:3003",
    localPort: 3003,
    icon: UserRound,
    tile: "bg-gradient-to-br from-emerald-500 to-teal-600",
    emoji: "👨‍👩‍👧",
    points: ["Check attendance & marks", "View timetable & events", "Receive school alerts", "Communicate with teachers"],
  },
  // Super Admin is intentionally NOT listed on the public demo hub — the platform
  // control plane is reached directly at its own URL (NEXT_PUBLIC_SUPER_ADMIN_URL,
  // e.g. admin.skolarbot.com/login), not advertised to visitors.
];
