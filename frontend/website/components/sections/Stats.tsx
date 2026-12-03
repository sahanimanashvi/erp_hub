"use client";

import { Container } from "@/components/ui/primitives";
import { stats } from "@/lib/site";

/**
 * The proof bar the design floats between the feature grid and the modules —
 * one navy card inset in the page, not a full-bleed band, with each figure
 * under an outlined icon disc and hairlines between the cells.
 */
export function Stats() {
  return (
    <section className="pb-6">
      <Container>
        <div className="rounded-3xl bg-brand-900 px-6 py-10 shadow-[0_30px_70px_-40px_rgba(0,6,43,0.8)] sm:px-10">
          <div className="grid grid-cols-2 gap-y-10 sm:grid-cols-3 lg:grid-cols-6 lg:gap-y-0 lg:divide-x lg:divide-white/10">
            {stats.map((s, i) => (
              <div
                key={s.label}
                data-reveal
                data-reveal-index={i}
                className="flex flex-col items-center text-center lg:px-4"
              >
                <span className="grid h-14 w-14 place-items-center rounded-full bg-white/10 text-white ring-1 ring-white/15">
                  <s.icon className="h-7 w-7" strokeWidth={1.6} />
                </span>
                <p className="mt-4 text-3xl font-bold text-white lg:text-[2rem] xl:text-4xl">
                  {s.value}
                </p>
                <p className="mt-1 text-sm text-brand-100/80">{s.label}</p>
              </div>
            ))}
          </div>
        </div>
      </Container>
    </section>
  );
}
