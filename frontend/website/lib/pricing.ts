/**
 * Skolar AI pricing 2026–27 — the published rate card.
 *
 * Source of truth: Skolar_AI_Pricing_2026-27_FOR_SCHOOLS_1page.pdf (what a
 * school is given) and the SALES_TEAM_2pages version (the same prices plus the
 * module rates, discounts, fair-use table and terms). When those change, this
 * file changes with them — nothing here is derived or guessed.
 *
 * All school rates are PER STUDENT PER MONTH, billed annually, EXCLUSIVE of
 * 18% GST. Every public surface must say "plus 18% GST": omitting it is the
 * single most common source of procurement disputes in Indian B2B SaaS.
 *
 * Two prices for everything. `listRate` is the regular price and `rate` is the
 * limited-period offer, so the page shows the offer with the regular struck
 * through. The offer has no end date in the PDF — the terms page leaves the
 * date blank — so nothing here can print one.
 */

/**
 * Prices are off the public site for now. Set this to true to bring them all back:
 * the nav link, the homepage section, /pricing, the product cards and plan table,
 * the AI Tutor explainer and the sitemap entry all read it.
 */
export const SHOW_PRICES = false;

export const GST_RATE = 0.18;

/** Offer rates assume at least this many students. See `SUB_MINIMUM_RULE`. */
export const MIN_STUDENTS = 500;

/** What a school below the minimum actually pays — the PDF's exact rule. */
export const SUB_MINIMUM_RULE =
  "Below 500 students a school pays the lower of: 500 students at the offer price, or its actual count at the regular price.";

/** Tutor offer prices need this many of the school's students enrolled. */
export const TUTOR_MIN_ENROLLED = 100;
/** The school-wide Tutor rate needs every student in the band, and this many. */
export const TUTOR_SCHOOLWIDE_MIN = 200;

/* ------------------------------------------------------------------ */
/* School plans — paid by the school                                   */
/* ------------------------------------------------------------------ */

export type Plan = {
  id: string;
  name: string;
  /** The line under the name: what the plan is made of. */
  tagline: string;
  /** ₹ per student per month, ex-GST, at the offer price. */
  rate: number;
  /** The regular price, shown struck through beside `rate`. */
  listRate: number;
  billing: "annual";
  payer: "school" | "parent";
  blurb: string;
  /** The PDF's own bullets for this plan, in its order. */
  points: string[];
  popular?: boolean;
};

/**
 * The three, by name as well as in order — so a page says `smartSchool` rather
 * than hunting the array by id and asserting it found something.
 */
export const essential: Plan = {
    id: "erp",
    name: "Essential",
    tagline: "Skolar AI ERP + Lucy AI assistant",
    rate: 15,
    listRate: 30,
    billing: "annual",
    payer: "school",
    blurb:
      "Complete school management — admissions, fees, attendance, exams, timetable, transport and staff, across four portals, with the website builder included.",
    points: ["55+ ERP modules, 4 portals", "Lucy AI for staff & management", "Apps, website builder"],
};

export const smartSchool: Plan = {
    id: "erp-ai",
    name: "Smart School",
    tagline: "ERP + Skolar AI Master · AI included",
    rate: 60,
    listRate: 120,
    billing: "annual",
    payer: "school",
    blurb:
      "Everything in Essential, plus AI for your teachers — the Smart Board and its lesson content, and homework set, checked and examined with AI.",
    points: ["Everything in Essential", "AI Smart Board & lesson content", "AI homework, checking & exams"],
    popular: true,
};

export const completeCampus: Plan = {
    id: "erp-ai-lab",
    name: "Complete Campus",
    tagline: "ERP + Master + Skolar AI Lab · AI included",
    rate: 70,
    listRate: 140,
    billing: "annual",
    payer: "school",
    blurb:
      "Everything in Smart School, plus the virtual STEM lab: every NCERT practical for Classes 6 to 12, simulated, guided and marked.",
    points: ["Everything in Smart School", "226 virtual NCERT practicals", "Auto-marked lab reports"],
};

export const plans: Plan[] = [essential, smartSchool, completeCampus];

/* ------------------------------------------------------------------ */
/* Parent add-ons — paid by parents through the school fee             */
/* ------------------------------------------------------------------ */

export type TutorBand = {
  id: string;
  name: string;
  /** Which classes the band covers. */
  classes: string;
  /** ₹ per student per month, ex-GST. */
  regular: number;
  monthly: number;
  /** ₹ per student per year, ex-GST. */
  yearly: number;
  /** ₹/month when the school enrols every student in the band. */
  schoolWide: number;
};

/**
 * Named as well as listed, so a page can say `kidsTutor` rather than reaching
 * into the array by index — `tutorBands[3]` was how the Kids price ended up
 * quoted as the Tutor's.
 */
export const juniorTutor: TutorBand =
  { id: "junior", name: "Junior", classes: "Class 1–5", regular: 399, monthly: 199, yearly: 1999, schoolWide: 159 };
export const middleTutor: TutorBand =
  { id: "middle", name: "Middle", classes: "Class 6–10", regular: 499, monthly: 249, yearly: 2499, schoolWide: 199 };
export const seniorTutor: TutorBand =
  { id: "senior", name: "Senior", classes: "Class 11–12", regular: 699, monthly: 349, yearly: 2999, schoolWide: 279 };
