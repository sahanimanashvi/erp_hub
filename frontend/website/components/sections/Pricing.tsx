"use client";

import { Check } from "lucide-react";
import { cn } from "@skolar/ui";
import { Container, Reveal, SectionHeading } from "@/components/ui/primitives";
import { pricing } from "@/lib/site";

export function Pricing() {
  return (
    <section id="pricing" className="bg-slate-50 py-24">
      <Container>
        <SectionHeading
          eyebrow="Pricing"
          title={<>Simple pricing that scales with you</>}
          subtitle="Start free. Upgrade when you grow. Enterprise when you're ready for the world."
        />
        <div className="mt-16 grid gap-6 lg:grid-cols-3">
          {pricing.map((tier, i) => (
            <Reveal key={tier.name} delay={i * 0.08}>
              <div
                className={cn(
                  "flex h-full flex-col rounded-2xl border p-8 shadow-soft",
                  tier.highlight
                    ? "border-brand-600 bg-white ring-2 ring-brand-600"
                    : "border-slate-100 bg-white",
                )}
              >
                {tier.highlight && (
                  <span className="mb-4 inline-flex w-fit rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold text-white">
                    Most Popular
                  </span>
                )}
                <h3 className="text-lg font-bold text-slate-900">{tier.name}</h3>
                <div className="mt-4 flex items-baseline gap-1">
                  <span className="text-4xl font-bold text-slate-900">{tier.price}</span>
                  <span className="text-sm text-slate-500">{tier.cadence}</span>
                </div>
                <ul className="mt-6 flex-1 space-y-3">
                  {tier.features.map((f) => (
                    <li key={f} className="flex items-start gap-2.5 text-sm text-slate-700">
                      <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" />
                      {f}
                    </li>
                  ))}
                </ul>
                <a
                  href="#contact"
                  className={cn(
                    "mt-8 inline-flex h-12 items-center justify-center rounded-xl px-5 text-sm font-semibold transition-all",
                    tier.highlight
                      ? "bg-brand-600 text-white hover:bg-brand-700"
                      : "border border-brand-200 text-brand-700 hover:bg-brand-50",
                  )}
                >
                  {tier.price === "Custom" ? "Talk to Sales" : "Get Started"}
                </a>
              </div>
            </Reveal>
          ))}
        </div>
      </Container>
    </section>
  );
}
