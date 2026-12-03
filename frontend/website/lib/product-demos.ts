import { FlaskConical, GraduationCap, Presentation, School, Smile, UserRound, type LucideIcon } from "lucide-react";
import { AI_LAB_URL as AI_LAB_LIVE_URL } from "@skolar/ui";
import { portals } from "@/lib/site";

/**
 * Which of the five products a visitor can open RIGHT NOW, and where.
 *
 * One list, read by both the demo hub (/demo) and each product's own page
 * (/products/<slug>), so the two can never disagree about what exists.
 *
 * All five have running apps. Kids Tutor is live at kids.skolarbot.com and
 * Labs at ailab.skolarbot.com; neither Kids nor the lab's deployment is in
 * this repository, but the lab's source is (ai-lab/), so it keeps a local
 * port and a browser on localhost opens the one running there.
 */
export type DemoDoor = {
  label: string;
  caption: string;
  /** Configured per environment; the fallback is the local dev port. */
  href: string;
  /** So a visitor on localhost reaches the local app, not the configured host.
   *  Omitted for an app that does not run locally: it always opens `href`. */
  localPort?: number;
  /** Added after the address is resolved, so it survives the local swap. */
  path?: string;
  icon: LucideIcon;
  /** Card tint, matching the product's own colour. */
  colour: string;
  tint: string;
};

export type ProductDemo = {
  doors: DemoDoor[];
  /** Said in place of the doors when there are none. */
  instead?: string;
};

/** The kids' tracing app. Served on its own, outside this repository. */
export const KIDS_URL = process.env.NEXT_PUBLIC_KIDS_URL ?? "https://kids.skolarbot.com";
/** KIDS_URL as a visitor would type it: "kids.skolarbot.com", or "skolarbot.com/kids"
 *  where the website proxies it on one origin (KIDS_URL is then a bare path). */
export const KIDS_ADDRESS = KIDS_URL.startsWith("/")
  ? `${process.env.NEXT_PUBLIC_PORTAL_DOMAIN || "skolarbot.com"}${KIDS_URL}`
  : KIDS_URL.replace(/^https?:\/\//, "").replace(/\/$/, "");

/**
 * Skolar AI Labs, the virtual STEM lab (ai-lab/, :3007 locally).
 *
 * Live at ailab.skolarbot.com, so the doors are always open and the default
 * address is the real one — AI_LAB_URL in @skolar/ui, where the portals read
 * it too. NEXT_PUBLIC_AI_LAB_URL still overrides it for a deployment that
 * runs the lab somewhere else, and portalUrl() keeps sending a browser on
 * localhost to :3007.
 */
const AI_LAB_URL = process.env.NEXT_PUBLIC_AI_LAB_URL || AI_LAB_LIVE_URL;

const AI = {
  student: process.env.NEXT_PUBLIC_EDUAI_STUDENT_URL ?? "http://localhost:5175",
  teacher: process.env.NEXT_PUBLIC_EDUAI_TEACHER_URL ?? "http://localhost:5178",
};

const parentPortal = portals.find((p) => p.slug === "parent")!;

// The ERP's four doors are the ones the demo hub already shows; read from the
// same `portals` list rather than restated, so a port or a URL changes once.
const ERP_ICONS: Record<string, LucideIcon> = {
  principal: School,
  teacher: Presentation,
  student: GraduationCap,
  parent: UserRound,
};
const ERP_TINTS: Record<string, [string, string]> = {
  principal: ["#EA580C", "#FFF1E6"],
  teacher: ["#0284C7", "#E6F4FD"],
  student: ["#2563EB", "#E8EFFE"],
  parent: ["#059669", "#E4F6EF"],
};

const erpDoors: DemoDoor[] = portals.map((p) => ({
  label: p.name,
  caption: p.role,
  href: p.href,
  localPort: p.localPort,
  icon: ERP_ICONS[p.slug] ?? School,
  colour: ERP_TINTS[p.slug]?.[0] ?? "#1D6FE8",
  tint: ERP_TINTS[p.slug]?.[1] ?? "#E8EFFE",
}));

export const productDemos: Record<string, ProductDemo> = {
  erp: { doors: erpDoors },

  master: {
    doors: [
      {
        label: "Teacher app",
        caption: "Smart board, live class, lesson content and class progress",
        href: AI.teacher,
        localPort: 5178,
        icon: Presentation,
        colour: "#12B01E",
        tint: "#E3F7E6",
      },
    ],
  },

  tutor: {
    doors: [
      {
        label: "Student app",
        caption: "Learn, sessions, quizzes, notes and progress",
        href: AI.student,
        localPort: 5175,
        icon: GraduationCap,
        colour: "#7C1FE8",
        tint: "#F1E8FD",
      },
      {
        label: "Parent app",
        caption: "Your child's results, homework and fees, and an AI assistant to ask",
        // The parent portal's demo, signed in as its other doors are: the Skolar AI
        // parent app has no public address, and a parent's AI now lives in that
        // portal's assistant (WEB-074, PAI-001).
        href: parentPortal.href,
        path: "/login?auto=1",
        localPort: parentPortal.localPort,
        icon: UserRound,
        colour: "#7C1FE8",
        tint: "#F1E8FD",
      },
    ],
  },

  "kids-tutor": {
    doors: [
      {
        label: "Kids Learning",
        caption: "Letters, numbers and Hindi, traced with a finger — free, no sign-in",
        href: KIDS_URL,
        icon: Smile,
        colour: "#FF7300",
        tint: "#FFF0DE",
      },
    ],
  },

  labs: {
    doors: [
          {
            label: "Student lab",
            caption: "Run NCERT practicals, record observations and write the report",
            href: AI_LAB_URL,
            localPort: 3007,
            path: "/dashboard?role=student",
            icon: FlaskConical,
            colour: "#0891B2",
            tint: "#DDF8FC",
          },
          {
            label: "Teacher console",
            caption: "Assign experiments, review submissions and grade them",
            href: AI_LAB_URL,
            localPort: 3007,
            path: "/dashboard?role=teacher",
            icon: Presentation,
            colour: "#0891B2",
            tint: "#DDF8FC",
          },
    ],
  },
};

export const demoFor = (slug: string): ProductDemo => productDemos[slug] ?? { doors: [] };

/**
 * Where a product page's "Live Demo" goes: straight to that product's demo
 * sign-in, never just down the page.
 *
 * The ERP has four portals, so it opens the demo sign-in (/demo), where the
 * visitor picks Principal, Teacher, Student or Parent. Every other product
 * opens its first door: Master the teacher app, Tutor the student app, Kids
 * the tracing app, AI Labs the student lab. A product with no door (Labs
 * without an address) returns null and the button falls back to the page's
 * own "Try it" section, which offers a booked demo.
 */
export const ERP_DEMO_PATH = "/demo";
export const liveDemoFor = (slug: string): DemoDoor | null => demoFor(slug).doors[0] ?? null;
