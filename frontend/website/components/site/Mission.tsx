"use client";

import { useEffect, useId, useRef, useState } from "react";
import { GraduationCap, Presentation, School, Users, type LucideIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { Eyebrow } from "@/components/site/SectionHeading";

/**
 * Mission statement, on a warm cream section: a centred "OUR MISSION"
 * eyebrow, then one large rounded scene. On the left of the scene, an AI
 * light bulb with dashed lines running to four floating audience chips; on
 * the right, the statement in a frosted-glass card, its accent phrase in
 * orange, with the dots that move between statements; along the bottom, the
 * four audiences in a frosted-glass bar.
 *
 * Behind it all, a photograph of a sunlit study, and at its desk the student
 * looking up at the bulb — a cut-out (the "Why Choose Us" picture with its
 * bubble and white ground removed).
 *
 * From lg the section fills the screen, content centred, so the next section
 * does not show along the bottom.
 *
 * Scrolling it into view floats the scene together: the bulb drops in, the
 * student rises, the chips float up one by one, the statement glides in from
 * the right and the audience bar rises last; the bulb and chips then keep a
 * gentle bob. It resets once the scene has left the screen, so it plays again
 * on the way back. Reduced motion shows it all in place, still.
 *
 * On a phone the chips and bulb stay in the scene, and the statement and the
 * audiences stack under it.
 */
const AUDIENCES: { title: string; line: [string, string]; Icon: LucideIcon; colour: string }[] = [
  { title: "For Schools", line: ["Smarter Management,", "Better Efficiency"], Icon: School, colour: "#1D6FE8" },
  { title: "For Teachers", line: ["Effortless Teaching,", "Stronger Impact"], Icon: Presentation, colour: "#7C3AED" },
  { title: "For Students", line: ["Personalized Learning,", "Brighter Future"], Icon: GraduationCap, colour: "#16A34A" },
  { title: "For Parents", line: ["Stay Connected,", "Always Informed"], Icon: Users, colour: "#F26A21" },
];

/**
 * What the dots move between.
 *
 * The first is the mission as the site has always stated it. The other three
 * are composed from this section's own audience promises — the lines already
 * in AUDIENCES — rather than written fresh: new claims about what the product
 * does for a school are the business's to make, not this file's. Replace the
 * wording here when the approved copy exists; nothing else has to change.
 */
const STATEMENTS: { lead: string; accent: string; tail: string }[] = [
  {
    lead: "To Empower Schools And Every Learner With ",
    accent: "AI Technology",
    tail: " That Simplifies Operations, Enhances Learning, And Inspires Progress For All.",
  },
  {
    lead: "For Schools — ",
    accent: "Smarter Management",
    tail: " And Better Efficiency, With Admissions, Fees, Attendance And Staff On One Connected Platform.",
  },
  {
    lead: "For Teachers — ",
    accent: "Effortless Teaching",
    tail: " And Stronger Impact, With Lessons, Marking And Timetables Prepared For You.",
  },
  {
    lead: "For Students And Parents — ",
    accent: "Personalized Learning",
    tail: " And A Family That Stays Connected, Always Informed And Always Ahead.",
  },
];

/** How long each statement is held before the next one. */
const DWELL_MS = 7000;

// Where the chips float, as % of the scene, and where their line meets them.
const CHIPS: { a: number; left: string; top: string; end: [number, number] }[] = [
  { a: 0, left: "7%", top: "14%", end: [18.3, 18.6] }, // Schools: its right edge
  { a: 1, left: "3.5%", top: "31%", end: [15.4, 35.5] }, // Teachers: its right edge
  { a: 2, left: "35%", top: "16%", end: [35, 20.5] }, // Students: its left edge
  { a: 3, left: "38.5%", top: "33%", end: [38.5, 37.5] }, // Parents: its left edge
];
const BULB: [number, number] = [27.5, 17];
// Where the lines leave the bulb: just under its glass.
const BULB_FOOT: [number, number] = [27.5, 23];

// Dividers between the bottom bar's cells: none on a phone (one column), a
// left rule from sm (two columns, second in each row) and on every cell after
// the first from xl (four across).
const DIVIDERS = ["", "sm:border-l", "xl:border-l", "sm:border-l"];

const GLASS =
  "border border-white/70 bg-white/55 shadow-[inset_0_1px_0_rgba(255,255,255,.8),0_20px_50px_-12px_rgba(120,72,20,.25)] backdrop-blur-xl";

/**
 * True while `ref` is on screen; false again only once it has fully left.
 *
 * The threshold is how much of the scene has to be showing before it floats
 * together. At 0.2 that was a fifth of a section which is itself a whole
 * screen — a couple of hundred pixels — so the bulb, the student and the
 * chips had all finished arriving before the section was properly in view.
 */
function useInView<T extends Element>(threshold = 0.35) {
  const ref = useRef<T>(null);
  const [inView, setInView] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      setInView(true);
      return;
    }
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e) return;
        if (e.intersectionRatio >= threshold) setInView(true);
        else if (!e.isIntersecting) setInView(false);
      },
      { threshold: [0, threshold] },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);
  return [ref, inView] as const;
}

