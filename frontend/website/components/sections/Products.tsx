"use client";

import { ArrowRight, Bell, Check, Flame, Search, Send, SlidersHorizontal } from "lucide-react";
import { Container, Reveal, SectionHeading } from "@/components/ui/primitives";
import { products } from "@/lib/site";

// Accent kits per product line (literal strings so Tailwind keeps them). The
// design gives the ERP the brand blue and the AI tutor the accent orange, so
// the two cards read as siblings rather than a repeat.
const ACCENT = {
  brand: {
    disc: "bg-brand-50 text-brand-600",
    badge: "border-brand-200 text-brand-600",
    tagline: "text-brand-600",
    check: "bg-brand-600",
    btn: "bg-brand-600 hover:bg-brand-700 shadow-[0_14px_30px_-12px_rgba(0,84,248,0.65)]",
  },
  ai: {
    disc: "bg-accent-50 text-accent-500",
    badge: "border-brand-200 text-brand-600",
    tagline: "text-brand-600",
    check: "bg-brand-600",
    btn: "bg-accent-500 hover:bg-accent-600 shadow-[0_14px_30px_-12px_rgba(248,80,0,0.65)]",
  },
} as const;

const ERP_NAV = ["Dashboard", "Students", "Admissions", "Attendance", "Exams", "Finance", "HR", "Library", "Reports", "Settings"];
const ERP_STATS = [
  { label: "Students", value: "3,642", delta: "12.5%" },
  { label: "Teachers", value: "256", delta: "8.1%" },
  { label: "Attendance Rate", value: "94.6%", delta: "6.2%" },
  { label: "Fee Collection", value: "₹12.6 Cr", delta: "13.2%" },
];
const ERP_ACTIONS = ["Add Student", "Create Invoice", "Collect Fees", "Generate Report"];
// Relative heights (0-100) for the attendance sparkline, Jan through Jul.
const ERP_TREND = [38, 52, 44, 61, 55, 74, 88];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul"];

