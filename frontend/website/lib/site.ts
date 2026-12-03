/**
 * Single source of truth for marketing content. Editors change copy here without
 * touching component code.
 */
import { SHOW_PRICES } from "@/lib/pricing";
import type { LucideIcon } from "lucide-react";
import {
  BarChart3,
  BookOpen,
  Bot,
  GraduationCap,
  ShieldCheck,
  UserRound,
  Sparkles,
  School,
  LineChart,
  Cpu,
  Award,
  BellRing,
  Briefcase,
  Building2,
  Bus,
  Cloud,
  Zap,
  Calculator,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarMinus,
  CalendarRange,
  CheckCheck,
  ClipboardCheck,
  ClipboardList,
  Clock,
  CreditCard,
  Guitar,
  Headphones,
  LayoutGrid,
  Medal,
  MonitorCheck,
  Music,
  Pencil,
  Users,
  Video,
  FileCheck,
  Facebook,
  FileQuestion,
  Fingerprint,
  FolderOpen,
  Globe,
  HeartPulse,
  HelpCircle,
  Images,
  IndianRupee,
  Instagram,
  KeyRound,
  LifeBuoy,
  Library,
  Linkedin,
  Youtube,
  ListChecks,
  ListTodo,
  Mail,
  Megaphone,
  MessageSquare,
  MessagesSquare,
  MonitorPlay,
  MonitorSmartphone,
  NotebookPen,
  Package,
  Palette,
  PieChart,
  Presentation,
  Printer,
  ScrollText,
  ShieldAlert,
  Smile,
  SquareUser,
  Star,
  Stethoscope,
  Trophy,
  UserCheck,
  UsersRound,
  Wrench,
} from "lucide-react";

export const site = {
  name: "Skolar Bot",
  // The brand line, everywhere the marketing site names the product. The
  // lockup ARTWORK (public/skolarbot-lockup.png) still has the old
  // "Education. Empowered." drawn into it and cannot be changed from here —
  // it needs redrawing before the two agree on the pages that use it.
  tagline: "AI-Powered School Ecosystem",
  // Skolar Bot is one product in the XENOCIPHER portfolio. `company` is the legal
  // name for copyright/contact lines; `companyShort` is the brand used in the
  // "Powered by" attribution. Kept here so a rename is a single edit.
  company: "Xenocipher Private Limited",
  companyShort: "Xenocipher",
  phone: "+91 76785 92540",
  email: "skolar@xenocipher.com",
  description:
    "A complete School ERP, LMS, AI Tutor, and Home Tutor Platform designed to connect Schools, Students, Teachers, and Parents on one intelligent platform.",
};

/**
 * The official accounts, in the order the footer shows them.
 *
 * Kept beside `site` rather than inside it because the footer maps over this
 * list and the structured-data block in `app/layout.tsx` feeds the same URLs to
 * schema.org's `sameAs` — the property search engines read to tie these
 * profiles to skolarbot.com. One list, so the two can never drift apart.
 *
 * Only accounts that actually exist belong here. A social icon linking to a
 * dead profile costs more trust than a missing icon does.
 */
/**
 * `idle` / `hover` carry each network's own colours, because that is what makes
 * a social icon readable at 20px — a row of identical grey glyphs asks the eye
 * to decode three shapes, where colour is recognised before shape is. They live
 * on the entry rather than in a lookup keyed by label, so adding a network
 * cannot leave one unstyled.
 *
 * Instagram has no single brand colour; its mark is the corner-to-corner
 * gradient, so that is what its hover fill uses.
 */
