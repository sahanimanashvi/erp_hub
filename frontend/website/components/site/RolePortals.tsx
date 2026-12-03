"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRight, BarChart3, ChevronRight, Bell, BookOpen, CalendarCheck, CalendarDays, CalendarOff,
  ClipboardCheck, ClipboardList, FileText, GraduationCap, IndianRupee, LayoutDashboard,
  MessageCircleMore, Presentation, School, Settings, TrendingUp, UserRound, Users,
  UsersRound, Wallet,
} from "lucide-react";
import { SectionHeading, Accent, Blue } from "@/components/site/SectionHeading";

/**
 * "One login for every role" — the Skolar UI light layout.
 *
 * Left: the four roles as tabs in one white tray — a square tinted icon, the
 * role name in its colour and a round arrow; the active tab takes its colour's
 * tint and border and a solid arrow.
 *
 * Right: that portal as a window — a blue header (role, tagline, the role's
 * icon drawn large and faint, a handwritten note), then the portal's own
 * sidebar beside its tools as cards. Picking a sidebar item lights its card
 * (and hovering a card lights its item); every card opens the portal in the
 * live demo, as the footer button does.
 *
 * Auto-advance shows the breadth of four portals without asking for clicks. It
 * pauses on hover/focus and stops for good once a tab is clicked — a carousel
 * that keeps moving after someone has chosen is fighting them.
 */
type Item = readonly [LucideIcon, string, string];

const ROLES: readonly {
  name: string; short: string; icon: LucideIcon; tagline: string; note: [string, string]; blurb: string;
  colour: string; grad: string; deep: string; tint: string; glow: string; items: readonly Item[];
}[] = [
  {
    name: "Principal Login", short: "Principal portal", icon: School,
    tagline: "Complete Control. Smarter Decisions.", note: ["Your School", "At A Glance"],
    blurb: "Run admissions, fees, staff, reports and the whole school from one place.",
    deep: "linear-gradient(120deg,#083FB0 0%,#0A55EB 45%,#3F86FF 100%)",
    colour: "#1D6FE8", grad: "linear-gradient(135deg,#1D6FE8,#5B9BFF)", tint: "#EAF1FD", glow: "rgba(29,111,232,.35)",
    items: [
      [BarChart3, "Dashboard & Analytics", "Get real-time insights and school performance at a glance."],
      [Users, "Student Management", "Manage admissions, student records, attendance & more."],
      [UserRound, "Staff Management", "Manage teachers, staff records, roles & permissions."],
      [IndianRupee, "Fees Management", "Track fee collections, dues, refunds & financial reports."],
      [FileText, "Reports & Insights", "Access detailed reports for smarter decision-making."],
      [MessageCircleMore, "Communication", "Send announcements and messages to staff, students & parents."],
      [Settings, "Settings & Configuration", "Manage school settings, academic years and system preferences."],
    ],
  },
  {
    name: "Teachers Login", short: "Teachers portal", icon: Presentation,
    tagline: "Teach. Track. Transform.", note: ["Your Classroom", "Simplified"],
    blurb: "Take attendance, set homework, track performance and talk to parents in one place.",
    deep: "linear-gradient(120deg,#4C1D95 0%,#6D28D9 45%,#9D6BF5 100%)",
    colour: "#7C3AED", grad: "linear-gradient(135deg,#7C3AED,#A78BFA)", tint: "#F3EEFD", glow: "rgba(124,58,237,.35)",
    items: [
      [LayoutDashboard, "My Dashboard", "View today's schedule, classes and important updates."],
      [CalendarCheck, "Attendance Management", "Mark attendance and track student participation."],
      [CalendarDays, "Time Table", "View class time table and schedule updates."],
      [TrendingUp, "Student Performance", "Monitor student assignments, exams and performance."],
      [ClipboardList, "Assignment & Homework", "Create, assign and evaluate homework & assignments."],
      [MessageCircleMore, "Communication", "Send messages and communicate with students & parents."],
      [CalendarOff, "Leave Management", "Apply for leave and track approval status."],
    ],
  },
  {
    name: "Students Login", short: "Students portal", icon: GraduationCap,
    tagline: "Learn. Grow. Achieve.", note: ["Your Learning", "Journey Starts Here"],
    blurb: "Access all your learning tools, assignments, exams and more in one place.",
    deep: "linear-gradient(120deg,#0B5E37 0%,#15803D 45%,#2FA866 100%)",
    colour: "#16A34A", grad: "linear-gradient(135deg,#16A34A,#4ADE80)", tint: "#E9F8EF", glow: "rgba(22,163,74,.35)",
    items: [
      [LayoutDashboard, "My Dashboard", "View your timetable, attendance and important notifications."],
      [CalendarCheck, "Attendance", "Mark & view your attendance record and history."],
      [CalendarDays, "Time Table", "Check class schedule and upcoming exams."],
      [BookOpen, "Assignments", "View and submit assignments online."],
      [ClipboardCheck, "Exam & Results", "Check exam schedule, results and performance."],
      [Wallet, "Fee Details", "View fee payments, dues and receipts."],
      [Bell, "Notifications", "Stay updated with important announcements."],
    ],
  },
  {
    name: "Parents Login", short: "Parents portal", icon: UsersRound,
    tagline: "Stay Connected. Stay Informed.", note: ["Your Child", "Always In View"],
    blurb: "Follow your child's attendance, homework, results and fees in one place.",
    deep: "linear-gradient(120deg,#B4400A 0%,#E8621C 45%,#F59E0B 100%)",
    colour: "#F26A21", grad: "linear-gradient(135deg,#F26A21,#FBBF24)", tint: "#FFF1E8", glow: "rgba(242,106,33,.35)",
    items: [
      [LayoutDashboard, "Child Dashboard", "Get an overview of your child's academic activity."],
      [CalendarCheck, "Attendance", "Track your child's attendance and punctuality."],
      [CalendarDays, "Time Table", "View your child's class timetable and schedule."],
      [TrendingUp, "Performance", "Check assignments, exams and academic progress."],
      [Wallet, "Fees & Payments", "View fee details, payments and due amounts."],
      [MessageCircleMore, "Communication", "Connect with teachers and school administration."],
      [Bell, "Notifications", "Receive important updates and announcements."],
    ],
  },
];

