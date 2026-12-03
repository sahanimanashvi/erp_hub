"use client";

import { Blue } from "@/components/site/SectionHeading";

/**
 * "Go live in 7 days" — the five onboarding steps.
 *
 * A pale-blue rounded panel: green-dot pill and heading on the left, the
 * reassurance paragraph on the right, then five step cards each washed in its
 * own product tint with a gradient "Day" disc. The section answers the
 * objection pricing is about to provoke — a principal fears three months of
 * chaos more than cost, so naming the days, the migration source and the
 * training language is what makes switching sound survivable.
 */
const STEPS = [
  { day: "Day 1", title: "Kick-off call", body: "We map your classes, sections, fee heads and roles.", grad: "linear-gradient(135deg,#1D6FE8,#5B9BFF)", glow: "rgba(29,111,232,.30)", tint: "linear-gradient(180deg,#F1F6FE,#FFFFFF)", border: "#DCE8FB" },
  { day: "Day 2–3", title: "Data migration", body: "Students, staff, fees and attendance imported from Excel or your old ERP.", grad: "linear-gradient(135deg,#7C3AED,#A78BFA)", glow: "rgba(124,58,237,.30)", tint: "linear-gradient(180deg,#F6F1FE,#FFFFFF)", border: "#E8DDFB" },
  { day: "Day 4–5", title: "Staff training", body: "Live sessions for admin and teachers, in Hindi or English.", grad: "linear-gradient(135deg,#16A34A,#4ADE80)", glow: "rgba(22,163,74,.30)", tint: "linear-gradient(180deg,#EEFAF2,#FFFFFF)", border: "#D5F0DF" },
  { day: "Day 6", title: "Parents onboarded", body: "App invites sent by SMS and WhatsApp; website published.", grad: "linear-gradient(135deg,#F26A21,#FBBF24)", glow: "rgba(242,106,33,.30)", tint: "linear-gradient(180deg,#FFF4EC,#FFFFFF)", border: "#FBE3D2" },
  { day: "Day 7", title: "You're live", body: "Dedicated support manager, WhatsApp helpline, 24/7 AI assistant.", grad: "linear-gradient(135deg,#0891B2,#22D3EE)", glow: "rgba(8,145,178,.30)", tint: "linear-gradient(180deg,#EDF9FC,#FFFFFF)", border: "#D3EEF5" },
];

export function Onboarding() {
  return (
    <section id="onboarding" className="bg-white px-4 py-[70px] sm:px-8 lg:px-12">
      <div
        className="relative mx-auto max-w-site overflow-hidden rounded-[28px] border border-[#D6E3F7] px-5 pb-8 pt-7 shadow-[0_20px_60px_rgba(29,111,232,.06)] sm:px-7 lg:pb-9"
        style={{ background: "linear-gradient(135deg,#F7FAFF 0%,#EEF4FD 60%,#F4F8FE 100%)" }}
      >
        {/* Soft overlapping discs, top right — the panel's only decoration. */}
        <span aria-hidden className="pointer-events-none absolute -right-10 -top-24 hidden h-[260px] w-[260px] rounded-full bg-site-blue/[.05] md:block" />
        <span aria-hidden className="pointer-events-none absolute right-8 -top-10 hidden h-[200px] w-[200px] rounded-full bg-site-blue/[.06] md:block" />

        <div className="relative mb-8 grid items-end gap-5 lg:grid-cols-[1.2fr_1fr]">
          <div data-reveal>
            <span className="inline-flex items-center gap-2 rounded-full bg-site-green-tint px-3 py-[6px] text-[11.5px] font-semibold uppercase tracking-[.08em] text-site-green">
              <span className="h-[6px] w-[6px] rounded-full bg-site-green" />
              Switching is the easy part
            </span>
            <h2 className="mt-4 text-[clamp(30px,3.1vw,44px)] font-bold leading-[1.08] tracking-[-.03em] text-black">
              Go live in 7 days.
              <br />
              We do the <Blue>heavy lifting.</Blue>
            </h2>
          </div>
          <p
            data-reveal
            data-reveal-index={1}
            className="max-w-[520px] text-[15px] leading-[1.5] text-[#5B6478] lg:mb-1"
          >
            We migrate your existing records, configure every portal and train your staff — you
            keep running the school.
          </p>
        </div>

        <ol data-reveal className="relative grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {STEPS.map((s) => (
            <li
              key={s.day}
              className="group rounded-[16px] border px-3 pb-5 pt-[14px] text-center shadow-[0_6px_18px_rgba(11,27,58,.04)] transition-transform duration-300 hover:-translate-y-[5px]"
              style={{ background: s.tint, borderColor: s.border }}
            >
              <span
                className="mx-auto mb-3 grid h-[56px] w-[56px] place-items-center rounded-full text-[12.5px] font-semibold text-white transition-transform duration-300 group-hover:scale-110"
                style={{ background: s.grad, boxShadow: `0 10px 22px ${s.glow}` }}
              >
                {s.day}
              </span>
              <p className="text-[16px] font-semibold leading-[1.25] text-black">{s.title}</p>
              <p className="mx-auto mt-[6px] max-w-[210px] text-[13px] leading-[1.45] text-[#6B7385]">{s.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