export const social: {
  label: string;
  href: string;
  icon: LucideIcon;
  idle: string;
  hover: string;
}[] = [
  {
    label: "Instagram",
    href: "https://www.instagram.com/skolarbot_official/",
    icon: Instagram,
    idle: "bg-[#FDF0F6] text-[#C13584]",
    hover:
      "hover:bg-[linear-gradient(45deg,#F58529_0%,#DD2A7B_45%,#8134AF_72%,#515BD4_100%)] hover:text-white hover:shadow-[0_8px_18px_rgba(193,53,132,.35)]",
  },
  {
    label: "Facebook",
    href: "https://www.facebook.com/skolarbot.official",
    icon: Facebook,
    idle: "bg-[#EFF5FF] text-[#1877F2]",
    hover: "hover:bg-[#1877F2] hover:text-white hover:shadow-[0_8px_18px_rgba(24,119,242,.35)]",
  },
  {
    label: "LinkedIn",
    href: "https://www.linkedin.com/company/skolarbot.com",
    icon: Linkedin,
    idle: "bg-[#EAF3FB] text-[#0A66C2]",
    hover: "hover:bg-[#0A66C2] hover:text-white hover:shadow-[0_8px_18px_rgba(10,102,194,.35)]",
  },
  {
    label: "YouTube",
    href: "https://www.youtube.com/@SkolarBot_Official",
    icon: Youtube,
    idle: "bg-[#FFEEEE] text-[#FF0000]",
    hover: "hover:bg-[#FF0000] hover:text-white hover:shadow-[0_8px_18px_rgba(255,0,0,.35)]",
  },
];

// Anchors are root-relative (/#id) so they work from sub-pages like /demo,
// navigating home and scrolling to the section rather than dead-linking.
/**
 * How the platform is built, in three lines. Written for /about's "How we
 * build it"; the homepage's About section shows the same three, so they live
 * here rather than in two files that can drift apart.
 */
export const buildPrinciples: { title: string; body: string }[] = [
  {
    title: "One record, not five",
    body: "A school's data lives in one place and every portal reads the same copy of it. Permissions differ; the data never does.",
  },
  {
    title: "Grounded, not generic",
    body: "The AI answers from the school's own chapters, records and syllabus — not from the open internet.",
  },
  {
    title: "Live in a week",
    body: "Kick-off, migration from your existing spreadsheets or ERP, staff training, parents onboarded, then live.",
  },
];

export const nav: { label: string; href: string }[] = [
  { label: "Home", href: "/#home" },
  // Anchors, not pages. Each of these words now has a section on the homepage,
  // in this order (components/site/HomePage.tsx), so the bar walks the reader
  // down the page instead of leaving it. The full page each one summarises is
  // one click further on, from the section's own link — "More about us" to
  // /about, "See every feature" to /features, an audience card to /solutions —
  // and the footer and the sitemap carry them too.
  { label: "About Us", href: "/#about" },
  { label: "Our Mission", href: "/#mission" },
  { label: "Products", href: "/#products" },
  { label: "Features", href: "/#features" },
  { label: "Modules", href: "/#features" },
  { label: "Solutions", href: "/#solutions" },
  ...(SHOW_PRICES ? [{ label: "Pricing", href: "/#pricing" }] : []),
  { label: "Admissions", href: "/apply" },
  { label: "Demo", href: "/demo" },
  // Two different intents, deliberately two entries: "Demo" opens the live
  // portals to try, "Book a Demo" asks a person for a walkthrough. The booking
  // form used to be reachable only as an anchor at the foot of the homepage.
  { label: "Book a Demo", href: "/book-demo" },
  { label: "Get the App", href: "/download" },
  // "Login" means your own school's data, and now goes somewhere that can give
  // it to you. It pointed at /demo for as long as /demo was the only door —
  // which meant the one nav item a paying school clicks put them in a sandbox.
  { label: "Login", href: "/login" },
  { label: "Contact Us", href: "/contact" },
];

/**
 * The Skolar Bot mobile app.
 *
 * One app for every role — a principal, teacher, student and parent all install
 * the same build and sign in with the same screen.
 *
 * `apkUrl` is env-configurable because the binary is far too large to live in
 * the repo: point NEXT_PUBLIC_APK_URL at wherever the file is hosted (an S3
 * bucket, a release asset, or /downloads on this server). When the Play Store
 * listing goes live, set NEXT_PUBLIC_PLAY_URL and the page leads with it.
 */
