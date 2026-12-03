"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { ArrowLeft, ArrowRight, Check, GraduationCap, Presentation, School, UsersRound } from "lucide-react";
import { SectionHeading, Accent, Blue } from "@/components/site/SectionHeading";

/**
 * Benefits — four white role cards (Principal blue, Teachers purple, Students
 * green, Parents orange), each with a round outlined icon, a tinted label
 * pill, a two-tone headline and five checked points.
 *
 * From lg the four float on a ring: the active card faces the reader, the
 * next and previous stand to either side, set back and smaller, and the
 * fourth waits behind. Each turn swings the ring round, so the cards orbit
 * into place rather than slide; every card keeps a gentle bob over a glowing
 * orbit line. Moving the mouse onto a side card (or clicking it) brings it
 * round — on real movement only, so a card sliding in under a resting cursor
 * does not set the ring spinning. Below lg the same cards
 * are a centred horizontal track that slides to the active card, because a
 * ring of dense cards does not fit a phone. The dots and arrows drive both,
 * and it auto-advances until hovered or focused.
 */
const BENEFITS: {
  who: string; icon: LucideIcon; colour: string; grad: string; tint: string;
  hl1: string; hl2: string; pts: [string, string][];
}[] = [
  {
    who: "For Principal", icon: School, colour: "#1D6FE8", grad: "linear-gradient(135deg,#1D6FE8,#5B9BFF)", tint: "#EAF1FD",
    hl1: "Lead With Confidence.", hl2: "Decide With Intelligence.",
    pts: [
      ["AI Dashboard & Insights", "Real-time AI insights on academics, attendance, staff & finances."],
      ["Smart Decision Support", "Data-driven recommendations for better & faster decisions."],
      ["Financial Intelligence", "AI tracks fees, expenses & budgets with smart alerts & reports."],
      ["AI Alerts & Reminders", "Never miss important updates, deadlines or critical activities."],
      ["Principal AI Assistant", "Access school information instantly and make data-backed decisions."],
    ],
  },
  {
    who: "For Teachers", icon: Presentation, colour: "#7C3AED", grad: "linear-gradient(135deg,#7C3AED,#A78BFA)", tint: "#F3EEFD",
    hl1: "Smarter Teaching.", hl2: "Greater Impact.",
    pts: [
      ["AI-Powered Assessment", "AI checks quizzes & assignments, saves time & reduces workload."],
      ["Live Class Engagement", "Interactive tools, polls, quizzes & digital board for engaging classes."],
      ["Smart Insights", "AI analytics on student performance & engagement."],
      ["Communication Made Easy", "AI-powered messages, announcements & updates in one click."],
      ["Teacher Chat Assistant", "Quick AI help with classes, students, attendance and assignments."],
    ],
  },
  {
    who: "For Students", icon: GraduationCap, colour: "#16A34A", grad: "linear-gradient(135deg,#16A34A,#4ADE80)", tint: "#E9F8EF",
    hl1: "Smarter Learning.", hl2: "Stronger Future.",
    pts: [
      ["AI Chatbot", "Intelligent, real-time student support."],
      ["Live Classes", "Integrated virtual learning environment."],
      ["Early Warning", "Proactive identification of student risk."],
      ["My Assessments", "Centralized assessment & performance tracking."],
      ["Certificates", "Digital certificate management & access."],
    ],
  },
  {
    who: "For Parents", icon: UsersRound, colour: "#F26A21", grad: "linear-gradient(135deg,#F26A21,#FBBF24)", tint: "#FFF1E8",
    hl1: "Always Connected.", hl2: "Always A Step Ahead.",
    pts: [
      ["AI Progress Tracking", "Understand your child's strengths, improvements & learning behaviour."],
      ["Events & Calendar Updates", "Stay ahead of every school event, holiday and deadline."],
      ["360° Child Learning View", "All academic, co-curricular & learning activities at your fingertips."],
      ["Fees & Finance Management", "AI helps you track fees, dues & payments with smart reminders."],
      ["AI Parent Assistant", "Instant updates on your child's progress, attendance and activities."],
    ],
  },
];

const DWELL_MS = 4200;
const GAP = 16;

// The ring, by a card's place relative to the front one: 0 front, ±1 the
// sides, 2 behind. x is in card widths.
const RING: Record<number, { x: number; z: number; scale: number; o: number; blur: number }> = {
  0: { x: 0, z: 0, scale: 1, o: 1, blur: 0 },
  1: { x: 1.02, z: -150, scale: 0.9, o: 0.92, blur: 0 },
  2: { x: 0, z: -380, scale: 0.78, o: 0.3, blur: 2 },
};
const place = (n: number, i: number) => {
  const d = (((n - i) % 4) + 4) % 4; // 0..3
  return d === 3 ? -1 : d; // -1, 0, 1, 2
};

