"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight, BrainCircuit, Check, FlaskConical, Home, Info, Layers, MonitorPlay, Plus, School, Tag, Users, UsersRound, Wallet,
  type LucideIcon,
} from "lucide-react";
import { Accent, Blue, SectionHeading } from "@/components/site/SectionHeading";
import { completeCampus, essential, formatINR, KIDS_TUTOR_FROM, SHOW_PRICES, smartSchool, TUTOR_FROM } from "@/lib/pricing";

/**
 * The five products as a family tree, split by who pays for them.
 *
 * A round white hub carrying the Skolar Bot mark sits under the heading, and
 * two branches run out of it to two groups: FOR THE SCHOOL (ERP, Master, Lab —
 * paid by the school) and FOR STUDENTS AT HOME (AI Tutor, Kids — paid by
 * parents through the school fee, or free). A principal finds their three at a
 * glance and a parent finds theirs. The Home Tutor add-on sits in the home group.
 *
 * Every card carries three short lines — Used by, Paid by, Price — which answer
 * most questions before anyone books a demo. Prices are read from
 * lib/pricing.ts, the same source as the pricing cards, so the two cannot
 * disagree. Under the school cards a strip shows which products each plan
 * includes; AI Lab is in none yet.
 *
 * The branches only draw at xl, where the two groups sit side by side; below
 * that the hub drops a short line into the stacked groups. Scrolling the
 * section into view plays it in slow motion — hub, branches, then the cards
 * rising one after another — and resets once it has left the screen; reduced
 * motion shows it still.
 *
 * Every card opens its product's own page, /products/<slug>, whose content is
 * the approved one-pager.
 */
/** The section's photograph, in /public; empty until supplied. */
const BACKDROP = "";

/* ---- The previews: a picture of each product, 140px tall. ---- */
const PANE = "rounded-[12px] border border-white/80 bg-white/90 shadow-[0_10px_24px_-10px_rgba(11,27,58,.25)]";

/** Each product is shown from its own picture: ERP is the principal dashboard
 *  cropped to its top, Kids Tutor the letter-tracing screen, and AI Tutor and
 *  AI Master are cropped above the button the source drew under each, since
 *  the card draws its own. */