export const mobileApp = {
  name: "Skolar Bot",
  /**
   * Read from the build env, not typed here. scripts/deploy.sh exports
   * NEXT_PUBLIC_APP_VERSION straight out of mobile/skolar_app/pubspec.yaml
   * before building this site, so the number on the download button is the
   * number in the APK next to it. The literal is only the fallback for a build
   * that runs without the deploy script — it WILL go stale, which is exactly
   * what happened when this was the only source: the page advertised 1.0.0
   * while the app had moved to 1.0.0+3.
   */
  // `||`, not `??`. An env var that is SET BUT EMPTY is the normal failure
  // here — a build that exports the variable from a version it could not parse
  // — and `??` passes "" straight through, so the button rendered "Download v"
  // with no number at all. `||` treats empty as absent, which is what it is.
  version: process.env.NEXT_PUBLIC_APP_VERSION || "1.1.0",
  packageId: "com.skolarbot.skolar_app",
  minAndroid: "Android 6.0 (Marshmallow) or newer",
  apkUrl: process.env.NEXT_PUBLIC_APK_URL ?? "/downloads/skolar-bot.apk",
  // Shown beside the download so a school's IT can verify the file. All three
  // describe the binary in public/downloads and must be refreshed together
  // whenever it is: `sha256sum` / `stat -c %s` / the file's date.
  sha256: "e0269d0325992455fcecdab9f13ca85c5e1f7309beea9fa1b6f52a6c95ec6bf7",
  sizeLabel: "38 MB",
  updated: "2 Dec 2026",
  /** Empty until the listing is published — the page must not link to nothing. */
  playUrl: process.env.NEXT_PUBLIC_PLAY_URL ?? "",
  /** Empty until the iOS build ships — App Store review has not started. */
  appStoreUrl: process.env.NEXT_PUBLIC_APP_STORE_URL ?? "",
  /**
   * The Mac app (a .dmg of the same Flutter app), on the server since
   * 2 Dec 2026 — publish-apk.yml with file=skolar-bot-mac.dmg puts it there
   * and a deploy leaves it in place. Set NEXT_PUBLIC_MAC_URL="" to hide the
   * Mac buttons on a server that does not have the file. Not notarized (no
   * paid Apple account yet), so the pages say how to open it the first time.
   */
  macUrl: process.env.NEXT_PUBLIC_MAC_URL ?? "/downloads/skolar-bot-mac.dmg",
};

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

/**
 * The two halves of the product shown on the landing page. Each links through
 * to the self-serve demo portals above.
 */
export const products: { slug: string; name: string; tagline: string; blurb: string; icon: LucideIcon; accent: "brand" | "ai"; points: string[]; href: string; cta: string }[] = [
  {
    slug: "erp",
    name: "School ERP & SMS",
    tagline: "The all-in-one school operating system",
    blurb: "Run the entire institution on one multi-tenant platform — from admissions to accounting — with a dedicated portal for every role.",
    icon: School,
    accent: "brand",
    points: ["50+ modules, one login", "Student · Teacher · Parent portals", "Complete ERP + Super Admin control", "Live analytics & AI reports"],
    href: "/demo",
    cta: "Explore the Portals",
  },
  {
    slug: "ai",
    name: "Skolar AI, inside the ERP",
    tagline: "AI that works from your own classes",
    blurb: "Built into the School ERP, not a separate app: teachers draft quizzes and assignments from their own notes, the AI marks hand-ins against their answer key, and every portal has an assistant that answers from the school's own data.",
    icon: Bot,
    accent: "ai",
    points: ["AI quiz & assignment builder", "AI marking with teacher review", "Notes the AI and smart board use", "Per-school AI usage controls"],
    href: "/demo",
    cta: "Try it in the demo",
  },
];

export const heroHighlights: { icon: LucideIcon; title: string; sub: string }[] = [
  { icon: School, title: "All-in-One", sub: "School Platform" },
  { icon: ShieldCheck, title: "Secure &", sub: "Reliable" },
  { icon: Cpu, title: "AI-Powered", sub: "Learning" },
  { icon: LineChart, title: "Smart", sub: "Analytics" },
];

/**
 * The six capability cards under "One Platform. Unlimited Possibilities."
 * `icon` is the line glyph each card sets in its disc — one drawn set rather
 * than emoji, which render in six different art styles across platforms — and
 * `starred` marks the one card the artboard flags with an orange star.
 *
 * `module` is the real entry in `modules[]` this card's "Learn More" opens.
 * These six are marketing groupings, not modules themselves, so they have no
 * /features page of their own — pointing at a module title keeps every link
 * landing on a page that actually renders.
 */
