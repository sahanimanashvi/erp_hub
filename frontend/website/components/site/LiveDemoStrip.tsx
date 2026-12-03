"use client";

import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ArrowRight, GraduationCap, ShieldCheck, User, Users, UsersRound, Zap } from "lucide-react";

/**
 * The "stop reading, go and press things" strip — a pale-blue card with a
 * big radius straight after the role switcher.
 *
 * Left: a green live-dot pill, a two-line headline whose "Click around" is
 * orange, the two CTAs and three small trust points. Right: four white portal
 * tiles, each a gradient icon circle, coloured name and a tinted arrow.
 *
 * The tiles route to /demo rather than deep-linking a portal. The demo hub
 * owns the sign-in logic and the credentials; a tile that jumped straight at a
 * portal would land the visitor on a login screen they cannot pass.
 */
const TILES: { icon: LucideIcon; name: string; who: string; grad: string; colour: string; tint: string }[] = [
  { icon: User, name: "Principal", who: "For school admins", grad: "linear-gradient(135deg,#F26A21,#FF8A3D)", colour: "#F26A21", tint: "#FFF1E8" },
  { icon: Users, name: "Staff Portal", who: "For all staff", grad: "linear-gradient(135deg,#0891B2,#22D3EE)", colour: "#0891B2", tint: "#E0F7FA" },
  { icon: GraduationCap, name: "Student Portal", who: "For students", grad: "linear-gradient(135deg,#1D6FE8,#5B9BFF)", colour: "#1D6FE8", tint: "#EAF1FD" },
  { icon: UsersRound, name: "Parent Portal", who: "For parents", grad: "linear-gradient(135deg,#16A34A,#4ADE80)", colour: "#16A34A", tint: "#E9F8EF" },
];

const TRUST: { icon: LucideIcon; title: string; sub: string }[] = [
  { icon: ShieldCheck, title: "Safe Demo Data", sub: "No personal information" },
  { icon: Users, title: "Pre-Signed-In", sub: "Ready to explore" },
  { icon: Zap, title: "See Real Workflows", sub: "Actual use cases" },
];

export function LiveDemoStrip() {
  return (
    <section className="bg-white px-4 pb-20 sm:px-8 lg:px-12">
      <div
        data-reveal
        className="relative mx-auto grid max-w-site items-center gap-8 overflow-hidden rounded-[28px] border border-[#D6E4F7] px-5 py-8 shadow-[0_20px_60px_rgba(29,111,232,.06)] sm:px-10 sm:py-12 lg:grid-cols-[1.05fr_1fr]"
        style={{ background: "linear-gradient(135deg,#FFFFFF 0%,#F4F8FE 55%,#EAF2FD 100%)" }}
      >
        <span aria-hidden className="pointer-events-none absolute -right-10 -top-16 h-[260px] w-[260px] rounded-full bg-[#DCE9FB]/50" />

        <div className="relative min-w-0">
          <span className="inline-flex items-center gap-2 rounded-full bg-[#E4F5EC] px-3 py-[6px] text-[12.5px] font-semibold uppercase text-[#15803D]">
            <span className="h-2 w-2 rounded-full bg-site-green [animation:sbPulse_1.6s_ease-in-out_infinite]" />
            Live Demo - No Sign-Up
          </span>
          <h2 className="mt-5 text-[clamp(30px,3.2vw,46px)] font-bold leading-[1.08] tracking-[-.03em] text-black">
            Don&apos;t just read about it.
            <br />
            <span className="text-[#FF5A00]">Click around</span> inside it.
          </h2>
          <p className="mt-4 max-w-[520px] text-[16px] leading-[1.6] text-[#6B7280] sm:text-[18px]">
            Open the full Skolar Bot ERP with demo data, or try the EduAI K-12 AI Tutor apps.
            Pick a portal — every one is pre-signed-in.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link
              href="/demo"
              className="relative inline-flex items-center gap-2 overflow-hidden rounded-full bg-[#FF5A00] px-7 py-[13px] text-[16px] font-medium text-white shadow-[0_12px_28px_rgba(255,90,0,.3)] transition-transform hover:-translate-y-[2px]"
            >
              Open Live Demo <ArrowRight className="h-4 w-4" strokeWidth={2.5} />
              <span
                aria-hidden
                className="absolute left-0 top-0 h-full w-[40%] [animation:sbShine_3.2s_ease-in-out_infinite]"
                style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,.45),transparent)" }}
              />
            </Link>
            <Link
              href="/demo"
              className="rounded-full border-2 border-site-blue bg-white px-7 py-[11px] text-[16px] font-medium text-site-blue transition-colors hover:bg-site-blue hover:text-white"
            >
              Try AI Tutor apps
            </Link>
          </div>

          <ul className="mt-8 flex flex-wrap gap-x-4 gap-y-3">
            {TRUST.map((t, i) => {
              const Icon = t.icon;
              return (
                <li key={t.title} className={`flex items-center gap-3 ${i > 0 ? "sm:border-l sm:border-[#E2E8F0] sm:pl-4" : ""}`}>
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#EAF1FD] text-site-blue">
                    <Icon className="h-5 w-5" strokeWidth={2} />
                  </span>
                  <span className="leading-tight">
                    <span className="block text-[13px] font-medium text-black">{t.title}</span>
                    <span className="block text-[12px] text-[#6B7280]">{t.sub}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="relative grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-2">
          {TILES.map((t, i) => {
            const Icon = t.icon;
            return (
              <Link
                key={t.name}
                href="/demo"
                data-reveal
                data-reveal-index={i}
                className="group flex flex-col items-center rounded-[16px] bg-white px-2 py-4 text-center shadow-[0_8px_24px_rgba(11,27,58,.06)] transition-transform duration-300 hover:-translate-y-[6px]"
              >
                <span
                  className="mb-3 grid h-[58px] w-[58px] place-items-center rounded-full text-white shadow-[0_8px_18px_rgba(11,27,58,.12)]"
                  style={{ background: t.grad }}
                >
                  <Icon className="h-6 w-6" strokeWidth={2} />
                </span>
                <p className="text-[15px] font-semibold" style={{ color: t.colour }}>{t.name}</p>
                <p className="mt-1 text-[12.5px] text-[#6B7280]">{t.who}</p>
                <span
                  className="mt-4 grid h-8 w-8 place-items-center rounded-full transition-transform group-hover:translate-x-1"
                  style={{ background: t.tint, color: t.colour }}
                >
                  <ArrowRight className="h-4 w-4" strokeWidth={2.5} />
                </span>
              </Link>
            );
          })}
        </div>
      </div>
    </section>
  );
}
