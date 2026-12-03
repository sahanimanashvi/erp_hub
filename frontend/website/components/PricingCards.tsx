"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, FlaskConical, Globe, Lightbulb, MonitorPlay, School, Send, Tag, Users, type LucideIcon } from "lucide-react";
import { completeCampus, essential, formatINR, PRICING_TERMS, smartSchool, type Plan } from "@/lib/pricing";
import { site } from "@/lib/site";

/**
 * The four plan cards — Essential, Smart School, Complete Campus and
 * Enterprise (quoted) — then the terms every price carries and the demo
 * button. Shared by /pricing and the homepage's Pricing section so the two can
 * never show different plans; the rates are read from lib/pricing.ts.
 *
 * A Monthly / Yearly switch above the cards picks how the plan is billed:
 * the per-student-per-month rate is the same either way (the offer, with the
 * regular price struck through); the line under it says "billed monthly" or
 * "billed annually".
 *
 * Skolar AI Tutor is NOT a card here. It is priced in class bands and paid by
 * parents, so it has its own table on /pricing — a single number beside the
 * school plans would have to be wrong for three of the four bands.
 */


export type PricingCard = {
  name: string;
  tagline: string;
  Icon: LucideIcon;
  /** The icon tile's colour. */
  colour: string;
  /** Omitted for Enterprise, which is quoted. */
  plan?: Plan;
  /** The line under the price. */
  unit?: string;
  features: string[];
  popular?: boolean;
};

export const PRICING_CARDS: PricingCard[] = [
  {
    name: essential.name,
    tagline: essential.tagline,
    Icon: School,
    colour: "#1D6FE8",
    plan: essential,
    unit: "/ student / month · billed annually",
    features: [
      "Admissions, fees, attendance, exams, timetable, transport, library, HR",
      "Principal, teacher, student and parent portals",
      "Android app for every role",
      "Lucy, the AI assistant for staff and parent questions",
      "School website builder",
    ],
  },
  {
    name: smartSchool.name,
    tagline: smartSchool.tagline,
    Icon: MonitorPlay,
    colour: "#F26522",
    plan: smartSchool,
    unit: "/ student / month · billed annually",
    popular: true,
    features: [
      "Everything in Essential",
      "AI Smart Board for interactive lessons",
      "AI lesson and content generation",
      "AI checking of assignments teachers set",
      "Automatic timetable generation",
    ],
  },
  {
    name: completeCampus.name,
    tagline: completeCampus.tagline,
    Icon: FlaskConical,
    colour: "#0891B2",
    plan: completeCampus,
    unit: "/ student / month · billed annually",
    features: [
      "Everything in Smart School",
      "226 virtual NCERT practicals, Classes 6–12",
      "Physics, Chemistry, Biology and Maths",
      "Experiments run in the browser — no apparatus",
      "Auto-marked lab reports",
    ],
  },
  {
    name: "Enterprise",
    tagline: "Groups & chains",
    Icon: Users,
    colour: "#0E7490",
    features: [
      "Everything in Complete Campus",
      "Multiple branches under one group",
      "One login that moves between branches",
      "A public website for every branch",
      "Dedicated server option",
      "Custom modules and integrations",
    ],
  },
];

const TERM_ICONS: LucideIcon[] = [Users, Globe, Tag, Lightbulb];

function Dot({ orange }: { orange?: boolean }) {
  return <span className={`mt-[0.55em] h-2 w-2 shrink-0 rounded-full ${orange ? "bg-accent-500" : "bg-brand-600"}`} />;
}

type Period = "monthly" | "yearly";