type Benefit = (typeof BENEFITS)[number];

/** A card's contents: icon and label, the two-tone headline, the five points. */
function cardBody(b: Benefit) {
  const Icon = b.icon;
  return (
    <>
      <span className="flex items-center gap-3">
        <span
          className="grid h-[58px] w-[58px] shrink-0 place-items-center rounded-full border"
          style={{ background: b.tint, borderColor: `${b.colour}66`, color: b.colour }}
        >
          <Icon className="h-7 w-7" strokeWidth={2} />
        </span>
        <span
          className="rounded-full px-4 py-[7px] text-[13.5px] font-medium uppercase tracking-[.06em] xl:text-[15px]"
          style={{ background: b.tint, color: b.colour }}
        >
          {b.who}
        </span>
      </span>

      <span className="mt-6 block text-center text-[18px] font-semibold leading-[1.25] text-black">
        {b.hl1}
        <span className="block" style={{ color: b.colour }}>{b.hl2}</span>
      </span>

      <span className="mt-6 flex flex-col gap-4">
        {b.pts.map(([t, d]) => (
          <span key={t} className="flex items-start gap-2">
            <span
              className="mt-[1px] grid h-5 w-5 shrink-0 place-items-center rounded-full text-white"
              style={{ background: b.grad }}
            >
              <Check className="h-3 w-3" strokeWidth={3.5} />
            </span>
            <span className="leading-tight">
              <span className="block text-[14px] font-medium text-black">{t}</span>
              <span className="mt-[2px] block text-[11px] capitalize leading-[1.35] text-[#374151]">{d}</span>
            </span>
          </span>
        ))}
      </span>
    </>
  );
}

