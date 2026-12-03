"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import {
  AppWindow, ArrowRight, BarChart3, Bell, Bot, CalendarDays, Check, ChevronLeft, ChevronRight, CircleCheck, ClipboardCheck,
  FileCheck, FilePlus, FileText, Gauge, LayoutDashboard, MessageSquareText, Minus, PenLine, Search,
  Send, Sparkles, Star, Target, ThumbsUp, TriangleAlert, User, Utensils, X, type LucideIcon,
} from "lucide-react";
import { Accent, Blue, SectionHeading } from "@/components/site/SectionHeading";

/**
 * The six hero ERP features, as white cards on a white page.
 *
 * Each card sits in a thin gradient-tinted border in one of three themes
 * (blue / orange / purple, repeated across the two rows) and reads top to
 * bottom: a big gradient icon tile with title and one-line subtitle, a MOCK of
 * the actual screen, a checklist with blue check circles, and a gradient pill
 * CTA to the demo form.
 *
 * The mocks are real HTML rather than illustrations, because that is the whole
 * argument of the section: a principal reading "Early Warning" learns nothing,
 * but a principal seeing three real alerts with real numbers knows whether it
 * is worth a demo. They reuse the same figures used elsewhere on the page (24%
 * attendance, 42% performance, ₹8,45,000 fees) so the site tells one story.
 *
 * The mockup draws the mocks at 7px; here the floor is 10px, so the tightest
 * grids are simplified rather than shrunk. The mini-UIs that sit side by side
 * inside a card stack on phones.
 *
 * The six are shown as a 3D fold-out carousel: one card faces the visitor,
 * its neighbours fold away on either side like the panels of a folded
 * leaflet, and the strip turns one card at a time. On a laptop the page
 * scroll turns it (the section pins while you scroll through it); on a phone
 * it turns on its own and by swipe. See ErpFeatures for the details.
 */

type Theme = "blue" | "orange" | "purple";

const THEME: Record<Theme, { border: string; cta: string; ctaEdge: string; glow: string; tile: string; soft: string; ink: string }> = {
  blue: {
    border: "linear-gradient(160deg,rgba(29,111,232,.55),rgba(124,58,237,.25) 55%,rgba(29,111,232,.45))",
    cta: "linear-gradient(90deg,#1E7BFF,#0B4FC9)", ctaEdge: "#0A3E9E", glow: "rgba(29,111,232,.35)",
    tile: "linear-gradient(145deg,#3B8BFF,#0B4FC9)", soft: "radial-gradient(circle at 35% 30%,#FFFFFF,#DCE9FD 65%)", ink: "#1D6FE8",
  },
  orange: {
    border: "linear-gradient(160deg,rgba(242,106,33,.5),rgba(251,191,36,.3) 55%,rgba(242,106,33,.45))",
    cta: "linear-gradient(90deg,#FF8A00,#F2560F)", ctaEdge: "#C6480F", glow: "rgba(242,106,33,.35)",
    tile: "linear-gradient(145deg,#FF9A3D,#F2400F)", soft: "radial-gradient(circle at 35% 30%,#FFFFFF,#FFE3CC 65%)", ink: "#F26A21",
  },
  purple: {
    border: "linear-gradient(160deg,rgba(124,58,237,.5),rgba(236,72,153,.2) 55%,rgba(124,58,237,.45))",
    cta: "linear-gradient(90deg,#8B3DFF,#5B12D6)", ctaEdge: "#4A0FB0", glow: "rgba(124,58,237,.35)",
    tile: "linear-gradient(145deg,#A36BFF,#6D1FE0)", soft: "radial-gradient(circle at 35% 30%,#FFFFFF,#E9DEFD 65%)", ink: "#7C3AED",
  },
};

/** The header tile: a soft tinted circle (row 1) or a solid gradient square (row 2). */
function Tile({ Icon, theme, solid }: { Icon: LucideIcon; theme: Theme; solid?: boolean }) {
  const t = THEME[theme];
  return (
    <span
      className={`grid h-[64px] w-[64px] shrink-0 place-items-center sm:h-[76px] sm:w-[76px] ${solid ? "rounded-[18px]" : "rounded-full"}`}
      style={
        solid
          ? { background: t.tile, boxShadow: `0 12px 26px ${t.glow}, inset 0 2px 0 rgba(255,255,255,.35)` }
          : { background: t.soft, boxShadow: `0 10px 24px ${t.glow.replace(".35", ".2")}` }
      }
    >
      <Icon className="h-8 w-8 sm:h-10 sm:w-10" strokeWidth={2.2} style={{ color: solid ? "#fff" : t.ink }} />
    </span>
  );
}

/** A checklist row: filled blue check circle, bold lead, optional lighter tail. */
function Check4({ lead, rest }: { lead: string; rest?: string }) {
  return (
    <li className="flex items-start gap-3 text-[13px] leading-[1.4] text-black">
      <span className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-full bg-gradient-to-b from-[#3B8BFF] to-[#0B4FC9] shadow-[0_3px_8px_rgba(29,111,232,.35)]">
        <Check className="h-3.5 w-3.5 text-white" strokeWidth={3.5} />
      </span>
      <span className="pt-[2px]">
        {rest ? <b className="font-semibold">{lead}</b> : lead}
        {rest && <span> {rest}</span>}
      </span>
    </li>
  );
}

function Checklist({ items }: { items: ([string] | [string, string])[] }) {
  return (
    <ul className="flex flex-col gap-3 px-1 sm:px-3">
      {items.map(([lead, rest]) => (
        <Check4 key={lead} lead={lead} rest={rest} />
      ))}
    </ul>
  );
}

/** The two-line headline some mocks open with. */
function Headline({ a, b }: { a: string; b: string }) {
  return (
    <p className="text-center text-[22px] font-bold leading-[1.15] text-black sm:text-[24px]">
      {a}
      <br />
      <span className="text-site-blue">{b}</span>
    </p>
  );
}

/** A numbered step circle with its label. */
function StepDot({ n, label, colour, big = false }: { n: number; label: string; colour: string; big?: boolean }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center text-center">
      <span
        className={`grid place-items-center rounded-full font-semibold text-white ${big ? "h-11 w-11 text-[18px]" : "h-9 w-9 text-[16px]"}`}
        style={{ background: colour, boxShadow: `0 0 0 4px ${colour}26, 0 6px 14px ${colour}55` }}
      >
        {n}
      </span>
      <span className={`mt-2 font-medium leading-[1.25] ${big ? "text-[11.5px]" : "text-[11px]"}`} style={{ color: big ? "#1D4FA8" : "#1D3B78" }}>
        {label}
      </span>
    </div>
  );
}