function PicturePreview({ src, w, h }: { src: string; w: number; h: number }) {
  return (
    <div className={`relative h-full overflow-hidden ${PANE}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} width={w} height={h} loading="lazy" decoding="async" alt="" className="h-full w-full object-contain" />
    </div>
  );
}

/** AI Lab's picture carries the card's own heading and Explore button in
 *  the source, so it is cropped to the illustration — the card draws those
 *  itself and would otherwise print each of them twice. */
function LabPreview() {
  return (
    <div className={`relative h-full overflow-hidden ${PANE}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/product-ai-lab-640.webp"
        srcSet="/product-ai-lab-320.webp 320w, /product-ai-lab-640.webp 640w"
        sizes="(max-width: 1280px) 40vw, 300px"
        width={448}
        height={268}
        loading="lazy"
        decoding="async"
        alt=""
        // contain, not cover: the box is wider than the picture, and cover
        // cut its top and bottom off.
        className="h-full w-full object-contain"
      />
    </div>
  );
}

/*  Each card quotes the cheapest PLAN that includes that product — Essential
 *  for the ERP, Smart School for the Master, Complete Campus for the Labs.
 *
 *  Not the single-module rates, although they are lower: the rate card puts
 *  those under "Individual modules — for schools buying one module (not in
 *  brochures)", so they are a number for the sales team to quote, not one to
 *  publish on the website.
 *
 *  Imported by name rather than looked up with `plans.find(...)!`. The bang
 *  told the compiler an id existed; when one was renamed the page threw at
 *  module load instead of failing to build.  */
const perMonth = (rate: number) => `${formatINR(rate)} / student / month`;

type Group = "school" | "home";
type Product = {
  name: string; slug: string; blurb: string; colour: string; tint: string; Icon: LucideIcon; preview: ReactNode;
  /** The card's button: "Explore <short>". */
  short: string;
  group: Group; usedBy: string; paidBy: string; price: string;
};

const PRODUCTS: Product[] = [
  {
    name: "Skolar AI ERP",
    slug: "erp",
    blurb: "Complete School Management For Operations, Administration And Automation, With A Built-In AI Chatbot.",
    colour: "#1D6FE8", tint: "#E3EDFD", Icon: School, preview: <PicturePreview src="/product-ai-erp.webp" w={960} h={365} />,
    short: "ERP", group: "school", usedBy: "Principal, office, teachers, parents", paidBy: "School", price: `From ${perMonth(essential.rate)}`,
  },
  {
    name: "Skolar AI Master",
    slug: "master",
    blurb: "Interactive Workspace For Engaging Online Classes, Digital Board And Live Tools.",
    colour: "#12B01E", tint: "#E3F7E6", Icon: MonitorPlay, preview: <PicturePreview src="/product-ai-master.webp" w={496} h={240} />,
    short: "Master", group: "school", usedBy: "Teachers, in class and online", paidBy: "School", price: `From ${perMonth(smartSchool.rate)}`,
  },
  {
    name: "Skolar AI Labs",
    slug: "labs",
    blurb: "Engaging, Interactive And Personalized Learning For Every Child - Powered By AI.",
    colour: "#00C8E6", tint: "#DDF8FC", Icon: FlaskConical, preview: <LabPreview />,
    short: "Labs", group: "school", usedBy: "Students and teachers", paidBy: "School", price: `From ${perMonth(completeCampus.rate)}`,
  },
  {
    name: "Skolar AI Tutor",
    slug: "tutor",
    blurb: "AI-Powered Assistance For Study And Learning, With Personalized AI Tutor Support - 24/7.",
    colour: "#7C1FE8", tint: "#F1E8FD", Icon: BrainCircuit, preview: <PicturePreview src="/product-ai-tutor.webp" w={490} h={278} />,
    short: "Tutor", group: "home", usedBy: "Students at home", paidBy: "Parents (through the school fee)", price: `From ${perMonth(TUTOR_FROM)}`,
  },
  {
    name: "Skolar AI Kids Tutor",
    slug: "kids-tutor",
    blurb: "A Playful Digital Learning App Designed For Kids' Early Learning And Development.",
    colour: "#FF7300", tint: "#FFF0DE", Icon: Users, preview: <PicturePreview src="/product-ai-kids.webp" w={960} h={529} />,
    short: "Kids Tutor", group: "home", usedBy: "Children aged 3–8", paidBy: "Parents (through the school fee)", price: `From ${perMonth(KIDS_TUTOR_FROM)}`,
  },
];

const GROUPS: {
  id: Group; title: string; payer: string; colour: string; tint: string; Icon: LucideIcon;
  badge: { title: string; sub: string; Icon: LucideIcon };
}[] = [
  {
    id: "school", title: "For the school", payer: "Paid by the school", colour: "#1D6FE8", tint: "#EAF1FD", Icon: School,
    badge: { title: "Complete School Ecosystem", sub: "Manage • Teach • Engage • Grow", Icon: Users },
  },
  {
    id: "home", title: "For students at home", payer: "Paid by parents via the school fee", colour: "#7C1FE8", tint: "#F3EBFE", Icon: Home,
    badge: { title: "Personalized Learning For Every Child", sub: "Study • Practice • Grow • Anytime", Icon: BrainCircuit },
  },
];

/** The plan table under the school cards: which of ERP, Master and Lab each
 *  plan includes. Complete Campus is the one that has the Lab, and it was
 *  missing here entirely — so the table offered two plans where the rate card
 *  has three, and marked the Lab "Soon" although it is sold today. */
const PLAN_ROWS: {
  name: string; sub: string; price: string; colour: string; tint: string; Icon: LucideIcon;
  erp: boolean; master: boolean; lab: boolean; cta: string;
}[] = [
  { name: essential.name, sub: "Core school operations", price: perMonth(essential.rate), colour: "#1D6FE8", tint: "#EAF1FD", Icon: School, erp: true, master: false, lab: false, cta: "Get Started" },
  { name: smartSchool.name, sub: "Operations + interactive learning", price: perMonth(smartSchool.rate), colour: "#12B01E", tint: "#E3F7E6", Icon: MonitorPlay, erp: true, master: true, lab: false, cta: "Get Started" },
  { name: completeCampus.name, sub: "Everything, with the virtual STEM lab", price: perMonth(completeCampus.rate), colour: "#00A5BE", tint: "#DDF8FC", Icon: FlaskConical, erp: true, master: true, lab: true, cta: "Get Started" },
  { name: "Enterprise", sub: "School groups and chains", price: "Custom quote", colour: "#7C1FE8", tint: "#F1E8FD", Icon: Layers, erp: true, master: true, lab: true, cta: "Contact Us" },
];

/* The two branches in a 1000×60 box: down from the hub, across, and down to
   the centre of each group (school at 30%, home at 80% — the groups split 3:2). */
const BRANCHES = [
  { d: "M500,0 V26 H322 Q300,26 300,40 V60", colour: "#1D6FE8" },
  { d: "M500,0 V26 H778 Q800,26 800,40 V60", colour: "#7C1FE8" },
];

// The slow-motion entrance: how long a card takes to rise, and the gap between cards.
const RISE_MS = 1400;
const STAGGER_MS = 220;

export function Products() {
  const section = useRef<HTMLElement>(null);
  const [shown, setShown] = useState(false);
  const [still, setStill] = useState(false);

  useEffect(() => {
    const el = section.current;
    if (!el) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setStill(true);
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e) return;
        if (e.intersectionRatio >= 0.25) setShown(true);
        else if (!e.isIntersecting) setShown(false);
      },
      { threshold: [0, 0.25] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  /** In: slow, with a slight overshoot as it settles. Out (reset): instant. */
  const ease = (ms: number, delay: number, props: string[]) =>
    still || !shown
      ? "none"
      : props.map((p) => `${p} ${ms}ms cubic-bezier(.34,1.3,.5,1) ${delay}ms`).join(", ");

  return (
    <section ref={section} id="products" className="relative overflow-hidden bg-[#F4F8FF] px-4 py-14 sm:px-8 lg:px-12 lg:py-16">
      {BACKDROP ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={BACKDROP} alt="" aria-hidden loading="lazy" decoding="async" className="absolute inset-0 h-full w-full object-cover [filter:blur(3px)]" />
          <span aria-hidden className="absolute inset-0 bg-white/45" />
        </>
      ) : (
        <span
          aria-hidden
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 45% 40% at 12% 18%,rgba(255,214,150,.45),transparent 70%), radial-gradient(ellipse 45% 45% at 88% 25%,rgba(91,155,255,.25),transparent 70%), linear-gradient(180deg,#F7FAFF 0%,#EEF4FD 100%)",
          }}
        />
      )}
      {/* Full width, not max-w-site: ScreenFrame zooms this tall section down to
          fit the screen's height, and a capped width zoomed with it left wide
          empty bands either side on a large monitor. */}
      <div className="relative mx-auto w-full">
        <SectionHeading
          eyebrow="Our Products"
          title={
            // One line from lg (a touch smaller to fit); two below, where one would not.
            <span className="block lg:whitespace-nowrap lg:text-[.82em]">
              Five Integrated Solutions.
              <br className="lg:hidden" /> One <Accent>Skolar Bot.</Accent>
            </span>
          }
          subtitle={
            <>
              Smarter School Management And Learning — <Blue>Shared Login, Shared Data, Shared AI.</Blue>
            </>
          }
        />

        <div className="relative mt-5">
          {/* The hub. */}
          <div
            className="relative z-10 mx-auto grid h-[84px] w-[84px] place-items-center sm:h-[100px] sm:w-[100px]"
            style={{ opacity: shown ? 1 : 0, transform: shown ? "none" : "scale(.6)", transition: ease(900, 0, ["opacity", "transform"]) }}
          >
            <span
              aria-hidden
              className="absolute inset-[-12px] rounded-full blur-[14px]"
              style={{ background: "radial-gradient(circle,rgba(29,111,232,.35),transparent 70%)" }}
            />
            <span aria-hidden className="absolute inset-[-7px] rounded-full border-2 border-white/80 bg-white/30 shadow-[0_0_30px_rgba(91,155,255,.45)] backdrop-blur" />
            <span
              className="relative grid h-full w-full place-items-center rounded-full border border-site-blue/15 bg-white"
              style={{ boxShadow: "0 12px 36px rgba(29,111,232,.25), inset 0 -6px 18px rgba(29,111,232,.08)" }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/skolarbot-mark.png" alt="Skolar Bot" className="h-[62%] w-[62%] object-contain" loading="lazy" decoding="async" />
            </span>
          </div>

          {/* The two branches (xl only), drawn out of the hub after it pops in. */}
          <svg
            aria-hidden
            className="pointer-events-none mt-3 hidden h-[60px] w-full xl:block"
            viewBox="0 0 1000 60"
            preserveAspectRatio="none"
            fill="none"
            style={{
              clipPath: shown ? "inset(0 0 0 0)" : "inset(0 50% 0 50%)",
              transition: still || !shown ? "none" : "clip-path 1.2s cubic-bezier(.4,0,.2,1) 350ms",
            }}
          >
            {BRANCHES.map((br) => (
              <path key={br.d} d={br.d} stroke={br.colour} strokeWidth={2.5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            ))}
            {BRANCHES.map((br, i) => (
              <path
                key={`flow-${br.d}`}
                className="sb-flow"
                d={br.d}
                pathLength={1}
                stroke={br.colour}
                strokeWidth={5}
                vectorEffect="non-scaling-stroke"
                style={{ animationDelay: `${i * 0.6}s`, opacity: shown ? 1 : 0, transition: still ? "none" : "opacity .4s ease 1.5s" }}
              />
            ))}
          </svg>

          {/* Below xl: a short stem instead of the branches. */}
          <span aria-hidden className="mx-auto mt-3 block h-8 w-[2.5px] rounded-full bg-gradient-to-b from-site-blue to-site-blue/10 xl:hidden" />

          <div className="mt-4 grid gap-6 xl:grid-cols-[3fr_2fr]">
            {GROUPS.map((g) => {
              const items = PRODUCTS.filter((p) => p.group === g.id);
              return (
                <div key={g.id} className="flex flex-col rounded-[28px] border border-white/80 bg-white/45 p-4 backdrop-blur-sm sm:p-5">
                  {/* The group's heading, centred as one row: who it is for and who
                      pays, then beside it what the group is about. */}
                  <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-3 px-1 text-center xl:flex-nowrap xl:gap-x-4 2xl:gap-x-6">
                    <div className="flex shrink-0 items-center gap-3 text-left">
                      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full text-white" style={{ background: g.colour }}>
                        <g.Icon className="h-6 w-6" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[18px] font-bold uppercase leading-tight tracking-[.08em] sm:text-[20px] xl:text-[17px] 2xl:text-[20px]" style={{ color: g.colour }}>{g.title}</p>
                        <p className="text-[14px] font-medium text-black/70">{g.payer}</p>
                      </div>
                    </div>
                    <div className="hidden min-w-0 items-center gap-2.5 rounded-full border border-white px-4 py-2 text-left sm:flex xl:rounded-2xl 2xl:rounded-full" style={{ background: g.tint }}>
                      <g.badge.Icon className="h-5 w-5 shrink-0" style={{ color: g.colour }} />
                      <span className="leading-tight">
                        <span className="block text-[12.5px] font-semibold text-black">{g.badge.title}</span>
                        <span className="block text-[11px] text-black/60 xl:hidden 2xl:block">{g.badge.sub}</span>
                      </span>
                    </div>
                  </div>

                  <div className={`mt-14 grid gap-x-4 gap-y-14 sm:grid-cols-2 ${g.id === "school" ? "lg:grid-cols-3" : ""}`}>
                    {items.map((p) => {
                      const i = PRODUCTS.indexOf(p);
                      return (
                        // The wrapper does the entrance; the card keeps its own hover lift.
                        <div
                          key={p.name}
                          className="flex"
                          style={{
                            opacity: shown ? 1 : 0,
                            transform: shown ? "none" : "translateY(90px) scale(.9)",
                            transition: ease(RISE_MS, 500 + i * STAGGER_MS, ["opacity", "transform"]),
                          }}
                        >
                          <ProductCard p={p} />
                        </div>
                      );
                    })}
                  </div>

                  {g.id === "school" && <PlanTable />}

                  {g.id === "home" && <HomeTutorCard />}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}

// Written out in full, so that Tailwind finds both.
const PLAN_COLUMNS = SHOW_PRICES ? "grid-cols-[1.6fr_.6fr_.6fr_.6fr_1.3fr_1fr]" : "grid-cols-[1.9fr_.7fr_.7fr_.7fr_1fr]";

/** One product: its picture, blurb and the three lines — Used by, Paid by, Price. */
function ProductCard({ p }: { p: Product }) {
  const rows: [LucideIcon, string, string][] = [
    [UsersRound, "Used by", p.usedBy],
    [Wallet, "Paid by", p.paidBy],
    ...(SHOW_PRICES ? [[Tag, "Price", p.price] as [LucideIcon, string, string]] : []),
  ];
  return (
    <Link
      href={`/products/${p.slug}`}
      className="group relative flex w-full flex-col items-center rounded-[22px] border-[1.5px] px-4 pb-5 pt-12 text-center backdrop-blur-md transition-[transform,box-shadow] duration-300 ease-out hover:-translate-y-2"
      style={{
        borderColor: `${p.colour}66`,
        background: `linear-gradient(180deg, ${p.tint}F2 0%, rgba(255,255,255,.88) 42%, ${p.tint}CC 100%)`,
        boxShadow: `0 18px 40px -12px ${p.colour}40`,
      }}
    >
      <span aria-hidden className="absolute left-1/2 top-[-1px] h-[5px] w-[50%] -translate-x-1/2 rounded-b-full" style={{ background: p.colour }} />
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-[22px] opacity-0 transition-opacity duration-300 group-hover:opacity-100"
        style={{ boxShadow: `0 24px 50px ${p.colour}40` }}
      />

      {/* The icon sits half above the card. */}
      <span
        className="absolute left-1/2 top-0 grid h-[80px] w-[80px] -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border-4 border-white transition-transform duration-300 group-hover:scale-105"
        style={{ background: `radial-gradient(circle at 35% 30%, #fff, ${p.tint} 65%)`, boxShadow: `0 10px 24px ${p.colour}40` }}
      >
        <p.Icon className="h-9 w-9" style={{ color: p.colour }} strokeWidth={2.2} />
      </span>

      <span className="block text-[20px] font-bold leading-[1.1] text-black">Skolar Bot</span>
      <h3 className="text-[24px] font-bold leading-[1.05] tracking-[-.01em] xl:text-[clamp(20px,1.8vw,27px)]" style={{ color: p.colour }}>
        {p.name}
      </h3>
      <p className="mb-4 mt-3 text-[12.5px] font-medium leading-[1.45] text-black/85">{p.blurb}</p>

      <dl className="w-full divide-y divide-black/[.07] border-y border-black/[.07] text-left text-[13px] leading-snug">
        {rows.map(([I, label, value]) => (
          <div key={label} className="flex items-start gap-2.5 py-2">
            <I className="mt-[1px] h-4 w-4 shrink-0" style={{ color: p.colour }} />
            <dt className="w-[64px] shrink-0 font-semibold text-black">{label}</dt>
            <dd className="min-w-0 text-black/75">{value}</dd>
          </div>
        ))}
      </dl>

      {/* mt-auto: pictures and buttons line up along the row, however many
          lines the name, blurb and labels above them take. */}
      <div className="relative mt-auto h-[140px] w-full shrink-0 pt-4" aria-hidden>
        {p.preview}
      </div>

      <span
        className="mt-5 inline-flex items-center gap-2 rounded-[10px] px-7 py-[9px] text-[14px] font-medium text-white transition-transform duration-300 group-hover:translate-x-[3px]"
        style={{ background: p.colour, boxShadow: `0 8px 18px ${p.colour}55` }}
      >
        Explore {p.short} <ArrowRight className="h-4 w-4" />
      </span>
    </Link>
  );
}

/** One tick, a dash or "Soon" for a plan's column in the plan table. */
function Included({ v, colour }: { v: boolean | "yes" | "no"; colour: string }) {
  if (v === true || v === "yes") {
    return (
      <span className="mx-auto grid h-6 w-6 place-items-center rounded-full text-white" style={{ background: colour }} aria-label="Included">
        <Check className="h-3.5 w-3.5" strokeWidth={3} />
      </span>
    );
  }
  return (
    <span className="mx-auto grid h-6 w-6 place-items-center rounded-full bg-black/[.06] text-black/30" aria-label="Not included">
      <Check className="h-3.5 w-3.5" strokeWidth={2.5} />
    </span>
  );
}

/** Which school products each plan includes: a table from sm, a list below. */
function PlanTable() {
  return (
    <div className="mt-8 rounded-[20px] border border-white bg-white/90 p-4 text-left shadow-[0_14px_34px_-14px_rgba(11,27,58,.25)] sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <Layers className="mt-0.5 h-7 w-7 shrink-0 text-site-blue" />
          <div>
            <p className="text-[16px] font-bold uppercase tracking-[.08em] text-site-blue">What each plan includes</p>
            <p className="text-[13px] text-black/60">Choose a plan and see which products are included for your school.</p>
          </div>
        </div>
        {SHOW_PRICES && (
          <p className="flex max-w-[260px] items-start gap-2 rounded-xl bg-[#EAF1FD] px-3 py-2 text-[11.5px] leading-snug text-black/65">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-site-blue" />
            <span>
              All prices are per student / month plus 18% GST.{" "}
              <Link href="/pricing" className="font-semibold text-site-blue hover:underline">See detailed pricing.</Link>
            </span>
          </p>
        )}
      </div>

      {/* From sm: the table. */}
      <div className="mt-4 hidden overflow-hidden rounded-xl border border-black/[.06] sm:block">
        <div className={`grid ${PLAN_COLUMNS} items-center bg-black/[.03] px-3 py-2 text-[12.5px] font-semibold text-black/70`}>
          <span>Plan</span><span className="text-center">ERP</span><span className="text-center">Master</span><span className="text-center">Lab</span>{SHOW_PRICES && <span>Price</span>}<span />
        </div>
        {PLAN_ROWS.map((r) => (
          <div key={r.name} className={`grid ${PLAN_COLUMNS} items-center gap-y-1 border-t border-black/[.06] px-3 py-2.5 text-[13px]`}>
            <span className="flex items-center gap-2 rounded-lg px-2 py-1.5" style={{ background: r.tint }}>
              <r.Icon className="h-4 w-4 shrink-0" style={{ color: r.colour }} />
              <span className="min-w-0 leading-tight">
                <span className="block font-semibold" style={{ color: r.colour }}>{r.name}</span>
                <span className="block text-[11px] text-black/55">{r.sub}</span>
              </span>
            </span>
            <Included v={r.erp} colour="#1D6FE8" />
            <Included v={r.master} colour="#1D6FE8" />
            <Included v={r.lab} colour="#1D6FE8" />
            {SHOW_PRICES && <span className="text-black/80">{r.price}</span>}
            <Link
              href="/book-demo"
              className="justify-self-end rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition-opacity hover:opacity-80"
              style={{ background: r.tint, color: r.colour }}
            >
              {r.cta}
            </Link>
          </div>
        ))}
      </div>

      {/* Below sm: one block per plan. */}
      <div className="mt-4 space-y-2 sm:hidden">
        {PLAN_ROWS.map((r) => (
          <Link key={r.name} href="/book-demo" className="block rounded-xl px-3 py-2.5" style={{ background: r.tint }}>
            <span className="flex items-baseline justify-between gap-2">
              <span className="font-semibold" style={{ color: r.colour }}>{r.name}</span>
              {SHOW_PRICES && <span className="text-[12.5px] text-black/75">{r.price}</span>}
            </span>
            <span className="block text-[12px] text-black/60">
              Includes {["ERP", r.master ? "Master" : "", r.lab ? "Lab" : ""].filter(Boolean).join(" + ")}
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

/** Home Tutor is an add-on, so it is a card of its own in the home group rather
 *  than a sixth product card. It has no published price: quoted on request. */
function HomeTutorCard() {
  const rows: [LucideIcon, string, string][] = [
    [UsersRound, "Used by", "Students at home"],
    [Wallet, "Paid by", "Parents (through the fee)"],
    ...(SHOW_PRICES ? [[Tag, "Price", "On request"] as [LucideIcon, string, string]] : []),
  ];
  return (
    <div className="mt-8 rounded-[20px] border border-white bg-white/90 p-4 text-left shadow-[0_14px_34px_-14px_rgba(11,27,58,.25)] sm:p-5">
      <div className="flex items-start gap-3">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-site-blue text-white">
          <Plus className="h-5 w-5" strokeWidth={3} />
        </span>
        <div>
          <p className="flex flex-wrap items-center gap-2 text-[18px] font-bold text-black">
            Home Tutor — Add On
            <span className="rounded-full bg-[#F1E8FD] px-2.5 py-0.5 text-[11.5px] font-semibold text-[#7C1FE8]">Optional</span>
          </p>
          <p className="text-[13px] text-black/60">A vetted tutor marketplace, available as an add-on module.</p>
        </div>
      </div>
      <dl className="mt-4 grid gap-3 rounded-xl border border-black/[.06] p-3 sm:grid-cols-3">
        {rows.map(([I, label, value]) => (
          <div key={label} className="flex items-start gap-2.5">
            <I className="mt-0.5 h-5 w-5 shrink-0 text-site-blue" />
            <div className="leading-tight">
              <dt className="text-[12.5px] font-semibold text-black">{label}</dt>
              <dd className="text-[12.5px] text-black/65">{value}</dd>
            </div>
          </div>
        ))}
      </dl>
    </div>
  );
}