export const features: {
  icon: LucideIcon;
  title: string;
  body: string;
  module: string;
  starred?: boolean;
}[] = [
  {
    icon: GraduationCap,
    title: "School ERP",
    body: "Manage all academic, administrative, and operational activities seamlessly.",
    module: "ERP & SMS",
  },
  {
    icon: BookOpen,
    title: "Learning Management",
    body: "Deliver engaging content, track progress, and enhance learning outcomes.",
    module: "LMS",
  },
  {
    icon: Bot,
    title: "AI-Powered Learning",
    body: "AI Tutor, Smart Board, Quiz Generator, and personalized recommendations.",
    module: "AI Tutor",
    starred: true,
  },
  {
    icon: UserRound,
    title: "Home Tutor Platform",
    body: "Find expert tutors, book sessions, and learn from anywhere, anytime.",
    module: "Home Tutor",
  },
  {
    icon: BarChart3,
    title: "Analytics & Reports",
    body: "Real-time insights for students, teachers, parents, and administrators.",
    module: "Graphical Data & Reports",
  },
  {
    icon: ShieldCheck,
    title: "Secure & Scalable",
    body: "Enterprise-grade security with scalable infrastructure for growing institutions.",
    module: "Access Management",
  },
];

/** The navy proof bar. Each figure carries the outlined icon the design draws
 *  above it, in a translucent disc. */
export const stats: { value: string; label: string; icon: LucideIcon }[] = [
  { value: "500+", label: "Schools", icon: Building2 },
  { value: "1,00,000+", label: "Students", icon: UsersRound },
  { value: "10,000+", label: "Teachers", icon: Presentation },
  { value: "50+", label: "Modules", icon: LayoutGrid },
  { value: "99.9%", label: "Uptime", icon: ShieldCheck },
  { value: "24/7", label: "Support", icon: Headphones },
];

/** The hue a card wears — disc, illustration panel, connector dashes, and tags.
 *  The artboard gives each flagship module its own colour (violet ERP, blue LMS,
 *  violet AI Tutor, orange Home Tutor, rose Smart Board); everything else stays
 *  on the house blue. */
export type ModuleTone = "violet" | "blue" | "orange" | "rose";

export type Module = { icon: LucideIcon; title: string; body: string; category: string; tags?: string[]; art?: LucideIcon[]; tone?: ModuleTone };

/** Default satellite icons for each category — used when a module has no bespoke `art`. */
export const moduleCompanions: Record<string, LucideIcon[]> = {
  "Flagship & AI": [Sparkles, BarChart3],
  "Academics & Learning": [BookOpen, GraduationCap],
  "Admissions & Certificates": [ScrollText, Award],
  "Attendance & Discipline": [CalendarCheck, Fingerprint],
  "Finance & Fees": [CreditCard, IndianRupee],
  "Communication & Community": [MessagesSquare, BellRing],
  "Operations & Facilities": [Building2, Wrench],
  "HR & Staff": [Briefcase, UsersRound],
  "Reports & Analytics": [PieChart, BarChart3],
};

