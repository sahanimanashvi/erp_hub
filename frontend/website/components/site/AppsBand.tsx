"use client";

import Link from "next/link";
import { Apple, Download } from "lucide-react";
import { Accent } from "@/components/site/SectionHeading";
import { Phone, useSlideStage, type Pose } from "@/components/site/AppsHero";

/**
 * Mobile apps band — a light pale-blue panel: pill, heading and five tinted
 * product chips on the left with the one download CTA; on the right two tilted
 * phones showing the real app (teacher, student) between round Android and
 * Apple badges and a
 * handwritten "Anytime Anywhere For Everyone" note. The right side is pure
 * decoration and is hidden below lg. The phones slide in from their own side
 * and back out, exactly as on /apps (useSlideStage).
 *
 * Says "Android APKs now, stores in progress" rather than showing dead Play and
 * App Store buttons: a greyed badge that does nothing reads as a broken page;
 * saying approval is pending reads as a company mid-launch, which is true.
 */
const APPS: { name: string; cls: string }[] = [
  { name: "ERP", cls: "bg-site-blue-tint text-site-blue" },
  { name: "AI Tutor", cls: "bg-site-purple-tint text-site-purple" },
  { name: "Live Workspace", cls: "bg-site-blue-tint text-site-blue" },
  { name: "Kids Learning", cls: "bg-site-orange-tint text-site-orange" },
  { name: "AI Lab", cls: "bg-site-green-tint text-site-green" },
];

// The two phones' rest and off-stage positions, within the 270px stage.
const POSES: Record<"left" | "right", Pose> = {
  left: { rest: "translate3d(0,14px,0) rotate(-9deg)", away: "translate3d(-75vw,14px,0) rotate(-24deg)", delay: 0, box: "left-[33%] top-[2%] z-10 w-[118px]" },
  right: { rest: "translate3d(0,-6px,0) rotate(8deg)", away: "translate3d(75vw,-6px,0) rotate(24deg)", delay: 140, box: "left-[53%] top-[2%] w-[118px]" },
};

function AndroidGlyph() {
  return (
    <svg viewBox="0 0 24 24" className="h-[30px] w-[30px]" fill="#16A34A" aria-hidden>
      <path d="M7.2 3.2l1.3 2.1M16.8 3.2l-1.3 2.1" stroke="#16A34A" strokeWidth="1.3" strokeLinecap="round" />
      <path d="M5.5 11a6.5 6.5 0 0113 0z" />
      <circle cx="9.2" cy="8.4" r=".8" fill="#fff" />
      <circle cx="14.8" cy="8.4" r=".8" fill="#fff" />
      <rect x="5.5" y="11.8" width="13" height="7.5" rx="1.4" />
      <rect x="3" y="11.8" width="1.9" height="5.6" rx=".95" />
      <rect x="19.1" y="11.8" width="1.9" height="5.6" rx=".95" />
      <rect x="8.2" y="18" width="1.9" height="3.6" rx=".95" />
      <rect x="13.9" y="18" width="1.9" height="3.6" rx=".95" />
    </svg>
  );
}

