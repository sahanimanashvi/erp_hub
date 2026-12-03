"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  BookOpen,
  Bot,
  ChevronRight,
  GraduationCap,
  LayoutGrid,
  Library,
  MonitorPlay,
  Play,
  School,
  Sparkles,
  Video,
  type LucideIcon,
} from "lucide-react";
import { ParallaxScope } from "@/components/site/ParallaxScope";

/**
 * The hero, on the room photograph.
 *
 * The scene is a real photograph behind everything, with a dark scrim over it
 * so white type has something to sit on — the picture is the mood, the scrim
 * is what makes the words readable, and the two are separate so the scrim can
 * be deepened without touching the image.
 *
 * Left: the five-product badge, the three-line headline whose last word is
 * orange and rotates through the audiences, the pitch, and the two CTAs.
 * Over the photo: the four feature cards. Under it all: the five products as
 * a row of cards.
 *
 * NOT here yet, and deliberately: the statistics, the "98% happy learners"
 * ring and the ratings card the design draws. Every one of those is a number
 * about schools, students or satisfaction that nothing in this system can
 * evidence, and inventing them is inventing social proof. They land when the
 * real figures do.
 */
const WORDS = ["Students", "Schools", "Teachers", "Parents", "Kids"];

const PRODUCT_DOTS = ["#1D6FE8", "#7C3AED", "#16A34A", "#F26A21", "#0891B2"];

type Feature = {
  title: string;
  line: string;
  Icon: LucideIcon;
  colour: string;
  /** Position over the photo, as % of the photo box. */
  pos: React.CSSProperties;
  delay: string;
};

/** The four cards over the photograph. Each opens the live demo, as the
 *  product row under the hero does — they carry a chevron and read as
 *  something to press, so they have to go somewhere. */
const FEATURES: Feature[] = [
  { title: "Live Classes", line: "Learn Anytime", Icon: Video, colour: "#1D6FE8", pos: { left: "0%", top: "19%" }, delay: "0s" },
  { title: "AI Tutor", line: "Smart Help 24/7", Icon: Bot, colour: "#7C3AED", pos: { left: "2.5%", top: "38.5%" }, delay: "1s" },
  { title: "Study Materials", line: "All in One Place", Icon: BookOpen, colour: "#16A34A", pos: { left: "70.5%", top: "32.5%" }, delay: ".5s" },
  { title: "Progress Tracking", line: "Stay Ahead", Icon: BarChart3, colour: "#FF5A00", pos: { left: "70%", top: "47%" }, delay: "1.5s" },
];

/** The row under the hero. Every card opens the live demo, as the product
 *  cards further down the page do — there is no per-product route to link to. */
const PRODUCTS: { title: string; line: string; Icon: LucideIcon; colour: string }[] = [
  { title: "School ERP", line: "Complete School Management", Icon: School, colour: "#1D6FE8" },
  { title: "AI Tutors", line: "Personalized Learning", Icon: Sparkles, colour: "#7C3AED" },
  { title: "Live Classes", line: "Interactive & Engaging", Icon: MonitorPlay, colour: "#F26A21" },
  { title: "Study Materials", line: "NCERT, CBSE & More", Icon: Library, colour: "#16A34A" },
  { title: "Multi-Portals", line: "Admin, Teacher, Student, Parent", Icon: LayoutGrid, colour: "#EC4899" },
];

/** Entrance: fade-up with a per-element delay. A CSS animation rather than a
 *  `mounted` flag — the flag server-rendered the H1 at opacity 0 and left it
 *  there until hydration; an animation needs no JS and always ends visible. */
function enter(_mounted: boolean, ms: number): React.CSSProperties {
  return { animation: `sbEnter .7s cubic-bezier(.2,.8,.2,1) ${ms}ms both` };
}

function FeatureCard({ f, className = "", style }: { f: Feature; className?: string; style?: React.CSSProperties }) {
  return (
    <Link
      href="/demo"
      className={`min-w-0 items-center gap-2 rounded-[18px] border border-white/60 bg-white/95 py-2 pl-2 pr-2.5 shadow-[0_14px_36px_rgba(8,15,30,.28)] backdrop-blur-[2px] transition-all hover:-translate-y-[2px] hover:border-white sm:gap-2.5 sm:pr-3 ${className}`}
      style={style}
    >
      <span
        className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-white sm:h-10 sm:w-10"
        style={{ background: f.colour, boxShadow: `0 0 0 4px ${f.colour}22` }}
      >
        <f.Icon className="h-4 w-4 sm:h-5 sm:w-5" strokeWidth={2} />
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-[12.5px] font-semibold text-black sm:text-[14px]">{f.title}</span>
        <span className="block truncate text-[11px] text-slate-500 sm:text-[12.5px]">{f.line}</span>
      </span>
      <ChevronRight className="ml-0.5 h-4 w-4 shrink-0 text-slate-400" strokeWidth={2.5} />
    </Link>
  );
}