/** Color-emoji illustration for each module — renders as a 3D-style glyph (native emoji font). */
export const moduleEmoji: Record<string, string> = {
  "ERP & SMS": "🏫",
  "LMS": "📚",
  "AI Tutor": "🤖",
  "Home Tutor": "👩‍🏫",
  "Smart Board": "🖥️",
  "Academic Management": "🎓",
  "Timetable Management": "📅",
  "Homework & Assignments": "📝",
  "Examination & Report Card": "📊",
  "Online Exam / Quiz": "🧑‍💻",
  "Report Cards & Result Analysis": "📈",
  "Daily Lecture Topics": "📖",
  "E-Learning: Virtual Classroom": "💻",
  "Co-Curricular Activities": "🎨",
  "Achievement & Talent": "🏆",
  "Online Admission": "🖱️",
  "Enquiry Management": "❓",
  "Student Dossier": "📁",
  "Student ID Card Generation": "🪪",
  "Transfer Certificate": "📜",
  "Certificate Management": "🏅",
  "Document / Certificate Printing": "🖨️",
  "U-DISE Reports": "📊",
  "Attendance Management": "✅",
  "Biometric Integration": "🖐️",
  "Leave Management": "🗓️",
  "Discipline Management": "⚖️",
  "Student Behaviour Management": "😊",
  "Accounting & School Fees": "🧮",
  "Fees & Fine Management": "💰",
  "Online Payment Gateway": "💳",
  "Parent–Teacher Interaction": "💬",
  "Alert Management": "🔔",
  "News & Events": "📣",
  "Online PTM Feedback": "⭐",
  "Online Teacher Feedback": "🗣️",
  "Photo Gallery & Videos": "🖼️",
  "Service Requests": "🛎️",
  "Invitees Management": "✉️",
  "Transport Management": "🚌",
  "Library Management": "📖",
  "Inventory Management": "📦",
  "Visitor Management": "🚪",
  "Healthcare Management": "🩺",
  "Medical Room Management": "🏥",
  "Scheduled Services": "🔧",
  "Access Management": "🔑",
  "Event Management": "📆",
  "Holidays & School Planner": "🏖️",
  "Web Design & Maintenance": "🌐",
  "Employee Management": "💼",
  "HR Management": "👥",
  "Work Allocation": "📋",
  "Duty & Activity Monitoring": "🕒",
  "Graphical Data & Reports": "📊",
};

export const moduleCategories: string[] = [
  "Flagship & AI",
  "Academics & Learning",
  "Admissions & Certificates",
  "Attendance & Discipline",
  "Finance & Fees",
  "Communication & Community",
  "Operations & Facilities",
  "HR & Staff",
  "Reports & Analytics",
];

/** Header metadata for each module category — icon + one-line subtitle. */
export const moduleCategoryMeta: Record<string, { icon: LucideIcon; subtitle: string }> = {
  "Flagship & AI": { icon: Star, subtitle: "Smart solutions that power your institution." },
  "Academics & Learning": { icon: GraduationCap, subtitle: "Everything you need to teach, assess and elevate learning." },
  "Admissions & Certificates": { icon: ScrollText, subtitle: "From first enquiry to final certificate." },
  "Attendance & Discipline": { icon: CalendarCheck, subtitle: "Track presence and nurture good conduct." },
  "Finance & Fees": { icon: IndianRupee, subtitle: "Collect, reconcile, and report with confidence." },
  "Communication & Community": { icon: MessagesSquare, subtitle: "Keep parents, students, and staff in sync." },
  "Operations & Facilities": { icon: Building2, subtitle: "Run every facility and service smoothly." },
  "HR & Staff": { icon: UsersRound, subtitle: "Manage your people, payroll, and duties." },
  "Reports & Analytics": { icon: BarChart3, subtitle: "Turn school data into clear decisions." },
};

/** Trust strip shown under the modules grid. */
export const moduleHighlights: { icon: LucideIcon; title: string; body: string }[] = [
  { icon: ShieldCheck, title: "Secure & Reliable", body: "Enterprise-grade security for your data." },
  { icon: Cloud, title: "Cloud Enabled", body: "Access from anywhere, any device." },
  { icon: Zap, title: "AI Powered", body: "Smarter automation for better outcomes." },
  { icon: School, title: "Built for Schools", body: "Designed by educators, for educators." },
];

