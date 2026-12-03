"use client";

import type { LucideIcon } from "lucide-react";
import { ArrowRight, School, Star } from "lucide-react";
import { Container, Reveal, SectionHeading } from "@/components/ui/primitives";
import {
  moduleCategories,
  moduleCategoryMeta,
  moduleCompanions,
  moduleEmoji,
  moduleHighlights,
  modules,
  type ModuleTone,
} from "@/lib/site";
import { featureHref } from "@/lib/features";

/**
 * Per-card hue. The artboard colours each flagship module — violet ERP, blue
 * LMS, violet AI Tutor, orange Home Tutor, rose Smart Board — and runs that hue
 * through the icon disc, the illustration panel, the dashed connectors, and the
 * tag pills. Everything outside the flagship row stays on the house blue.
 *
 * Tailwind's JIT only emits classes it can see as literal strings, so each field
 * is spelled out in full rather than interpolated.
 */
const TONES: Record<ModuleTone, { disc: string; panel: string; chip: string; tag: string; dash: string }> = {
  violet: {
    disc: "bg-gradient-to-br from-violet-500 to-indigo-600 text-white ring-1 ring-violet-200/60",
    panel: "from-violet-50 via-indigo-50/70 to-brand-50",
    chip: "text-violet-600 ring-violet-100",
    tag: "bg-violet-50 text-violet-700 ring-violet-100",
    dash: "#0054F8",
  },
  blue: {
    disc: "bg-gradient-to-br from-brand-500 to-brand-700 text-white ring-1 ring-brand-200/60",
    panel: "from-brand-50 via-brand-50 to-brand-100/70",
    chip: "text-brand-600 ring-brand-100",
    tag: "bg-brand-50 text-brand-700 ring-brand-100",
    dash: "#0054F8",
  },
  orange: {
    disc: "bg-gradient-to-br from-accent-400 to-accent-500 text-white ring-1 ring-accent-200/60",
    panel: "from-accent-50 via-accent-50 to-accent-100/60",
    chip: "text-accent-500 ring-accent-100",
    tag: "bg-accent-50 text-accent-600 ring-accent-100",
    dash: "#F85000",
  },
  rose: {
    disc: "bg-gradient-to-br from-rose-500 to-pink-600 text-white ring-1 ring-rose-200/60",
    panel: "from-rose-50 via-rose-50 to-pink-100/60",
    chip: "text-rose-500 ring-rose-100",
    tag: "bg-rose-50 text-rose-600 ring-rose-100",
    dash: "#F43F5E",
  },
};

// The same card surface the Features band uses, so the two grids sit on one
// system: a hairline navy border and a 1px shadow at rest, lifting into a
// navy-tinted drop on hover.
const CARD =
  "border border-ink-900/[0.07] bg-white p-6 shadow-[0_1px_2px_rgba(0,6,43,0.05)] " +
  "transition-all duration-300 hover:-translate-y-1 hover:border-brand-200 " +
  "hover:shadow-[0_26px_50px_-26px_rgba(0,6,43,0.3)]";

/** The hand-drawn dashes the artboard runs between each chip and the artwork. */
function Dashes({ color, flip = false }: { color: string; flip?: boolean }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 40 20"
      preserveAspectRatio="none"
      className={`h-5 min-w-0 flex-1 ${flip ? "-scale-x-100" : ""}`}
    >
      <path
        d="M1 15 C 11 3, 25 21, 39 7"
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeDasharray="2 5"
        strokeLinecap="round"
        // Keeps the stroke and dash gauge even while the box stretches to the
        // card's width — without it, `preserveAspectRatio="none"` fattens the
        // steep parts of the curve.
        vectorEffect="non-scaling-stroke"
        opacity="0.55"
      />
    </svg>
  );
}

/**
 * The illustration block the design puts inside each module card: a soft tinted
 * panel carrying the module's colour illustration, flanked by two white chips
 * that are joined to it with dashed connectors.
 */
