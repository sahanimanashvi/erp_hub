"use client";

import { ArrowRight, Check, X } from "lucide-react";
import { SectionHeading, Accent, Blue } from "@/components/site/SectionHeading";

/**
 * "Typical ERP vs Skolar Bot" — six white rounded ledger rows on a white page.
 *
 * Each row: a gradient number tile and the capability, a pale-blue pill with a
 * grey × for what a typical ERP offers, and a pill tinted in the row's colour
 * with a gradient check for what Skolar Bot does. The column headers are pills
 * too — outlined light blue for the typical ERP, solid orange for Skolar Bot —
 * so the "winning" column is announced before a row is read. On phones each
 * row stacks vertically.
 *
 * Deliberately no competitor is named: the comparison is against the category,
 * which is fairer and not something a rival can dispute line by line.
 */
const ROWS = [
  {
    n: "01", cap: "AI Assistant", colour: "#1D6FE8", grad: "linear-gradient(135deg,#1D6FE8,#5B9BFF)", tint: "#E6F0FD",
    typical: "Call the office and wait.",
    ours: "Ask about attendance, marks, fees and any school data.",
  },
  {
    n: "02", cap: "Smart Automation", colour: "#7C3AED", grad: "linear-gradient(135deg,#7C3AED,#A78BFA)", tint: "#F1EAFD",
    typical: "Manual follow-ups, every week.",
    ours: "Tasks, communication, reports & workflows run themselves.",
  },
  {
    n: "03", cap: "Live Learning Workspace", colour: "#16A34A", grad: "linear-gradient(135deg,#16A34A,#4ADE80)", tint: "#E3F8EA",
    typical: "Separate tool, separate login.",
    ours: "Digital board, chat & engagement tools built in.",
  },
  {
    n: "04", cap: "Complete School Management", colour: "#0891B2", grad: "linear-gradient(135deg,#0891B2,#22D3EE)", tint: "#DDF5FA",
    typical: "Records stored, rarely read.",
    ours: "Admissions, fees, attendance, exams, timetable — one core.",
  },
  {
    n: "05", cap: "Website Builder", colour: "#F26A21", grad: "linear-gradient(135deg,#F26A21,#FBBF24)", tint: "#FFF0E6",
    typical: "Quoted separately by an agency.",
    ours: "Launch your school website in minutes, no extra cost.",
  },
  {
    n: "06", cap: "Advanced Analytics & Insights", colour: "#EC4899", grad: "linear-gradient(135deg,#EC4899,#F9A8D4)", tint: "#FDE9F3",
    typical: "Basic reports on results day.",
    ours: "AI-driven insight for better decisions & outcomes.",
  },
];

const COLS = "md:grid-cols-[minmax(0,.9fr)_minmax(0,.95fr)_minmax(0,1.6fr)]";

export function Comparison() {
  return (
    <section id="compare" className="relative overflow-hidden bg-white px-4 py-[90px] sm:px-8 lg:px-12">
      <div className="relative mx-auto max-w-site-inner">
        <SectionHeading
          eyebrow="Beyond Traditional ERP"
          title={<>Typical ERP Vs <Accent>Skolar Bot</Accent></>}
          subtitle={<>Same Six Jobs Every School Does. <Blue>Very Different Mondays.</Blue></>}
        />

        <div data-reveal className={`mt-12 hidden items-center gap-6 px-6 pb-4 md:grid ${COLS}`}>
          <span className="pl-8 text-[15px] font-medium uppercase tracking-[.16em] text-black lg:text-[17px]">Core capability</span>
          <span className="inline-flex justify-self-center rounded-full border border-site-blue/40 bg-[#EEF4FD] px-7 py-[9px] text-[14px] font-medium uppercase text-site-blue shadow-[0_4px_12px_rgba(29,111,232,.12)] lg:text-[15px]">
            Typical school ERP
          </span>
          <span className="inline-flex justify-self-center rounded-full bg-[#FF5A00] px-7 py-[9px] text-[14px] font-medium uppercase tracking-[.04em] text-white shadow-[0_8px_20px_rgba(255,90,0,.3)] lg:text-[15px]">
            Skolar Bot- AI powered
          </span>
        </div>

        <ul className="mt-8 flex flex-col gap-4 md:mt-0">
          {ROWS.map((r, i) => (
            <li
              key={r.n}
              data-reveal
              data-reveal-index={i}
              className={`grid items-center gap-3 rounded-[26px] border border-site-navy/[.05] bg-white p-4 shadow-[0_6px_24px_rgba(11,27,58,.08)] transition-transform duration-300 hover:-translate-y-[2px] md:gap-6 md:rounded-[30px] md:px-6 md:py-3 ${COLS}`}
            >
              <div className="flex min-w-0 items-center gap-4">
                <span
                  className="grid h-[44px] w-[58px] shrink-0 place-items-center rounded-[10px] text-[21px] font-semibold text-white"
                  style={{ background: r.grad, boxShadow: `0 6px 14px ${r.colour}40` }}
                >
                  {r.n}
                </span>
                <span className="text-[17px] font-medium leading-[1.15] text-black">{r.cap}</span>
              </div>

              <p className="flex min-w-0 items-center gap-3 rounded-[14px] bg-[#EAF1FD] px-3 py-3 text-[15px] capitalize leading-[1.35] text-[#1F2937]">
                <X className="h-[18px] w-[18px] shrink-0 text-[#5B6B85]" strokeWidth={2.5} />
                <span>{r.typical}</span>
              </p>

              <p
                className="flex min-w-0 items-center gap-3 rounded-[14px] px-4 py-3 text-[14.5px] capitalize md:text-[13.5px] xl:text-[14.5px] leading-[1.35] text-[#1F2937]"
                style={{ background: r.tint }}
              >
                <span
                  className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-white"
                  style={{ background: r.grad, boxShadow: `0 4px 10px ${r.colour}55` }}
                >
                  <Check className="h-4 w-4" strokeWidth={3} />
                </span>
                <span>{r.ours}</span>
              </p>
            </li>
          ))}
        </ul>

        <div data-reveal className="mt-8 flex flex-wrap justify-center gap-3">
          <a
            href="#demo"
            className="relative inline-flex items-center gap-2 overflow-hidden rounded-full bg-gradient-to-r from-[#FF5A00] to-[#FF7A1A] px-6 py-3 text-[15px] font-medium text-white shadow-[0_10px_24px_rgba(255,90,0,.3)] transition-transform hover:-translate-y-[2px]"
          >
            See it on your school&apos;s data <ArrowRight className="h-4 w-4" strokeWidth={2.5} />
            <span
              aria-hidden
              className="absolute left-0 top-0 h-full w-[40%] [animation:sbShine_3.2s_ease-in-out_infinite]"
              style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,.45),transparent)" }}
            />
          </a>
          <a
            href="/demo"
            className="rounded-full border-2 border-site-blue bg-white px-6 py-[10px] text-[15px] font-medium text-site-blue transition-colors hover:bg-site-blue hover:text-white"
          >
            Try the live demo
          </a>
        </div>
      </div>
    </section>
  );
}
