/**
 * Per-feature marketing content + the routing that turns a module into its own
 * page at /features/<slug>.
 *
 * The mega-menu and the modules grid both link here via `featureHref`, so every
 * one of the ~55 modules gets a dedicated marketing page instead of jumping
 * straight into the portal (or, for the unbuilt ones, bouncing to the #modules
 * anchor). The live module is still one click away — `modulePortalHref` returns
 * the deep-link for the features that have a working page, and the marketing
 * page surfaces it as a "Launch live module" button.
 *
 * Content is keyed by the module title (the same key used across site.ts). Any
 * module without a bespoke entry still renders a complete page — `getFeature`
 * falls back to copy generated from the module's own title/body/category — so
 * adding a module to `modules[]` can never produce a broken /features route.
 */
import { modules, moduleEmoji, moduleRoutes, type Module } from "@/lib/site";

export type FeatureContent = {
  /** Punchy 2-4 beat headline for the overview band. */
  headline?: string;
  /** One-line promise shown under the title in the hero. */
  tagline: string;
  /** 2-3 sentences: what it is and why it matters. */
  overview: string;
  /** The headline wins, 3 of them. */
  benefits: { title: string; desc: string }[];
  /** Concrete "what's included" checklist. */
  capabilities: string[];
  /** Optional proof-point stat for the hero rail. */
  stat?: { value: string; label: string };
};

export type Feature = {
  module: Module;
  slug: string;
  content: FeatureContent;
  /** Deep-link to the working module, or null when it is not built yet. */
  portalPath: string | null;
};

const PORTAL_BASE = process.env.NEXT_PUBLIC_PRINCIPAL_URL ?? "http://localhost:3004";

// ---- per-category visual theme --------------------------------------------
// Each feature page is tinted by its category, so Academics reads violet,
// Finance emerald, Communication amber, and so on. Tailwind's JIT only emits a
// class it can see as a *literal* string, so every field below is spelled out
// in full — no `from-${hue}-50` interpolation, which would compile to nothing.
export type CategoryTheme = {
  heroGrad: string; // hero background wash
  blobA: string; // decorative blur blob
  blobB: string;
  chip: string; // category pill (bg + text)
  emblemPanel: string; // hero emblem gradient panel
  emblemTile: string; // fallback icon tile inside the emblem
  accentText: string; // accent-coloured text/links
  eyebrow: string; // small section eyebrow text
  benefitBar: string; // gradient accent bar on benefit cards
  benefitTile: string; // benefit icon tile (bg + text)
  overviewPanel: string; // overview card gradient
  overviewBar: string; // overview accent bar
  capPanel: string; // capabilities band background
  capNum: string; // numbered capability chip (bg + text)
  capCheck: string; // capability tick colour
  relatedBorder: string; // related-card hover border
  cta: string; // CTA band gradient
};

const THEMES: Record<string, CategoryTheme> = {
  "Flagship & AI": {
    heroGrad: "from-indigo-50 via-white to-violet-50/50", blobA: "bg-indigo-300/25", blobB: "bg-violet-300/20",
    chip: "bg-indigo-600/10 text-indigo-700", emblemPanel: "from-indigo-100 via-white to-violet-100", emblemTile: "from-indigo-500 to-violet-600",
    accentText: "text-indigo-700", eyebrow: "text-indigo-600", benefitBar: "from-indigo-500 to-violet-500", benefitTile: "bg-indigo-600/10 text-indigo-700",
    overviewPanel: "from-indigo-50 to-violet-50/60", overviewBar: "bg-indigo-500", capPanel: "bg-indigo-50/60", capNum: "bg-indigo-600 text-white", capCheck: "text-indigo-600",
    relatedBorder: "hover:border-indigo-200", cta: "from-indigo-600 to-violet-700",
  },
  "Academics & Learning": {
    heroGrad: "from-violet-50 via-white to-purple-50/50", blobA: "bg-violet-300/25", blobB: "bg-purple-300/20",
    chip: "bg-violet-600/10 text-violet-700", emblemPanel: "from-violet-100 via-white to-purple-100", emblemTile: "from-violet-500 to-purple-600",
    accentText: "text-violet-700", eyebrow: "text-violet-600", benefitBar: "from-violet-500 to-purple-500", benefitTile: "bg-violet-600/10 text-violet-700",
    overviewPanel: "from-violet-50 to-purple-50/60", overviewBar: "bg-violet-500", capPanel: "bg-violet-50/60", capNum: "bg-violet-600 text-white", capCheck: "text-violet-600",
    relatedBorder: "hover:border-violet-200", cta: "from-violet-600 to-purple-700",
  },
  "Admissions & Certificates": {
    heroGrad: "from-blue-50 via-white to-sky-50/50", blobA: "bg-blue-300/25", blobB: "bg-sky-300/20",
    chip: "bg-blue-600/10 text-blue-700", emblemPanel: "from-blue-100 via-white to-sky-100", emblemTile: "from-blue-500 to-sky-600",
    accentText: "text-blue-700", eyebrow: "text-blue-600", benefitBar: "from-blue-500 to-sky-500", benefitTile: "bg-blue-600/10 text-blue-700",
    overviewPanel: "from-blue-50 to-sky-50/60", overviewBar: "bg-blue-500", capPanel: "bg-blue-50/60", capNum: "bg-blue-600 text-white", capCheck: "text-blue-600",
    relatedBorder: "hover:border-blue-200", cta: "from-blue-600 to-sky-700",
  },
  "Attendance & Discipline": {
    heroGrad: "from-cyan-50 via-white to-teal-50/50", blobA: "bg-cyan-300/25", blobB: "bg-teal-300/20",
    chip: "bg-cyan-600/10 text-cyan-700", emblemPanel: "from-cyan-100 via-white to-teal-100", emblemTile: "from-cyan-500 to-teal-600",
    accentText: "text-cyan-700", eyebrow: "text-cyan-600", benefitBar: "from-cyan-500 to-teal-500", benefitTile: "bg-cyan-600/10 text-cyan-700",
    overviewPanel: "from-cyan-50 to-teal-50/60", overviewBar: "bg-cyan-500", capPanel: "bg-cyan-50/60", capNum: "bg-cyan-600 text-white", capCheck: "text-cyan-600",
    relatedBorder: "hover:border-cyan-200", cta: "from-cyan-600 to-teal-700",
  },
  "Finance & Fees": {
    heroGrad: "from-emerald-50 via-white to-teal-50/50", blobA: "bg-emerald-300/25", blobB: "bg-teal-300/20",
    chip: "bg-emerald-600/10 text-emerald-700", emblemPanel: "from-emerald-100 via-white to-teal-100", emblemTile: "from-emerald-500 to-teal-600",
    accentText: "text-emerald-700", eyebrow: "text-emerald-600", benefitBar: "from-emerald-500 to-teal-500", benefitTile: "bg-emerald-600/10 text-emerald-700",
    overviewPanel: "from-emerald-50 to-teal-50/60", overviewBar: "bg-emerald-500", capPanel: "bg-emerald-50/60", capNum: "bg-emerald-600 text-white", capCheck: "text-emerald-600",
    relatedBorder: "hover:border-emerald-200", cta: "from-emerald-600 to-teal-700",
  },
  "Communication & Community": {
    heroGrad: "from-amber-50 via-white to-orange-50/50", blobA: "bg-amber-300/25", blobB: "bg-orange-300/20",
    chip: "bg-amber-600/10 text-amber-700", emblemPanel: "from-amber-100 via-white to-orange-100", emblemTile: "from-amber-500 to-orange-600",
    accentText: "text-amber-700", eyebrow: "text-amber-600", benefitBar: "from-amber-500 to-orange-500", benefitTile: "bg-amber-600/10 text-amber-700",
    overviewPanel: "from-amber-50 to-orange-50/60", overviewBar: "bg-amber-500", capPanel: "bg-amber-50/60", capNum: "bg-amber-600 text-white", capCheck: "text-amber-600",
    relatedBorder: "hover:border-amber-200", cta: "from-amber-500 to-orange-600",
  },
  "Operations & Facilities": {
    heroGrad: "from-rose-50 via-white to-pink-50/50", blobA: "bg-rose-300/25", blobB: "bg-pink-300/20",
    chip: "bg-rose-600/10 text-rose-700", emblemPanel: "from-rose-100 via-white to-pink-100", emblemTile: "from-rose-500 to-pink-600",
    accentText: "text-rose-700", eyebrow: "text-rose-600", benefitBar: "from-rose-500 to-pink-500", benefitTile: "bg-rose-600/10 text-rose-700",
    overviewPanel: "from-rose-50 to-pink-50/60", overviewBar: "bg-rose-500", capPanel: "bg-rose-50/60", capNum: "bg-rose-600 text-white", capCheck: "text-rose-600",
    relatedBorder: "hover:border-rose-200", cta: "from-rose-600 to-pink-700",
  },
  "HR & Staff": {
    heroGrad: "from-fuchsia-50 via-white to-purple-50/50", blobA: "bg-fuchsia-300/25", blobB: "bg-purple-300/20",
    chip: "bg-fuchsia-600/10 text-fuchsia-700", emblemPanel: "from-fuchsia-100 via-white to-purple-100", emblemTile: "from-fuchsia-500 to-purple-600",
    accentText: "text-fuchsia-700", eyebrow: "text-fuchsia-600", benefitBar: "from-fuchsia-500 to-purple-500", benefitTile: "bg-fuchsia-600/10 text-fuchsia-700",
    overviewPanel: "from-fuchsia-50 to-purple-50/60", overviewBar: "bg-fuchsia-500", capPanel: "bg-fuchsia-50/60", capNum: "bg-fuchsia-600 text-white", capCheck: "text-fuchsia-600",
    relatedBorder: "hover:border-fuchsia-200", cta: "from-fuchsia-600 to-purple-700",
  },
  "Reports & Analytics": {
    heroGrad: "from-sky-50 via-white to-blue-50/50", blobA: "bg-sky-300/25", blobB: "bg-blue-300/20",
    chip: "bg-sky-600/10 text-sky-700", emblemPanel: "from-sky-100 via-white to-blue-100", emblemTile: "from-sky-500 to-blue-600",
    accentText: "text-sky-700", eyebrow: "text-sky-600", benefitBar: "from-sky-500 to-blue-500", benefitTile: "bg-sky-600/10 text-sky-700",
    overviewPanel: "from-sky-50 to-blue-50/60", overviewBar: "bg-sky-500", capPanel: "bg-sky-50/60", capNum: "bg-sky-600 text-white", capCheck: "text-sky-600",
    relatedBorder: "hover:border-sky-200", cta: "from-sky-600 to-blue-700",
  },
};