function Scene({
  title,
  hero: Hero,
  extras,
  tone,
  big = false,
}: {
  title: string;
  hero: LucideIcon;
  extras: LucideIcon[];
  tone: ModuleTone;
  big?: boolean;
}) {
  const t = TONES[tone];
  const [S1, S2] = extras;
  const emoji = moduleEmoji[title];
  const chip = `grid shrink-0 place-items-center rounded-xl bg-white ring-1 shadow-[0_10px_24px_-12px_rgba(0,6,43,0.5)] ${t.chip} ${big ? "h-10 w-10" : "h-9 w-9"}`;

  // The artwork itself: the colour glyph the artboard draws, with the line icon
  // on a tinted badge as the fallback for any module without one.
  const art = emoji ? (
    <span
      aria-hidden
      className={`select-none leading-none ${big ? "text-[2.75rem]" : "text-4xl"}`}
      style={{ filter: "drop-shadow(0 12px 16px rgba(0,6,43,0.22))" }}
    >
      {emoji}
    </span>
  ) : (
    <span className={`grid place-items-center rounded-2xl bg-ink-900 text-white shadow-[0_14px_30px_-12px_rgba(0,6,43,0.7)] ${big ? "h-14 w-14" : "h-12 w-12"}`}>
      <Hero className={big ? "h-7 w-7" : "h-6 w-6"} strokeWidth={1.6} />
    </span>
  );

  // Wide flagship card: chip — dashes — artwork — dashes — chip, on one row.
  if (big) {
    return (
      <div className={`flex h-28 w-full items-center gap-1 rounded-2xl bg-gradient-to-br px-3 ${t.panel}`}>
        {S1 && (
          <span className={chip}>
            <S1 className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </span>
        )}
        <Dashes color={t.dash} />
        {art}
        <Dashes color={t.dash} flip />
        {S2 && (
          <span className={chip}>
            <S2 className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </span>
        )}
      </div>
    );
  }

  // Compact card: the panel is too narrow for a row, so the chips hang off
  // opposite corners instead.
  return (
    <div className="relative h-32 w-36 shrink-0 sm:h-36 sm:w-40">
      <div className={`absolute inset-x-5 inset-y-1 rounded-2xl bg-gradient-to-br ${t.panel}`}>
        <span className="absolute bottom-2 right-2 h-1.5 w-1.5 rounded-full bg-accent-400" />
      </div>
      <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">{art}</span>
      {S1 && (
        <span className={`absolute right-0 top-0 ${chip}`}>
          <S1 className="h-[18px] w-[18px]" strokeWidth={1.8} />
        </span>
      )}
      {S2 && (
        <span className={`absolute bottom-0 left-0 ${chip}`}>
          <S2 className="h-[18px] w-[18px]" strokeWidth={1.8} />
        </span>
      )}
    </div>
  );
}

