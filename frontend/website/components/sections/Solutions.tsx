"use client";

import { CircleCheck } from "lucide-react";
import { Container, Reveal, SectionHeading } from "@/components/ui/primitives";
import { solutions } from "@/lib/site";

// One tone per audience — full literal class strings so Tailwind keeps them.
const TONES = {
  brand: { disc: "bg-brand-50 text-brand-600", rule: "bg-brand-600", check: "text-brand-600" },
  feature: { disc: "bg-purple-50 text-feature", rule: "bg-feature", check: "text-feature" },
  accent: { disc: "bg-accent-50 text-accent-500", rule: "bg-accent-500", check: "text-accent-500" },
  success: { disc: "bg-emerald-50 text-emerald-600", rule: "bg-emerald-500", check: "text-emerald-600" },
} as const;

export function Solutions() {
  return (
    <section id="solutions" className="py-24">
      <Container>
        <SectionHeading
          eyebrow={`${solutions.length} Solutions`}
          title={
            <>
              One platform,
              <br />
              <span className="text-gradient">four kinds of happy</span>
            </>
          }
          subtitle="Skolar Bot is designed around the people who use it every day."
        />

        <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {solutions.map((s, i) => {
            const t = TONES[s.tone];
            return (
              <Reveal key={s.audience} delay={i * 0.06}>
                <div className="relative h-full overflow-hidden rounded-2xl border border-slate-100 bg-white p-7 shadow-soft transition-all hover:-translate-y-1 hover:shadow-glass">
                  <div className="flex items-center gap-4">
                    <span className={`grid h-14 w-14 shrink-0 place-items-center rounded-full ${t.disc}`}>
                      <s.icon className="h-7 w-7" />
                    </span>
                    <div>
                      <h3 className="text-lg font-bold text-ink-900">{s.audience}</h3>
                      {/* The short coloured rule the design tucks under each title. */}
                      <span aria-hidden className={`mt-1.5 block h-[3px] w-9 rounded-full ${t.rule}`} />
                    </div>
                  </div>

                  <ul className="relative mt-6 space-y-3.5">
                    {s.points.map((p) => (
                      <li key={p} className="flex items-start gap-2.5 text-sm text-slate-700">
                        <CircleCheck className={`mt-0.5 h-4 w-4 shrink-0 ${t.check}`} />
                        {p}
                      </li>
                    ))}
                  </ul>

                  {/* The faint watermark the artboard tucks into the corner. */}
                  <span
                    aria-hidden
                    className="pointer-events-none absolute -bottom-3 right-2 text-6xl opacity-[0.12]"
                  >
                    {s.emoji}
                  </span>
                </div>
              </Reveal>
            );
          })}
        </div>
      </Container>
    </section>
  );
}