/** Theme for a category, falling back to the flagship indigo scheme. */
export function themeFor(category: string): CategoryTheme {
  return THEMES[category] ?? THEMES["Flagship & AI"]!;
}

// ---- punchy overview headlines, keyed by module title ---------------------
// Kept in a flat map (not inlined into each content object) so the whole set
// reads at a glance and a new one is a single line.
const FEATURE_HEADLINES: Record<string, string> = {
  // Flagship & AI
  "ERP & SMS": "One System. Every Operation. Zero Silos.",
  "LMS": "Teach. Assign. Grade. Effortlessly.",
  "AI Tutor": "Every Doubt. Answered. Any Hour.",
  "Home Tutor": "Vetted Tutors. Trusted Matches.",
  "Smart Board": "Interactive. Intelligent. Effortless.",
  // Academics & Learning
  "Academic Management": "Structure Once. Use Everywhere.",
  "Timetable Management": "No Clashes. No Chaos. No Jigsaw.",
  "Homework & Assignments": "Set. Submit. Tracked.",
  "Examination & Report Card": "Exams to Report Cards, End to End.",
  "Online Exam / Quiz": "Create. Deliver. Auto-Grade.",
  "Report Cards & Result Analysis": "From Marks to Meaning.",
  "Daily Lecture Topics": "Every Class, on the Record.",
  "E-Learning: Virtual Classroom": "Class, Wherever You Are.",
  "Co-Curricular Activities": "Beyond the Classroom.",
  "Achievement & Talent": "Every Win, Worth Celebrating.",
  // Admissions & Certificates
  "Online Admission": "Apply Online. Enrol Faster.",
  "Enquiry Management": "Never Lose a Lead.",
  "Student Dossier": "One Student. One Complete File.",
  "Student ID Card Generation": "Design Once. Print Thousands.",
  "Transfer Certificate": "Transfer Certificates in a Click.",
  "Certificate Management": "Every Certificate, Accounted For.",
  "Document / Certificate Printing": "Records In. Documents Out.",
  "U-DISE Reports": "Compliance Without the Scramble.",
  // Attendance & Discipline
  "Attendance Management": "Marked in Seconds. Live in Real Time.",
  "Biometric Integration": "Verified Presence. No Proxies.",
  "Leave Management": "Apply. Approve. Tracked.",
  "Discipline Management": "Fair. Consistent. On the Record.",
  "Student Behaviour Management": "Reinforce the Positive.",
  // Finance & Fees
  "Accounting & School Fees": "Every Rupee, Reconciled.",
  "Fees & Fine Management": "Fees, Fines, Receipts — Sorted.",
  "Online Payment Gateway": "Fees Paid. Books Balanced.",
  // Communication & Community
  "Parent–Teacher Interaction": "Parents, Always in the Loop.",
  "Alert Management": "The Right Message. The Right People.",
  "News & Events": "One School. One Calendar.",
  "Online PTM Feedback": "Every Meeting, on the Record.",
  "Online Teacher Feedback": "Feedback That Improves Teaching.",
  "Photo Gallery & Videos": "School Life, Beautifully Shared.",
  "Service Requests": "Raised. Routed. Resolved.",
  "Invitees Management": "Guest Lists Without the Guesswork.",
  // Operations & Facilities
  "Transport Management": "Every Route. Every Rider. Coordinated.",
  "Library Management": "Every Book, Tracked.",
  "Inventory Management": "Know Exactly What You Have.",
  "Visitor Management": "Know Who's on Campus.",
  "Healthcare Management": "A Health Record for Every Child.",
  "Medical Room Management": "Every Visit, on the Record.",
  "Scheduled Services": "Ahead of Every Breakdown.",
  "Access Management": "The Right Access. Nothing More.",
  "Event Management": "Planned. Not Improvised.",
  "Holidays & School Planner": "One Calendar for the Whole Year.",
  "Web Design & Maintenance": "A Website Always in Sync.",
  // HR & Staff
  "Employee Management": "Your People, on One Record.",
  "HR Management": "Recruit to Retire, in One Place.",
  "Work Allocation": "Clear Ownership. Balanced Load.",
  "Duty & Activity Monitoring": "Every Duty, Covered.",
  // Reports & Analytics
  "Graphical Data & Reports": "Data In. Decisions Out.",
};