export function Benefits() {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  // Card width + the viewport offset that centres card 0 on the mobile track.
  const [geo, setGeo] = useState({ step: 336, centre: 0 });
  const trackRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const track = trackRef.current;
      const card = track?.children[0] as HTMLElement | undefined;
      if (!track || !card) return;
      const viewport = track.parentElement?.clientWidth ?? 0;
      setGeo({ step: card.offsetWidth + GAP, centre: (viewport - card.offsetWidth) / 2 });
    };
    measure();
    const t = setTimeout(measure, 600);
    window.addEventListener("resize", measure);
    return () => {
      clearTimeout(t);
      window.removeEventListener("resize", measure);
    };
  }, []);

  useEffect(() => {
    if (paused) return;
    const id = setTimeout(() => setI((n) => (n + 1) % BENEFITS.length), DWELL_MS);
    return () => clearTimeout(id);
  }, [i, paused]);

  const go = (n: number) => setI((n + BENEFITS.length) % BENEFITS.length);

  // Hover to turn: a short dwell, so sweeping across the ring does not flick
  // through every card on the way.
  const hoverTimer = useRef<number | null>(null);
  const hoverTo = (n: number) => {
    if (hoverTimer.current !== null) return;
    hoverTimer.current = window.setTimeout(() => {
      hoverTimer.current = null;
      setI(n);
    }, 260);
  };
  const cancelHover = () => {
    if (hoverTimer.current !== null) window.clearTimeout(hoverTimer.current);
    hoverTimer.current = null;
  };
  useEffect(() => cancelHover, []);

  return (
    <section
      className="relative overflow-hidden bg-white py-[90px] lg:py-8"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <div className="relative mx-auto px-4 sm:px-8 lg:px-12">
        <SectionHeading
          eyebrow="Benefits"
          title={<>AI For Everyone In <Accent>The School.</Accent></>}
          subtitle={
            <>
              Skolar Bot Uses AI And Automation To Simplify Operations, <Blue>Support Teaching</Blue>, And{" "}
              <Blue>Improve Student Outcomes.</Blue>
            </>
          }
        />
      </div>

      {/* lg and up: the ring. */}
      <div data-reveal className="relative mx-auto mt-6 hidden h-[590px] max-w-site lg:block">
        {/* The orbit: a glowing ellipse the cards float above. */}
        <span
          aria-hidden
          className="absolute bottom-[2%] left-1/2 h-[100px] w-[74%] -translate-x-1/2 rounded-[50%] border-2 border-site-blue/25"
          style={{ boxShadow: "0 0 40px rgba(29,111,232,.18), inset 0 0 40px rgba(29,111,232,.12)" }}
        />
        <span
          aria-hidden
          className="absolute bottom-0 left-1/2 h-[60px] w-[46%] -translate-x-1/2 rounded-[50%] bg-site-blue/10 blur-2xl"
        />
        <div className="absolute inset-0 [perspective:1800px]">
          {BENEFITS.map((b, n) => {
            const d = place(n, i);
            const r = RING[Math.abs(d)]!;
            const on = d === 0;
            return (
              <div
                key={b.who}
                onMouseMove={on ? undefined : () => hoverTo(n)}
                onMouseLeave={cancelHover}
                className="absolute left-1/2 top-2 w-[460px] -translate-x-1/2 transition-[transform,opacity,filter] duration-[900ms] ease-[cubic-bezier(.3,.7,.2,1)]"
                style={{
                  transform: `translateX(calc(-50% + ${r.x * 460 * Math.sign(d)}px)) translateZ(${r.z}px) scale(${r.scale})`,
                  opacity: r.o,
                  filter: r.blur ? `blur(${r.blur}px)` : "none",
                  zIndex: 10 - Math.abs(d) * 3,
                }}
              >
                <button
                  type="button"
                  onClick={() => setI(n)}
                  aria-current={on}
                  tabIndex={on ? -1 : 0}
                  className="relative flex w-full flex-col justify-start rounded-[24px] border-2 bg-white px-5 pb-7 pt-5 text-left transition-[box-shadow,border-color] duration-500"
                  style={{
                    borderColor: on ? "#1D6FE8" : "transparent",
                    boxShadow: on ? "0 30px 70px rgba(29,111,232,.22)" : "0 14px 40px rgba(11,27,58,.12)",
                    animation: `sbDrift ${5 + n * 0.6}s ease-in-out ${n * 0.4}s infinite`,
                    // Larger type and icons than the phone cards: the ring has the room.
                    zoom: 1.12,
                  }}
                >
                  {cardBody(b)}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* Below lg: a track that slides to the active card. */}
      <div data-reveal className="relative mx-auto mt-12 max-w-site overflow-hidden lg:hidden">
        <div
          ref={trackRef}
          className="flex items-start pb-4 pt-2 transition-transform duration-700 ease-[cubic-bezier(.2,.8,.2,1)] [transform:translateX(var(--tx))]"
          style={{ gap: GAP, ["--tx" as string]: `${geo.centre - i * geo.step}px` }}
        >
          {BENEFITS.map((b, n) => {
            const on = n === i;
            return (
              <button
                key={b.who}
                type="button"
                onClick={() => setI(n)}
                aria-current={on}
                tabIndex={on ? -1 : 0}
                className="relative flex w-[min(340px,86vw)] shrink-0 flex-col justify-start rounded-[24px] border-2 bg-white px-5 pb-7 pt-5 text-left transition-[transform,box-shadow,border-color,opacity] duration-500 ease-[cubic-bezier(.2,.8,.2,1)]"
                style={{
                  borderColor: on ? "#1D6FE8" : "transparent",
                  boxShadow: on ? "0 20px 50px rgba(29,111,232,.14)" : "0 8px 30px rgba(11,27,58,.08)",
                  transform: on ? "translateY(-8px)" : "none",
                }}
              >
                {cardBody(b)}
              </button>
            );
          })}
        </div>
      </div>

      <div data-reveal className="relative mt-8 flex items-center justify-center gap-3 lg:mt-2">
        <div className="mr-2 flex items-center gap-[6px]">
          {BENEFITS.map((b, n) => (
            <button
              key={b.who}
              type="button"
              onClick={() => setI(n)}
              aria-label={`Show ${b.who}`}
              aria-current={n === i}
              className="h-[9px] rounded-full transition-all duration-[400ms]"
              style={{
                width: n === i ? 32 : 9,
                background: n === i ? "linear-gradient(90deg,#1D6FE8,#5B9BFF)" : "#C7DBF8",
              }}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => go(i - 1)}
          aria-label="Previous"
          className="grid h-11 w-11 place-items-center rounded-full border border-[#C7DBF8] bg-white text-[#475569] shadow-[0_4px_12px_rgba(29,111,232,.12)] transition-colors hover:bg-site-blue-tint"
        >
          <ArrowLeft className="h-5 w-5" strokeWidth={2.2} />
        </button>
        <button
          type="button"
          onClick={() => go(i + 1)}
          aria-label="Next"
          className="grid h-11 w-11 place-items-center rounded-full bg-gradient-to-br from-[#FF7A1A] to-[#FF5A00] text-white shadow-[0_10px_24px_rgba(255,90,0,.35)] transition-transform hover:-translate-y-[2px]"
        >
          <ArrowRight className="h-5 w-5" strokeWidth={2.5} />
        </button>
      </div>
    </section>
  );
}
