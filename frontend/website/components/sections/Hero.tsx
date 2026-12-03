"use client";

import { motion, useReducedMotion } from "framer-motion";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRight, BadgeCheck, ShieldCheck, UserRound,
  Video, Bot, BookOpen, BarChart3, GraduationCap, Smartphone } from "lucide-react";
import { cn } from "@skolar/ui";
import { heroHighlights, site } from "@/lib/site";
import { DemoButton } from "@/components/DemoButton";

// Entrance for the hero copy. A CSS animation (`[data-enter]` in globals.css),
// NOT a framer `initial`: framer server-rendered these — the H1 included — at
// opacity 0, so the page's main heading did not exist until the JS bundle ran.
// A CSS animation plays with no JS at all and always ends visible.
const float = (delay: number) => ({
  initial: false as const,
  "data-enter": "",
  style: { animationDelay: `${delay}s` },
});

// The three claims the design sets under the hero copy, ahead of the avatars.
const trustPoints = ["Trusted by Schools", "Loved by Students", "Built for the Future"];

// The design tints each highlight's icon tile differently, so the strip reads as
// four capabilities rather than one repeated badge.
const highlightTones = [
  "bg-accent-50 text-accent-500",
  "bg-brand-50 text-brand-600",
  "bg-emerald-50 text-emerald-600",
  "bg-purple-50 text-feature",
];

// The cards the design floats over the student photo. Positions are percentages
// of the image box so they track it as the column resizes.
const floatCards: {
  icon: LucideIcon; title: string; sub: string; tone: string; at: string; delay: number;
}[] = [
  { icon: Video, title: "Live Classes", sub: "Learn Anytime", tone: "bg-brand-600 text-white", at: "left-[3%] top-[13%]", delay: 0.5 },
  { icon: Bot, title: "AI Tutor", sub: "Smart Help 24/7", tone: "bg-brand-600 text-white", at: "left-[3%] top-[33%]", delay: 0.7 },
  { icon: BookOpen, title: "Study Materials", sub: "All in One Place", tone: "bg-emerald-500 text-white", at: "right-[8%] top-[25%]", delay: 0.6 },
  { icon: BarChart3, title: "Progress Tracking", sub: "Stay Ahead", tone: "bg-accent-500 text-white", at: "right-[5%] top-[38%]", delay: 0.8 },
];

/** One of the floating capability cards over the hero image. */
function FloatCard({
  icon: Icon, title, sub, tone, at, delay, reduce,
}: (typeof floatCards)[number] & { reduce: boolean | null }) {
  return (
    // CSS entrance, not a framer `initial`: the card must not depend on the JS
    // bundle to become visible (see globals.css `.enter`).
    <div
      style={{ animationDelay: `${delay}s` }}
      className={cn("enter pointer-events-none absolute z-10 hidden md:block", at)}
    >
      <motion.div
        animate={reduce ? undefined : { y: [0, -7, 0] }}
        transition={reduce ? undefined : { duration: 4.5, delay, repeat: Infinity, ease: "easeInOut" }}
        className="flex items-center gap-2 rounded-xl border border-slate-100 bg-white/95 px-2.5 py-2 shadow-[0_20px_45px_-26px_rgba(15,23,42,0.55)] backdrop-blur-sm 2xl:gap-2.5 2xl:rounded-2xl 2xl:px-3.5 2xl:py-2.5"
      >
        <span className={cn("grid h-8 w-8 shrink-0 place-items-center rounded-lg 2xl:h-9 2xl:w-9 2xl:rounded-xl", tone)}>
          <Icon className="h-4 w-4 2xl:h-5 2xl:w-5" />
        </span>
        <span className="leading-tight">
          <span className="block whitespace-nowrap text-[12px] font-bold text-ink-900 2xl:text-sm">{title}</span>
          <span className="block whitespace-nowrap text-[10px] text-slate-500 2xl:text-xs">{sub}</span>
        </span>
      </motion.div>
    </div>
  );
}