/**
 * A layer the size of its parent that floats its contents into place: from
 * `from` (a transform) and transparent, to rest, after `delay` ms. The layer
 * itself lets clicks through; its children take them.
 */
function Float({ on, from, delay, className = "", children }: { on: boolean; from: string; delay: number; className?: string; children: ReactNode }) {
  return (
    <div
      className={`pointer-events-none absolute inset-0 [&>*]:pointer-events-auto ${className}`}
      style={{
        opacity: on ? 1 : 0,
        transform: on ? "none" : from,
        transition: on
          ? `opacity .8s ease ${delay}ms, transform 1.1s cubic-bezier(.2,.8,.2,1) ${delay}ms`
          : "opacity .3s ease, transform .3s ease",
      }}
    >
      {children}
    </div>
  );
}

/** The AI light bulb, glowing, with rays. */
function Bulb({ style }: { style: CSSProperties }) {
  // Its own gradient id: two bulbs render (phone and desktop), and a shared id
  // would resolve to whichever is hidden.
  const grad = `ms-bulb-${useId().replace(/:/g, "")}`;
  return (
    <div aria-hidden className="absolute w-[9%] min-w-[64px] -translate-x-1/2 -translate-y-1/2" style={style}>
      <span className="absolute inset-[-30%] rounded-full bg-[#FFC53D]/40 blur-2xl" />
      <svg viewBox="0 0 100 120" className="relative w-full drop-shadow-[0_8px_16px_rgba(242,140,20,.45)]" style={{ animation: "sbDrift 5s ease-in-out infinite" }}>
        <defs>
          <radialGradient id={grad} cx=".45" cy=".4" r=".6">
            <stop offset="0" stopColor="#FFF4B8" />
            <stop offset=".55" stopColor="#FFC83D" />
            <stop offset="1" stopColor="#F59E0B" />
          </radialGradient>
        </defs>
        {[-60, -30, 0, 30, 60, 90, -90].map((deg) => (
          <line
            key={deg}
            x1="50" y1="-2" x2="50" y2="8"
            stroke="#F59E0B" strokeWidth="5" strokeLinecap="round"
            transform={`rotate(${deg} 50 45)`}
          />
        ))}
        <path d="M50 14 C 28 14 16 30 16 46 C 16 60 26 68 32 76 L 32 86 L 68 86 L 68 76 C 74 68 84 60 84 46 C 84 30 72 14 50 14 Z" fill={`url(#${grad})`} />
        <text x="50" y="58" textAnchor="middle" fontSize="26" fontWeight="800" fill="#FFFFFF" fontFamily="inherit">AI</text>
        <rect x="33" y="88" width="34" height="8" rx="3" fill="#2563EB" />
        <rect x="35" y="98" width="30" height="7" rx="3" fill="#1D4ED8" />
        <rect x="40" y="107" width="20" height="6" rx="3" fill="#1E3A8A" />
      </svg>
    </div>
  );
}