export function AppsBand() {
  const { stage, shown, still } = useSlideStage();

  return (
    <section className="bg-white px-4 pb-[70px] pt-4 sm:px-8 lg:px-12">
      <div
        data-reveal
        className="relative mx-auto grid max-w-site items-center gap-8 overflow-hidden rounded-[26px] border border-[#D6E3F7] px-5 py-8 sm:px-10 lg:grid-cols-[1.15fr_1fr]"
        style={{ background: "linear-gradient(135deg,#F6F9FF 0%,#EEF4FD 60%,#F3F7FE 100%)" }}
      >
        <span aria-hidden className="pointer-events-none absolute -bottom-20 right-[-40px] hidden h-[240px] w-[240px] rounded-full bg-site-blue/[.06] md:block" />

        <div className="relative">
          <span className="-ml-5 inline-flex items-center gap-2 sm:-ml-10">
            <span aria-hidden className="h-px w-5 bg-site-blue/60 sm:w-8" />
            <span className="rounded-full border border-site-blue/40 bg-site-blue-tint px-5 py-[5px] text-[11px] font-semibold uppercase tracking-[.1em] text-site-blue">
              Mobile apps
            </span>
            <span aria-hidden className="h-px w-8 bg-site-blue/60" />
          </span>
          <h2 className="mt-5 text-[clamp(28px,2.4vw,34px)] font-bold leading-[1.05] tracking-[-.03em] text-black">
            Five apps.
            <br />
            <Accent>Download today</Accent> on Android.
          </h2>
          <p className="mt-3 max-w-[380px] text-[13px] leading-[1.55] text-[#3D4557]">
            ERP, AI Tutor, Live Learning Workspace, Kids Learning and AI Lab each have their own
            app for Android and iOS. Store approvals are in progress — get the Android APKs
            directly now.
          </p>

          <ul className="mt-4 flex flex-wrap gap-2">
            {APPS.map((a) => (
              <li key={a.name} className={`rounded-full px-[14px] py-[5px] text-[11.5px] font-medium ${a.cls}`}>
                {a.name}
              </li>
            ))}
          </ul>

          <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2">
            <Link
              href="/apps"
              className="relative inline-flex items-center gap-2 overflow-hidden rounded-full px-5 py-[10px] text-[14px] font-semibold text-white shadow-[0_10px_24px_rgba(255,90,0,.28)] transition-transform hover:-translate-y-[2px]"
              style={{ background: "linear-gradient(90deg,#FF5A00,#F98A2B)" }}
            >
              <Download className="h-4 w-4" />
              Download Android apps
              <span
                aria-hidden
                className="absolute left-0 top-0 h-full w-[40%] [animation:sbShine_3.2s_ease-in-out_infinite]"
                style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,.4),transparent)" }}
              />
            </Link>
            <span className="inline-flex items-center gap-2 text-[12.5px] text-[#3D4557]">
              <span className="h-[7px] w-[7px] rounded-full bg-[#FBBF24]" />
              Google Play &amp; App Store — coming soon
            </span>
          </div>
        </div>

        <div ref={stage} aria-hidden className="relative hidden h-[290px] lg:block">
          <span className="absolute left-1/2 top-1/2 h-[250px] w-[250px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-site-blue/[.06]" />
          <svg className="absolute inset-0 h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 100">
            <path d="M8 70 Q30 90 50 78 T92 30" stroke="#B9CBE6" strokeWidth=".3" strokeDasharray="1.2 1.2" fill="none" />
          </svg>

          <div className="absolute left-[4%] top-[42%] grid h-[80px] w-[80px] place-items-center rounded-full border border-site-green/25 bg-white shadow-[0_12px_30px_rgba(22,163,74,.14)]">
            <AndroidGlyph />
          </div>

          <Phone pose={POSES.left} shown={shown} still={still} src="/app-teacher-home.webp" alt="" />
          <Phone pose={POSES.right} shown={shown} still={still} src="/app-student-home.webp" alt="" />

          <div className="absolute right-[10%] top-[48%] grid h-[80px] w-[80px] place-items-center rounded-full border border-site-blue/20 bg-white shadow-[0_12px_30px_rgba(29,111,232,.14)]">
            <Apple className="h-[30px] w-[30px] fill-site-blue text-site-blue" />
          </div>

          <div className="absolute right-0 top-[4%] -rotate-[8deg] text-[15px] italic leading-[1.35] tracking-[.02em] text-[#3D4557] [font-family:'Segoe_Print','Bradley_Hand','Comic_Sans_MS',cursive]">
            Anytime
            <br />
            &nbsp;Anywhere
            <br />
            &nbsp;&nbsp;For Everyone
            <svg viewBox="0 0 40 30" className="ml-2 mt-1 h-[28px] w-[36px]" fill="none" stroke="#3D4557" strokeWidth="1.4" strokeLinecap="round">
              <path d="M32 2 Q34 22 8 24" />
              <path d="M13 18 L7 24 L14 28" />
            </svg>
          </div>
        </div>
      </div>
    </section>
  );
}
