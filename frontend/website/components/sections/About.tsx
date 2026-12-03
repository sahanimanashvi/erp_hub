"use client";

import { BrainCircuit, Database, School, ShieldCheck } from "lucide-react";
import { cn } from "@skolar/ui";
import { Container, Eyebrow, Reveal } from "@/components/ui/primitives";

// The design tints each pillar's icon disc differently, so the row reads as
// four distinct capabilities rather than one repeated badge.
const pillars = [
  {
    k: "One Backend",
    v: "A single API, database, and auth across every module.",
    icon: Database,
    tone: "bg-brand-50 text-brand-600",
  },
  {
    k: "AI-Native",
    v: "RAG, OCR, and voice built into the core — not bolted on.",
    icon: BrainCircuit,
    tone: "bg-feature/10 text-feature",
  },
  {
    k: "Multi-School",
    v: "Tenant-isolated by design, ready for districts and chains.",
    icon: School,
    tone: "bg-accent-50 text-accent-500",
  },
  {
    k: "Enterprise-Grade",
    v: "Security, scale, and reliability schools can trust.",
    icon: ShieldCheck,
    tone: "bg-brand-50 text-brand-600",
  },
];

export function About() {
  return (
    /* One screen, whole section. Landing on #about used to cut the pillars off
       under the pinned SupportBar, because the section was taller than the
       viewport and only collapsed its spacing below a fixed 1100px height.
       From lg up the section is exactly one viewport tall and centres itself
       inside it; the vertical rhythm below is clamped against vh instead of
       switching at a breakpoint, so it tightens continuously as the window
       gets shorter and everything stays visible. The pt/pb minimums clear the
       fixed header (68px) and the SupportBar (~92px) respectively — which is
       also why the section takes no scroll-mt: the padding already holds the
       content clear of the header when the nav scrolls here.
       Below lg it stays a normal stacked section that scrolls. */
    <section
      id="about"
      className="relative overflow-hidden pb-24 pt-10 lg:flex lg:min-h-[100svh] lg:flex-col lg:justify-center lg:pb-[clamp(8.75rem,13vh,9.5rem)] lg:pt-[clamp(5rem,10vh,7rem)]"
    >
      <Container className="relative">
        {/* The eyebrow stays centred above the split; only the heading moves
            beside the artwork. */}
        <Reveal className="text-center">
          <Eyebrow>About Us</Eyebrow>
        </Reveal>

        {/* The artwork takes the larger share — it is what the eye lands on.
            The heading can afford the narrower column because it now balances
            itself (see the h2) rather than breaking at a fixed point. */}
        <div className="mt-[clamp(1.25rem,3.5vh,3rem)] grid items-center gap-8 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-12">
          {/* The design's "Why Choose Us?" illustration. The blue blob, dotted
              swooshes and thought bubble are baked into the artwork; the PNG
              carries its own white ground, so multiply drops the box and leaves
              just the scene. Decorative, so it is hidden from readers. */}
          <Reveal>
            {/* Never cropped. It used to be trimmed to 4:3 with object-cover to
                scale the scene up, but once the img went w-full the box grew
                wider than the source's 1.83:1 and cover started cutting the top
                and bottom instead — the boy's hair and the blue blob. object-contain
                fits the whole scene; the leftover strip either side is invisible
                because the artwork is multiply-blended onto white ground.
                The height is the section's largest single block, so it is what
                gives first when the window is short — hence the vh clamp. Raising
                that clamp overflows 1280x720 (the section stops fitting a screen). */}
            {/* 1.5 MB of PNG, fetched eagerly, for a picture that sits below
                the fold and is decorative. The webp set is 26–64 KB, and the
                browser only asks for it when this section comes into view. The
                intrinsic size is stated so the paragraph beside it does not
                jump when the image lands. */}
            <img
              src="/about-boy-960.webp"
              srcSet="/about-boy-640.webp 640w, /about-boy-960.webp 960w, /about-boy-1280.webp 1280w"
              sizes="(max-width: 1024px) 100vw, 760px"
              width={1697}
              height={927}
              loading="lazy"
              decoding="async"
              alt=""
              aria-hidden
              className="mx-auto h-auto max-h-[clamp(11rem,calc(44vh-5rem),28rem)] w-full max-w-full object-contain object-center mix-blend-multiply"
            />
          </Reveal>

          <Reveal delay={0.08}>
            {/* No hard <br />. A fixed break assumes a column width, and at the
                widths between lg and 2xl "Choose Skolar Bot" no longer fitted on
                one line, so "Bot" dropped alone onto a third. text-balance lets
                the browser split the five words evenly at whatever width it is
                given — the same treatment the hero's h1 already uses.
                The size is fluid rather than stepped (4xl/5xl/6xl/7xl) for the
                same reason the section's rhythm is: at lg/xl the column is
                narrow enough that a fixed 60px set the heading on three lines
                and pushed the pillars past the fold. 3.6vw lands on the same
                72px at the 2xl artboard width it used to. */}
            <h2 className="text-balance text-4xl font-bold leading-[1.08] tracking-tight text-ink-900 sm:text-5xl lg:text-[clamp(2.5rem,3.6vw,4.5rem)]">
              Why Schools Choose <span className="text-gradient">Skolar&nbsp;Bot</span>
            </h2>
            <p className="mt-[clamp(1rem,2.5vh,1.75rem)] max-w-2xl text-lg leading-relaxed text-slate-600 sm:text-xl 2xl:text-[1.375rem]">
              We set out to replace a dozen disconnected tools with one intelligent
              platform that everyone in a school actually wants to use.
            </p>
          </Reveal>
        </div>

        {/* The four pillars share one card, split by hairlines, the way the
            artboard sets them under the split. */}
        <Reveal delay={0.12}>
          <div className="mt-[clamp(1.25rem,4vh,4rem)] rounded-3xl border border-slate-100 bg-white p-[clamp(1.25rem,2.5vh,2.25rem)] shadow-soft">
            <div className="grid gap-7 sm:grid-cols-2 lg:grid-cols-4 lg:gap-0 lg:divide-x lg:divide-slate-100">
              {pillars.map((p) => (
                <div
                  key={p.k}
                  className="flex items-start gap-4 lg:px-7 lg:first:pl-0 lg:last:pr-0"
                >
                  <span
                    className={cn(
                      "grid h-14 w-14 shrink-0 place-items-center rounded-full",
                      p.tone,
                    )}
                  >
                    <p.icon className="h-7 w-7" />
                  </span>
                  <div>
                    <h3 className="text-lg font-bold text-ink-900 2xl:text-xl">{p.k}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-slate-600 2xl:text-base">{p.v}</p>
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
