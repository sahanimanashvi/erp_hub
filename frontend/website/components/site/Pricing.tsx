"use client";

/**
 * Three cards, on dark: the three priced plans. Rates are read from
 * lib/pricing.ts so this section can never disagree with /pricing; each shows
 * its list rate struck through beside the offer rate, and every price carries
 * "plus 18% GST".
 *
 * Kids Learning and AI Lab (SOON) are hidden for now: flip SHOW_COMING_SOON to
 * put them back as a second row under the three.
 */
import type { ReactNode } from "react";
import { formatINR, plans, pricingCopy } from "@/lib/pricing";

const SHOW_COMING_SOON = false;

const plan = (id: string) => plans.find((p) => p.id === id)!;

type Priced = {
  n: number;
  name: string;
  for: string;
  id: string;
  size: string;
  colour: string;
  features: string[];
  cta: string;
  popular?: boolean;
};

const PRICED: Priced[] = [
  {
    n: 1, name: "AI + School ERP", for: "Complete school management", id: "erp",
    size: "billed annually · plus 18% GST",
    colour: "#7FB4FF", cta: "Get a quote",
    features: [
      "Complete school management",
      "Admissions, fees, attendance & exams",
      "Principal, Teacher, Student & Parent portals",
      "Lucy, the built-in AI chatbot for parent & staff queries",
      "AI website builder",
      "Mobile apps for parents & teachers",
      "Onboarding, training & support included",
    ],
  },
  {
    n: 2, name: "AI Smart Board + Teacher Automation", for: "AI for your teachers", id: "erp-ai",
    size: "billed annually · plus 18% GST",
    colour: "#C4B5FD", cta: "Get a quote", popular: true,
    features: [
      "AI-enabled Smart Board application",
      "AI lesson & content generation",
      "Automated assignments & evaluation",
      "Timetables & teacher workflow automation",
      "Interactive classroom tools",
    ],
  },
  {
    n: 3, name: "AI Tutor for Students", for: "24/7 doubt solving for every student", id: "ai-tutor",
    size: "recovered from parents as a fee component · plus 18% GST",
    colour: "#86EFAC", cta: "Talk to us",
    features: [
      "24/7 doubt solving for every student",
      "Personal AI tutor for every student",
      "Doubt solving via text & voice",
      "Answers based on your school’s syllabus",
      "Step-by-step explanations & learning support",
      "Smart Board integration for classroom learning",
    ],
  },
];

const SOON: { n: number; name: string; blurb: string; colour: string; features: string[] }[] = [
  {
    n: 4, name: "Kids Learning", colour: "#FF7300",
    blurb: "A Playful Digital Learning App Designed For Kids’ Early Learning And Development.",
    features: [
      "Interactive & engaging learning modules",
      "Age-appropriate content",
      "Games, activities & assessments",
      "Fun and safe learning environment",
      "Supports early childhood development",
      "Integrates with school ecosystem",
    ],
  },
  {
    n: 5, name: "AI Lab", colour: "#00B8D4",
    blurb: "Engaging, Interactive And Personalized Learning For Every Child - Powered By AI.",
    features: [
      "AI-powered learning experiences",
      "Interactive practice & experiments",
      "Personalized learning paths",
      "Supports multiple subjects",
      "Safe and age-appropriate AI tools",
      "Integrates with school ecosystem",
    ],
  },
];

/* The trust strip's icons: small filled SVGs, drawn here rather than taken from
   lucide, whose icons are outline-only. */
const icon = "h-7 w-7 shrink-0";

function UsersIcon() {
  return (
    <svg viewBox="0 0 28 28" className={icon} aria-hidden>
      <circle cx="7" cy="9.5" r="3" fill="#5B9BFF" />
      <circle cx="21" cy="9.5" r="3" fill="#5B9BFF" />
      <path d="M1.5 21a5.5 5.5 0 0 1 9.6-3.7A7.4 7.4 0 0 0 9 21.5v.5H2.5a1 1 0 0 1-1-1ZM26.5 21a5.5 5.5 0 0 0-9.6-3.7 7.4 7.4 0 0 1 2.1 4.2v.5h6.5a1 1 0 0 0 1-1Z" fill="#5B9BFF" />
      <circle cx="14" cy="8.5" r="4" fill="#1D6FE8" />
      <path d="M6.5 22.5a7.5 7.5 0 0 1 15 0 1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1Z" fill="#1D6FE8" />
    </svg>
  );
}