export function Hero() {
  const reduce = useReducedMotion();

  return (
    <section
      id="home"
      /* Height is capped rather than a flat min-h-screen. With items-center, a
         plain min-h-screen stretches this section to the full window on a tall
         monitor while the content stays ~760px, so the surplus was split above
         and below and left a band of dead white before the next section — 416px
         at 1440px tall, against 168px on a laptop. Capping it means the hero
         still fills a normal screen but stops growing past the point where the
         spacing reads as a gap.

         The height-keyed rules below stop the pinned SupportBar sitting on top
         of the last row. Padding alone cannot do it: with items-center, content
         taller than the box overflows BOTH ends, so the row is pushed further
         under the bar, not clear of it. On a short window the hero therefore
         aligns to the top and tightens its padding, which is what actually buys
         the clearance.

         The short-window top padding has a floor: the header is fixed and 68px
         tall, so anything below ~80px slides the eyebrow underneath it. */
      className="relative flex min-h-[min(100vh,56rem)] w-full items-center overflow-hidden bg-gradient-to-b from-brand-50/50 via-white to-white px-6 pb-20 pt-24 sm:px-10 lg:px-16 xl:px-24 xl:pb-24 [@media(max-height:960px)]:min-h-0 [@media(max-height:960px)]:items-start [@media(max-height:960px)]:pb-6 [@media(max-height:960px)]:pt-20"
    >
      <div className="pointer-events-none absolute -left-40 top-10 h-[30rem] w-[30rem] rounded-full bg-brand-300/15 blur-3xl" />
      <div className="pointer-events-none absolute -right-20 top-24 h-[38rem] w-[38rem] rounded-full bg-brand-200/25 blur-3xl" />

      {/* Column wrapper: the section is a centring flex row, so the two-column
          grid and the support strip below it need one shared child to stack in. */}
      <div className="relative mx-auto flex w-full max-w-[1800px] flex-col gap-10">
      <div className="grid w-full items-center gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:gap-4">
        {/* Left: copy */}
        <div className="max-w-3xl">
          {/* The design sets this eyebrow in the light-blue pill, not the orange
              one the section headings use. */}
          <motion.span
            {...float(0)}
            className="inline-flex items-center rounded-xl bg-brand-50 px-4 py-2 text-xs font-bold uppercase tracking-[0.12em] text-brand-600 sm:text-sm"
          >
            Smarter Learning. Better Futures.
          </motion.span>

          <motion.h1
            {...float(0.08)}
            className="mt-6 [@media(max-height:960px)]:mt-3 text-balance text-5xl font-bold leading-[1.03] tracking-tight text-ink-900 sm:text-6xl lg:text-[3.5rem] xl:text-[4.25rem] 2xl:text-[5.75rem]"
          >
            The Future of Education is{" "}
            <span className="text-gradient">{site.name}</span>
          </motion.h1>

          <motion.p {...float(0.16)} className="mt-6 [@media(max-height:960px)]:mt-3 max-w-xl text-base leading-relaxed text-ink-700 sm:text-lg">
            {site.description}
          </motion.p>

          <motion.div {...float(0.24)} className="mt-8 [@media(max-height:960px)]:mt-4 flex flex-wrap gap-4">
            <a
              href="#modules"
              className="btn-accent inline-flex h-14 items-center gap-2 rounded-2xl px-8 text-lg shadow-[0_12px_30px_-10px_rgba(248,80,0,0.55)] transition-all hover:brightness-95"
            >
              Explore Modules <ArrowRight className="h-5 w-5" />
            </a>
            {/* Outline here: "Explore Modules" beside it is the page's primary. */}
            <DemoButton size="lg" label="Watch Demo" variant="outline" />
          </motion.div>

          {/* A quiet third route in. The two buttons above are the page's
              actions; the app is a link so it does not compete with them. */}
          <motion.div {...float(0.28)} className="mt-4 [@media(max-height:960px)]:mt-2">
            <Link
              href="/download"
              className="inline-flex items-center gap-2 text-sm font-semibold text-brand-700 transition hover:text-brand-800"
            >
              <Smartphone className="h-4 w-4" />
              Get the Android app
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </motion.div>

          {/* Highlights — one card, four cells split by hairlines, as the
              artboard sets them under the buttons. */}
          <motion.div
            {...float(0.32)}
            className="mt-9 [@media(max-height:960px)]:mt-4 rounded-2xl border border-brand-100/70 bg-gradient-to-b from-white/95 to-white/75 p-4 shadow-lift backdrop-blur-sm"
          >
            {/* Four across only where the column is wide enough for it; two-up
                below that, so the cells never crush their two lines. */}
            <div className="grid grid-cols-2 gap-4 2xl:grid-cols-4 2xl:gap-0 2xl:divide-x 2xl:divide-slate-100">
              {heroHighlights.map((h, i) => (
                <div key={h.title} className="flex items-center gap-3 2xl:px-4 2xl:first:pl-0 2xl:last:pr-0">
                  <span className={cn("grid h-11 w-11 shrink-0 place-items-center rounded-xl", highlightTones[i])}>
                    <h.icon className="h-5 w-5" />
                  </span>
                  {/* Two tight lines per cell, as the artboard sets them — the
                      sub-line must not wrap into a third. */}
                  <span className="whitespace-nowrap text-[13px] leading-tight text-slate-700">
                    <span className="block font-semibold text-ink-900">{h.title}</span>
                    {h.sub}
                  </span>
                </div>
              ))}
            </div>
          </motion.div>

          {/* Trust row — the claims and the "students learning" proof the design
              places between the highlights and the support strip. */}
          {/* The design keeps this on one line beside the highlights strip, so
              the claims tighten rather than wrap onto a second row. */}
          <motion.div {...float(0.38)} className="mt-5 [@media(max-height:960px)]:mt-3 flex flex-wrap items-center gap-3 [@media(max-height:840px)]:hidden">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-brand-100/70 bg-gradient-to-b from-white/95 to-white/75 px-4 py-3 shadow-lift-sm backdrop-blur-sm sm:divide-x sm:divide-slate-200">
              {trustPoints.map((t, i) => (
                <span
                  key={t}
                  className={cn(
                    "inline-flex items-center gap-2 whitespace-nowrap text-xs font-semibold text-ink-800 sm:text-[13px]",
                    i > 0 && "sm:pl-3",
                  )}
                >
                  {i === 0 && <ShieldCheck className="h-4 w-4 shrink-0 text-brand-600" />} {t}
                </span>
              ))}
            </div>
            <div className="flex items-center gap-3 rounded-2xl border border-brand-100/70 bg-gradient-to-b from-white/95 to-white/75 px-4 py-2.5 shadow-lift-sm backdrop-blur-sm">
              <div className="flex -space-x-2.5">
                {/* Stand-ins for the three student portraits in the artboard —
                    tinted discs with a figure, until real photos land. */}
                {[
                  "bg-accent-100 text-accent-500",
                  "bg-brand-100 text-brand-600",
                  "bg-emerald-100 text-emerald-600",
                ].map((c, i) => (
                  <span
                    key={i}
                    aria-hidden
                    className={cn("grid h-8 w-8 place-items-center overflow-hidden rounded-full border-2 border-white", c)}
                  >
                    <UserRound className="h-5 w-5 translate-y-0.5" strokeWidth={2.2} />
                  </span>
                ))}
                <span className="grid h-8 w-8 place-items-center rounded-full border-2 border-white bg-brand-600 text-[10px] font-bold text-white">
                  +12K
                </span>
              </div>
              <span className="text-xs leading-tight text-slate-600 sm:text-[13px]">
                Students learning<br className="hidden sm:block" /> smarter every day
              </span>
            </div>
          </motion.div>
        </div>

        {/* Right: the student photo the artboard puts beside the copy. The blue
            blob, dotted swooshes and stars are baked into the artwork, and the
            PNG carries its own white ground — multiply drops the box. The
            capability cards float over it. Decorative, so hidden from readers. */}
        {/* The wrapper stays plain on purpose: an animated opacity/transform on
            it would form a stacking context and the multiply would then blend
            against an empty group, leaving the PNG's white ground as a visible
            box. Animating the image itself keeps the blend against the section. */}
        {/* The artwork runs wider than its column and bleeds into the section's
            right padding, so the student reads at the scale the design gives
            her. A negative margin, not a transform — a transform here would
            form a stacking context and kill the multiply below. */}
        <div className="relative mx-auto w-full max-w-2xl lg:w-[106%] lg:max-w-none lg:-mr-[6%]">
          <motion.img
            src="/hero-girl-960.webp"
            alt=""
            aria-hidden
            // The hero art is the LCP element: painted at once, never faded in.
            initial={false}
            className="w-full mix-blend-multiply"
          />

          {floatCards.map((c) => (
            <FloatCard key={c.title} {...c} reduce={reduce} />
          ))}

          {/* The lone graduation-cap badge the design floats top-right. */}
          <span
            aria-hidden
            style={{ animationDelay: "0.5s" }}
            className="enter absolute right-[18%] top-[13%] hidden h-14 w-14 place-items-center rounded-[1.15rem] bg-brand-600 text-white shadow-[0_16px_36px_-18px_rgba(0,84,248,0.9)] md:grid"
          >
            <GraduationCap className="h-7 w-7" />
          </span>
        </div>
      </div>

      {/* The support strip that used to close the hero now lives in
          components/layout/SupportBar.tsx, pinned to the bottom of the viewport
          so it stays on screen for the whole page. */}
      </div>
    </section>
  );
}