// Soft tints for the tool icons, cycled so the list reads as varied rather
// than seven identical squares.
const ICON_TINTS = [
  ["#EAF1FD", "#1D6FE8"], ["#E9F8EF", "#16A34A"], ["#F3EEFD", "#7C3AED"],
  ["#FFF1E8", "#F26A21"], ["#FDECEF", "#E11D48"], ["#EAF1FD", "#1D6FE8"], ["#EEF0F6", "#475569"],
] as const;

const DWELL_MS = 5200;
const HAND = "[font-family:'Segoe_Print','Bradley_Hand','Comic_Sans_MS',cursive]";

/**
 * The section's backdrop: a photograph of a mountain valley at sunrise,
 * covering the section (lazy — it is well below the fold). A white veil,
 * strongest in the middle and at the top, keeps the heading and the glass
 * panels readable over it.
 */
function MountainScene() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/roles-mountains-1676.webp"
        srcSet="/roles-mountains-960.webp 960w, /roles-mountains-1676.webp 1676w"
        sizes="100vw"
        alt=""
        loading="lazy"
        decoding="async"
        className="h-full w-full object-cover object-center"
      />
      <div
        className="absolute inset-0"
        style={{
          background:
            "linear-gradient(180deg,rgba(255,255,255,.55) 0%,rgba(255,255,255,.15) 30%,rgba(255,255,255,0) 60%,rgba(255,255,255,.2) 100%), radial-gradient(ellipse 60% 45% at 50% 22%,rgba(255,255,255,.55),rgba(255,255,255,0) 70%)",
        }}
      />
    </div>
  );
}