/** The School ERP dashboard preview the design sets inside product one. */
function ErpMock() {
  const pts = ERP_TREND.map((v, i) => `${(i / (ERP_TREND.length - 1)) * 100},${100 - v}`).join(" ");
  return (
    <div className="flex overflow-hidden rounded-xl border border-slate-200 bg-white text-[7px] leading-tight shadow-sm">
      {/* Sidebar */}
      <div className="hidden w-[22%] shrink-0 bg-brand-900 p-2.5 text-white sm:block">
        <p className="mb-2.5 flex items-center gap-1 text-[8px] font-bold">
          <span className="grid h-3 w-3 place-items-center rounded bg-white/15 text-[6px]">S</span>
          Skolar Bot
        </p>
        {ERP_NAV.map((n, i) => (
          <p
            key={n}
            className={`mb-[3px] truncate rounded px-1.5 py-[3px] ${i === 0 ? "bg-brand-600 font-semibold" : "text-white/55"}`}
          >
            {n}
          </p>
        ))}
      </div>

      {/* Main */}
      <div className="min-w-0 flex-1 bg-slate-50/60 p-2.5">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-[8px] font-bold text-ink-900">Welcome back, Admin 👋</p>
          <span className="flex items-center gap-1 text-slate-400">
            <Search className="h-2.5 w-2.5" />
            <Bell className="h-2.5 w-2.5" />
            <SlidersHorizontal className="h-2.5 w-2.5" />
          </span>
        </div>

        <div className="mb-2 grid grid-cols-2 gap-1.5 lg:grid-cols-4">
          {ERP_STATS.map((s) => (
            <div key={s.label} className="rounded-md border border-slate-100 bg-white p-1.5">
              <p className="truncate text-[6px] text-slate-400">{s.label}</p>
              <p className="text-[9px] font-bold text-ink-900">{s.value}</p>
              <p className="text-[5.5px] font-semibold text-emerald-500">↑ {s.delta}</p>
            </div>
          ))}
        </div>

        <div className="grid gap-1.5 sm:grid-cols-[1.55fr_1fr]">
          <div className="rounded-md border border-slate-100 bg-white p-1.5">
            <p className="mb-1 text-[6.5px] font-semibold text-ink-900">Attendance</p>
            <div className="relative h-12">
              <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full">
                <polyline points={pts} fill="none" stroke="#0054F8" strokeWidth="3" vectorEffect="non-scaling-stroke" />
              </svg>
              <span className="absolute right-0 top-0 rounded bg-ink-900 px-1 py-px text-[5.5px] font-semibold text-white">
                94.6%
              </span>
            </div>
            <div className="mt-0.5 flex justify-between text-[5px] text-slate-400">
              {MONTHS.map((m) => <span key={m}>{m}</span>)}
            </div>
          </div>

          <div className="rounded-md border border-slate-100 bg-white p-1.5">
            <p className="mb-1 text-[6.5px] font-semibold text-ink-900">Quick Actions</p>
            {ERP_ACTIONS.map((a) => (
              <p key={a} className="mb-[3px] flex items-center justify-between rounded bg-slate-50 px-1 py-[3px] text-[6px] text-slate-600">
                {a} <ArrowRight className="h-1.5 w-1.5 text-slate-400" />
              </p>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const TUTOR_SUBJECTS = [
  { name: "Maths", pct: 82 },
  { name: "Science", pct: 68 },
  { name: "English", pct: 75 },
  { name: "Social Studies", pct: 65 },
];

/** The AI-tutor chat preview the design sets inside product two. */
function TutorMock() {
  return (
    <div className="flex overflow-hidden rounded-xl border border-slate-200 bg-white text-[7px] leading-tight shadow-sm">
      {/* Subject rail */}
      <div className="hidden w-[22%] shrink-0 border-r border-slate-100 bg-slate-50/70 p-2 sm:block">
        <p className="mb-1.5 text-[7px] font-semibold text-ink-900">Class 8 ⌄</p>
        <p className="mb-2 rounded bg-brand-600 px-1.5 py-[3px] text-center text-[6px] font-semibold text-white">
          + New Chat
        </p>
        <p className="mb-1 text-[5.5px] font-semibold uppercase tracking-wide text-slate-400">Subjects</p>
        {TUTOR_SUBJECTS.map((s) => (
          <p key={s.name} className="mb-[3px] truncate rounded px-1 py-[3px] text-[6px] text-slate-500">
            {s.name}
          </p>
        ))}
        <p className="mt-2 flex items-center gap-1 text-[6px] font-semibold text-ink-900">
          7 days <Flame className="h-2 w-2 text-accent-500" />
        </p>
      </div>

      {/* Conversation */}
      <div className="min-w-0 flex-1 p-2">
        <p className="ml-auto mb-1.5 w-fit max-w-[80%] rounded-md bg-brand-600 px-1.5 py-1 text-[6px] text-white">
          Explain photosynthesis in simple terms with a diagram.
        </p>
        <div className="mb-1.5 rounded-md border border-slate-100 bg-white p-1.5">
          <p className="text-[6px] text-slate-600">
            Photosynthesis is the process by which plants make their own food using
            sunlight, water and carbon dioxide.
          </p>
          <p className="mt-1 rounded bg-slate-50 px-1 py-1 text-center text-[5.5px] font-medium text-slate-500">
            Sunlight + Water + CO₂ + Chlorophyll → Glucose + Oxygen
          </p>
          {/* The little sun → leaf → O₂ diagram the artboard draws. */}
          <p className="mt-1 flex items-center justify-center gap-1.5 text-[8px]">
            <span>☀️</span>
            <span className="text-slate-300">→</span>
            <span>🌱</span>
            <span className="text-slate-300">→</span>
            <span className="text-[5.5px] font-semibold text-emerald-600">O₂</span>
          </p>
        </div>
        <p className="flex items-center justify-between rounded-full border border-slate-200 px-2 py-1 text-[6px] text-slate-400">
          Ask anything…
          <span className="grid h-3 w-3 place-items-center rounded-full bg-brand-600 text-white">
            <Send className="h-1.5 w-1.5" />
          </span>
        </p>
      </div>

      {/* Progress rail */}
      <div className="hidden w-[26%] shrink-0 border-l border-slate-100 p-2 lg:block">
        <p className="mb-1.5 flex items-center justify-between text-[6.5px] font-semibold text-ink-900">
          Your Progress <ArrowRight className="h-1.5 w-1.5 text-slate-400" />
        </p>
        {/* 72% ring — conic gradient, no chart library. */}
        <div
          className="mx-auto mb-2 grid h-10 w-10 place-items-center rounded-full"
          style={{ background: "conic-gradient(#0054F8 0turn 0.72turn, #E6F2FE 0.72turn 1turn)" }}
        >
          <span className="grid h-7 w-7 place-items-center rounded-full bg-white text-[6px] font-bold text-ink-900">
            72%
          </span>
        </div>
        <p className="mb-1 flex items-center justify-between text-[6.5px] font-semibold text-ink-900">
          Subjects <ArrowRight className="h-1.5 w-1.5 text-slate-400" />
        </p>
        {TUTOR_SUBJECTS.map((s) => (
          <div key={s.name} className="mb-1">
            <p className="flex justify-between text-[5.5px] text-slate-500">
              <span className="truncate">{s.name}</span>
              <span>{s.pct}%</span>
            </p>
            <span className="mt-px block h-[2px] w-full rounded-full bg-slate-100">
              <span className="block h-full rounded-full bg-brand-600" style={{ width: `${s.pct}%` }} />
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

const MOCKS = [ErpMock, TutorMock];

export function Products() {
  return (
    <section id="products" className="py-24">
      <Container>
        <SectionHeading
          eyebrow="Two Products, One Platform"
          title={
            <>
              Everything a School Needs —<br />
              Plus an <span className="text-gradient">AI Tutor</span>
            </>
          }
          subtitle="Skolar Bot ships as two complementary products: run your institution on the School ERP, and put a personal AI tutor in every learner's hands."
        />

        <div className="mt-14 grid items-stretch gap-6 lg:grid-cols-2">
          {products.map((p, i) => {
            const a = ACCENT[p.accent];
            const Mock = MOCKS[i] ?? ErpMock;
            return (
              <Reveal key={p.slug} delay={i * 0.08}>
                <div className="group relative flex h-full flex-col rounded-3xl border border-slate-100 bg-white p-7 shadow-soft transition-all hover:-translate-y-1 hover:shadow-glass sm:p-8">
                  <div className="flex items-center gap-5">
                    <span className={`grid h-16 w-16 shrink-0 place-items-center rounded-full ${a.disc}`}>
                      <p.icon className="h-8 w-8" />
                    </span>
                    <div className="min-w-0">
                      <span className={`inline-flex rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] ${a.badge}`}>
                        Product {String(i + 1).padStart(2, "0")}
                      </span>
                      <h3 className="mt-1.5 text-2xl font-bold text-ink-900 2xl:text-[1.75rem]">{p.name}</h3>
                    </div>
                  </div>

                  <p className={`mt-5 text-sm font-semibold ${a.tagline}`}>{p.tagline}</p>
                  <p className="mt-2 text-[15px] leading-relaxed text-slate-600">{p.blurb}</p>

                  {/* The product preview the design sets in the middle of each card.
                      The two mocks are different shapes — the ERP dashboard runs
                      74px taller than the tutor — so left to themselves they threw
                      everything below them out of step across the pair: bullets and
                      CTA sat 73px apart. Reserving one shared band and centring each
                      mock inside it puts those rows back on the same line. */}
                  <div className="mt-6 flex min-h-[15rem] items-center [&>*]:w-full" aria-hidden>
                    <Mock />
                  </div>

                  <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                    {p.points.map((pt) => (
                      <li key={pt} className="flex items-start gap-2.5 text-sm text-slate-700">
                        <span className={`mt-0.5 grid h-4 w-4 shrink-0 place-items-center rounded-full ${a.check}`}>
                          <Check className="h-2.5 w-2.5 text-white" strokeWidth={3.5} />
                        </span>
                        {pt}
                      </li>
                    ))}
                  </ul>

                  <a
                    href={p.href}
                    className={`mt-8 inline-flex h-12 w-fit items-center gap-2 rounded-xl px-7 text-sm font-semibold text-white transition ${a.btn}`}
                  >
                    {p.cta} <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                  </a>
                </div>
              </Reveal>
            );
          })}
        </div>
      </Container>
    </section>
  );
}