/** A cluster of the pale dots the artboard scatters down both margins. */
function Dots({ className }: { className: string }) {
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute ${className}`}
      style={{
        backgroundImage: "radial-gradient(circle, #99C4FB 1.7px, transparent 1.7px)",
        backgroundSize: "15px 15px",
      }}
    />
  );
}

export function Modules() {
  return (
    <section id="modules" className="relative overflow-hidden bg-gradient-to-b from-brand-50/40 via-white to-brand-50/30 py-24">
      {/* The soft blue shapes, dot columns, and stray stars the artboard sets
          behind the grid. */}
      <div className="pointer-events-none absolute -left-52 top-8 h-[36rem] w-[36rem] rounded-full bg-brand-200/25 blur-3xl" />
      <div className="pointer-events-none absolute -right-52 top-40 h-[34rem] w-[34rem] rounded-full bg-brand-300/20 blur-3xl" />
      <div className="pointer-events-none absolute -left-40 bottom-0 h-[30rem] w-[30rem] rounded-full bg-brand-100/40 blur-3xl" />
      <Dots className="left-5 top-10 h-24 w-9 opacity-70" />
      <Dots className="right-6 top-48 h-28 w-9 opacity-60" />
      <Dots className="bottom-24 left-6 h-24 w-9 opacity-50" />
      {/* Clear of the fixed header, which covers the top of the section when
          the page is jumped to #modules. */}
      <Star aria-hidden className="pointer-events-none absolute right-16 top-28 h-7 w-7 rotate-6 fill-brand-500 text-brand-500 opacity-80" />
      <Star aria-hidden className="pointer-events-none absolute bottom-28 left-16 h-8 w-8 -rotate-6 fill-brand-500 text-brand-500 opacity-70" />

      <Container className="relative">
        <SectionHeading
          eyebrow={`${modules.length}+ Modules`}
          title={
            <>
              Everything we provide,
              <br />
              <span className="text-gradient">in one platform</span>
            </>
          }
          subtitle="From admissions to AI reports — every module your school needs, modular, connected, and ready to switch on."
        />

        <div className="mt-16 space-y-14">
          {moduleCategories.map((category) => {
            const items = modules.filter((m) => m.category === category);
            if (items.length === 0) return null;
            const meta = moduleCategoryMeta[category];
            const flagship = category === "Flagship & AI";
            const Icon = meta?.icon;
            return (
              <div key={category}>
                {/* Category header */}
                <div className="mb-7 flex items-center gap-4 border-b border-ink-900/10 pb-5">
                  {Icon && (
                    <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white text-brand-600 ring-1 ring-brand-100 shadow-[0_10px_24px_-16px_rgba(0,6,43,0.6)]">
                      <Icon className="h-6 w-6" strokeWidth={1.7} />
                    </span>
                  )}
                  <div className="min-w-0">
                    <h3 className="text-lg font-extrabold uppercase tracking-[0.12em] text-ink-900">{category}</h3>
                    {meta && <p className="text-sm text-ink-700">{meta.subtitle}</p>}
                  </div>
                  {/* The design sets this count as an orange outline pill. */}
                  <span className="ml-auto shrink-0 rounded-full border border-accent-200 bg-accent-50/60 px-4 py-1.5 text-sm font-bold text-accent-500">
                    {items.length} {items.length === 1 ? "Module" : "Modules"}
                  </span>
                </div>

                {/* Cards. The flagship row is laid out on six columns so its five
                    cards break 3-up, then 2 centred underneath, the way the
                    artboard sets them — a flat five-across would squeeze each
                    card past the point where the illustration reads. */}
                <div className={`grid gap-5 sm:grid-cols-2 ${flagship ? "lg:grid-cols-6" : "lg:grid-cols-3"}`}>
                  {items.map((m, i) => {
                    const extras = m.art ?? moduleCompanions[m.category] ?? [];
                    const tone = m.tone ?? "blue";
                    const t = TONES[tone];
                    const span = flagship ? `lg:col-span-2 ${i === 3 ? "lg:col-start-2" : ""}` : "";
                    return (
                      <Reveal key={m.title} delay={Math.min(i, 5) * 0.05} className={`h-full ${span}`}>
                        {flagship ? (
                          <a href={featureHref(m.title)} className={`group flex h-full flex-col gap-4 rounded-2xl ${CARD}`}>
                            <div className="flex items-start gap-3">
                              <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl ${t.disc}`}>
                                <m.icon className="h-6 w-6" strokeWidth={1.7} />
                              </span>
                              <div>
                                <h4 className="text-lg font-bold text-ink-900">{m.title}</h4>
                                <p className="mt-1 text-sm leading-relaxed text-ink-700">{m.body}</p>
                              </div>
                            </div>
                            <Scene title={m.title} hero={m.icon} extras={extras} tone={tone} big />
                            {m.tags && (
                              <div className="flex flex-wrap gap-2">
                                {m.tags.map((tag) => (
                                  <span key={tag} className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ${t.tag}`}>
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            )}
                            {/* The design closes each flagship card with a full
                                width action bar rather than a link that only
                                appears on hover — on touch there is no hover. */}
                            <span className="mt-auto inline-flex items-center justify-center gap-1.5 rounded-xl border border-ink-900/10 bg-white py-2.5 text-sm font-bold text-brand-600 transition-colors group-hover:border-brand-600 group-hover:bg-brand-600 group-hover:text-white">
                              Learn More <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                            </span>
                          </a>
                        ) : (
                          <a href={featureHref(m.title)} className={`group flex h-full items-center gap-3 rounded-2xl ${CARD}`}>
                            <div className="min-w-0 flex-1">
                              {/* The design sets the icon as a disc with the
                                  title beside it, and drops the body copy onto
                                  its own lines underneath. */}
                              <div className="flex items-start gap-3">
                                <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-full ${t.disc}`}>
                                  <m.icon className="h-6 w-6" strokeWidth={1.7} />
                                </span>
                                <h4 className="pt-1 text-[15px] font-bold leading-snug text-ink-900">{m.title}</h4>
                              </div>
                              <p className="mt-4 text-sm leading-relaxed text-ink-700">{m.body}</p>
                            </div>
                            <Scene title={m.title} hero={m.icon} extras={extras} tone={tone} />
                          </a>
                        )}
                      </Reveal>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>

        {/* Trust strip */}
        <Reveal>
          <div className="relative mt-16 overflow-hidden rounded-3xl border border-ink-900/[0.07] bg-white p-8 shadow-[0_1px_2px_rgba(0,6,43,0.05)]">
            <School className="pointer-events-none absolute -bottom-8 -right-6 h-44 w-44 text-brand-100" strokeWidth={1.25} />
            <div className="relative grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {moduleHighlights.map((h) => (
                <div key={h.title} className="flex items-start gap-4">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-accent-50 text-accent-500 ring-1 ring-accent-100">
                    <h.icon className="h-6 w-6" strokeWidth={1.7} />
                  </span>
                  <div>
                    <p className="font-bold text-ink-900">{h.title}</p>
                    <p className="mt-0.5 text-sm text-ink-700">{h.body}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Reveal>
      </Container>
    </section>
  );
}