export const modules: Module[] = [
  // Flagship & AI
  { icon: School, title: "ERP & SMS", body: "Admissions, attendance, timetable, fees, and staff — one connected core.", category: "Flagship & AI", tags: ["Real-time Insights", "Centralized"], art: [ClipboardList, BarChart3], tone: "violet" },
  { icon: BookOpen, title: "LMS", body: "Courses, assignments, exams, and a gradebook teachers actually enjoy.", category: "Flagship & AI", tags: ["Engaging Learning", "Gradebook"], art: [Video, ClipboardCheck], tone: "blue" },
  { icon: Bot, title: "AI Tutor", body: "24/7 doubt solving, RAG over your syllabus, voice and OCR built in.", category: "Flagship & AI", tags: ["24/7 Assistant", "Smart & Accurate"], art: [MessagesSquare, FileCheck], tone: "violet" },
  { icon: UserRound, title: "Home Tutor", body: "A vetted marketplace connecting families with expert tutors.", category: "Flagship & AI", tags: ["Trusted Tutors", "Family Friendly"], art: [HeartPulse, GraduationCap], tone: "orange" },
  { icon: Sparkles, title: "Smart Board", body: "Interactive lessons, quiz generation, and AI-authored content.", category: "Flagship & AI", tags: ["Interactive", "AI Powered"], art: [MonitorPlay, Palette], tone: "rose" },

  // Academics & Learning
  { icon: GraduationCap, title: "Academic Management", body: "Streamlines academic processes, including course management and grading.", category: "Academics & Learning", art: [ClipboardCheck, BookOpen] },
  { icon: CalendarClock, title: "Timetable Management", body: "Teachers and administrators can generate and alter timetables easily.", category: "Academics & Learning", art: [Clock, CalendarDays] },
  { icon: NotebookPen, title: "Homework & Assignments", body: "Post homework and assignment details online for students to reference.", category: "Academics & Learning", art: [CheckCheck, Pencil] },
  { icon: FileCheck, title: "Examination & Report Card", body: "Monitor and manage examination activities and generate report cards.", category: "Academics & Learning", art: [BarChart3, Award] },
  { icon: FileQuestion, title: "Online Exam / Quiz", body: "Create, administer, and grade online exams and quizzes.", category: "Academics & Learning", art: [MonitorCheck, ListChecks] },
  { icon: ClipboardList, title: "Report Cards & Result Analysis", body: "Generate and analyse student report cards and academic results.", category: "Academics & Learning", art: [PieChart, BarChart3] },
  { icon: Presentation, title: "Daily Lecture Topics", body: "Record and communicate daily lecture topics and related details.", category: "Academics & Learning", art: [BookOpen, Pencil] },
  { icon: MonitorPlay, title: "E-Learning: Virtual Classroom", body: "Conduct real-time online web classes from anywhere.", category: "Academics & Learning", art: [Video, Users] },
  { icon: Palette, title: "Co-Curricular Activities", body: "Manage co-curricular activities for the overall development of students.", category: "Academics & Learning", art: [Trophy, Music, Guitar] },
  { icon: Trophy, title: "Achievement & Talent", body: "Recognise and showcase student achievements and talents.", category: "Academics & Learning", art: [Medal, Star] },

  // Admissions & Certificates
  { icon: MonitorSmartphone, title: "Online Admission", body: "Secured login portal with OTP protection for the admission process.", category: "Admissions & Certificates" },
  { icon: HelpCircle, title: "Enquiry Management", body: "Record and manage all admission-related enquiries in one place.", category: "Admissions & Certificates" },
  { icon: FolderOpen, title: "Student Dossier", body: "Comprehensive student profiles — academic, behavioural, and personal.", category: "Admissions & Certificates" },
  { icon: SquareUser, title: "Student ID Card Generation", body: "Generate student identification cards for security and identification.", category: "Admissions & Certificates" },
  { icon: ScrollText, title: "Transfer Certificate", body: "Easy, effortless, time-saving generation of transfer certificates.", category: "Admissions & Certificates" },
  { icon: Award, title: "Certificate Management", body: "Manage the issuance and tracking of certificates for students and staff.", category: "Admissions & Certificates" },
  { icon: Printer, title: "Document / Certificate Printing", body: "Generate and print important documents and certificates automatically.", category: "Admissions & Certificates" },
  { icon: PieChart, title: "U-DISE Reports", body: "Generate and submit data to the Unified District Information System.", category: "Admissions & Certificates" },

  // Attendance & Discipline
  { icon: CalendarCheck, title: "Attendance Management", body: "Keep track of daily attendance in real time.", category: "Attendance & Discipline" },
  { icon: Fingerprint, title: "Biometric Integration", body: "Biometric authentication for access control and attendance tracking.", category: "Attendance & Discipline" },
  { icon: CalendarMinus, title: "Leave Management", body: "Simplifies the process and status of leave and daily attendance records.", category: "Attendance & Discipline" },
  { icon: ShieldAlert, title: "Discipline Management", body: "Monitor and maintain student discipline for a productive atmosphere.", category: "Attendance & Discipline" },
  { icon: Smile, title: "Student Behaviour Management", body: "Record and manage student behaviour incidents and interventions.", category: "Attendance & Discipline" },

  // Finance & Fees
  { icon: Calculator, title: "Accounting & School Fees", body: "Manage student fee collection records with a clear audit trail.", category: "Finance & Fees" },
  { icon: IndianRupee, title: "Fees & Fine Management", body: "Streamline fee and fine management, payments, and record-keeping.", category: "Finance & Fees" },
  { icon: CreditCard, title: "Online Payment Gateway", body: "A secure platform for online payments for students and parents.", category: "Finance & Fees" },

  // Communication & Community
  { icon: MessagesSquare, title: "Parent–Teacher Interaction", body: "Give parents real-time access to their child's daily performance.", category: "Communication & Community" },
  { icon: BellRing, title: "Alert Management", body: "Keep track of ongoing tasks and their current status.", category: "Communication & Community" },
  { icon: Megaphone, title: "News & Events", body: "Communicate school news and upcoming events to the community.", category: "Communication & Community" },
  { icon: Star, title: "Online PTM Feedback", body: "Gather structured feedback during parent–teacher meetings.", category: "Communication & Community" },
  { icon: MessageSquare, title: "Online Teacher Feedback", body: "Gather student feedback on teacher performance and methods.", category: "Communication & Community" },
  { icon: Images, title: "Photo Gallery & Videos", body: "Store and share photos and videos of school events and activities.", category: "Communication & Community" },
  { icon: LifeBuoy, title: "Service Requests", body: "Handle service requests raised by parents and staff members.", category: "Communication & Community" },
  { icon: Mail, title: "Invitees Management", body: "Manage guest lists and invitations for school events and functions.", category: "Communication & Community" },

  // Operations & Facilities
  { icon: Bus, title: "Transport Management", body: "Helps students, parents, staff, and management coordinate transport.", category: "Operations & Facilities" },
  { icon: Library, title: "Library Management", body: "Operate the library with an automated issue-and-return system.", category: "Operations & Facilities" },
  { icon: Package, title: "Inventory Management", body: "Manage school inventory, procurement, and asset tracking.", category: "Operations & Facilities" },
  { icon: UserCheck, title: "Visitor Management", body: "Create an appropriate visitor management record for the school.", category: "Operations & Facilities" },
  { icon: HeartPulse, title: "Healthcare Management", body: "Record students' previous ailments and health disorders.", category: "Operations & Facilities" },
  { icon: Stethoscope, title: "Medical Room Management", body: "Track student health records and manage medical facilities.", category: "Operations & Facilities" },
  { icon: Wrench, title: "Scheduled Services", body: "Optimise scheduling of services such as maintenance and transport.", category: "Operations & Facilities" },
  { icon: KeyRound, title: "Access Management", body: "Control user access and security features within the software.", category: "Operations & Facilities" },
  { icon: CalendarDays, title: "Event Management", body: "Plan, organise, and track school events and activities.", category: "Operations & Facilities" },
  { icon: CalendarRange, title: "Holidays & School Planner", body: "Manage school holidays and schedules for effective planning.", category: "Operations & Facilities" },
  { icon: Globe, title: "Web Design & Maintenance", body: "Keep the school website up to date and visually appealing.", category: "Operations & Facilities" },

  // HR & Staff
  { icon: Briefcase, title: "Employee Management", body: "Handle employee records, payroll, and HR-related functions.", category: "HR & Staff" },
  { icon: UsersRound, title: "HR Management", body: "Manage employee records, recruitment, and HR-related workflows.", category: "HR & Staff" },
  { icon: ListChecks, title: "Work Allocation", body: "Allocate and assign tasks digitally across faculties and staff.", category: "HR & Staff" },
  { icon: ListTodo, title: "Duty & Activity Monitoring", body: "Allocate and monitor duties and activities for school staff.", category: "HR & Staff" },

  // Reports & Analytics
  { icon: BarChart3, title: "Graphical Data & Reports", body: "Present data and reports in graphical formats for better analysis.", category: "Reports & Analytics" },
];