export function PricingCards({ className = "" }: { className?: string }) {
  const [period, setPeriod] = useState<Period>("monthly");
  const yearly = period === "yearly";

  return (
    <div className={className}>
      <div className="mb-8 flex justify-center">
        <div role="group" aria-label="Show prices" className="inline-flex rounded-full border border-slate-200 bg-white p-1 shadow-sm">
          {(["monthly", "yearly"] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPeriod(p)}
              aria-pressed={period === p}
              className={`rounded-full px-6 py-2 text-sm font-semibold transition-colors ${
                period === p ? "bg-ink-900 text-white" : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {p === "monthly" ? "Monthly" : "Yearly"}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-6 text-left md:grid-cols-2 xl:grid-cols-4">
        {PRICING_CARDS.map((c) => (
          <div
            key={c.name}
            className={`relative flex flex-col rounded-2xl border p-7 ${
              c.popular ? "border-ink-900 bg-ink-900 text-white" : "border-slate-200 bg-white"
            }`}
          >
            {c.popular && (
              <span className="absolute -top-3 right-7 rounded-full bg-accent-500 px-3.5 py-1 text-xs font-bold uppercase tracking-wider text-white">
                Most popular
              </span>
            )}
            <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white" style={{ background: c.colour }}>
                <c.Icon className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <h3 className={`text-xl font-bold ${c.popular ? "text-white" : "text-slate-900"}`}>{c.name}</h3>
                <p className={`text-sm ${c.popular ? "text-white/70" : "text-slate-500"}`}>{c.tagline}</p>
              </div>
            </div>

            <div className="mt-7 min-h-[6.5rem]">
              {c.plan ? (
                <>
                  <p className="flex items-baseline gap-3">
                    {c.plan.listRate && (
                      <s className={`text-lg ${c.popular ? "text-white/50" : "text-slate-400"}`}>{formatINR(c.plan.listRate)}</s>
                    )}
                    <span className={`text-5xl font-bold tracking-tight ${c.popular ? "text-white" : "text-slate-900"}`}>
                      {formatINR(c.plan.rate)}
                    </span>
                  </p>
                  <p className={`mt-2 text-sm ${c.popular ? "text-white/75" : "text-slate-500"}`}>
                    / student / month · {yearly ? "billed annually" : "billed monthly"}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-5xl font-bold leading-none tracking-tight text-slate-900">Custom</p>
                  <p className="mt-2 text-sm text-slate-500">Quote on request</p>
                </>
              )}
            </div>

            <ul className={`mt-4 flex-1 space-y-3 border-t pt-6 ${c.popular ? "border-white/15" : "border-slate-200"}`}>
              {c.features.map((f) => (
                <li key={f} className={`flex gap-3 text-[15px] ${c.popular ? "text-white/90" : "text-slate-800"}`}>
                  <span className="mt-[0.55em] h-2 w-2 shrink-0 rounded-full" style={{ background: c.popular ? "#F26522" : c.colour }} />
                  {f}
                </li>
              ))}
            </ul>

            <Link
              href="/book-demo"
              className={`mt-8 inline-flex items-center justify-center gap-2 rounded-full px-5 py-3 text-sm font-semibold ${
                c.popular
                  ? "bg-accent-500 text-white hover:bg-accent-600"
                  : "border border-slate-200 text-slate-800 hover:border-slate-300"
              }`}
            >
              {c.plan ? "Get a quote" : "Talk to us"} <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        ))}
      </div>

      {/* The terms every price above carries, then the one way to act on them. */}
      <div className="mt-8 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <ul className="grid gap-x-6 gap-y-3 rounded-2xl border border-accent-200 bg-accent-50 p-6 text-left sm:grid-cols-2">
          {PRICING_TERMS.map((t, i) => {
            const I = TERM_ICONS[i] ?? Tag;
            return (
              <li key={t} className="flex items-start gap-3 text-[15px] text-slate-800">
                <I className="mt-0.5 h-[18px] w-[18px] shrink-0 text-accent-600" />
                {t}
              </li>
            );
          })}
        </ul>
        <Link
          href="/book-demo"
          className="flex items-center gap-4 rounded-2xl bg-gradient-to-r from-accent-500 to-accent-400 p-6 text-left text-white transition-transform hover:-translate-y-0.5"
        >
          <Send className="h-7 w-7 shrink-0" />
          <span>
            <span className="block text-xl font-bold">Book a free demo</span>
            <span className="block text-sm text-white/90">{site.phone} · skolarbot.com</span>
          </span>
        </Link>
      </div>
    </div>
  );
}