/** The header's picture: layered hills rising to a peak, with the role's icon on top. */
function PeakArt({ Icon }: { Icon: LucideIcon }) {
  return (
    <div aria-hidden className="pointer-events-none absolute bottom-0 right-[18%] hidden h-full w-[300px] sm:block">
      <svg className="absolute inset-0 h-full w-full" viewBox="0 0 300 120" preserveAspectRatio="xMidYMax meet">
        <path d="M0 120 L60 80 L110 96 L170 60 L230 90 L300 70 L300 120 Z" fill="#FFFFFF" opacity=".12" />
        <path d="M60 120 L130 58 L150 40 L172 58 L240 120 Z" fill="#FFFFFF" opacity=".22" />
        <path d="M138 52 L150 40 L162 52 L154 50 L150 46 L146 50 Z" fill="#FFFFFF" opacity=".7" />
        <path d="M20 120 L90 100 L160 110 L230 96 L300 110 L300 120 Z" fill="#FFFFFF" opacity=".16" />
      </svg>
      <Icon className="absolute left-1/2 top-[6%] h-[46px] w-[46px] -translate-x-1/2 text-white drop-shadow-[0_6px_10px_rgba(0,0,0,.25)]" strokeWidth={1.8} />
    </div>
  );
}

export function RolePortals() {
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [chosen, setChosen] = useState(false);
  const [pick, setPick] = useState(0);
  // On a laptop the tabs and panel are taller than the window leaves under the
  // nav and heading, so from lg up they scale down (never up) to fit it.
  const grid = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState({ scale: 1, height: 0 });

  useEffect(() => {
    const measure = () => {
      const el = grid.current;
      const section = el?.closest("section");
      if (!el || !section) return;
      if (window.innerWidth < 1024) {
        setFit({ scale: 1, height: 0 });
        return;
      }
      // Layout sizes, untouched by the scale transform.
      const natural = el.offsetHeight;
      let top = 0;
      for (let n: HTMLElement | null = el; n && n !== section; n = n.offsetParent as HTMLElement | null) top += n.offsetTop;
      const room = window.innerHeight - 72 /* nav */ - top - 24 /* air below */;
      const scale = Math.max(0.6, Math.min(1, room / natural));
      setFit({ scale, height: natural * scale });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (grid.current) ro.observe(grid.current);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  useEffect(() => {
    if (paused || chosen) return;
    const id = setTimeout(() => setActive((r) => (r + 1) % ROLES.length), DWELL_MS);
    return () => clearTimeout(id);
  }, [active, paused, chosen]);

  // A new portal opens on its first tool.
  useEffect(() => setPick(0), [active]);

  // noUncheckedIndexedAccess types an array lookup as possibly-undefined.
  const role = ROLES[active] ?? ROLES[0];
  if (!role) return null;
  const RoleIcon = role.icon;

  // Tilt a tab towards the cursor (up to 7deg each way); none under reduced motion.
  const tilt = (e: MouseEvent<HTMLButtonElement>) => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const el = e.currentTarget;
    const r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - 0.5;
    const y = (e.clientY - r.top) / r.height - 0.5;
    el.style.setProperty("--rx", `${(-y * 7).toFixed(2)}deg`);
    el.style.setProperty("--ry", `${(x * 7).toFixed(2)}deg`);
  };
  const untilt = (e: MouseEvent<HTMLButtonElement>) => {
    e.currentTarget.style.setProperty("--rx", "0deg");
    e.currentTarget.style.setProperty("--ry", "0deg");
  };

  // Alternate the two identical slide-in keyframes so a re-render with the
  // same name does not skip the animation.
  const panelAnim = active % 2 === 0 ? "sbIn1" : "sbIn2";

  return (
    <section
      id="roles"
      className="relative overflow-hidden bg-[#DCE9F8] px-4 pb-[80px] pt-8 sm:px-8 lg:flex lg:min-h-screen lg:flex-col lg:justify-center lg:px-12 lg:pb-8"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocusCapture={() => setPaused(true)}
      onBlurCapture={() => setPaused(false)}
    >
      <MountainScene />

      {/* From lg the section is at least a screen tall, content centred, so
          the next section does not show along the bottom while this one is read. */}
      <div className="relative mx-auto w-full max-w-site-inner">
        <div className="[&_h2+p]:mt-2 [&_h2]:mt-4">
          <SectionHeading
            eyebrow="Core Features"
            tone="blue"
            title={
              <>
                One Login For <span className="text-site-blue">Every Role</span>
                <Accent>.</Accent>
              </>
            }
            subtitle={<>Role Based Tools To Simplify Operations And <Blue>Empower Every Stakeholder</Blue> In Your School.</>}
          />
        </div>

        {/* The reveal is on the wrapper, so its slide does not fight the scale. */}
        <div data-reveal className="mt-10" style={fit.height ? { height: fit.height } : undefined}>
        <div
          ref={grid}
          className="grid items-start gap-6 lg:grid-cols-[minmax(300px,410px)_minmax(0,1fr)]"
          style={fit.scale < 1 ? { transform: `scale(${fit.scale})`, transformOrigin: "top center" } : undefined}
        >
          {/* Tabs — a two-up grid on narrow screens so the panel stays near the
              fold, a column on desktop. */}
          <div className="relative">
            <div
              role="tablist"
              aria-label="Role portals"
              className="grid grid-cols-1 gap-4 rounded-[28px] border border-white/70 bg-white/35 p-3 shadow-[inset_0_1px_0_rgba(255,255,255,.8),0_2px_6px_rgba(11,27,58,.05),0_30px_70px_-10px_rgba(11,27,58,.25)] backdrop-blur-md sm:grid-cols-2 lg:grid-cols-1 lg:p-4"
            >
              {ROLES.map((r, i) => {
                const on = i === active;
                const Icon = r.icon;
                return (
                  <button
                    key={r.name}
                    role="tab"
                    aria-selected={on}
                    onClick={() => {
                      setActive(i);
                      setChosen(true);
                    }}
                    onMouseMove={tilt}
                    onMouseLeave={untilt}
                    // A raised key: light top edge, a darker lip along the bottom,
                    // and a stacked shadow; the active one stands higher in its
                    // own colour. Hovering tilts it towards the cursor.
                    className="relative flex items-center gap-3 overflow-hidden rounded-[18px] border-2 px-3 py-3 text-left transition-[transform,box-shadow,background,border-color] duration-300 ease-[cubic-bezier(.2,.8,.2,1)] sm:gap-4 sm:px-4 sm:py-4"
                    style={{
                      background: on ? `linear-gradient(180deg,#FFFFFF -40%,${r.tint} 100%)` : "linear-gradient(180deg,rgba(255,255,255,.92) 0%,rgba(247,249,253,.82) 100%)",
                      borderColor: on ? `${r.colour}99` : "rgba(255,255,255,.9)",
                      boxShadow: on
                        ? `inset 0 1px 0 #fff, inset 0 -4px 0 ${r.colour}2e, 0 3px 6px ${r.colour}22, 0 16px 30px -8px ${r.colour}66, 0 30px 50px -24px ${r.colour}80`
                        : "inset 0 1px 0 #fff, inset 0 -3px 0 rgba(11,27,58,.06), 0 2px 4px rgba(11,27,58,.06), 0 12px 24px -8px rgba(11,27,58,.16), 0 26px 40px -22px rgba(29,111,232,.30)",
                      transform: `perspective(700px) rotateX(var(--rx,0deg)) rotateY(var(--ry,0deg)) translateY(${on ? -3 : 0}px)`,
                    }}
                  >
                    <span
                      className="grid h-12 w-12 shrink-0 place-items-center rounded-[14px] sm:h-[60px] sm:w-[60px]"
                      style={{
                        background: on ? "linear-gradient(145deg,#FFFFFF,#F4F7FC)" : `linear-gradient(145deg,#FFFFFF -30%,${r.tint} 70%)`,
                        color: r.colour,
                        boxShadow: `inset 0 1px 0 #fff, inset 0 -2px 0 ${r.colour}1f, 0 6px 14px -4px ${r.colour}55`,
                      }}
                    >
                      <Icon className="h-6 w-6 sm:h-7 sm:w-7" strokeWidth={2} />
                    </span>
                    <span className="min-w-0 flex-1 leading-tight">
                      <span className="block text-[18px] font-semibold tracking-[-.01em] sm:text-[21px]" style={{ color: i === 0 ? "#0B1B3A" : r.colour }}>
                        {r.name}
                      </span>
                      <span className="mt-[4px] block text-[12.5px] font-medium text-[#334155] sm:text-[13.5px]">{r.tagline}</span>
                    </span>
                    <span
                      className="grid h-10 w-10 shrink-0 place-items-center rounded-full sm:h-[46px] sm:w-[46px]"
                      style={
                        on
                          ? { background: r.grad, color: "#fff", boxShadow: `inset 0 1px 0 rgba(255,255,255,.45), inset 0 -3px 0 rgba(0,0,0,.14), 0 10px 20px -4px ${r.glow}` }
                          : {
                              background: "linear-gradient(180deg,#FFFFFF,#F5F7FB)",
                              color: r.colour,
                              border: `1.5px solid ${r.colour}55`,
                              boxShadow: `inset 0 -2px 0 ${r.colour}1a, 0 6px 12px -4px ${r.colour}40`,
                            }
                      }
                    >
                      <ArrowRight className="h-5 w-5" strokeWidth={2.5} />
                    </span>
                    {/* Progress bar keyed to `active` so it restarts each tab;
                        it fills only while the carousel is actually running. */}
                    {on && (
                      <span
                        key={`${active}-${paused || chosen ? "hold" : "run"}`}
                        className="absolute bottom-0 left-0 h-[3px] w-full origin-left"
                        style={{
                          background: r.grad,
                          opacity: paused || chosen ? 0 : 0.6,
                          animation: paused || chosen ? "none" : `sbGrow ${DWELL_MS}ms linear both`,
                        }}
                      />
                    )}
                  </button>
                );
              })}
            </div>

          </div>

          {/* The portal window */}
          <div className="min-w-0 overflow-hidden rounded-[26px] border border-white/70 bg-white/80 shadow-[0_34px_80px_-10px_rgba(11,27,58,.35)] backdrop-blur-md">
            <div className="relative overflow-hidden px-6 pb-6 pt-6 text-white transition-[background] duration-500 sm:px-8" style={{ background: role.deep }}>
              <span aria-hidden className="absolute -right-[60px] -top-[80px] h-[220px] w-[220px] rounded-full bg-white/[.08]" />
              <PeakArt Icon={RoleIcon} />
              <div key={active} className="relative" style={{ animation: `${panelAnim} .55s cubic-bezier(.2,.8,.2,1) both` }}>
                <p className="mb-1 text-[12px] font-medium uppercase tracking-[.22em] opacity-95 sm:text-[13px]">{role.name}</p>
                <h3 className="text-[clamp(22px,2.3vw,32px)] font-semibold leading-[1.15] tracking-[-.01em]">{role.tagline}</h3>
                <p className="mt-2 max-w-[520px] text-[13.5px] leading-[1.45] text-white/85">{role.blurb}</p>
              </div>
              <div aria-hidden className={`absolute right-6 top-1/2 hidden -translate-y-1/2 -rotate-[8deg] items-center gap-2 text-[18px] leading-[1.2] text-white md:flex ${HAND}`}>
                <svg viewBox="0 0 60 30" className="h-[22px] w-[48px] rotate-[8deg]" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
                  <path d="M58 20 C 40 30, 18 26, 4 14" />
                  <path d="M10 12 L3 13 L6 20" />
                </svg>
                <span>
                  {role.note[0]}
                  <br />
                  &nbsp;&nbsp;{role.note[1]}
                </span>
              </div>
            </div>

            <div key={`body-${active}`} className="grid lg:grid-cols-[236px_minmax(0,1fr)]" style={{ animation: `${panelAnim} .55s cubic-bezier(.2,.8,.2,1) both` }}>
              {/* The portal's own sidebar */}
              <nav aria-label={`${role.short} sections`} className="hidden border-r border-site-navy/[.06] bg-white/50 px-4 py-5 lg:block">
                <ul className="flex flex-col gap-1">
                  {role.items.map(([Icon, title], i) => {
                    const [bg, fg] = ICON_TINTS[i % ICON_TINTS.length] ?? ICON_TINTS[0];
                    const on = i === pick;
                    return (
                      <li key={title}>
                        <button
                          type="button"
                          onClick={() => setPick(i)}
                          aria-current={on}
                          className={`flex w-full items-center gap-3 rounded-[12px] px-3 py-[10px] text-left text-[14px] font-medium transition-colors ${on ? "text-white" : "text-[#1E293B] hover:bg-white"}`}
                          style={on ? { background: role.deep, boxShadow: `0 10px 22px ${role.glow}` } : undefined}
                        >
                          <span
                            className="grid h-7 w-7 shrink-0 place-items-center rounded-[8px]"
                            style={on ? { background: "rgba(255,255,255,.18)", color: "#fff" } : { background: bg, color: fg }}
                          >
                            <Icon className="h-4 w-4" strokeWidth={2} />
                          </span>
                          <span className="leading-[1.25]">{title}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </nav>

              {/* The tools, one card each */}
              <ul className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
                {role.items.map(([Icon, title, desc], i) => {
                  const [bg, fg] = ICON_TINTS[i % ICON_TINTS.length] ?? ICON_TINTS[0];
                  const on = i === pick;
                  return (
                    <li key={title} style={{ animation: `sbTypeIn .5s ease both ${i * 60}ms` }}>
                      <Link
                        href="/demo"
                        onMouseEnter={() => setPick(i)}
                        onFocus={() => setPick(i)}
                        className="group flex h-full items-center gap-4 rounded-[16px] border bg-white p-3 transition-all duration-200 sm:p-4"
                        style={{
                          borderColor: on ? `${role.colour}55` : "rgba(11,27,58,.08)",
                          boxShadow: on ? `0 14px 30px ${role.glow.replace(".35", ".16")}` : "0 4px 14px rgba(11,27,58,.04)",
                        }}
                      >
                        <span className="grid h-[54px] w-[54px] shrink-0 place-items-center rounded-[14px]" style={{ background: bg, color: fg }}>
                          <Icon className="h-6 w-6" strokeWidth={2} />
                        </span>
                        <span className="min-w-0 flex-1 leading-tight">
                          <span className="mb-1 block text-[15px] font-semibold text-black">{title}</span>
                          <span className="block text-[13px] leading-[1.45] text-[#6B7280]">{desc}</span>
                        </span>
                        <span
                          className="grid h-8 w-8 shrink-0 place-items-center rounded-full border transition-colors"
                          style={on ? { background: role.colour, borderColor: role.colour, color: "#fff" } : { borderColor: "rgba(11,27,58,.1)", color: role.colour }}
                        >
                          <ChevronRight className="h-4 w-4" strokeWidth={2.5} />
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-site-navy/[.06] bg-white/60 px-5 py-4 sm:px-7">
              <span className="flex items-center gap-3 text-[14.5px] text-[#334155]">
                <span className="grid h-10 w-10 place-items-center rounded-[12px] bg-site-blue-tint text-site-blue">
                  <UsersRound className="h-5 w-5" strokeWidth={2} />
                </span>
                Every portal is pre-signed-in — no account needed.
              </span>
              <Link
                href="/demo"
                className="inline-flex items-center gap-2 rounded-full px-6 py-3 text-[14.5px] font-semibold text-white transition-transform hover:-translate-y-[2px]"
                style={{ background: role.deep, boxShadow: `0 12px 26px ${role.glow}` }}
              >
                Open {role.short} in live demo <ArrowRight className="h-4 w-4" strokeWidth={2.5} />
              </Link>
            </div>
          </div>
        </div>
        </div>
      </div>
    </section>
  );
}