/** The four audiences the design closes the page with. `emoji` is the faint
 *  watermark the artboard tucks into the bottom-right of each card, and `tone`
 *  drives that card's icon disc, rule, and check colour. */
export const solutions: {
  audience: string;
  points: string[];
  icon: LucideIcon;
  emoji: string;
  tone: "brand" | "feature" | "accent" | "success";
}[] = [
  { audience: "For Schools", points: ["Unified operations", "Paperless system", "Higher parent trust"], icon: School, emoji: "🏫", tone: "brand" },
  { audience: "For Teachers", points: ["Less paperwork", "AI lesson tools", "Live classroom support"], icon: Presentation, emoji: "🧑‍🏫", tone: "feature" },
  { audience: "For Parents", points: ["Real-time updates", "Full transparency", "Two-way communication"], icon: UsersRound, emoji: "📱", tone: "accent" },
  { audience: "For Students", points: ["Personalized learning", "AI tutor on demand", "Track your growth"], icon: GraduationCap, emoji: "🎒", tone: "success" },
];

export const pricing: {
  name: string;
  price: string;
  cadence: string;
  highlight?: boolean;
  features: string[];
}[] = [
  {
    name: "Starter",
    price: "Free",
    cadence: "for pilots",
    features: ["Up to 100 students", "Core ERP + LMS", "Email support", "1 admin seat"],
  },
  {
    name: "Growth",
    price: "₹49",
    cadence: "/ student / year",
    highlight: true,
    features: ["Unlimited students", "AI Tutor + Smart Board", "Analytics & AI reports", "Priority support"],
  },
  {
    name: "Enterprise",
    price: "Custom",
    cadence: "for institutions",
    features: ["Multi-campus", "Dedicated infra & SLA", "SSO + audit logs", "Onboarding & training"],
  },
];

