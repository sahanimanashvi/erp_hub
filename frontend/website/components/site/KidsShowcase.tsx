import type { CSSProperties, ReactNode } from "react";
import { ArrowRight, Hand, LayoutGrid, Play, type LucideIcon } from "lucide-react";
import { KIDS_ADDRESS, KIDS_URL } from "@/lib/product-demos";

/**
 * Kids Tutor, shown rather than described: the live app at kids.skolarbot.com,
 * in three real screenshots — its front door, the lesson picker and a letter
 * being traced.
 *
 * Every line of copy here is what those screens themselves say; nothing is
 * promised that a visitor cannot see in the app a click away. The section is
 * washed in the app's own sky so the pictures sit in the world they come from.
 *
 * The screenshots are in /public as kids-{home,lessons,trace}-{640,1280,1920}.webp,
 * cropped of browser chrome. Retake them from the live app when it changes.
 */
type Shot = { name: string; alt: string; width: number; height: number };

const shot = (s: Shot, sizes: string, eager = false) => (
  // eslint-disable-next-line @next/next/no-img-element
  <img
    src={`/${s.name}-1280.webp`}
    srcSet={`/${s.name}-640.webp 640w, /${s.name}-1280.webp 1280w, /${s.name}-1920.webp 1920w`}
    sizes={sizes}
    width={s.width}
    height={s.height}
    loading={eager ? "eager" : "lazy"}
    decoding="async"
    alt={s.alt}
    className="block h-auto w-full"
  />
);

const HOME: Shot = {
  name: "kids-home",
  alt: "The Kids Learning home page: “Learn to write, one letter at a time”, a Start learning button and the alphabet A to Z as coloured tiles",
  width: 1920,
  height: 875,
};

const STEPS: { n: number; title: string; body: string; points: string[]; Icon: LucideIcon; colour: string; shot: Shot }[] = [
  {
    n: 1,
    title: "Pick a lesson",
    body: "“What shall we learn?” — one big card per lesson, one big Start button. Nothing to read before a child can begin.",
    points: ["Letters — A to Z", "Numbers — 0 to 9", "Hindi — स्वर और व्यंजन"],
    Icon: LayoutGrid,
    colour: "#6D28D9",
    shot: {
      name: "kids-lessons",
      alt: "The lesson picker: “What shall we learn?” with Letters (A to Z), Numbers (0 to 9) and Hindi cards, each with a Start button",
      width: 1920,
      height: 1034,
    },
  },
  {
    n: 2,
    title: "Trace it with a finger",
    body: "Each one is the same game: follow the dots, in the order a hand actually writes them. Finish a letter and it earns its stars — and a word to go with it.",
    points: ["Up to three stars a letter", "A for Apple — a word and a picture with the letter", "Hear it, Try Again or go to the Next one"],
    Icon: Hand,
    colour: "#DB2777",
    shot: {
      name: "kids-trace",
      alt: "Tracing the letter A on a chalkboard: three stars earned, an apple with the word Apple, and Hear it, Try Again and Next buttons",
      width: 1920,
      height: 1058,
    },
  },
];

/** A screenshot in a rounded white tablet frame. */
function Device({ children, tilt = 0 }: { children: ReactNode; tilt?: number }) {
  return (
    <div
      className="overflow-hidden rounded-[22px] border-[6px] border-white bg-white shadow-[0_30px_60px_-24px_rgba(11,27,58,.45)] sm:rounded-[28px] sm:border-[10px]"
      style={tilt ? { transform: `rotate(${tilt}deg)` } : undefined}
    >
      <div className="overflow-hidden rounded-[14px] sm:rounded-[18px]">{children}</div>
    </div>
  );
}

function OpenApp({ label, className = "" }: { label: string; className?: string }) {
  return (
    <a
      href={KIDS_URL}
      target="_blank"
      rel="noreferrer"
      className={`sb-press inline-flex items-center gap-2 rounded-full bg-[#E0488B] px-7 py-3.5 text-[16px] font-bold text-white shadow-[0_6px_0_#B8306C,0_16px_30px_-10px_rgba(224,72,139,.7)] transition-transform hover:-translate-y-[2px] ${className}`}
    >
      <Play className="h-4 w-4 fill-current" />
      {label}
    </a>
  );
}

/** Starts a looping drift part-way through, so neighbours are out of step. */
const phase = (s: number) => ({ animationDelay: `${s}s` }) as CSSProperties;

