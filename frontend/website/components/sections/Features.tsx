"use client";

import { ArrowRight, Star } from "lucide-react";
import { cn } from "@skolar/ui";
import { Container, Reveal, SectionHeading } from "@/components/ui/primitives";
import { features } from "@/lib/site";
import { featureHref } from "@/lib/features";

export function Features() {
  return (
    // A faint blue wash under the band: the cards are white, so they only read
    // as cards if the ground behind them is not.
    <section
      id="features"
      className="bg-gradient-to-b from-white via-brand-50/40 to-white py-24"
    >
      <Container>
        <SectionHeading
          eyebrow="Everything You Need"
          title={
            <>
              One Platform.
              <br />
              <span className="text-gradient">Unlimited Possibilities.</span>
            </>
          }
          subtitle="Every tool a modern school needs — unified under one login, one database, one intelligent system."
        />

        <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f, i) => (
            <Reveal key={f.title} delay={i * 0.06}>
              <a
                href={featureHref(f.module)}
                className="group relative flex h-full flex-col rounded-2xl border border-ink-900/[0.07] bg-white p-7 shadow-[0_1px_2px_rgba(0,6,43,0.05)] transition-all duration-300 hover:-translate-y-1 hover:border-accent-200 hover:shadow-[0_26px_50px_-26px_rgba(0,6,43,0.3)]"
              >
                {/* The artboard flags one card with an orange star. */}
                {f.starred && (
                  <span
                    aria-hidden
                    className="absolute right-5 top-5 grid h-9 w-9 place-items-center rounded-full bg-accent-50 text-accent-500 ring-1 ring-accent-200"
                  >
                    <Star className="h-4 w-4 fill-current" />
                  </span>
                )}

                {/* Icon disc and title share a row, as the design sets them —
                    the body then runs full width beneath both. Every disc is
                    the same quiet navy-on-blue tint so the six cards read as
                    one set; the starred card wears the accent instead, and any
                    card turns accent on hover — orange stays the one colour
                    that means "act on this". */}
                <div className="flex items-center gap-4 pr-10">
                  <span
                    aria-hidden
                    className={cn(
                      "grid h-14 w-14 shrink-0 place-items-center rounded-2xl ring-1 transition-colors duration-300",
                      f.starred
                        ? "bg-accent-50 text-accent-500 ring-accent-100"
                        : "bg-brand-50 text-ink-900 ring-brand-100",
                      "group-hover:bg-accent-500 group-hover:text-white group-hover:ring-accent-500",
                    )}
                  >
                    <f.icon className="h-7 w-7" strokeWidth={1.6} />
                  </span>
                  <h3 className="text-lg font-bold leading-tight text-ink-900 2xl:text-xl">
                    {f.title}
                  </h3>
                </div>

                <p className="mt-5 text-sm leading-relaxed text-ink-700 2xl:text-[15px]">
                  {f.body}
                </p>

                <span className="mt-auto inline-flex items-center gap-1.5 pt-6 text-sm font-semibold text-accent-500 transition-colors group-hover:text-accent-600">
                  Learn More
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </span>
              </a>
            </Reveal>
          ))}
        </div>
      </Container>
    </section>
  );
}