/**
 * Feature title → its real page in the principal portal.
 *
 * The mega-menu used to point every entry at "/#modules", so all 38 links went
 * to the same anchor. These open the working module instead.
 *
 * ONLY features with a real, built page are listed. Several advertised modules
 * are still ComingSoon in the portal — sending a visitor from a marketing menu
 * to a "coming soon" screen is worse than leaving them on the overview, so those
 * deliberately have no entry here and fall back to the modules section.
 */
export const moduleRoutes: Record<string, string> = {
  // Flagship
  "ERP & SMS": "/dashboard",
  LMS: "/courses",

  // Academics & Learning
  "Academic Management": "/academics",
  "Timetable Management": "/timetable",
  "Homework & Assignments": "/courses",
  "Examination & Report Card": "/exams",
  "Online Exam / Quiz": "/online-exams",
  "Report Cards & Result Analysis": "/exams",

  // Admissions & Certificates
  "Online Admission": "/admissions",
  "Enquiry Management": "/enquiries",
  "Student Dossier": "/students",
  "Student ID Card Generation": "/setup/id-cards",
  "Transfer Certificate": "/certificates",
  "Certificate Management": "/certificates",
  "Document / Certificate Printing": "/certificates",
  "U-DISE Reports": "/udise",

  // Attendance & Discipline
  "Attendance Management": "/attendance",
  "Leave Management": "/leave",

  // Finance & Fees
  "Accounting & School Fees": "/accounting",
  "Fees & Fine Management": "/billing",
  "Online Payment Gateway": "/billing",

  // Communication & Community
  "Parent–Teacher Interaction": "/parents",
  "Alert Management": "/notices",
  "News & Events": "/events",
  "Online Teacher Feedback": "/teacher-feedback",
};

const PORTAL_BASE = process.env.NEXT_PUBLIC_PRINCIPAL_URL ?? "http://localhost:3004";

/** Where a feature entry should link. Falls back to the overview when unbuilt. */
export function moduleHref(title: string): string {
  const route = moduleRoutes[title];
  return route ? `${PORTAL_BASE}${route}` : "/#modules";
}