/** The overview headline for a feature, with a safe title-based fallback. */
export function headlineFor(title: string): string {
  return FEATURE_HEADLINES[title] ?? `${title}, Done Right.`;
}

// ---- dashboard-preview content, per category ------------------------------
// Fills the hero product-mock with realistic, section-appropriate numbers and
// labels so it reads as a live dashboard rather than empty skeleton bars.
export type DashboardMock = {
  nav: string[]; // sidebar items; nav[0] renders as the active row
  stats: { label: string; value: string; delta?: string }[]; // two stat tiles
  chart: string; // chart caption
  bars: number[]; // relative bar heights (0-100)
};

const CATEGORY_MOCK: Record<string, DashboardMock> = {
  "Flagship & AI": {
    nav: ["Dashboard", "Students", "Attendance", "Fees", "Staff", "Reports"],
    stats: [{ label: "Students", value: "2,532", delta: "+12.5%" }, { label: "Attendance", value: "95.6%", delta: "+4.3%" }],
    chart: "Attendance overview", bars: [46, 62, 54, 78, 60, 88, 72],
  },
  "Academics & Learning": {
    nav: ["Academics", "Classes", "Subjects", "Exams", "Timetable", "Reports"],
    stats: [{ label: "Classes", value: "42", delta: "+3" }, { label: "Avg. score", value: "78%", delta: "+3.1%" }],
    chart: "Result trend", bars: [52, 58, 64, 60, 72, 76, 81],
  },
  "Admissions & Certificates": {
    nav: ["Admissions", "Enquiries", "Applicants", "Dossier", "Certificates", "U-DISE"],
    stats: [{ label: "Applications", value: "318", delta: "+9.2%" }, { label: "Enrolled", value: "264", delta: "+6.0%" }],
    chart: "Admissions funnel", bars: [90, 74, 66, 58, 44, 38, 30],
  },
  "Attendance & Discipline": {
    nav: ["Attendance", "Sections", "Biometric", "Leave", "Discipline", "Reports"],
    stats: [{ label: "Present today", value: "95.6%", delta: "+4.3%" }, { label: "Absent", value: "41" }],
    chart: "Attendance overview", bars: [88, 92, 85, 94, 90, 96, 93],
  },
  "Finance & Fees": {
    nav: ["Accounting", "Fees", "Invoices", "Payments", "Fines", "Reports"],
    stats: [{ label: "Collected", value: "₹1.28 Cr", delta: "+8.7%" }, { label: "Outstanding", value: "₹9.4 L" }],
    chart: "Fee collection", bars: [40, 55, 62, 70, 78, 84, 91],
  },
  "Communication & Community": {
    nav: ["Notices", "Messages", "Events", "Feedback", "Gallery", "Requests"],
    stats: [{ label: "Messages", value: "1,204", delta: "+15%" }, { label: "Read rate", value: "92%", delta: "+5%" }],
    chart: "Engagement", bars: [50, 66, 60, 74, 82, 79, 88],
  },
  "Operations & Facilities": {
    nav: ["Transport", "Library", "Inventory", "Visitors", "Health", "Services"],
    stats: [{ label: "Assets", value: "1,860" }, { label: "Utilisation", value: "88%", delta: "+6%" }],
    chart: "Facility usage", bars: [58, 64, 70, 66, 76, 82, 80],
  },
  "HR & Staff": {
    nav: ["Employees", "HR", "Payroll", "Duties", "Leave", "Reports"],
    stats: [{ label: "Staff", value: "256", delta: "+7.2%" }, { label: "Payroll", value: "₹42 L" }],
    chart: "Headcount", bars: [60, 62, 68, 70, 74, 78, 82],
  },
  "Reports & Analytics": {
    nav: ["Dashboard", "Reports", "Attendance", "Results", "Early-warning", "Export"],
    stats: [{ label: "Reports", value: "74", delta: "+11" }, { label: "At-risk", value: "28" }],
    chart: "Insights", bars: [44, 58, 52, 70, 64, 82, 90],
  },
};

/** Dashboard-preview data for a category, falling back to the flagship set. */
export function mockFor(category: string): DashboardMock {
  return CATEGORY_MOCK[category] ?? CATEGORY_MOCK["Flagship & AI"]!;
}