export function Hero() {
  const [word, setWord] = useState(0);
  const [fading, setFading] = useState(false);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    const raf = requestAnimationFrame(() => setMounted(true));
    // Two timers, not one: fade out, swap while invisible, fade in. A single
    // tick changes the text mid-transition, which reads as a glitch.
    const id = setInterval(() => {
      setFading(true);
      setTimeout(() => {
        setWord((w) => (w + 1) % WORDS.length);
        setFading(false);
      }, 350);
    }, 2400);
    return () => {
      cancelAnimationFrame(raf);
      clearInterval(id);
    };
  }, []);

  return (
    // Pulled up under the bar. The nav is sticky, which still occupies its
    // place in the flow, so the photograph started BELOW it and the page's own
    // white showed through the bar as a band across the top — the bar looked
    // like a white border rather than something sitting on the picture. The
    // negative margin takes the hero up behind it and the padding puts the
    // content back where it was; the nav is z-50, so it paints on top.
    <header className="relative isolate -mt-[60px] flex min-h-[100svh] flex-col justify-center overflow-hidden bg-[#0B1220] pt-[60px] text-white lg:-mt-[72px] lg:pt-[72px]">
      {/* The photograph. Its own element rather than a CSS background so it can
          carry a srcset and be fetched at the priority an LCP image needs. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/hero-room-1920.webp"
        srcSet="/hero-room-960.webp 960w, /hero-room-1440.webp 1440w, /hero-room-1920.webp 1920w"
        sizes="100vw"
        width={1672}
        height={941}
        fetchPriority="high"
        decoding="async"
        alt=""
        aria-hidden
        className="absolute inset-0 -z-20 h-full w-full object-cover object-center"
      />
      {/* The scrim. Heaviest on the left, where the words are, so the room is
          still a room on the right instead of a grey wash. */}
      <span
        aria-hidden
        className="absolute inset-0 -z-10"
        style={{
          background:
            "linear-gradient(100deg, rgba(8,14,28,.94) 0%, rgba(8,14,28,.86) 34%, rgba(8,14,28,.58) 60%, rgba(8,14,28,.42) 100%)",
        }}
      />

      <div className="relative mx-auto grid w-full max-w-site flex-1 items-center gap-10 px-4 pb-8 pt-6 sm:px-8 lg:grid-cols-[1.05fr_1fr] lg:items-stretch lg:gap-8 lg:px-12 lg:pb-12">
        <div className="min-w-0 lg:flex lg:flex-col lg:items-start lg:justify-center lg:gap-[clamp(24px,7vh,96px)] lg:py-[clamp(0px,2vh,32px)]">
          <div>
            <span
              style={enter(mounted, 0)}
              className="inline-flex items-center gap-3 rounded-full border border-white/25 bg-white/10 py-2 pl-4 pr-5 text-[12px] uppercase text-white shadow-[0_4px_14px_rgba(0,0,0,.25)] backdrop-blur-[6px] sm:text-[15px]"
            >
              <span className="flex -space-x-[6px]">
                {PRODUCT_DOTS.map((c) => (
                  <span
                    key={c}
                    className="h-[15px] w-[15px] rounded-full border-2 border-white/80"
                    style={{ background: c }}
                  />
                ))}
              </span>
              5 Products · One AI Platform
            </span>

            <h1 className="mb-6 mt-7 text-[clamp(42px,7vw,124px)] font-bold leading-[.96] tracking-[-.035em] text-white">
              <span className="sb-word" style={{ animationDelay: "120ms" }}>
                AI-First
              </span>
              <br />
              <span className="sb-word" style={{ animationDelay: "210ms" }}>
                Education
              </span>
              <br />
              <span className="sb-word" style={{ animationDelay: "300ms" }}>
                For
              </span>{" "}
              <span
                className="sb-word inline-block text-[#FF7A33] transition-[opacity,transform] duration-300"
                style={{
                  animationDelay: "390ms",
                  opacity: fading ? 0 : 1,
                  transform: fading ? "translateY(-10px)" : "none",
                }}
              >
                {WORDS[word]}
              </span>
            </h1>

            <p
              style={enter(mounted, 240)}
              className="max-w-[640px] text-[17px] leading-[1.35] text-white/85 sm:text-[20px] xl:text-[21px]"
            >
              School ERP, AI Tutors, Live Learning Workspace, Kids Learning And AI Lab — One Connected
              Platform That Runs The School Smarter And Gives Every Learner A Companion.
            </p>
          </div>

          <div style={enter(mounted, 360)} className="mt-9 flex flex-wrap items-center gap-4 sm:gap-5">
            <a
              href="#demo"
              className="sb-press inline-flex items-center gap-2.5 rounded-full bg-[#FF5A00] px-8 py-3.5 text-[18px] font-medium text-white shadow-[0_14px_30px_-10px_rgba(255,90,0,.9)] transition-all hover:-translate-y-[3px] sm:px-10 sm:py-4 sm:text-[21px]"
            >
              Book a Demo
              <ChevronRight className="h-5 w-5" strokeWidth={2.5} />
            </a>
            <Link
              href="/demo"
              className="sb-press inline-flex items-center gap-3 rounded-full border border-white/30 bg-white/10 px-7 py-3.5 text-[18px] font-normal text-white backdrop-blur-[6px] transition-all hover:-translate-y-[3px] hover:border-white/60 sm:px-9 sm:py-4 sm:text-[21px]"
            >
              <span className="grid h-7 w-7 place-items-center rounded-full bg-white text-black sm:h-8 sm:w-8">
                <Play className="h-3.5 w-3.5 fill-current" strokeWidth={0} />
              </span>
              Live Demo
            </Link>
          </div>
        </div>

        {/* The student, over the room, with the feature cards around her. */}
        <div style={enter(mounted, 300)} className="min-w-0 lg:flex lg:flex-col lg:justify-center">
          {/* The cards float over the student, who is part of the
              photograph now — so this column is a box of the right shape for
              them to be positioned against rather than a picture of its own.
              The aspect ratio matches the crop the cards were placed on, so
              their percentages still land where they were drawn. */}
          <ParallaxScope
            className="relative mx-auto hidden w-full max-w-[880px] md:block lg:my-auto lg:hidden xl:block"
            strength={12}
          >
            <span aria-hidden className="block w-full" style={{ aspectRatio: "1465 / 1074" }} />

            <span
              aria-hidden
              className="sb-par absolute h-[13%] max-h-[64px] min-h-[44px] w-auto"
              style={{ left: "77%", top: "19%", aspectRatio: "1", ["--pd" as string]: "1" }}
            >
              <span className="grid h-full w-full place-items-center rounded-[16px] bg-site-blue text-white shadow-[0_12px_26px_rgba(29,111,232,.4)] [animation:sbFloat_5s_ease-in-out_infinite]">
                <GraduationCap className="h-1/2 w-1/2" strokeWidth={2} />
              </span>
            </span>

            {FEATURES.map((f) => (
              <span
                key={f.title}
                className="sb-par absolute"
                style={{ ...f.pos, ["--pd" as string]: "1" }}
              >
                <FeatureCard
                  f={f}
                  className="flex [animation:sbFloat_6s_ease-in-out_infinite]"
                  style={{ animationDelay: f.delay }}
                />
              </span>
            ))}
          </ParallaxScope>

          {/* Same cards as a grid under the photo on phones and at lg. */}
          <div className="mx-auto mt-5 grid max-w-[560px] grid-cols-2 gap-2.5 sm:gap-3 md:hidden lg:grid xl:hidden">
            {FEATURES.map((f) => (
              <FeatureCard key={f.title} f={f} className="sb-drift flex" style={{ animationDelay: f.delay }} />
            ))}
          </div>
        </div>
      </div>

      {/* The five products, across the foot of the hero. */}
      <div
        style={enter(mounted, 540)}
        className="relative mx-auto w-full max-w-site px-4 pb-7 sm:px-8 lg:px-12"
      >
        <div className="mx-auto grid max-w-[1460px] grid-cols-1 gap-2.5 min-[560px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
          {PRODUCTS.map((p) => (
            <Link
              key={p.title}
              href="/demo"
              className="sb-press group flex items-center gap-2.5 rounded-[12px] border border-white/60 bg-white/95 px-2.5 py-2 shadow-[0_10px_26px_rgba(8,15,30,.26)] transition-all hover:-translate-y-[2px] hover:border-white"
            >
              <span
                className="grid h-8 w-8 shrink-0 place-items-center rounded-[9px] text-white"
                style={{ background: p.colour }}
              >
                <p.Icon className="h-4 w-4" strokeWidth={2} />
              </span>
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-[13px] font-semibold text-black">{p.title}</span>
                <span className="block truncate text-[11px] text-slate-500">{p.line}</span>
              </span>
              <ChevronRight
                className="ml-auto h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform group-hover:translate-x-0.5"
                strokeWidth={2.5}
              />
            </Link>
          ))}
        </div>
      </div>
    </header>
  );
}