export const kidsTutor: TutorBand =
  { id: "kids", name: "Kids Tutor", classes: "Pre-primary", regular: 300, monthly: 149, yearly: 1499, schoolWide: 99 };

export const tutorBands: TutorBand[] = [juniorTutor, middleTutor, seniorTutor, kidsTutor];

/**
 * The cheapest **Skolar AI Tutor** band, for the "from ₹…" lines.
 *
 * Kids Tutor is deliberately not in this. It is its own product with its own
 * card, and at ₹149 it is the lowest number in the table — so taking the
 * minimum across all four made the Tutor advertise a price no Tutor band
 * charges, while the Kids card said "Free".
 */
export const TUTOR_FROM = Math.min(juniorTutor.monthly, middleTutor.monthly, seniorTutor.monthly);

/** Kids Tutor's own offer rate. Pre-primary is a band, not a free tier. */
export const KIDS_TUTOR_FROM = kidsTutor.monthly;

/* ------------------------------------------------------------------ */
/* Sales-only detail (the 2-page version)                              */
/* ------------------------------------------------------------------ */

/** A single module, for a school buying one on its own. Not in the brochure. */
export const moduleRates = [
  { name: "Skolar AI ERP", listRate: 30, rate: 15, chargedFor: "All students" },
  { name: "Skolar AI Master", listRate: 110, rate: 55, chargedFor: "All students" },
  { name: "Skolar AI Lab", listRate: 30, rate: 15, chargedFor: "Classes 6–12 only" },
] as const;

export const discounts = [
  { off: "10% off", when: "1,000–1,999 students" },
  { off: "15% off", when: "2,000+ students" },
  { off: "10% off", when: "2-year contract" },
  { off: "Enterprise quote", when: "3+ branches" },
] as const;

/**
 * What "AI included" means, in the PDF's own words. This replaces the old
 * "billed at actual cost" line, which said the opposite of the rate card.
 */
export const fairUse = [
  {
    product: "Essential (Lucy AI)",
    included: "Normal staff & management use · small monthly limit on parent questions",
    beyond: "Pauses until next month",
  },
  {
    product: "Smart School / Complete Campus",
    included:
      "Unlimited auto-checked homework · 30 AI written-answer checks per student per month · 4 exam cycles a year",
    beyond: "Teacher checks manually, or the school buys a top-up at actual AI cost",
  },
  {
    product: "Tutor & Kids Tutor",
    included: "Unlimited practice and saved answers · 40 free-form AI doubts a day",
    beyond: "Saved answers and a smaller model until the next day",
  },
] as const;

export const includedInEveryPlan = [
  "Live in 7 days",
  "Data migration",
  "Training in Hindi or English",
  "Apps for every role",
  "Dedicated support",
  "CBSE & NCERT aligned",
] as const;

/** The terms printed under the plan cards, in this order. */
export const PRICING_TERMS = [
  `Minimum commitment of ${MIN_STUDENTS} students`,
  "Valid in India only",
  "All prices plus 18% GST",
  "AI included up to fair use; top-ups at actual AI cost",
] as const;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

export const annualExGst = (rate: number, students: number) => rate * students * 12;
export const annualIncGst = (rate: number, students: number) =>
  Math.round(annualExGst(rate, students) * (1 + GST_RATE));

export const formatINR = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/* ------------------------------------------------------------------ */
/* Page copy                                                           */
/* ------------------------------------------------------------------ */

export const pricingCopy = {
  h1: "Simple pricing for the AI-powered school",
  // GST is stated in the terms under the cards (PRICING_TERMS: "All prices plus 18% GST").
  sub: "Everything your school needs, with transparent per-student pricing.",

  tutorHeading: "Parent add-ons",
  tutorIntro: "Skolar AI Tutor, paid by parents through the school fee.",

  gstLine: "All prices are exclusive of GST, currently 18%.",

  /**
   * THE TWO-KINDS-OF-AI EXPLAINER — on /pricing beneath the plans, and again
   * on /features/ai-tutor.
   *
   * It is the first question a principal asks: Smart School is already "AI
   * included", so why does the Tutor cost more? Without this the page reads as
   * charging twice for the same word.
   */
  aiExplainer: {
    heading: "Two kinds of AI — and why they’re priced separately",
    intro: "The word “AI” covers two different products here, used by two different groups of people.",
    columns: [
      {
        name: "AI in Smart School",
        price: "₹60 / student / month · included up to fair use",
        who: "Used by your teachers",
        points: [
          "AI Smart Board and the lesson content that goes on it",
          "Homework set and checked by AI, and AI exam cycles",
          "Timetables generated automatically instead of built by hand",
        ],
        line: "This is AI that reduces your staff’s workload. The school pays for it.",
      },
      {
        name: "Skolar AI Tutor",
        price: "From ₹199 / student / month",
        who: "Used by your students, at home",
        points: [
          "24/7 doubt solving for every student, at their own pace",
          "Grounded in the NCERT chapter and the teacher’s notes",
          "Voice and photo input — a student can photograph a problem",
        ],
        line:
          "This is a personal tutor for each child — closer to home tuition than to school software, which is why parents pay it as a fee component rather than the school carrying it.",
      },
    ],
  },
};