function IndiaFlag() {
  return (
    <svg viewBox="0 0 28 28" className={icon} aria-hidden>
      <defs>
        <clipPath id="pricing-flag">
          <circle cx="14" cy="14" r="12" />
        </clipPath>
      </defs>
      <g clipPath="url(#pricing-flag)">
        <rect width="28" height="28" fill="#fff" />
        <rect width="28" height="10" fill="#FF9933" />
        <rect y="18" width="28" height="10" fill="#138808" />
      </g>
      <circle cx="14" cy="14" r="2.6" fill="none" stroke="#000080" strokeWidth="1" />
      <circle cx="14" cy="14" r=".8" fill="#000080" />
      <circle cx="14" cy="14" r="12" fill="none" stroke="#E2E8F0" strokeWidth=".8" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 28 28" className={icon} aria-hidden>
      <path d="M8.5 12V9a5.5 5.5 0 0 1 11 0v3" fill="none" stroke="#B45309" strokeWidth="2.6" strokeLinecap="round" />
      <rect x="4.5" y="11.5" width="19" height="14" rx="3.5" fill="#F5B82E" />
      <circle cx="14" cy="17.3" r="2" fill="#7C2D12" />
      <path d="M14 18.5v3" stroke="#7C2D12" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

function ShieldIcon() {
  return (
    <svg viewBox="0 0 28 28" className={icon} aria-hidden>
      <path d="M14 2 4 5.8v7.4c0 6.2 4.2 11 10 12.8 5.8-1.8 10-6.6 10-12.8V5.8Z" fill="#1D6FE8" />
      <path d="m14 8.2 1.7 3.5 3.8.5-2.8 2.6.7 3.8-3.4-1.8-3.4 1.8.7-3.8-2.8-2.6 3.8-.5Z" fill="#FACC15" />
    </svg>
  );
}

function HeadsetIcon() {
  return (
    <svg viewBox="0 0 28 28" className={icon} aria-hidden>
      <path d="M4.5 16v-2a9.5 9.5 0 0 1 19 0v2" fill="none" stroke="#1D6FE8" strokeWidth="2.4" />
      <rect x="2.5" y="14.5" width="6" height="8.5" rx="2.5" fill="#1D6FE8" />
      <rect x="19.5" y="14.5" width="6" height="8.5" rx="2.5" fill="#1D6FE8" />
      <path d="M22.5 23c0 2-2 3-5 3h-2" fill="none" stroke="#1D6FE8" strokeWidth="1.8" strokeLinecap="round" />
      <rect x="12" y="24.6" width="4.5" height="2.8" rx="1.4" fill="#F26A21" />
    </svg>
  );
}

function ServerIcon() {
  return (
    <svg viewBox="0 0 28 28" className={icon} aria-hidden>
      {[3, 11, 19].map((y) => (
        <g key={y}>
          <rect x="3" y={y} width="22" height="6.5" rx="2" fill="#1D6FE8" />
          <circle cx="7" cy={y + 3.25} r="1.1" fill="#fff" />
          <rect x="11" y={y + 2.5} width="10" height="1.5" rx=".75" fill="#fff" opacity=".7" />
        </g>
      ))}
    </svg>
  );
}

/** The blue "AI" microchip beside each card's AI-usage note. */
function AiChip() {
  const pins = [9, 14, 19];
  return (
    <svg viewBox="0 0 40 40" className="h-10 w-10 shrink-0" aria-hidden>
      <defs>
        <linearGradient id="pricing-chip" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#3B8BFF" />
          <stop offset="1" stopColor="#1D4FD8" />
        </linearGradient>
      </defs>
      {pins.map((v) => (
        <g key={v} stroke="#5B9BFF" strokeWidth="2" strokeLinecap="round">
          <path d={`M${v + 1} 2v4M${v + 1} 34v4M2 ${v + 1}h4M34 ${v + 1}h4`} />
        </g>
      ))}
      <rect x="6" y="6" width="28" height="28" rx="6" fill="url(#pricing-chip)" />
      <rect x="6.75" y="6.75" width="26.5" height="26.5" rx="5.5" fill="none" stroke="#fff" strokeOpacity=".25" strokeWidth="1.5" />
      <text x="20" y="25" textAnchor="middle" fontSize="13" fontWeight="800" fill="#fff" fontFamily="inherit">
        AI
      </text>
    </svg>
  );
}

const TRUST: { Icon: () => ReactNode; text: ReactNode }[] = [
  { Icon: UsersIcon, text: <>Pricing is subject to minimum<br className="hidden 2xl:inline" /> commitment of <b>500 students.</b></> },
  { Icon: IndiaFlag, text: <>This pricing is valid<br className="hidden 2xl:inline" /> for <b>India only.</b></> },
  { Icon: LockIcon, text: <>Student data<br className="hidden 2xl:inline" /> hosted in India</> },
  { Icon: ShieldIcon, text: <b>99.9% uptime SLA</b> },
  { Icon: HeadsetIcon, text: <>WhatsApp &amp; phone support,<br className="hidden 2xl:inline" /> 9am – 8pm</> },
  { Icon: ServerIcon, text: <b>Powered by<br className="hidden 2xl:inline" /> Xenocipher Pvt. Ltd.</b> },
];

export function Pricing() {
  return (
    <section id="pricing" className="relative overflow-hidden bg-site-dark px-6 py-[100px] text-white lg:px-10 xl:px-14">
      <span
        aria-hidden
        className="pointer-events-none absolute left-1/2 -top-[200px] h-[900px] w-[900px] -translate-x-1/2 rounded-full blur-[40px]"
        style={{ background: "radial-gradient(circle,rgba(29,111,232,.3),transparent 60%)" }}
      />

      <div className="relative mx-auto max-w-site">
        <div data-reveal className="mx-auto max-w-[1000px] text-center">
          <span className="text-[14px] font-extrabold uppercase tracking-[.18em] text-site-orange-light">
            Pricing
          </span>
          <h2 className="mt-5 text-[clamp(32px,3.6vw,54px)] font-extrabold leading-[1.02] tracking-[-.04em]">
            Simple per-student pricing.
            <br />
            Everything your school needs.
          </h2>
          <p className="mx-auto mt-4 max-w-[600px] text-[18px] leading-[1.6] text-white/85 xl:text-[20px]">
            Billed annually, per student per month.
            <br className="hidden sm:block" /> Monthly billing also available.
          </p>
          <p className="mt-4 inline-block rounded-full border border-white/15 bg-white/[.06] px-4 py-2 text-[14.5px] font-semibold text-white/85">
            {pricingCopy.gstLine}
          </p>
        </div>

        <div className="mt-12 flex flex-wrap items-stretch justify-center gap-[18px] pt-[10px]">
          {PRICED.map((t, i) => {
            const p = plan(t.id);
            const inner = (
              <div
                className={`flex h-full flex-col rounded-[26px] p-8 ${
                  t.popular ? "bg-site-navy" : "border border-white/[.12] bg-white/[.05] backdrop-blur-[10px]"
                }`}
              >
                <p className="mb-[10px] text-[13.5px] font-bold uppercase tracking-[.12em]" style={{ color: t.colour }}>
                  Plan {t.n}
                </p>
                <p className="text-[22px] font-extrabold leading-[1.25]">{t.name}</p>
                <p className="mt-1 text-[15px] font-medium text-white/75">{t.for}</p>

                <p className="mb-1 mt-[14px] flex flex-wrap items-baseline gap-x-[10px] gap-y-2">
                  {p.listRate && (
                    <s className="text-[26px] font-bold leading-none text-white/50 decoration-2">
                      <span className="sr-only">was </span>
                      {formatINR(p.listRate)}
                    </s>
                  )}
                  <span className="text-[44px] font-extrabold leading-none tracking-[-.04em]">
                    <span className="sr-only">now </span>
                    {formatINR(p.rate)}
                  </span>
                  <span className="text-[15px] font-medium text-white/85">/ student / month</span>
                </p>
                {p.listRate && (
                  <p className="mt-2">
                    <span className="inline-block rounded-full bg-[#F43F5E]/15 px-3 py-1 text-[12.5px] font-semibold text-[#FDA4AF]">
                      Limited Period Offer
                    </span>
                  </p>
                )}
                <p className="mb-[22px] mt-2 text-[15px] font-medium text-white/75">{t.size}</p>

                <ul className="flex flex-1 flex-col gap-[10px] text-[16px] font-medium text-white/85">
                  {t.features.map((f) => (
                    <li key={f} className="flex gap-2">
                      <span className="font-extrabold text-site-green-light">✓</span>
                      {f}
                    </li>
                  ))}
                </ul>

                <div className="mt-[22px] flex items-center gap-2.5 rounded-[14px] border border-white/[.1] bg-white/[.05] px-3 py-3">
                  <AiChip />
                  <p className="text-[13px] leading-[1.4] text-white/85">
                    <b className="font-bold text-site-blue-light">AI usage cost:</b> Charged on actual basis
                    <span className="block text-[12px] text-white/60">Pay only for what you use (no fixed AI cost)</span>
                  </p>
                </div>

                <a
                  href="#demo"
                  className={`relative mt-[22px] overflow-hidden rounded-full px-6 py-[13px] text-center text-[16px] font-bold transition-transform hover:-translate-y-[2px] ${
                    t.popular
                      ? "bg-site-cta text-white shadow-[0_10px_24px_rgba(242,106,33,.4)]"
                      : "border border-white/30 text-white hover:bg-white/10"
                  }`}
                >
                  {t.cta}
                  {t.popular && (
                    <span
                      aria-hidden
                      className="absolute left-0 top-0 h-full w-[40%] [animation:sbShine_3.2s_ease-in-out_infinite]"
                      style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,.45),transparent)" }}
                    />
                  )}
                </a>
              </div>
            );

            return t.popular ? (
              // The gradient border: a 3px gradient block with the navy card
              // inset, so the border can be three colours rather than one.
              <div
                key={t.id}
                data-reveal
                data-reveal-index={i}
                className="relative w-full max-w-[440px] flex-[1_1_280px] rounded-[28px] p-[3px] shadow-[0_30px_70px_rgba(124,58,237,.35)]"
                style={{ background: "linear-gradient(135deg,#1D6FE8,#7C3AED,#F26A21)" }}
              >
                <span className="absolute -top-[14px] left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-site-cta px-[14px] py-[6px] text-[13px] font-bold uppercase tracking-[.1em] text-white">
                  Most popular
                </span>
                {inner}
              </div>
            ) : (
              <div
                key={t.id}
                data-reveal
                data-reveal-index={i}
                className="w-full max-w-[440px] flex-[1_1_280px] rounded-[28px]"
              >
                {inner}
              </div>
            );
          })}
        </div>

        {SHOW_COMING_SOON && (
          <div className="mt-10 flex flex-wrap items-stretch justify-center gap-[18px] pt-[10px]">
            {SOON.map((t, i) => (
              <div
                key={t.name}
                data-reveal
                data-reveal-index={i}
                className="relative w-full max-w-[440px] flex-[1_1_280px] rounded-[28px]"
              >
                <span
                  className="absolute -top-[14px] left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full px-[14px] py-[6px] text-[13px] font-bold uppercase tracking-[.1em] text-site-dark"
                  style={{ background: t.colour }}
                >
                  Coming soon
                </span>
                <div className="flex h-full flex-col rounded-[26px] border border-white/[.12] bg-white/[.05] p-8 backdrop-blur-[10px]">
                  <p className="mb-[10px] text-[13.5px] font-bold uppercase tracking-[.12em]" style={{ color: t.colour }}>
                    Plan {t.n}
                  </p>
                  <p className="text-[22px] font-extrabold">Skolar Bot {t.name}</p>
                  <p className="mb-[22px] mt-2 text-[15px] font-medium text-white/75">{t.blurb}</p>
                  <ul className="flex flex-1 flex-col gap-[10px] text-[16px] font-medium text-white/85">
                    {t.features.map((f) => (
                      <li key={f} className="flex gap-2">
                        <span className="font-extrabold text-site-green-light">✓</span>
                        {f}
                      </li>
                    ))}
                  </ul>
                  <a
                    href="#demo"
                    className="mt-[26px] rounded-full border border-white/30 px-6 py-[13px] text-center text-[16px] font-bold text-white transition-transform hover:-translate-y-[2px] hover:bg-white/10"
                  >
                    Learn more
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}

        <div
          data-reveal
          className="mt-10 grid gap-x-6 gap-y-4 rounded-[18px] border border-[#F5E6B8] bg-[#FFFBEA] px-6 py-5 text-[13.5px] font-medium leading-[1.35] text-slate-700 sm:grid-cols-2 lg:grid-cols-3 2xl:flex 2xl:items-center 2xl:justify-between 2xl:gap-0 2xl:px-4"
        >
          {TRUST.map(({ Icon, text }, i) => (
            <div key={i} className="flex items-center gap-2.5 2xl:flex-auto 2xl:justify-center 2xl:px-3 2xl:[&:not(:first-child)]:border-l 2xl:[&:not(:first-child)]:border-slate-300/70">
              <Icon />
              <span className="[&_b]:font-semibold [&_b]:text-[#0B1B3A] 2xl:whitespace-nowrap">{text}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