/** Stable, URL-safe slug from a module title. "&" → "and"; punctuation → "-". */
export function moduleSlug(title: string): string {
  return title
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Where the feature link points — always this site's marketing page. */
export function featureHref(title: string): string {
  return `/features/${moduleSlug(title)}`;
}

/** The live-module deep-link (absolute, into the principal portal) or null. */
export function modulePortalHref(title: string): string | null {
  const route = moduleRoutes[title];
  return route ? `${PORTAL_BASE}${route}` : null;
}

// ---- bespoke marketing copy, keyed by module title ------------------------
const FEATURE_CONTENT: Record<string, FeatureContent> = {
  // ---- Flagship & AI ----
  "ERP & SMS": {
    tagline: "One connected core for every school operation.",
    overview:
      "Admissions, attendance, timetable, fees, exams and staff stop living in separate registers and spreadsheets and become one live system. Every module reads and writes the same student and staff records, so a change in one place is instantly true everywhere.",
    benefits: [
      { title: "Single source of truth", desc: "One record per student and staff member, shared by every module — no re-keying, no drift between systems." },
      { title: "Real-time visibility", desc: "Attendance, fees and academics roll up to a live dashboard the moment they are entered." },
      { title: "Switch modules on as you grow", desc: "Start with the core and turn on transport, hostel or HR when you are ready — the data is already connected." },
    ],
    capabilities: ["Student & staff master records", "Class, section & academic-year structure", "Role-based access for every portal", "Live operational dashboard", "Multi-campus ready"],
    stat: { value: "55+", label: "connected modules" },
  },
  "LMS": {
    tagline: "Courses, assignments and a gradebook teachers actually enjoy.",
    overview:
      "A learning platform built around the way classes really run: publish course material, set assignments, run exams and grade — all against the same roster the ERP already knows. Students and parents see progress the moment it is recorded.",
    benefits: [
      { title: "Everything for a course in one place", desc: "Lessons, assignments, resources and grades organised per class and subject." },
      { title: "A gradebook that adds up", desc: "Marks flow straight into report cards and result analysis with no separate export." },
      { title: "Engaging for students", desc: "Clear deadlines, submissions and feedback keep learners on track between classes." },
    ],
    capabilities: ["Course & lesson builder", "Assignment set / submit / grade", "Integrated exams & quizzes", "Subject-wise gradebook", "Student & parent progress view"],
  },
  "AI Tutor": {
    tagline: "A 24/7 doubt-solver that actually knows your syllabus.",
    overview:
      "An AI assistant grounded in your own textbooks and notes through retrieval, so answers stay on-syllabus instead of wandering. Voice input and OCR let a student ask by speaking or by photographing a problem.",
    benefits: [
      { title: "Grounded in your material", desc: "RAG over your syllabus means explanations match what is actually taught, not the open internet." },
      { title: "Always available", desc: "Students get unstuck at 10pm the night before a test, without waiting for class." },
      { title: "Ask any way", desc: "Type, speak, or snap a photo of a question — the tutor reads and responds." },
    ],
    capabilities: ["RAG over your syllabus", "Voice questions & answers", "OCR from a photographed problem", "Step-by-step explanations", "Usage visible to teachers"],
  },
  "Home Tutor": {
    tagline: "A vetted marketplace matching families with expert tutors.",
    overview:
      "Connect parents with background-checked tutors for one-to-one help beyond the classroom. Browse profiles, see reviews, and book — with the school as the trusted intermediary.",
    benefits: [
      { title: "Vetted, not random", desc: "Every tutor is reviewed and rated, so families choose with confidence." },
      { title: "Booked in minutes", desc: "Search by subject and availability, then book a session directly." },
      { title: "Family friendly", desc: "Transparent profiles, reviews and scheduling keep parents in control." },
    ],
    capabilities: ["Vetted tutor profiles", "Ratings & reviews", "Subject & availability search", "In-platform booking", "Session history"],
  },
  "Smart Board": {
    tagline: "Interactive lessons and AI-authored content on the class screen.",
    overview:
      "Turn the classroom board into an interactive surface: present lessons, generate quizzes on the spot, and let AI draft content so teachers spend time teaching, not preparing slides.",
    benefits: [
      { title: "Lessons that respond", desc: "Interactive content keeps a class engaged instead of copying from a static slide." },
      { title: "Quizzes on demand", desc: "Generate a quick check-for-understanding mid-lesson without leaving the board." },
      { title: "AI does the prep", desc: "Draft lesson content and questions in seconds and refine to taste." },
    ],
    capabilities: ["Interactive lesson delivery", "On-the-fly quiz generation", "AI-authored content", "Media-rich boards", "Tablet & smart-board ready"],
  },

  // ---- Academics & Learning ----
  "Academic Management": {
    tagline: "Run courses, subjects and grading from one academic hub.",
    overview:
      "The academic backbone: define classes, sections, subjects and the academic year once, and every other module builds on it. Grading and course structure stay consistent across the whole school.",
    benefits: [
      { title: "Structure once, use everywhere", desc: "Classes, sections and subjects defined here feed attendance, exams, timetable and fees." },
      { title: "Consistent grading", desc: "One grading scheme applied school-wide, from unit tests to report cards." },
      { title: "Clean academic year rollover", desc: "Promote cohorts and open a new year without rebuilding your structure." },
    ],
    capabilities: ["Class & section setup", "Subject catalogue", "Academic-year management", "Grading schemes", "Curriculum mapping"],
  },
  "Timetable Management": {
    tagline: "Generate and adjust timetables without the jigsaw.",
    overview:
      "Build period-by-period timetables per section, assign teachers and subjects, and hand out class-teacher duties — then adjust in seconds when a teacher is on leave. Clashes are caught before they reach a classroom.",
    benefits: [
      { title: "Build in minutes", desc: "Lay out periods, breaks and subjects per section with teachers assigned as you go." },
      { title: "Adjust on the fly", desc: "Cover a leave or swap a period and everyone sees the change immediately." },
      { title: "No double-booking", desc: "A teacher can't be in two rooms at once — clashes are flagged up front." },
    ],
    capabilities: ["Per-section weekly grid", "Teacher & subject assignment", "Break / lunch periods", "Clash detection", "Substitute cover"],
  },
  "Homework & Assignments": {
    tagline: "Post homework online and track who turned it in.",
    overview:
      "Set homework and assignments per class and subject, with due dates students and parents can see. Track submissions, late work and review status at a glance.",
    benefits: [
      { title: "Nothing gets lost", desc: "Every task is posted with a clear due date, visible to students and parents." },
      { title: "See the whole class", desc: "Submissions, late count and reviewed count in one view per task." },
      { title: "Parents in the loop", desc: "Families know what's due without chasing the class WhatsApp group." },
    ],
    capabilities: ["Per-subject task posting", "Due dates & reminders", "Submission tracking", "Late & reviewed counts", "Parent visibility"],
  },
  "Examination & Report Card": {
    tagline: "Plan exams, enter marks, publish report cards.",
    overview:
      "Manage the whole examination cycle — schedule the exam, collect marks, and generate report cards keyed to the same students and subjects the rest of the platform uses. Results are ready to publish, not to re-type.",
    benefits: [
      { title: "One cycle, end to end", desc: "From exam schedule to graded report card without leaving the platform." },
      { title: "Marks that flow", desc: "Entered marks feed straight into report cards and result analysis." },
      { title: "Publish with confidence", desc: "Pass marks, grades and status computed consistently for every student." },
    ],
    capabilities: ["Exam scheduling", "Mark entry per subject", "Report-card generation", "Grade & pass computation", "Result publishing"],
  },
  "Online Exam / Quiz": {
    tagline: "Create, run and auto-grade exams on any device.",
    overview:
      "Set up online exams and quizzes with timers, deliver them to students on any device, and grade objective sections automatically. Ideal for practice tests, mock exams and quick class checks.",
    benefits: [
      { title: "Set once, deliver anywhere", desc: "Students take the exam on phone, tablet or laptop at the scheduled time." },
      { title: "Instant grading", desc: "Objective questions score themselves, so results are ready immediately." },
      { title: "Timed & fair", desc: "Per-exam duration and scheduling keep every attempt on the same footing." },
    ],
    capabilities: ["Question bank & paper builder", "Timed delivery", "Auto-grading", "Scheduled & live modes", "Result export"],
  },
  "Report Cards & Result Analysis": {
    tagline: "From marks to insight — see who needs attention.",
    overview:
      "Generate report cards and go further: analyse results across subjects, sections and terms to spot trends a single mark sheet hides. The same data drives the early-warning signals in analytics.",
    benefits: [
      { title: "Beyond the mark sheet", desc: "Subject, section and term-level breakdowns reveal where a class is slipping." },
      { title: "Spot at-risk students early", desc: "Weak-area analysis surfaces students who need help before the final exam." },
      { title: "Ready for parents", desc: "Clean, printable report cards generated from live results." },
    ],
    capabilities: ["Report-card generation", "Subject-wise analysis", "Section & term comparison", "Weak-area detection", "Printable output"],
  },
  "Daily Lecture Topics": {
    tagline: "Record what was taught, every day, every class.",
    overview:
      "Teachers log the topic covered in each period, building a running record of syllabus progress. Coordinators and parents can see coverage without asking.",
    benefits: [
      { title: "Syllabus on track", desc: "A daily log makes it obvious whether a class is ahead or behind the plan." },
      { title: "Nothing repeated or skipped", desc: "The running record keeps teachers and substitutes aligned on what's next." },
      { title: "Transparent to parents", desc: "Families can see what was covered on any given day." },
    ],
    capabilities: ["Per-period topic log", "Syllabus coverage view", "Coordinator oversight", "Parent visibility", "Subject-wise history"],
  },
  "E-Learning: Virtual Classroom": {
    tagline: "Live online classes from anywhere.",
    overview:
      "Run real-time web classes when students can't be in the room — snow days, illness, or a guest lecture from across the country. Sessions tie back to the same class roster and timetable.",
    benefits: [
      { title: "Class doesn't stop", desc: "Move a session online in minutes when the classroom isn't an option." },
      { title: "Same roster, same class", desc: "Virtual sessions map to your real sections, not a separate attendee list." },
      { title: "Reach beyond the campus", desc: "Guest speakers and remote students join without extra tooling." },
    ],
    capabilities: ["Live web classes", "Roster-linked sessions", "Screen & content sharing", "Timetable integration", "Any-device access"],
  },
  "Co-Curricular Activities": {
    tagline: "Clubs, activities and the whole-child record.",
    overview:
      "Track participation in clubs, sports and activities alongside academics, so a student's profile reflects more than exam marks. Organise events and record who took part.",
    benefits: [
      { title: "The whole child", desc: "Participation sits next to grades, giving a fuller picture of each student." },
      { title: "Organised, not ad-hoc", desc: "Clubs and activities have rosters, schedules and records like any class." },
      { title: "Recognise involvement", desc: "Participation feeds achievements and house points." },
    ],
    capabilities: ["Club & activity roster", "Event scheduling", "Participation records", "House-point linkage", "Student-profile integration"],
  },
  "Achievement & Talent": {
    tagline: "Recognise and showcase what students accomplish.",
    overview:
      "Record academic, sporting and cultural achievements against each student, and celebrate them across the school. A lasting record parents and students can be proud of.",
    benefits: [
      { title: "Every win recorded", desc: "Certificates, medals and milestones logged on the student's profile." },
      { title: "Celebrated publicly", desc: "Showcase achievements to the school community, not just a filing cabinet." },
      { title: "Builds motivation", desc: "Visible recognition encourages students to aim higher." },
    ],
    capabilities: ["Achievement log per student", "Category & level tagging", "Showcase / wall of fame", "House & activity linkage", "Certificate generation"],
  },

  // ---- Admissions & Certificates ----
  "Online Admission": {
    tagline: "A secure, OTP-protected admission portal.",
    overview:
      "Let families apply online through a secured, OTP-verified portal, and manage every applicant from first form to enrolment. No paper, no queues, no lost applications.",
    benefits: [
      { title: "Apply from anywhere", desc: "Parents complete and submit the admission form online, on their own time." },
      { title: "Secure by design", desc: "OTP verification protects applicant identity and data from the first step." },
      { title: "Managed end to end", desc: "Track each applicant's stage from enquiry through to enrolment." },
    ],
    capabilities: ["OTP-secured applicant portal", "Online application forms", "Document upload", "Stage tracking", "Enrolment conversion"],
  },
  "Enquiry Management": {
    tagline: "Never lose an admission lead again.",
    overview:
      "Capture every admission enquiry — walk-in, call or web — in one place, and follow it through the funnel. See which sources convert and which leads need a follow-up.",
    benefits: [
      { title: "One inbox for leads", desc: "Enquiries from every channel land in a single, trackable pipeline." },
      { title: "Follow up on time", desc: "Stage and status make it obvious who to call next." },
      { title: "Know what works", desc: "Source-wise conversion shows where your admissions come from." },
    ],
    capabilities: ["Multi-channel capture", "Enquiry pipeline & stages", "Follow-up tracking", "Source analytics", "Convert to application"],
  },
  "Student Dossier": {
    tagline: "One complete profile per student.",
    overview:
      "Every student's academic, behavioural and personal record in a single dossier — admission details, guardians, attendance, marks and achievements together. The record every other module contributes to.",
    benefits: [
      { title: "Everything in one file", desc: "Academics, attendance, guardians and achievements on one screen." },
      { title: "Always current", desc: "The dossier updates as the rest of the platform records new data." },
      { title: "Fast, informed decisions", desc: "Staff see the full context of a student without hunting through registers." },
    ],
    capabilities: ["Consolidated student profile", "Guardian & contact records", "Academic & attendance history", "Achievements & behaviour", "Document attachments"],
  },
  "Student ID Card Generation": {
    tagline: "Design and print ID cards in bulk.",
    overview:
      "Generate student identity cards from the records you already hold — photo, class, admission number and more — using a designer, then print for a whole section or school at once.",
    benefits: [
      { title: "Data you already have", desc: "Cards pull straight from student records, so there's nothing to re-enter." },
      { title: "Design once, print many", desc: "Lay out a template and generate cards for an entire cohort." },
      { title: "Consistent & professional", desc: "Every card follows the same branded design." },
    ],
    capabilities: ["Card template designer", "Photo & data merge", "Bulk generation", "Print-ready output", "Per-class batches"],
  },
  "Transfer Certificate": {
    tagline: "Issue transfer certificates in a click.",
    overview:
      "Generate a transfer certificate from the student's existing record — no retyping details that are already on file. Fast, accurate and formatted the way your board expects.",
    benefits: [
      { title: "Seconds, not forms", desc: "Pull the student's details and produce a TC instantly." },
      { title: "Accurate every time", desc: "Details come from the record, so there are no transcription errors." },
      { title: "Board-ready format", desc: "Output follows the standard format expected by authorities." },
    ],
    capabilities: ["One-click TC generation", "Auto-filled from records", "Standard formatting", "Issue tracking", "Print & archive"],
  },
  "Certificate Management": {
    tagline: "Issue and track every certificate you award.",
    overview:
      "Manage the full lifecycle of certificates for students and staff — bonafide, character, sports, participation — with templates and an issuance log so nothing is lost or duplicated.",
    benefits: [
      { title: "Every type, one place", desc: "Bonafide, character, sports and more, all from a shared template library." },
      { title: "A clear paper trail", desc: "An issuance log records who was given what, and when." },
      { title: "No duplicates", desc: "Track issued certificates to avoid re-issuing or missing one." },
    ],
    capabilities: ["Template library", "Multi-type issuance", "Issuance log & tracking", "Student & staff certificates", "Print & reprint"],
  },
  "Document / Certificate Printing": {
    tagline: "Generate and print official documents automatically.",
    overview:
      "Turn records into print-ready documents and certificates on demand — merged with real data, formatted consistently, and ready for the printer without manual layout.",
    benefits: [
      { title: "Automatic, not manual", desc: "Documents are generated from data, not laid out by hand each time." },
      { title: "Consistent output", desc: "Every document follows the same approved format." },
      { title: "Ready to print", desc: "Output is print-ready, single or in bulk." },
    ],
    capabilities: ["Data-merged documents", "Consistent templates", "Bulk printing", "Certificate & letter output", "Archive copies"],
  },
  "U-DISE Reports": {
    tagline: "Compile U-DISE+ data straight from your records.",
    overview:
      "Assemble the data the Unified District Information System for Education requires from the records you already maintain, cutting the annual compliance scramble down to a review-and-submit.",
    benefits: [
      { title: "Compliance without the scramble", desc: "Required figures compiled from live data instead of a manual audit." },
      { title: "Fewer errors", desc: "Numbers come from your actual records, not a hand-built spreadsheet." },
      { title: "Faster submission", desc: "Review the compiled report and submit, rather than starting from scratch." },
    ],
    capabilities: ["U-DISE+ data compilation", "Enrolment & staff figures", "Category-wise breakdowns", "Validation checks", "Export for submission"],
  },

  // ---- Attendance & Discipline ----
  "Attendance Management": {
    tagline: "Daily attendance, in real time.",
    overview:
      "Mark student and staff attendance per section and see it roll up live — daily percentages, patterns and absentees — feeding both parent alerts and the early-warning analytics.",
    benefits: [
      { title: "Marked in seconds", desc: "Section-wise marking that takes a teacher moments at the start of class." },
      { title: "Live percentages", desc: "Attendance rates update instantly for students, sections and staff." },
      { title: "Feeds early warning", desc: "Low attendance surfaces at-risk students automatically in analytics." },
    ],
    capabilities: ["Student & staff attendance", "Section-wise marking", "Present / absent / late", "Live percentage rollups", "Parent absence alerts"],
    stat: { value: "Real-time", label: "attendance rollups" },
  },
  "Biometric Integration": {
    tagline: "Attendance and access, verified by fingerprint.",
    overview:
      "Connect biometric devices so attendance and access control run on verified identity, not a proxy signature. Punches flow into the same attendance records the rest of the platform uses.",
    benefits: [
      { title: "No proxy attendance", desc: "A fingerprint can't be signed by a friend — attendance is genuinely verified." },
      { title: "Access under control", desc: "Gate and room access tied to verified identity." },
      { title: "One record", desc: "Biometric punches land in the same attendance store as manual marking." },
    ],
    capabilities: ["Biometric device integration", "Fingerprint attendance", "Access control", "Unified attendance records", "Audit trail"],
  },
  "Leave Management": {
    tagline: "Apply, approve and track leave in one flow.",
    overview:
      "Staff apply for leave, approvers decide, and balances update — all in one place, with a clear history. No paper chits, no guessing who's out today.",
    benefits: [
      { title: "One request flow", desc: "Apply, route for approval and record the decision without paper." },
      { title: "Balances always right", desc: "Casual, sick and earned leave tracked automatically." },
      { title: "Know who's out", desc: "Approved leave feeds cover planning and the timetable." },
    ],
    capabilities: ["Staff leave applications", "Approval workflow", "Leave-type balances", "Leave history", "Cover / substitution linkage"],
  },
  "Discipline Management": {
    tagline: "Track conduct and keep classrooms productive.",
    overview:
      "Record disciplinary incidents and the actions taken, building a fair, consistent record for each student. Patterns become visible before they become problems.",
    benefits: [
      { title: "Consistent handling", desc: "A logged process means incidents are handled fairly and on record." },
      { title: "Patterns visible", desc: "Repeated issues surface early, so intervention can start sooner." },
      { title: "Context for staff", desc: "Teachers and coordinators see a student's history when it matters." },
    ],
    capabilities: ["Incident logging", "Action & follow-up records", "Per-student history", "Pattern flags", "Parent notification"],
  },
  "Student Behaviour Management": {
    tagline: "Record behaviour and reinforce the positive.",
    overview:
      "Log behavioural observations — positive and negative — and the interventions that follow, so a student's conduct record is more than a list of punishments. Encourage good conduct with visible recognition.",
    benefits: [
      { title: "Positive, not just punitive", desc: "Reward good behaviour, don't only record the bad." },
      { title: "Interventions tracked", desc: "See what was tried and whether it worked." },
      { title: "A fuller profile", desc: "Behaviour sits alongside academics on the student dossier." },
    ],
    capabilities: ["Positive & negative logging", "Intervention records", "Per-student behaviour history", "Recognition & rewards", "Dossier integration"],
  },

  // ---- Finance & Fees ----
  "Accounting & School Fees": {
    tagline: "Fee collection with a clean audit trail.",
    overview:
      "Manage fee heads, invoices and collections with every transaction recorded and reconcilable. Know what's due, what's paid and what's outstanding across the whole school.",
    benefits: [
      { title: "Always reconcilable", desc: "Every collection is recorded against a student and a fee head — the books add up." },
      { title: "Outstanding at a glance", desc: "See dues by student, class or fee head without a spreadsheet." },
      { title: "Stage-wise fee slabs", desc: "Different slabs for pre-primary through senior secondary, applied automatically." },
    ],
    capabilities: ["Fee heads & slabs", "Invoice generation", "Collection recording", "Outstanding & due tracking", "Audit trail"],
  },
  "Fees & Fine Management": {
    tagline: "Fees, fines and receipts, streamlined.",
    overview:
      "Handle fee schedules, late fines and receipts in one workflow — invoices raised, payments captured, fines applied by rule, and records kept for every rupee.",
    benefits: [
      { title: "Fines by rule, not by hand", desc: "Late fees apply automatically against the due date." },
      { title: "Receipts on the spot", desc: "Every payment produces a receipt and updates the balance instantly." },
      { title: "Full record-keeping", desc: "Partial, full and pending payments all tracked per student." },
    ],
    capabilities: ["Fee schedules", "Automatic fines", "Receipt generation", "Partial & full payments", "Per-student ledger"],
  },
  "Online Payment Gateway": {
    tagline: "Let parents pay fees online, securely.",
    overview:
      "A secure payment gateway so families pay fees from their phone and the ledger updates itself — no cash counter queue, no manual receipt entry, no reconciliation headache.",
    benefits: [
      { title: "Pay from the phone", desc: "Parents clear dues online, any time, without visiting the school." },
      { title: "Books update themselves", desc: "Successful payments post straight to the student's ledger." },
      { title: "Secure & traceable", desc: "Every transaction is logged and reconcilable." },
    ],
    capabilities: ["Secure online payments", "Auto-reconciliation", "Instant receipts", "Payment history", "Failed-payment handling"],
  },

  // ---- Communication & Community ----
  "Parent–Teacher Interaction": {
    tagline: "Give parents a real-time window into school.",
    overview:
      "Parents see their child's attendance, marks, homework and fees as it happens, and communicate with teachers directly — closing the gap between report cards.",
    benefits: [
      { title: "No waiting for report day", desc: "Parents see performance as it's recorded, not once a term." },
      { title: "Direct line to teachers", desc: "Questions and updates flow without notes in a diary." },
      { title: "Fewer surprises", desc: "Continuous visibility means problems are caught early." },
    ],
    capabilities: ["Live child dashboard", "Attendance & marks visibility", "Homework & fee status", "Parent-teacher messaging", "Announcement feed"],
  },
  "Alert Management": {
    tagline: "The right message to the right people, instantly.",
    overview:
      "Send targeted alerts — a whole school, one class, or a single parent — and track what's been sent. From fee reminders to emergency notices, the message reaches exactly who it should.",
    benefits: [
      { title: "Targeted, not broadcast", desc: "Reach a school, a class or one family — no spraying everyone." },
      { title: "Instant delivery", desc: "Urgent notices go out the moment they're needed." },
      { title: "A record of what went out", desc: "Every alert is logged, so there's no 'we never got it'." },
    ],
    capabilities: ["Targeted audiences", "Instant push", "Fee & attendance reminders", "Emergency notices", "Delivery log"],
  },
  "News & Events": {
    tagline: "Keep the whole community in the loop.",
    overview:
      "Publish school news and upcoming events to students, parents and staff from one place, so everyone works from the same calendar and the same announcements.",
    benefits: [
      { title: "One official channel", desc: "News and events come from the school, not a dozen group chats." },
      { title: "Everyone sees the same thing", desc: "Parents, students and staff share one calendar." },
      { title: "Pinned when it matters", desc: "Important notices stay at the top until they've passed." },
    ],
    capabilities: ["News & announcement feed", "Event calendar", "Audience targeting", "Pinned notices", "Multi-portal delivery"],
  },
  "Online PTM Feedback": {
    tagline: "Structured feedback from every parent meeting.",
    overview:
      "Capture structured feedback during parent-teacher meetings instead of scribbled notes, so patterns across a class or teacher become visible and follow-ups don't slip.",
    benefits: [
      { title: "Consistent, comparable", desc: "Structured forms make feedback across meetings comparable." },
      { title: "Nothing forgotten", desc: "Action points are recorded, not left on a notepad." },
      { title: "Patterns emerge", desc: "Aggregate feedback highlights what a class or teacher needs." },
    ],
    capabilities: ["Structured feedback forms", "Per-meeting records", "Action-point tracking", "Teacher & class aggregation", "Follow-up reminders"],
  },
  "Online Teacher Feedback": {
    tagline: "Hear how teaching lands, from students and parents.",
    overview:
      "Collect rated feedback on teaching — by category like clarity, fairness and support — and review it with a clear moderation workflow, so insight improves practice without becoming a pile-on.",
    benefits: [
      { title: "Rated and categorised", desc: "Feedback by category and rating, not just free text." },
      { title: "Moderated, not raw", desc: "A review workflow means feedback is triaged before it's acted on." },
      { title: "Actionable summaries", desc: "Per-teacher averages show strengths and gaps at a glance." },
    ],
    capabilities: ["Rated category feedback", "Parent & student submissions", "Review / dismiss workflow", "Per-teacher summaries", "Trend tracking"],
  },
  "Photo Gallery & Videos": {
    tagline: "A shared album of school life.",
    overview:
      "Store and share photos and videos from events, trips and activities in one place the community can enjoy — safely, and without clogging up messaging apps.",
    benefits: [
      { title: "Memories in one place", desc: "Event photos and videos organised, not scattered across phones." },
      { title: "Shared safely", desc: "Content lives on the school platform, visible to the right audience." },
      { title: "Celebrates the school", desc: "A living record of activities parents love to see." },
    ],
    capabilities: ["Photo & video albums", "Event-wise organisation", "Audience controls", "Easy sharing", "Community showcase"],
  },
  "Service Requests": {
    tagline: "Handle requests from parents and staff, tracked to done.",
    overview:
      "Log service requests — a document, a facility issue, a query — and route them to resolution with status everyone can see. No request falls through the cracks.",
    benefits: [
      { title: "Every request tracked", desc: "Raised, assigned and resolved with a visible status." },
      { title: "Routed to the right desk", desc: "Requests reach whoever can actually handle them." },
      { title: "Accountable", desc: "Open items are visible until they're closed." },
    ],
    capabilities: ["Request logging", "Routing & assignment", "Status tracking", "Parent & staff requests", "Resolution history"],
  },
  "Invitees Management": {
    tagline: "Guest lists and invitations, organised.",
    overview:
      "Manage invitees for functions and events — build the guest list, send invitations, and track responses — so the annual day runs on a plan, not a scramble.",
    benefits: [
      { title: "One guest list", desc: "Build and manage the invitee list for each event in one place." },
      { title: "Invitations sent, tracked", desc: "Send invites and see who's coming." },
      { title: "Events run smoothly", desc: "Head counts and lists ready before the day." },
    ],
    capabilities: ["Guest-list building", "Invitation sending", "RSVP tracking", "Per-event lists", "Head-count reports"],
  },

  // ---- Operations & Facilities ----
  "Transport Management": {
    tagline: "Coordinate routes, buses and riders.",
    overview:
      "Manage transport routes, vehicles and the students who ride them, keeping parents, drivers and the office coordinated on who gets on which bus and when.",
    benefits: [
      { title: "Routes and riders mapped", desc: "Know which student is assigned to which route and stop." },
      { title: "Everyone coordinated", desc: "Office, drivers and parents work from the same route information." },
      { title: "Changes communicated", desc: "Timing or route changes reach affected families directly." },
    ],
    capabilities: ["Route & stop management", "Vehicle records", "Student-to-route assignment", "Driver & in-charge details", "Parent transport alerts"],
  },
  "Library Management": {
    tagline: "Automated issue-and-return for the school library.",
    overview:
      "Run the library on a catalogue with automated issue and return, due dates and fines, so books are tracked and the librarian isn't buried in registers.",
    benefits: [
      { title: "Books tracked, not lost", desc: "Every issue and return recorded against a student or staff member." },
      { title: "Due dates & fines automatic", desc: "Overdue books flagged and fined by rule." },
      { title: "Searchable catalogue", desc: "Find a title and its availability in seconds." },
    ],
    capabilities: ["Book catalogue", "Issue & return", "Due-date & fine rules", "Member records", "Availability search"],
  },
  "Inventory Management": {
    tagline: "Track assets, stock and procurement.",
    overview:
      "Keep tabs on school inventory — from lab equipment to sports gear — with stock levels, procurement and asset tracking, so nothing is over-ordered or quietly lost.",
    benefits: [
      { title: "Know what you have", desc: "Current stock and assets visible by category and location." },
      { title: "Procure deliberately", desc: "Reorder against real levels, not guesswork." },
      { title: "Assets accounted for", desc: "Track high-value items so they don't disappear." },
    ],
    capabilities: ["Stock & asset registry", "Category & location tracking", "Procurement records", "Reorder levels", "Issue & consumption logs"],
  },
  "Visitor Management": {
    tagline: "Know who's on campus, and why.",
    overview:
      "Record every visitor — purpose, host, in and out times — for a safer campus and a clear log. Security and the front office work from the same record.",
    benefits: [
      { title: "A safer campus", desc: "Every visitor logged with purpose and host, not waved through." },
      { title: "A clear trail", desc: "Who came, who they saw and when — on record." },
      { title: "Front office in control", desc: "Passes and check-in handled at the desk." },
    ],
    capabilities: ["Visitor check-in / out", "Purpose & host records", "Visitor passes", "Front-office log", "Reports & history"],
  },
  "Healthcare Management": {
    tagline: "A health record for every student.",
    overview:
      "Maintain each student's health background — ailments, allergies and history — so staff can respond appropriately and parents know the school has the full picture.",
    benefits: [
      { title: "Ready in an emergency", desc: "Allergies and conditions on hand when seconds matter." },
      { title: "Informed care", desc: "Staff respond with knowledge of a student's history." },
      { title: "Parents reassured", desc: "The school holds and respects the health record." },
    ],
    capabilities: ["Student health profiles", "Ailment & allergy records", "Medical history", "Emergency contacts", "Confidential access"],
  },
  "Medical Room Management": {
    tagline: "Run the sick bay with a proper record.",
    overview:
      "Log visits to the medical room, treatment given and follow-up needed, so the school nurse has a record and parents are informed when their child was seen.",
    benefits: [
      { title: "Visits on record", desc: "Every trip to the medical room logged with what was done." },
      { title: "Parents informed", desc: "Families know when and why their child was seen." },
      { title: "Follow-up tracked", desc: "Ongoing care isn't forgotten between visits." },
    ],
    capabilities: ["Visit logging", "Treatment records", "Parent notification", "Follow-up tracking", "Links to health profile"],
  },
  "Scheduled Services": {
    tagline: "Plan recurring services before they're overdue.",
    overview:
      "Schedule recurring operations — maintenance, servicing, inspections — so facilities are looked after on a plan rather than after a breakdown.",
    benefits: [
      { title: "Ahead of breakdowns", desc: "Recurring servicing scheduled, not remembered too late." },
      { title: "Facilities looked after", desc: "Maintenance happens on cadence across the campus." },
      { title: "Nothing overdue", desc: "Upcoming and overdue services are visible at a glance." },
    ],
    capabilities: ["Recurring schedules", "Service-due tracking", "Maintenance & inspections", "Assignment & status", "Overdue alerts"],
  },
  "Access Management": {
    tagline: "Control who can see and do what.",
    overview:
      "Fine-grained, role-based access so each portal and module shows the right people the right things — a teacher sees their classes, an accountant sees the ledger, and neither sees the other's.",
    benefits: [
      { title: "Least privilege by default", desc: "Users see only what their role needs, nothing more." },
      { title: "One place to manage roles", desc: "Grant and revoke access centrally across every portal." },
      { title: "Auditable", desc: "Who has access to what is always clear." },
    ],
    capabilities: ["Role-based access control", "Per-module permissions", "Portal-level scoping", "Grant / revoke workflow", "Access audit"],
  },
  "Event Management": {
    tagline: "Plan and run school events end to end.",
    overview:
      "Organise events from planning to wrap-up — schedule, tasks, invitees and records — so annual day, sports meet and functions run on a plan the whole team shares.",
    benefits: [
      { title: "Planned, not improvised", desc: "Schedule, tasks and owners in one place per event." },
      { title: "Team aligned", desc: "Everyone works from the same plan and calendar." },
      { title: "Recorded for next year", desc: "Each event leaves a record to build on." },
    ],
    capabilities: ["Event planning & calendar", "Task assignment", "Invitee linkage", "Schedule publishing", "Post-event records"],
  },
  "Holidays & School Planner": {
    tagline: "One calendar the whole school runs on.",
    overview:
      "Set holidays, terms and key dates in a single planner that feeds the timetable, attendance and everyone's calendar — so no one schedules an exam on a holiday.",
    benefits: [
      { title: "One authoritative calendar", desc: "Holidays and terms defined once, used everywhere." },
      { title: "No clashes", desc: "Attendance and timetables respect the calendar automatically." },
      { title: "Planned ahead", desc: "The year's key dates visible to staff and parents." },
    ],
    capabilities: ["Holiday & term calendar", "Key-date management", "Timetable & attendance linkage", "Staff & parent visibility", "Annual planning"],
  },
  "Web Design & Maintenance": {
    tagline: "Keep the school website current and sharp.",
    overview:
      "Maintain the public school website — news, events, galleries and pages — kept in sync with the platform, so the site families see reflects the school as it is today.",
    benefits: [
      { title: "Always current", desc: "News, events and galleries stay up to date without a separate CMS." },
      { title: "One less system", desc: "The public site draws on the same platform data." },
      { title: "Professional presence", desc: "A polished, maintained face for the school." },
    ],
    capabilities: ["Public website pages", "News & event sync", "Gallery integration", "Content updates", "Ongoing maintenance"],
  },

  // ---- HR & Staff ----
  "Employee Management": {
    tagline: "Staff records, payroll and HR in one place.",
    overview:
      "Hold every employee's record — role, contact, documents and payroll basics — so HR runs on data, not filing cabinets, and the same staff records power attendance and duties.",
    benefits: [
      { title: "Complete staff records", desc: "Roles, contacts and documents per employee, always current." },
      { title: "Payroll-ready", desc: "The data payroll needs lives with the employee record." },
      { title: "Connected to operations", desc: "Staff records feed attendance, timetable and duties." },
    ],
    capabilities: ["Employee master records", "Role & designation", "Document storage", "Payroll basics", "Attendance linkage"],
  },
  "HR Management": {
    tagline: "Recruitment, records and workflows for your people.",
    overview:
      "Manage the employee lifecycle — recruitment, onboarding, records and HR workflows — alongside the operational data that already lives in the platform.",
    benefits: [
      { title: "Lifecycle in one system", desc: "From recruitment to records without a separate HR tool." },
      { title: "Workflows, not paperwork", desc: "Onboarding and HR processes run on a defined flow." },
      { title: "One staff record", desc: "HR and operations share the same employee data." },
    ],
    capabilities: ["Recruitment tracking", "Onboarding workflows", "Employee records", "Leave & attendance", "HR reporting"],
  },
  "Work Allocation": {
    tagline: "Assign work digitally across staff.",
    overview:
      "Allocate and assign tasks and duties across faculties and staff, with clear ownership and status, so responsibilities are explicit rather than assumed.",
    benefits: [
      { title: "Clear ownership", desc: "Every task has an owner and a status, not a vague 'someone'." },
      { title: "Balanced load", desc: "See who's assigned what across the team." },
      { title: "Tracked to done", desc: "Assignments are visible until completed." },
    ],
    capabilities: ["Task assignment", "Per-staff workload view", "Status tracking", "Faculty-wide allocation", "Completion records"],
  },
  "Duty & Activity Monitoring": {
    tagline: "Assign duties and see they're done.",
    overview:
      "Allocate duties — exam invigilation, gate duty, event roles — and monitor activity so responsibilities are covered and accountable across the staff.",
    benefits: [
      { title: "Duties covered", desc: "Assign invigilation, gate and event duties with no gaps." },
      { title: "Accountable", desc: "Who's on which duty, and whether it happened, is visible." },
      { title: "Fairly distributed", desc: "Spread duties across staff instead of overloading a few." },
    ],
    capabilities: ["Duty rosters", "Activity monitoring", "Per-staff duty history", "Coverage checks", "Accountability records"],
  },

  // ---- Reports & Analytics ----
  "Graphical Data & Reports": {
    tagline: "Turn school data into decisions.",
    overview:
      "Present attendance, results, fees and operations as clear graphs and reports, so leadership sees the state of the school at a glance and acts on evidence, not anecdote.",
    benefits: [
      { title: "The school at a glance", desc: "Attendance, results and fees visualised on one dashboard." },
      { title: "Evidence, not anecdote", desc: "Decisions backed by the numbers the platform already holds." },
      { title: "Early warning built in", desc: "Analytics surface at-risk students from live attendance and marks." },
    ],
    capabilities: ["Graphical dashboards", "Attendance & result reports", "Fee & operations analytics", "Early-warning signals", "Exportable reports"],
    stat: { value: "1 view", label: "of the whole school" },
  },
};

// ---- lookups --------------------------------------------------------------

/** Generic, still-useful content when a module has no bespoke entry yet. */
function fallbackContent(m: Module): FeatureContent {
  return {
    tagline: m.body,
    overview: `${m.body} Part of the ${m.category} suite, it shares the same student, staff and academic records as the rest of the platform, so the data you enter here is instantly usable everywhere else.`,
    benefits: [
      { title: "Connected to your core", desc: `Works from the same records as the rest of your ${m.category.toLowerCase()} tools — no duplicate data entry.` },
      { title: "Built for schools", desc: "Designed around how schools actually run, not adapted from generic office software." },
      { title: "Ready when you are", desc: "Turn it on as part of your platform and start using it against your live data." },
    ],
    capabilities: ["Shared student & staff records", "Role-based access", "Live data across modules", "Reports & exports", "Multi-campus ready"],
  };
}

export function getFeatureContent(title: string): FeatureContent {
  const m = modules.find((x) => x.title === title);
  return FEATURE_CONTENT[title] ?? (m ? fallbackContent(m) : fallbackContent({ icon: (() => null) as never, title, body: "", category: "" }));
}

/** All slugs, for generateStaticParams. */
export function allFeatureSlugs(): string[] {
  return modules.map((m) => moduleSlug(m.title));
}

/** Resolve a slug back to its full feature, or null if unknown. */
export function featureBySlug(slug: string): Feature | null {
  const m = modules.find((x) => moduleSlug(x.title) === slug);
  if (!m) return null;
  return {
    module: m,
    slug,
    content: getFeatureContent(m.title),
    portalPath: modulePortalHref(m.title),
  };
}

/** A few sibling features in the same category, for cross-linking. */
export function relatedFeatures(title: string, limit = 4): Module[] {
  const self = modules.find((x) => x.title === title);
  if (!self) return [];
  const sameCat = modules.filter((m) => m.category === self.category && m.title !== title);
  const pool = sameCat.length >= limit ? sameCat : [...sameCat, ...modules.filter((m) => m.category !== self.category && m.title !== title)];
  return pool.slice(0, limit);
}

export { moduleEmoji };