export function Mission() {
  const [at, setAt] = useState(0);
  // Set once the reader has chosen a statement: an auto-advance that carries on
  // taking the page away from them is worse than one that stops.
  const [held, setHeld] = useState(false);

  useEffect(() => {
    if (held) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const id = setInterval(() => setAt((i) => (i + 1) % STATEMENTS.length), DWELL_MS);
    return () => clearInterval(id);
  }, [held]);

  const s = STATEMENTS[at]!;
  const [scene, sceneIn] = useInView<HTMLDivElement>(0.25);
  const [stack, stackIn] = useInView<HTMLDivElement>(0.15);

  const statement = (
    <div className={`relative min-w-0 rounded-[26px] px-6 py-7 sm:px-9 sm:py-9 ${GLASS}`}>
      <span aria-hidden className="block h-[5px] w-11 rounded-full bg-[#FF5A00]" />
      {/* Sized to the LONGEST statement, so the card keeps one height across
          all four and nothing under it moves. */}
      <h2
        key={at}
        className="mt-5 min-h-[6.2em] text-[clamp(22px,2.2vw,36px)] font-semibold leading-[1.24] tracking-[-.01em] text-black [text-wrap:balance] motion-safe:[animation:sbTypeIn_.5s_ease-out_both]"
      >
        {s.lead}
        <span className="text-[#FF5A00]">{s.accent}</span>
        {s.tail}
      </h2>

      {/* Which statement is showing, and a way to pick one. */}
      <div className="mt-6 flex items-center gap-2" role="tablist" aria-label="Mission statements">
        {STATEMENTS.map((x, i) => (
          <button
            key={x.accent}
            type="button"
            role="tab"
            aria-selected={i === at}
            aria-label={`Statement ${i + 1} of ${STATEMENTS.length}`}
            onClick={() => {
              setAt(i);
              setHeld(true);
            }}
            className={`h-[6px] rounded-full transition-all duration-300 ${
              i === at ? "w-9 bg-[#FF5A00]" : "w-[6px] bg-[#FF5A00]/30 hover:bg-[#FF5A00]/60"
            }`}
          />
        ))}
      </div>
    </div>
  );

  const audiences = (
    <div className={`grid grid-cols-1 overflow-hidden rounded-[22px] sm:grid-cols-2 xl:grid-cols-4 ${GLASS}`}>
      {AUDIENCES.map((a, i) => (
        <div key={a.title} className={`flex items-center gap-4 border-white/70 px-5 py-4 ${DIVIDERS[i] ?? ""}`}>
          <span
            className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-white shadow-[0_8px_18px_-6px_rgba(11,27,58,.25)]"
            style={{ color: a.colour, boxShadow: `inset 0 0 0 6px ${a.colour}14, 0 8px 18px -6px ${a.colour}66` }}
          >
            <a.Icon className="h-6 w-6" strokeWidth={2} />
          </span>
          <span className="min-w-0">
            <span className="block text-[17px] font-semibold leading-tight text-black">{a.title}</span>
            <span className="mt-1 block text-[13px] leading-[1.3] text-black/70">
              {a.line[0]}
              <br />
              {a.line[1]}
            </span>
          </span>
        </div>
      ))}
    </div>
  );

  return (
    <section
      className="px-4 pb-14 pt-8 sm:px-8 lg:flex lg:min-h-screen lg:flex-col lg:justify-center lg:px-12 lg:py-8"
      style={{ background: "linear-gradient(180deg,#FFF7E3 0%,#FDF0D2 100%)" }}
    >
      <div className="mx-auto w-full max-w-site">
        <div data-reveal className="text-center">
          <Eyebrow>Our Mission</Eyebrow>
        </div>

        <div
          data-reveal
          className="relative mt-6 overflow-hidden rounded-[30px] shadow-[0_40px_90px_-30px_rgba(120,72,20,.45)]"
        >
          {/* The backdrop: a sunlit study — shelves, lamp, window, and a desk
              with a plant, pencils and books — the student sits at. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/mission-room.webp"
            srcSet="/mission-room-960.webp 960w, /mission-room.webp 1779w"
            sizes="(min-width: 1024px) 90vw, 100vw"
            alt=""
            aria-hidden
            loading="lazy"
            decoding="async"
            // Toned down, so the student, bulb, chips and text sit in front of it.
            className="absolute inset-0 h-full w-full object-cover object-center [filter:brightness(.8)_saturate(.85)]"
          />

          {/* The scene: bulb and chips on the left, statement on the right. */}
          <div ref={scene} className="relative aspect-[4/3] w-full sm:aspect-[16/10] lg:aspect-auto lg:min-h-[640px]">
            <Float on={sceneIn} from="translateY(-10px)" delay={700}>
            {/* Chips, lines and dots from lg; on a phone the four would pile up, and
                the bar under the scene names the same four. */}
            <svg aria-hidden className="absolute inset-0 hidden h-full w-full lg:block" viewBox="0 0 100 100" preserveAspectRatio="none">
              {CHIPS.map((c) => (
                <path
                  key={c.a}
                  d={`M${BULB_FOOT[0]} ${BULB_FOOT[1]} Q ${(BULB_FOOT[0] + c.end[0]) / 2} ${Math.max(BULB_FOOT[1], c.end[1]) + 3} ${c.end[0]} ${c.end[1]}`}
                  fill="none"
                  stroke={AUDIENCES[c.a]!.colour}
                  strokeWidth="2"
                  strokeDasharray="4 5"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
            </svg>
            {/* The dot where each line meets its chip — HTML, so it stays round
                however the scene is stretched. */}
            {CHIPS.map((c) => (
              <span
                key={`d${c.a}`}
                aria-hidden
                className="absolute z-10 hidden h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white lg:block"
                style={{ left: `${c.end[0]}%`, top: `${c.end[1]}%`, background: AUDIENCES[c.a]!.colour }}
              />
            ))}
            </Float>
            {/* The student, under the bulb: below it and the chips, above the backdrop. */}
            <Float on={sceneIn} from="translateY(60px)" delay={100}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/mission-boy.webp"
              srcSet="/mission-boy-520.webp 520w, /mission-boy.webp 950w"
              sizes="(min-width: 1024px) 36vw, 60vw"
              alt="A student at his laptop, looking up and thinking"
              loading="lazy"
              decoding="async"
              className="absolute left-1/2 top-[30%] w-[58%] -translate-x-1/2 drop-shadow-[0_24px_30px_rgba(120,72,20,.25)] lg:left-[9.5%] lg:top-[29%] lg:w-[34%] lg:translate-x-0"
            />
            </Float>
            <Float on={sceneIn} from="translateY(-70px) scale(.7)" delay={0}>
            <div className="hidden lg:block">
              <Bulb style={{ left: `${BULB[0]}%`, top: `${BULB[1]}%` }} />
            </div>
            <div className="lg:hidden">
              <Bulb style={{ left: "50%", top: "15%" }} />
            </div>
            </Float>
            {CHIPS.map((c, i) => {
              const a = AUDIENCES[c.a]!;
              return (
                <Float key={c.a} on={sceneIn} from="translateY(46px)" delay={300 + i * 130}>
                <div
                  className="absolute hidden items-center gap-3 rounded-[16px] border border-white/80 bg-white/85 py-2 pl-2 pr-5 text-[clamp(11px,1vw,16px)] font-semibold text-black shadow-[0_14px_30px_-10px_rgba(80,48,10,.35)] backdrop-blur-md lg:flex"
                  style={{ left: c.left, top: c.top, animation: `sbDrift 6s ease-in-out ${i * 0.7}s infinite` }}
                >
                  <span
                    className="grid h-[2.6em] w-[2.6em] place-items-center rounded-[12px]"
                    style={{ background: `${a.colour}1F`, color: a.colour }}
                  >
                    <a.Icon className="h-[1.4em] w-[1.4em]" strokeWidth={2.2} />
                  </span>
                  {a.title}
                </div>
                </Float>
              );
            })}

            {/* From lg the statement floats in the scene, with the bar along its foot. */}
            <Float on={sceneIn} from="translateX(70px)" delay={350}>
              <div className="absolute right-[3%] top-[11%] hidden w-[38%] lg:block">{statement}</div>
            </Float>
            <Float on={sceneIn} from="translateY(50px)" delay={650}>
              <div className="absolute inset-x-[2%] bottom-[4%] hidden lg:block">{audiences}</div>
            </Float>
          </div>
        </div>

        {/* Below lg they stack under the scene. */}
        <div ref={stack} className="mt-5 grid gap-5 lg:hidden">
          <div
            style={{
              opacity: stackIn ? 1 : 0,
              transform: stackIn ? "none" : "translateY(40px)",
              transition: "opacity .7s ease, transform .9s cubic-bezier(.2,.8,.2,1)",
            }}
          >
            {statement}
          </div>
          <div
            style={{
              opacity: stackIn ? 1 : 0,
              transform: stackIn ? "none" : "translateY(40px)",
              transition: "opacity .7s ease .15s, transform .9s cubic-bezier(.2,.8,.2,1) .15s",
            }}
          >
            {audiences}
          </div>
        </div>
      </div>
    </section>
  );
}