export function KidsShowcase() {
  return (
    <section
      id="see-it"
      className="relative scroll-mt-24 overflow-hidden px-4 pb-16 pt-14 sm:px-8 lg:px-12 lg:pb-20"
      style={{ background: "linear-gradient(180deg,#7CC2F0 0%,#A9DDF7 45%,#DDF3FC 100%)" }}
    >
      {/* The app's own clouds and sun, drawn rather than pictured, drifting
          slowly — each on its own phase so they never move in step. */}
      <span aria-hidden className="sb-drift absolute -left-10 top-10 h-28 w-28 rounded-full bg-[#FBD54A] shadow-[0_0_60px_rgba(251,213,74,.7)] sm:h-36 sm:w-36" />
      <span aria-hidden className="sb-cloud absolute right-[6%] top-6 hidden h-[72px] w-40 sm:block">
        <span className="absolute bottom-0 left-0 h-12 w-40 rounded-full bg-white/90" />
        <span className="absolute left-[30px] top-0 h-16 w-16 rounded-full bg-white/90" />
      </span>
      <span aria-hidden className="sb-cloud absolute left-[14%] top-[46%] hidden h-9 w-28 rounded-full bg-white/80 lg:block" style={phase(-6)} />
      <span aria-hidden className="sb-cloud absolute right-[18%] top-[62%] hidden h-8 w-24 rounded-full bg-white/70 lg:block" style={phase(-10)} />

      <div className="relative mx-auto max-w-site-inner">
        <div className="mx-auto max-w-[760px] text-center">
          <p data-reveal="up" className="inline-flex rounded-full bg-white/85 px-4 py-1.5 text-[12px] font-bold uppercase tracking-[.14em] text-[#E0488B]">
            Live now at {KIDS_ADDRESS}
          </p>
          <h2 data-reveal="rise" data-reveal-delay="100" className="mt-5 text-balance text-[clamp(30px,4.6vw,56px)] font-extrabold leading-[1.05] tracking-[-.02em] text-white [text-shadow:0_4px_18px_rgba(11,60,110,.25)]">
            Learn to write, one letter at a time.
          </h2>
          <p data-reveal="up" data-reveal-delay="200" className="mx-auto mt-4 max-w-[560px] text-[16px] font-semibold leading-[1.55] text-white [text-shadow:0_2px_10px_rgba(11,60,110,.25)] sm:text-[17px]">
            Letters, numbers, Hindi and French &mdash; traced with a finger on the classroom tablet you already have.
          </p>
          <div data-reveal="up" data-reveal-delay="300" className="mt-7 flex flex-col items-center gap-3">
            <OpenApp label="Open Kids Learning" />
            <p className="text-[13px] font-semibold text-white/95">Free &middot; works offline &middot; nothing leaves the device</p>
          </div>
        </div>

        <div data-reveal="zoom" data-reveal-delay="150" className="mx-auto mt-12 max-w-[1080px]">
          <Device>{shot(HOME, "(max-width: 1120px) 100vw, 1080px", true)}</Device>
        </div>

        <div className="mt-16 flex flex-col gap-14 lg:mt-20 lg:gap-20">
          {STEPS.map((s, i) => (
            <div key={s.n} className="grid items-center gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-12">
              <div data-reveal={i % 2 ? "right" : "left"} className={i % 2 ? "lg:order-2" : ""}>
                <span
                  className="inline-flex items-center gap-2 rounded-full bg-white px-3.5 py-1.5 text-[13px] font-bold shadow-sm"
                  style={{ color: s.colour }}
                >
                  <span className="grid h-6 w-6 place-items-center rounded-full text-[12px] text-white" style={{ background: s.colour }}>
                    {s.n}
                  </span>
                  Step {s.n}
                </span>
                <h3 className="mt-4 flex items-center gap-3 text-[clamp(24px,2.8vw,36px)] font-extrabold tracking-[-.02em] text-[#13253F]">
                  <s.Icon className="h-7 w-7 shrink-0" style={{ color: s.colour }} strokeWidth={2.4} />
                  {s.title}
                </h3>
                <p className="mt-3 text-[15.5px] leading-[1.6] text-[#24405F]">{s.body}</p>
                <ul className="mt-5 flex flex-col gap-2.5">
                  {s.points.map((p, k) => (
                    <li key={p} data-reveal="up" data-reveal-delay={200 + k * 100} className="flex items-center gap-3 rounded-[14px] bg-white/80 px-4 py-2.5 text-[14.5px] font-semibold text-[#13253F]">
                      <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: s.colour }} />
                      {p}
                    </li>
                  ))}
                </ul>
              </div>
              <div data-reveal={i % 2 ? "left" : "right"} data-reveal-delay="150" className={i % 2 ? "lg:order-1" : ""}>
                <Device tilt={i % 2 ? -1 : 1}>{shot(s.shot, "(max-width: 1024px) 100vw, 680px")}</Device>
              </div>
            </div>
          ))}
        </div>

        <div data-reveal="rise" className="mt-16 flex flex-col items-center gap-3 text-center lg:mt-20">
          <p className="text-[clamp(20px,2.4vw,28px)] font-extrabold tracking-[-.01em] text-[#13253F]">
            Hand it to a child and press Start.
          </p>
          <OpenApp label="Start learning" />
          <a
            href="/book-demo"
            className="mt-1 inline-flex items-center gap-1.5 text-[14px] font-semibold text-[#1D4F91] hover:underline"
          >
            Or book a demo for your school <ArrowRight className="h-4 w-4" />
          </a>
        </div>
      </div>
    </section>
  );
}
