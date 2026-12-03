import type { ReactNode } from "react";
import { Building2, CreditCard, ScrollText, Cog } from "lucide-react";

/**
 * Platform Setup — one entry per section, and the only place a section is
 * described.
 *
 * Setup does not configure anything itself: each section explains a concern and
 * opens the module that manages it. That description used to be spread across
 * three maps keyed by the same strings — `SECTIONS` here, `DETAIL` in
 * `[key]/page.tsx`, and `MODULE_BY_SETUP` in the sidebar — so adding a section
 * meant editing three files and forgetting one failed quietly: a missing
 * `DETAIL` entry rendered "section not found" behind a link the sidebar and the
 * overview both offered, and a missing `MODULE_BY_SETUP` entry fell through the
 * `visible()` check as ungated. Holding it in one object makes both impossible —
 * the type will not let a section be half-declared.
 */
export type SetupSection = {
  key: string;
  group: string;
  label: string;
  icon: ReactNode;
  /**
   * Platform permission module gating this section — the module its CTA opens,
   * NOT a name of its own. Gating on anything else lets the sidebar offer a
   * section whose destination the same user cannot open.
   */
  module: string;
  /** Where the work is actually done. */
  href: string;
  cta: string;
  blurb: string;
  /** What the linked module can really do — not what it might do one day. */
  points: string[];
  /**
   * Neighbouring jobs people come here looking for, which another module does.
   * Each names its own permission module for the same reason `module` does.
   */
  related?: { label: string; href: string; module: string }[];
};

// Order the section groups appear in under "Platform Setup".
export const GROUP_ORDER: string[] = ["Tenancy", "Billing", "Access", "Platform"];

export const SECTIONS: SetupSection[] = [
  {
    key: "schools",
    group: "Tenancy",
    label: "Schools & Tenants",
    icon: <Building2 className="h-4 w-4" />,
    module: "schools",
    href: "/schools",
    cta: "Open Schools / Tenants",
    blurb: "Provision and manage tenant schools — create a school with a real principal login, set its status, and review each tenant.",
    points: [
      "Provision a new school + principal login",
      "Activate or suspend tenants",
      "Review per-school details",
    ],
  },
  {
    key: "plans",
    group: "Billing",
    label: "Plans & Pricing",
    icon: <CreditCard className="h-4 w-4" />,
    module: "subscriptions",
    href: "/subscriptions",
    cta: "Open Subscriptions",
    // Plans are whatever the operator defines (no fixed Basic / Premium /
    // Enterprise), and tenant status and the plan mix live on other pages —
    // this used to promise all three here.
    blurb: "Define the plans schools subscribe to, and set each school's plan, subscription term and AI allowance.",
    points: [
      "Create, edit and retire plans under Subscriptions > Plans: price, ERP modules and AI",
      "Move a school to another plan and set its subscription status and term",
      "Override a school's AI switch and monthly token allowance",
    ],
    related: [
      { label: "Activate, suspend or archive a school: Schools", href: "/schools", module: "schools" },
      { label: "The plan mix across the platform: Dashboard", href: "/dashboard", module: "dashboard" },
    ],
  },
  {
    key: "audit",
    group: "Access",
    label: "Audit & Security",
    icon: <ScrollText className="h-4 w-4" />,
    module: "audit",
    href: "/security",
    cta: "Open Security & Audit",
    blurb: "Review the trail of administrative actions recorded across the platform.",
    points: [
      "Who did what, to which target, and when",
      "Search by action or actor",
      "Sign-in attempts are not recorded — only admin actions",
    ],
  },
  {
    key: "platform",
    group: "Platform",
    label: "Platform Settings",
    icon: <Cog className="h-4 w-4" />,
    module: "platform",
    href: "/settings",
    cta: "Open Settings",
    blurb: "Platform-wide switches that take effect: maintenance mode, and whether AI is ready.",
    points: [
      "Take the platform offline for maintenance, with the message every portal shows",
      "See whether AI calls would be answered, and by which default model",
    ],
  },
];

export const sectionByKey = (key: string): SetupSection | undefined =>
  SECTIONS.find((s) => s.key === key);