/** A row of steps joined by thin arrows. */
function StepRow({ steps, big }: { steps: [string, string][]; big?: boolean }) {
  return (
    <ol className="flex items-start">
      {steps.map(([label, colour], i) => (
        <li key={label} className="flex min-w-0 flex-1 items-start">
          {i > 0 && <ArrowRight aria-hidden className={`mx-[2px] shrink-0 text-site-blue/40 ${big ? "mt-3 h-5 w-5" : "mt-2 h-4 w-4"}`} />}
          <StepDot n={i + 1} label={label} colour={colour} big={big} />
        </li>
      ))}
    </ol>
  );
}

const PANEL = "rounded-[14px] border border-[#E6EAF3] bg-white shadow-[0_6px_18px_rgba(11,27,58,.06)]";

/* ------------------------------------------------------------------ 1 */
function ChatBotMock() {
  const userBubble = (text: string) => (
    <div className="flex items-center justify-end gap-[6px]">
      <span className="rounded-full bg-site-blue px-3 py-[4px] text-[10.5px] font-medium text-white">{text}</span>
      <span className="grid h-5 w-5 place-items-center rounded-full bg-site-blue-tint">
        <User className="h-3 w-3 text-site-blue" />
      </span>
    </div>
  );
  const botBubble = (body: ReactNode) => (
    <div className="flex items-start gap-[6px]">
      <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-site-blue-tint">
        <Bot className="h-3 w-3 text-site-blue" />
      </span>
      <div className="min-w-0 flex-1 rounded-[10px] border border-[#E6EAF3] bg-white px-3 py-2 text-[10.5px] leading-[1.5] text-black shadow-[0_3px_10px_rgba(11,27,58,.05)]">
        {body}
      </div>
    </div>
  );
  return (
    <>
      <Headline a="Ask Anything." b="Get Smart Answers." />
      <div className="mx-auto w-full max-w-[330px] overflow-hidden rounded-[12px] border border-site-blue/40 bg-[#F7FAFF] shadow-[0_12px_30px_rgba(29,111,232,.14)]">
        <div className="flex items-center gap-2 bg-gradient-to-r from-site-blue to-[#3B8BFF] px-3 py-[6px] text-white">
          <MessageSquareText className="h-4 w-4" />
          <span className="flex-1 leading-[1.1]">
            <span className="block text-[11px] font-semibold">Principal Assistant</span>
            <span className="block text-[10px] opacity-85">AI · answers from your data</span>
          </span>
          <Minus className="h-3.5 w-3.5" />
          <X className="h-3.5 w-3.5" />
        </div>
        <div className="flex flex-col gap-2 p-[10px]">
          {userBubble("pending leaves approval")}
          {botBubble(
            <>
              You have <b className="text-site-orange">6 pending</b> leave requests, all casual:
              <ul className="mt-1 list-disc pl-4 text-[10px] text-black/80">
                <li>Jiya Rawat — Aug 23 (1d)</li>
                <li>Meera Iyer — Aug 21–23 (3d)</li>
                <li>Urvi Mishra — Aug 1 (1d)</li>
                <li>Prisha Verma — Aug 31 (1d)</li>
              </ul>
            </>,
          )}
          {userBubble("fee collections")}
          {botBubble(
            <>
              Here&apos;s where fees stand:
              <ul className="mt-1 list-disc pl-4 text-[10px]">
                <li className="text-site-green">₹39,83,520 collected (79%)</li>
                <li className="text-[#E11D48]">₹10,91,000 outstanding</li>
                <li>Billed: ₹50,74,520</li>
                <li>
                  261 paid, <span className="text-site-orange">103 pending</span> invoices
                </li>
              </ul>
            </>,
          )}
          <div className="flex items-center gap-2 rounded-full border border-[#E1E6F0] bg-white py-[4px] pl-3 pr-[4px]">
            <span className="flex-1 text-[10.5px] text-black/50">Ask anything…</span>
            <span className="grid h-5 w-5 place-items-center rounded-full bg-site-orange">
              <Send className="h-3 w-3 text-white" />
            </span>
          </div>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ 2 */
function AssessmentMock() {
  const SCALE: [LucideIcon, string, string][] = [
    [BarChart3, "#F26A21", "Need Improvement"], [Gauge, "#F59E0B", "Fair"], [ThumbsUp, "#1D6FE8", "Good"],
    [Gauge, "#16A34A", "Very Good"], [Star, "#7C3AED", "Excellent"],
  ];
  const TABS: [LucideIcon, string, string, string][] = [
    [MessageSquareText, "Teacher's Remark", "#F26A21", "#FFF1E8"],
    [BarChart3, "Areas of Improvement", "#16A34A", "#E9F8EF"],
    [Target, "Next Steps", "#1D6FE8", "#EAF1FD"],
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 rounded-[14px] border border-[#E6EAF3] bg-[#F7F9FD] px-2 py-4 text-center">
        <div className="flex flex-col items-center border-r border-[#DDE3EE] px-1">
          <span className="grid h-14 w-14 place-items-center rounded-full bg-site-blue-tint text-[20px] font-semibold text-site-blue">AS</span>
          <span className="mt-2 text-[15px] font-semibold text-black">Arjun Sharma</span>
          <span className="mt-1 text-[11px] leading-[1.6] text-black/65">
            Roll No. 23 | Class 6-B
            <br />
            Academic Year 2024-25
          </span>
        </div>
        <div className="flex flex-col items-center px-1">
          <span className="text-[12.5px] font-medium text-black">Overall Score</span>
          <span className="mt-1 text-[36px] font-bold leading-none text-site-blue">
            4.2<span className="text-[18px] font-semibold text-black">/5</span>
          </span>
          <span className="my-2 flex gap-[2px]">
            {[0, 1, 2, 3, 4].map((i) => (
              <Star key={i} className="h-4 w-4" fill={i < 4 ? "#FBBF24" : "#E2E6EE"} stroke="none" />
            ))}
          </span>
          <span className="rounded-full bg-site-blue-tint px-5 py-[5px] text-[12.5px] font-semibold text-site-blue">Very Good</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-[12px] border border-[#E6EAF3] bg-white px-2 py-2 text-[10px] text-black/80">
        <span className="font-semibold uppercase text-black">Rating scale</span>
        {SCALE.map(([Icon, c, l]) => (
          <span key={l} className="inline-flex items-center gap-1">
            <Icon className="h-3.5 w-3.5" style={{ color: c }} />
            {l}
          </span>
        ))}
      </div>
      <div className="rounded-[12px] border border-[#E6EAF3] bg-white p-2">
        <div className="grid grid-cols-3 gap-[6px]">
          {TABS.map(([Icon, l, c, bg]) => (
            <span key={l} className="flex items-center justify-center gap-1 rounded-[8px] px-1 py-[6px] text-center text-[10px] font-medium leading-[1.2]" style={{ color: c, background: bg }}>
              <Icon className="h-3.5 w-3.5 shrink-0" />
              {l}
            </span>
          ))}
        </div>
        <p className="mt-2 flex items-center gap-2 rounded-[8px] border border-[#EEF1F6] px-3 py-2 text-[11px] leading-[1.45] text-black/80">
          <MessageSquareText className="h-5 w-5 shrink-0 text-site-orange" />
          Shows great understanding of concepts. Keep up the good work!
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 3 */
function AssignmentMock() {
  const SUBMISSIONS: [string, string, string][] = [
    ["Riya Sharma", "Good", "92%"], ["Arjun Verma", "Excellent", "96%"], ["Meera Singh", "Good", "88%"],
    ["Kartik Kumar", "Excellent", "94%"], ["Ananya Patel", "Good", "90%"],
  ];
  const FLOW: [LucideIcon, string, string][] = [
    [FileText, "Open Assignments", "#1D6FE8"], [FilePlus, "Create Assignment", "#F26A21"], [PenLine, "Fill Details & Give", "#16A34A"], [Send, "Assignment Submitted", "#7C3AED"],
    [Search, "Check Assignment", "#0891B2"], [Sparkles, "Mark with AI", "#EC4899"], [Star, "Grade & Feedback", "#F59E0B"], [FileCheck, "Mark Reviewed", "#1D6FE8"],
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className={`${PANEL} p-[10px]`}>
          <p className="flex items-start gap-2">
            <Sparkles className="mt-[2px] h-4 w-4 shrink-0 text-site-purple" />
            <span className="leading-[1.2]">
              <span className="block text-[11px] font-semibold text-black">AI Generating Assignments</span>
              <span className="block text-[10px] text-black/60">Smart, quick &amp; customizable</span>
            </span>
          </p>
          <div className="mt-2 flex items-center gap-2 rounded-[8px] border border-[#EEF1F6] px-2 py-[6px] text-[10px] leading-[1.35] text-black/80">
            <span className="flex-1">Generate a Grade 6 Science assignment on Photosynthesis</span>
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-site-purple-tint">
              <ArrowRight className="h-3 w-3 text-site-purple" />
            </span>
          </div>
          <div className="mt-2 rounded-[8px] border border-[#EEF1F6] px-2 py-[6px]">
            <div className="mb-1 flex justify-between text-[10px] text-black/80">
              <span>Generating…</span>
              <span className="font-semibold text-site-purple">65%</span>
            </div>
            <div className="h-[6px] overflow-hidden rounded-full bg-[#ECE4FB]">
              <span className="block h-full w-[65%] rounded-full bg-gradient-to-r from-site-purple to-site-purple-light [animation:sbGrow_1.6s_ease_both]" />
            </div>
          </div>
          <ul className="mt-2 flex flex-col gap-[5px] text-[10px] text-black/80">
            {["Assignment Generated", "Class: Grade 6 | Subject: Science", "Type: Short Answer", "10 Questions | Est. Time: 30 mins"].map((t) => (
              <li key={t} className="flex items-center gap-[6px]">
                <CircleCheck className="h-3 w-3 shrink-0 text-site-purple" />
                {t}
              </li>
            ))}
          </ul>
        </div>
        <div className={`${PANEL} p-[10px]`}>
          <p className="flex items-start gap-2">
            <ClipboardCheck className="mt-[2px] h-4 w-4 shrink-0 text-site-purple" />
            <span className="leading-[1.2]">
              <span className="block text-[11px] font-semibold text-black">AI Checking Assignments</span>
              <span className="block text-[10px] text-black/60">Accurate, fair &amp; instant feedback</span>
            </span>
          </p>
          <p className="mt-2 text-center text-[11px] font-semibold text-black">Student Submissions</p>
          <ul className="mt-1 flex flex-col gap-[3px] text-[10px] text-black">
            {SUBMISSIONS.map(([n, g, s]) => (
              <li key={n} className="grid grid-cols-[1fr_auto_32px] items-center gap-1 border-b border-[#F0F2F7] py-[2px]">
                <span className="truncate">{n}</span>
                <span className={`rounded-full px-2 py-[1px] text-[9.5px] font-medium ${g === "Excellent" ? "bg-site-green-tint text-site-green" : "bg-site-blue-tint text-site-blue"}`}>{g}</span>
                <span className="text-right">{s}</span>
              </li>
            ))}
          </ul>
          <div className="mt-2 grid grid-cols-4 gap-[3px] text-center">
            {[["15", "Total", "#0B1B3A"], ["15", "Checked", "#16A34A"], ["0", "Pending", "#EF4444"], ["94%", "Avg", "#7C3AED"]].map(([n, l, c]) => (
              <div key={l} className="rounded-[6px] bg-[#F7F9FD] py-1">
                <p className="text-[13px] font-bold" style={{ color: c }}>{n}</p>
                <p className="text-[9px] tracking-[-.02em] text-black/60">{l}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
      <div className={`${PANEL} p-3`}>
        <p className="text-[12px] font-semibold text-black">
          Assignment <span className="text-site-blue">Workflow</span>
        </p>
        <ol className="mt-2 grid grid-cols-4 gap-x-1 gap-y-3">
          {FLOW.map(([Icon, l, c], i) => (
            <li key={l} className="relative flex flex-col items-center text-center">
              <span className="relative grid h-9 w-9 place-items-center rounded-full" style={{ background: `${c}1F`, boxShadow: `inset 0 0 0 2px ${c}40` }}>
                <Icon className="h-4 w-4" style={{ color: c }} />
                <span className="absolute -left-1 -top-1 grid h-4 w-4 place-items-center rounded-full text-[9px] font-semibold text-white" style={{ background: c }}>
                  {i + 1}
                </span>
              </span>
              <span className="mt-1 rounded-full bg-[#F1F4FA] px-[5px] py-[2px] text-[9.5px] font-medium leading-[1.2] text-black/80">{l}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 4 */
function EarlyWarningMock() {
  const ALERTS: { label: string; value: string; pct: number; colour: string; bg: string }[] = [
    { label: "Attendance alert", value: "24%", pct: 24, colour: "#EF4444", bg: "#FFF5F5" },
    { label: "Student performance", value: "42%", pct: 42, colour: "#1D6FE8", bg: "#F3F8FF" },
    { label: "Fee collection", value: "₹8,45,000", pct: 68, colour: "#16A34A", bg: "#F2FBF5" },
  ];
  return (
    <>
      <Headline a="Smart Alert." b="Better Decisions." />
      <div className="grid items-center gap-3 sm:grid-cols-[minmax(0,.95fr)_auto_minmax(0,1.35fr)] sm:gap-2">
        <div className="flex flex-col gap-2">
          {ALERTS.map((a, i) => (
            <div key={a.label} className="rounded-[8px] border px-2 py-[6px] shadow-[0_4px_10px_rgba(11,27,58,.05)]" style={{ borderColor: `${a.colour}40`, background: a.bg }}>
              <p className="flex items-center justify-between gap-1 text-[9.5px] font-semibold uppercase leading-[1.2]" style={{ color: a.colour }}>
                {a.label}
                <TriangleAlert className="h-3 w-3 shrink-0" style={{ animation: `sbBlink 1.2s ease-in-out infinite ${i * 300}ms` }} />
              </p>
              <p className="text-[16px] font-bold leading-[1.3]" style={{ color: a.colour }}>{a.value}</p>
              <div className="h-[4px] rounded-full bg-black/[.06]">
                <span className="block h-full rounded-full" style={{ width: `${a.pct}%`, background: a.colour }} />
              </div>
            </div>
          ))}
        </div>
        <div className="flex items-center justify-center gap-1 sm:flex-col">
          <span className="relative grid h-[58px] w-[58px] place-items-center rounded-full border-[3px] border-site-blue bg-white text-center shadow-[0_6px_16px_rgba(29,111,232,.3)]">
            <span className="flex flex-col items-center">
              <Bot className="h-4 w-4 text-site-blue" />
              <span className="text-[8.5px] font-semibold leading-[1.05] text-site-blue">AI Alert Generated</span>
            </span>
            <span className="absolute -inset-[3px] rounded-full border-2 border-site-blue [animation:sbRing_2s_ease-out_infinite]" />
          </span>
          <ArrowRight className="h-4 w-4 rotate-90 text-site-blue sm:rotate-0" />
        </div>
        {/* Laptop */}
        <div className="mx-auto w-full max-w-[260px]">
          <div className="rounded-t-[8px] border-[4px] border-b-[6px] border-[#1F2937] bg-white">
            <div className="flex items-center gap-1 bg-[#0B2E6E] px-2 py-[3px] text-white">
              <LayoutDashboard className="h-3 w-3" />
              <span className="flex-1 text-[9px] font-semibold">PRINCIPAL PORTAL</span>
              <Bell className="h-3 w-3" />
            </div>
            <div className="p-[6px]">
              <div className="flex items-center justify-between">
                <span className="text-[9.5px] font-semibold text-black">ALERT DASHBOARD</span>
                <span className="rounded-[3px] bg-[#EF4444] px-1 text-[8.5px] font-medium text-white">3 New</span>
              </div>
              <div className="mt-1 grid grid-cols-3 gap-1 text-center">
                {[["12", "Attendance", "#EF4444"], ["08", "Performance", "#1D6FE8"], ["05", "Fee Alerts", "#16A34A"]].map(([n, l, c]) => (
                  <div key={l} className="rounded-[4px] border border-[#EEF1F6] py-[2px]">
                    <p className="text-[12px] font-bold leading-[1.2]" style={{ color: c }}>{n}</p>
                    <p className="text-[8.5px] text-black/60">{l}</p>
                  </div>
                ))}
              </div>
              <ul className="mt-1 flex flex-col gap-[2px] text-[8.5px] text-black/80">
                {[["Class 6-A · 24%", "Action", "#EF4444"], ["Mr. Sharma · 26%", "Action", "#F59E0B"], ["Rahul · ₹15,600", "View", "#16A34A"]].map(([r, cta, c]) => (
                  <li key={r} className="flex justify-between gap-1 border-b border-[#F0F2F7] py-[1px]">
                    <span className="truncate">{r}</span>
                    <span className="rounded-[3px] px-1 text-white" style={{ background: c }}>{cta}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
          <div className="mx-[-8%] h-[7px] rounded-b-[8px] bg-gradient-to-b from-[#C9CFDA] to-[#8E96A5]" />
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ 5 */
function WebsiteBuilderMock() {
  return (
    <div className="flex flex-col gap-4">
      <div className="overflow-hidden rounded-[10px] border border-black/[.08] shadow-[0_14px_32px_rgba(11,27,58,.18)]">
        <div className="flex justify-between gap-2 bg-[#7F1D1D] px-2 py-[3px] text-[9px] text-white">
          <span className="truncate">Affiliation No. 2130105 · School Code 60040</span>
          <span className="hidden shrink-0 sm:inline">Admissions · Pay Fee</span>
        </div>
        <div className="flex items-center justify-between gap-2 bg-white px-2 py-[5px]">
          <span className="flex items-center gap-1">
            <span className="h-4 w-4 rounded-full bg-[#7F1D1D]" />
            <span className="text-[10px] font-semibold leading-[1.1] text-[#7F1D1D]">Green Valley Public School</span>
          </span>
          <span className="hidden gap-2 text-[9px] text-black/70 sm:flex">
            <span className="rounded bg-site-orange-tint px-1 text-site-orange">Home</span>
            <span>About</span><span>Academics</span><span>Admissions</span><span>Contact</span>
          </span>
        </div>
        <div className="relative h-[140px] overflow-hidden p-4 text-white" style={{ background: "linear-gradient(120deg,#3A0D0D,#9A3412 55%,#F59E0B)" }}>
          <span className="absolute -right-6 top-3 h-[130px] w-[130px] rounded-full bg-white/10" />
          <span className="absolute right-10 top-12 h-[70px] w-[70px] rounded-full bg-white/10" />
          <p className="relative text-[19px] font-bold leading-[1.1] [text-shadow:0_2px_8px_rgba(0,0,0,.4)]">
            Building children,
            <br />
            not repairing men
          </p>
          <p className="relative mt-1 max-w-[230px] text-[9.5px] opacity-90">One of the pioneers of public school education, educating young minds since 1985.</p>
          <div className="relative mt-2 flex gap-[6px] text-[9.5px]">
            <span className="rounded-full bg-[#DC2626] px-2 py-[3px]">Admissions 2026-27</span>
            <span className="rounded-full border border-white/70 px-2 py-[3px]">About the School</span>
          </div>
        </div>
      </div>
      <StepRow
        steps={[
          ["Build Your Website", "#1D6FE8"], ["Fill School Details", "#F26A21"], ["Choose Design", "#16A34A"],
          ["AI Generates Website", "#7C3AED"], ["Review & Publish", "#1D6FE8"],
        ]}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ 6 */
const SUBJECT: Record<string, [string, string]> = {
  Maths: ["#E3EDFD", "#1D6FE8"], English: ["#E3F7E6", "#15803D"], Science: ["#FFF1E8", "#EA580C"],
  Computer: ["#F1E8FD", "#7C3AED"], Social: ["#FDE8EE", "#E11D48"], Hindi: ["#FDE8F4", "#DB2777"],
  Art: ["#E3F7E6", "#15803D"], "P.E.": ["#E3F7E6", "#15803D"], Library: ["#F1E8FD", "#7C3AED"],
};

function TimetableMock() {
  const ROWS: [string, string[]][] = [
    ["08:00", ["Maths", "English", "Science", "Maths", "Computer"]],
    ["09:00", ["Science", "Social", "Maths", "Hindi", "English"]],
    ["10:00", ["Hindi", "Maths", "Computer", "Science", "Maths"]],
  ];
  const cell = (s: string): CSSProperties => ({ background: SUBJECT[s]?.[0], color: SUBJECT[s]?.[1] });
  const STAGES: [string, string, string][] = [
    ["Analyzing Teachers", "Completed", "text-site-green bg-site-green-tint"],
    ["Allocating Rooms", "In Progress", "text-site-blue bg-site-blue-tint"],
    ["Balancing Periods", "Pending", "text-black/50 bg-[#F1F3F7]"],
    ["Optimizing Schedule", "Pending", "text-black/50 bg-[#F1F3F7]"],
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <div className={`${PANEL} p-[8px]`}>
          <div className="flex items-center gap-1 text-[10.5px] font-semibold text-black">
            <CalendarDays className="h-3.5 w-3.5 text-site-purple" />
            <span className="flex-1">Generating Timetable…</span>
            <span className="text-site-purple">74%</span>
          </div>
          <div className="my-[6px] h-[5px] overflow-hidden rounded-full bg-[#ECE4FB]">
            <span className="block h-full w-[74%] rounded-full bg-gradient-to-r from-site-purple to-site-purple-light [animation:sbGrow_2s_ease_both]" />
          </div>
          <ul className="flex flex-col gap-[3px] text-[9.5px] text-black/80">
            {STAGES.map(([k, v, cls]) => (
              <li key={k} className="flex items-center justify-between gap-1">
                <span>{k}</span>
                <span className={`rounded-full px-[6px] text-[9px] ${cls}`}>{v}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className={`${PANEL} p-[8px]`}>
          <p className="flex items-center gap-1 text-[10.5px] font-semibold text-black">
            <LayoutDashboard className="h-3.5 w-3.5 text-site-purple" />
            Scheduling Summary
          </p>
          <dl className="mt-[6px] flex flex-col gap-[3px] text-[9.5px] text-black/80">
            {[["Classes Covered", "48"], ["Teachers Assigned", "42"], ["Rooms Optimized", "28"], ["Sections Scheduled", "16"], ["Periods Generated", "240"]].map(([k, v]) => (
              <div key={k} className="flex justify-between">
                <dt>{k}</dt>
                <dd className="font-semibold text-site-blue">{v}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
      <div className={`${PANEL} p-[10px]`}>
        <p className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-black">
          <CalendarDays className="h-4 w-4 text-site-purple" />
          Weekly Timetable Preview
          <span className="text-[11px] font-medium text-site-purple">Grade 7A</span>
        </p>
        <div className="grid grid-cols-[34px_repeat(5,minmax(0,1fr))] gap-[3px] text-center text-[9.5px] leading-[1.2]">
          <span className="rounded-[3px] bg-[#F1F3F7] py-[3px] text-black/70">Time</span>
          {["Mon", "Tue", "Wed", "Thu", "Fri"].map((d) => (
            <span key={d} className="rounded-[3px] bg-site-purple-tint py-[3px] text-black/80">{d}</span>
          ))}
          {ROWS.map(([t, subjects]) => (
            <TimeRow key={t} time={t} subjects={subjects} cell={cell} />
          ))}
          <span className="py-[3px] text-black/50">–</span>
          <span className="col-span-5 flex items-center justify-center gap-1 rounded-[3px] bg-[#FFF4E5] py-[3px] font-medium tracking-[.06em] text-site-orange">
            <Utensils className="h-3 w-3" /> LUNCH BREAK
          </span>
          <TimeRow time="12:00" subjects={["Art", "P.E.", "Science", "Library", "Social"]} cell={cell} />
        </div>
      </div>
      <StepRow big steps={[["Click on AI Generate", "#1D6FE8"], ["Fill Timetable Details", "#F26A21"], ["Click Generate Timetable", "#16A34A"]]} />
    </div>
  );
}

/** One timetable row (grid children must be flat, so this returns a fragment). */
function TimeRow({ time, subjects, cell }: { time: string; subjects: string[]; cell: (s: string) => CSSProperties }) {
  return (
    <>
      <span className="py-[3px] text-black/70">{time}</span>
      {subjects.map((s, i) => (
        <span key={i} className="truncate rounded-[3px] py-[3px]" style={cell(s)}>
          {s}
        </span>
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ */
const CARDS: { title: string; subtitle: string; theme: Theme; Icon: LucideIcon; solid?: boolean; cta: string; body: ReactNode }[] = [
  {
    title: "Chat Bot", subtitle: "AI Assistant For Instant And Smart Interactions.", theme: "blue", Icon: MessageSquareText,
    cta: "One Assistant. All School Answers.",
    body: (
      <>
        <ChatBotMock />
        <Checklist items={[["Instant Responses To Everyday Queries."], ["Save Time & Improve Communication."], ["AI Powered Support For Students, Parents & Staff."]]} />
      </>
    ),
  },
  {
    title: "Student Assessments", subtitle: "Track Each Child's Annual Performance In One Place.", theme: "orange", Icon: BarChart3,
    cta: "Smarter Evaluation. Better Insights.",
    body: (
      <>
        <AssessmentMock />
        <Checklist items={[["Tracks Each Child's Yearly Score Out Of 10."], ["Filter By Class, Section And Student Name."], ["View Class Average And Assessment Progress At A Glance."]]} />
      </>
    ),
  },
  {
    title: "AI Based Assignment", subtitle: "Manage Assignments And Academic Follow-Up With AI Support.", theme: "purple", Icon: FileText,
    cta: "Academic Tracking. AI-Powered.",
    body: <AssignmentMock />,
  },
  {
    title: "Early Warning", subtitle: "Identify Students Who Need Attention Before Issues Grow.", theme: "blue", Icon: TriangleAlert, solid: true,
    cta: "Smart Alerts. Faster Action.",
    body: (
      <>
        <EarlyWarningMock />
        <Checklist
          items={[
            ["Early Intervention", "— Catch Issues Before They Grow."],
            ["Real-Time Monitoring", "— Track Key Insights In Real Time."],
            ["Faster Action", "— Respond Quickly With Instant AI Alerts."],
            ["Better Outcomes", "— Improve Performance Across The School."],
          ]}
        />
      </>
    ),
  },
  {
    title: "AI Powered Website Builder", subtitle: "Build A Professional Website In Minutes.", theme: "orange", Icon: AppWindow, solid: true,
    cta: "Your School. Your Digital Identity.",
    body: (
      <>
        <WebsiteBuilderMock />
        <Checklist
          items={[
            ["AI Website Builder", "— Create Your School Website Instantly."],
            ["Easy Customization", "— Edit Content, Images And Branding Anytime."],
            ["One-Click Publish", "— Launch Your Website In Seconds."],
            ["No Coding Required", "— Manage Without Technical Skills."],
          ]}
        />
      </>
    ),
  },
  {
    title: "AI Powered Time Table", subtitle: "Smart Scheduling For Classes, Teachers & Rooms.", theme: "purple", Icon: CalendarDays, solid: true,
    cta: "Organized Schedule. Better Schedule.",
    body: <TimetableMock />,
  },
];

// Where a card sits for its distance from the front card: sideways (in card
// widths), depth, and the fold. The fold alternates — the first neighbour
// turns in, the next turns back out — which is what makes the row read as a
// folded strip rather than a fan. In between whole distances (mid-scroll) a
// card's place is interpolated, so the strip unfolds continuously.
const SLOTS = [
  { x: 0, z: 0, ry: 0, o: 1 },
  { x: 0.74, z: -200, ry: -42, o: 1 },
  { x: 1.3, z: -420, ry: 26, o: 1 },
  { x: 1.7, z: -600, ry: 0, o: 0 },
] as const;

const AUTO_MS = 4200;
// Scroll distance per card while the section is pinned, in viewport heights.
const PER_CARD_VH = 60;
const NAV_H = 72;

function slot(d: number): CSSProperties {
  const a = Math.min(Math.abs(d), 3);
  const lo = Math.floor(a);
  const hi = Math.min(lo + 1, 3);
  const t = a - lo;
  const A = SLOTS[lo]!;
  const B = SLOTS[hi]!;
  const mix = (u: number, v: number) => u + (v - u) * t;
  const sign = d < 0 ? -1 : 1;
  return {
    transform: `translateX(calc(var(--card-w) * ${mix(A.x, B.x) * sign})) translateZ(${mix(A.z, B.z)}px) rotateY(${mix(A.ry, B.ry) * sign}deg)`,
    opacity: mix(A.o, B.o),
    zIndex: Math.round(100 - a * 10),
  };
}

/**
 * Signed distance from the front position, around the ring: [-3, 3) for six.
 * Works for a fractional position too, so the strip is always full — cards on
 * both sides of the front one, from the first card to the last.
 */
function ringOffset(i: number, at: number, n: number) {
  const d = (((i - at) % n) + n) % n;
  return d >= n / 2 ? d - n : d;
}

/**
 * The light behind the cards: a wide arc sweeping over them, orange on the
 * left and blue on the right, fading out at the top, with a soft pool of
 * blue light beneath. Drawn in a box larger than the stage, and never on top
 * of it.
 */
function StageGlow() {
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute -inset-x-[12%] -bottom-[14%] -top-[10%] h-[124%] w-[124%]"
      viewBox="0 0 1600 800"
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id="sb-arc" x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor="#FF6A1A" />
          <stop offset=".3" stopColor="#FF8A3D" stopOpacity=".7" />
          <stop offset=".5" stopColor="#FFFFFF" stopOpacity=".05" />
          <stop offset=".7" stopColor="#3D8BFF" stopOpacity=".7" />
          <stop offset="1" stopColor="#2F7BFF" />
        </linearGradient>
        <radialGradient id="sb-pool" cx=".5" cy=".5" r=".5">
          <stop offset="0" stopColor="#2F6BFF" stopOpacity=".55" />
          <stop offset="1" stopColor="#2F6BFF" stopOpacity="0" />
        </radialGradient>
        <filter id="sb-blur" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="14" />
        </filter>
      </defs>
      <ellipse cx="800" cy="900" rx="640" ry="300" fill="url(#sb-pool)" />
      {/* The glow, then the crisp line over it; a second, wider arc echoes it. */}
      <ellipse cx="800" cy="880" rx="780" ry="800" fill="none" stroke="url(#sb-arc)" strokeWidth="26" opacity=".45" filter="url(#sb-blur)" />
      <ellipse cx="800" cy="880" rx="780" ry="800" fill="none" stroke="url(#sb-arc)" strokeWidth="2.5" />
      <ellipse cx="800" cy="920" rx="880" ry="850" fill="none" stroke="url(#sb-arc)" strokeWidth="1.2" opacity=".45" />
    </svg>
  );
}

/**
 * Two ways to turn, chosen on the client:
 *
 * - Pinned (md and up, motion allowed): the section holds still under the nav
 *   while the page scrolls through it, and the scroll turns the strip — one
 *   card per PER_CARD_VH of scrolling, with a short dwell on each card so a
 *   stop mid-wheel still lands on one. Past the last card the page moves on.
 * - Free (phones, or reduced motion): turns on its own every few seconds while
 *   on screen, or by swipe; a full-size card is taller than a phone screen,
 *   so it cannot be pinned.
 *
 * Arrows, dots, the arrow keys and clicking a side card work in both; pinned,
 * they scroll the page to that card.
 */
export function ErpFeatures() {
  const n = CARDS.length;
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState(0); // pinned: fractional card position
  const [active, setActive] = useState(0); // free: front card
  const prevActive = useRef(0);
  const prevPos = useRef(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const held = hovered || focused;
  const [inView, setInView] = useState(false);
  const [reduced, setReduced] = useState(false);
  const track = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLDivElement>(null);
  const swipe = useRef<number | null>(null);
  // The cards are taller than a laptop screen leaves under the nav, so from md
  // up the whole carousel is scaled to fit the window: the heading, the front
  // card and the arrows under it are on screen together. On a phone it stays
  // full size — shrunk, the text would be too small to read.
  const [fit, setFit] = useState({ scale: 1, height: 0 });

  const front = pinned ? Math.round(pos) : active;

  /** Scroll distance over which the pinned section turns through all cards. */
  const runway = () => (track.current ? track.current.offsetHeight - (window.innerHeight - NAV_H) : 0);

  const go = (to: number) => {
    if (!pinned) {
      setActive(((to % n) + n) % n);
      return;
    }
    const el = track.current;
    if (!el) return;
    const i = Math.max(0, Math.min(n - 1, to));
    const top = el.getBoundingClientRect().top + window.scrollY - NAV_H;
    window.scrollTo({ top: top + (runway() * i) / (n - 1), behavior: "smooth" });
  };

  useEffect(() => {
    const isReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    setReduced(isReduced);
    const io = new IntersectionObserver(([e]) => setInView(e?.isIntersecting ?? false), { threshold: 0.3 });
    if (stage.current) io.observe(stage.current);

    const measure = () => {
      const wide = window.innerWidth >= 768;
      setPinned(wide && !isReduced);
      const el = stage.current;
      if (!el) return;
      // offsetHeight is the tallest card, untouched by the scale transform.
      const natural = el.offsetHeight;
      const head = (heading.current?.offsetHeight ?? 0) + 24; /* + the gap under it */
      const room = window.innerHeight - NAV_H - 88 /* arrows + air */ - head;
      const scale = wide ? Math.max(0.5, Math.min(1, room / natural)) : 1;
      setFit({ scale, height: natural * scale });
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (stage.current) ro.observe(stage.current);
    window.addEventListener("resize", measure);
    return () => {
      io.disconnect();
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, []);

  // Pinned: the scroll position through the track is the card position.
  useEffect(() => {
    if (!pinned) return;
    let frame = 0;
    const read = () => {
      frame = 0;
      const el = track.current;
      const total = runway();
      if (!el || total <= 0) return;
      const p = Math.max(0, Math.min(1, (NAV_H - el.getBoundingClientRect().top) / total));
      const raw = p * (n - 1);
      // Hold each card for the first and last 20% of its stretch, turn in the
      // middle 60%.
      const i = Math.min(Math.floor(raw), n - 2);
      const f = Math.max(0, Math.min(1, (raw - i - 0.2) / 0.6));
      setPos(i + f);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(read);
    };
    read();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
    };
    // runway reads refs only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinned, n]);

  // Free: turn on its own only while on screen and nobody is reading it.
  useEffect(() => {
    if (pinned || !inView || held || reduced) return;
    const t = window.setTimeout(() => setActive((a) => (a + 1) % n), AUTO_MS);
    return () => window.clearTimeout(t);
  }, [pinned, active, inView, held, reduced, n]);

  // A new front card has not been hovered yet — and the old one's mouseleave
  // handler is gone, so it would otherwise hold the carousel for good.
  useEffect(() => {
    prevActive.current = active;
    setHovered(false);
  }, [active]);

  useEffect(() => {
    prevPos.current = pos;
  }, [pos]);

  const onPointerDown = (e: ReactPointerEvent) => {
    swipe.current = pinned ? null : e.clientX;
  };
  const onPointerUp = (e: ReactPointerEvent) => {
    if (swipe.current === null) return;
    const dx = e.clientX - swipe.current;
    swipe.current = null;
    if (Math.abs(dx) > 50) go(active + (dx < 0 ? 1 : -1));
  };

  return (
    <section
      id="features"
      className="relative overflow-x-clip px-4 py-16 sm:px-8 md:py-0 lg:px-12"
      // A dark stage, so the white cards and the light arcs behind them glow.
      style={{ background: "radial-gradient(ellipse 80% 70% at 50% 60%,#0B1433 0%,#060A1C 55%,#03050D 100%)" }}
    >
      <div
        ref={track}
        className="relative mx-auto max-w-site-inner"
        style={pinned ? { height: `calc(100vh - ${NAV_H}px + ${(n - 1) * PER_CARD_VH}vh)` } : undefined}
      >
        <div
          className={pinned ? "sticky flex flex-col justify-center" : ""}
          style={pinned ? { top: NAV_H, height: `calc(100vh - ${NAV_H}px)` } : undefined}
        >
        {/* Set smaller than other sections' headings, so the heading and the
            carousel under it fit one screen together. */}
        <div ref={heading} className="[&_h2]:text-white [&_p]:text-white/80">
          <SectionHeading
            eyebrow="Hero Features"
            title={
              // One line from lg; two on smaller screens, where one would not fit.
              <span className="block text-[.72em] leading-[1.18] lg:whitespace-nowrap lg:text-[.62em]">
                Every Thing You Need To Run Your School
                <br className="lg:hidden" /> <Accent>Smarter, Faster &amp; Better.</Accent>
              </span>
            }
            subtitle={
              <span className="text-[.86em]">
                Empowering Schools And Learners Through AI That <Blue>Simplifies Operations, Enhances Learning</Blue>, And
                Drives Progress For All.
              </span>
            }
          />
        </div>

        <div className="relative mt-6" style={fit.height ? { height: fit.height } : undefined}>
        <StageGlow />
        <div
          ref={stage}
          role="region"
          aria-roledescription="carousel"
          aria-label="Hero features"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === "ArrowRight") {
              e.preventDefault();
              go(front + 1);
            }
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              go(front - 1);
            }
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          className="relative z-10 grid touch-pan-y justify-items-center outline-none [--card-w:min(88vw,560px)] [perspective:2000px]"
          style={{ transform: `scale(${fit.scale})`, transformOrigin: "top center" }}
        >
          {CARDS.map((c, i) => {
            const t = THEME[c.theme];
            const d = ringOffset(i, pinned ? pos : active, n);
            // A card wrapping round the back of the ring jumps, unseen (it is
            // transparent there), rather than sweeping across the front.
            const wraps = Math.abs(d - ringOffset(i, pinned ? prevPos.current : prevActive.current, n)) > 1;
            const isFront = i === front;
            return (
              <div
                key={c.title}
                onClick={isFront ? undefined : () => go(i)}
                onMouseEnter={isFront ? () => setHovered(true) : undefined}
                onMouseLeave={isFront ? () => setHovered(false) : undefined}
                className={`w-[var(--card-w)] [grid-area:1/1] [transform-style:preserve-3d] ${isFront ? "" : "cursor-pointer"}`}
                style={{
                  ...slot(d),
                  transition:
                    reduced || wraps
                      ? "none"
                      : pinned
                        ? "transform .25s ease-out, opacity .25s ease-out"
                        : "transform .9s cubic-bezier(.2,.8,.2,1), opacity .9s ease",
                }}
              >
                <article
                  inert={!isFront}
                  aria-hidden={!isFront}
                  className="relative h-full rounded-[24px] p-[1.5px]"
                  style={{ background: t.border, boxShadow: isFront ? `0 30px 70px ${t.glow.replace(".35", ".22")}` : `0 16px 40px ${t.glow.replace(".35", ".08")}` }}
                >
                  <div className="flex h-full flex-col gap-5 rounded-[22.5px] bg-white p-4 sm:p-5">
                    <header className="flex items-center gap-3">
                      <Tile Icon={c.Icon} theme={c.theme} solid={c.solid} />
                      <div className="min-w-0">
                        <h3 className="text-[21px] font-semibold leading-[1.15] text-black sm:text-[23px]">{c.title}</h3>
                        <p className="mt-[3px] text-[11.5px] leading-[1.35] text-black">{c.subtitle}</p>
                      </div>
                    </header>
                    {c.body}
                    <a
                      href="#demo"
                      className="relative mx-auto mt-auto flex w-full items-center justify-center gap-2 overflow-hidden rounded-full px-4 py-[13px] text-center text-[14px] font-semibold text-white transition-transform duration-300 hover:scale-[1.02] sm:text-[15px]"
                      style={{ background: t.cta, boxShadow: `inset 0 -3px 0 ${t.ctaEdge}, 0 10px 22px ${t.glow}` }}
                    >
                      {c.cta}
                      <ArrowRight className="h-4 w-4 shrink-0" strokeWidth={2.5} />
                    </a>
                  </div>
                </article>
              </div>
            );
          })}
        </div>
        </div>

        <div className="mt-4 flex items-center justify-center gap-5">
          <button
            type="button"
            onClick={() => go(front - 1)}
            aria-label="Previous feature"
            className="grid h-11 w-11 place-items-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur transition hover:-translate-y-[2px] hover:bg-white/20"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2">
            {CARDS.map((c, i) => (
              <button
                key={c.title}
                type="button"
                onClick={() => go(i)}
                aria-label={c.title}
                aria-current={i === front}
                className={`h-[9px] rounded-full transition-all duration-300 ${i === front ? "w-7 bg-site-blue" : "w-[9px] bg-white/25 hover:bg-white/50"}`}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={() => go(front + 1)}
            aria-label="Next feature"
            className="grid h-11 w-11 place-items-center rounded-full border border-white/15 bg-white/10 text-white backdrop-blur transition hover:-translate-y-[2px] hover:bg-white/20"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>
        </div>
      </div>
    </section>
  );
}
