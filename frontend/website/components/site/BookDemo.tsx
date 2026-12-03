"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import {
  BarChart3,
  Building2,
  CalendarDays,
  CheckCircle2,
  Landmark,
  Loader2,
  Mail,
  MessageSquareText,
  Phone,
  UserRound,
  Users,
} from "lucide-react";
import { attribution, metaServerKeys, newEventId, track } from "@/lib/track";
import { site } from "@/lib/site";
import { Accent } from "@/components/site/SectionHeading";

/**
 * Book a Demo — a light, pale-blue panel in three columns: the pitch and
 * contact rows, a drawn illustration (a friendly robot pointing at a tilted
 * "Welcome to Smarter Schools" dashboard card, built in HTML/SVG because there
 * is no asset for it), and a white form card with icon-led inputs.
 *
 * The chrome is new; the behaviour is deliberately identical to the existing
 * Contact section: same POST to /api/leads, same demo_request_submitted /
 * demo_request_failed dataLayer events, same both-shapes error parsing. The
 * lead path took a week of debugging to email reliably and the GTM funnel is
 * wired to those exact event names — re-implementing either would quietly
 * break measurement that is live.
 */
export function BookDemo() {
  const [status, setStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [error, setError] = useState("");

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStatus("submitting");
    setError("");
    const form = e.currentTarget;
    const data = Object.fromEntries(new FormData(form).entries());
    // One id per submission, so this submission's Lead reaches Meta once.
    const eventId = newEventId();

    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...data,
          source_path: window.location.pathname,
          ...attribution(),
          event_id: eventId,
          ...metaServerKeys(),
        }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        // Next route answers {error:"text"}; /api/* proxies to the backend,
        // whose envelope is {error:{code,message}}. Read either, never render
        // the object itself.
        const raw = body?.error;
        const msg =
          typeof raw === "string"
            ? raw
            : typeof raw?.message === "string"
              ? raw.message
              : "Something went wrong. Please try again.";
        track("demo_request_failed", { reason: msg, status_code: res.status });
        throw new Error(msg);
      }
      // Fired on the server's 201, never on click: every lead 502'd silently
      // for a week, and click-tracking would have logged all of it as won.
      track("demo_request_submitted", {
        event_id: eventId,
        school: String(data.school ?? ""),
        has_phone: Boolean(String(data.phone ?? "").trim()),
        has_message: Boolean(String(data.message ?? "").trim()),
      });
      setStatus("success");
      form.reset();
    } catch (err) {
      setStatus("error");
      setError(err instanceof Error ? err.message : "Unexpected error");
    }
  }

  const field =
    "w-full rounded-[10px] border border-[#DCE3EE] bg-white py-[12px] pl-[42px] pr-[14px] text-[14.5px] text-site-navy outline-none transition-colors placeholder:text-[#6B7385] focus:border-site-blue focus:ring-2 focus:ring-site-blue/15";

  return (
    <section id="demo" className="bg-white px-4 pb-6 pt-[40px] sm:px-8 lg:px-12">
      <div
        data-reveal
        className="relative mx-auto grid max-w-site items-center gap-8 overflow-hidden rounded-[26px] border border-[#D6E3F7] px-5 py-8 sm:px-10 lg:grid-cols-[minmax(0,.85fr)_minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-6 lg:py-9"
        style={{ background: "linear-gradient(135deg,#F6F9FF 0%,#EEF4FD 55%,#F3F7FE 100%)" }}
      >
        <span aria-hidden className="pointer-events-none absolute -bottom-24 right-[-60px] hidden h-[260px] w-[260px] rounded-full bg-site-blue/[.06] md:block" />

        <div className="relative">
          <span className="-ml-5 inline-flex items-center gap-2 sm:-ml-10">
            <span aria-hidden className="h-px w-5 bg-site-orange sm:w-8" />
            <span className="rounded-full border border-site-orange/40 bg-site-orange-tint px-5 py-[5px] text-[11px] font-semibold uppercase tracking-[.1em] text-site-orange">
              Book a demo
            </span>
            <span aria-hidden className="h-px w-8 bg-site-orange" />
          </span>
          <h2 className="mt-4 text-[clamp(30px,2.6vw,38px)] font-bold leading-[1.05] tracking-[-.03em] text-black">
            See Skolar Bot
            <br />
            <Accent>in action.</Accent>
          </h2>
          <p className="mt-4 max-w-[300px] text-[13.5px] leading-[1.55] text-[#2A3142]">
            Tell us about your school and we&apos;ll set up a personalized walkthrough.
            Typically responds within 24 hours.
          </p>

          {/* Read from lib/site, not retyped: these appear in the footer too,
              and a stale number on one page is the kind of thing nobody
              notices until a lead cannot reach you. */}
          <div className="mt-5 flex flex-col gap-[6px] text-[13px] text-[#2A3142]">
            <ContactRow icon={<Phone className="h-[11px] w-[11px]" />}>
              <a href={`tel:${site.phone.replace(/\s/g, "")}`} className="hover:text-site-blue">
                {site.phone}
              </a>
            </ContactRow>
            <ContactRow icon={<Mail className="h-[11px] w-[11px]" />}>
              <a href={`mailto:${site.email}`} className="break-all hover:text-site-blue">
                {site.email}
              </a>
            </ContactRow>
            <ContactRow icon={<Building2 className="h-[11px] w-[11px]" />}>
              <span>{site.company}</span>
            </ContactRow>
          </div>

          <Link
            href="/demo"
            className="mt-5 inline-flex items-center gap-2 rounded-full border border-[#C9D6EA] bg-white/70 px-4 py-[8px] text-[12.5px] font-semibold text-black transition-colors hover:border-site-blue hover:bg-white"
          >
            <span className="h-[7px] w-[7px] rounded-full bg-site-green [animation:sbPulse_1.6s_ease-in-out_infinite]" />
            Or skip the call — open the live demo →
          </Link>
        </div>

        <div aria-hidden className="relative hidden h-[300px] lg:block">
          <DemoIllustration />
        </div>

        <div className="relative rounded-[18px] bg-white p-4 shadow-[0_20px_50px_rgba(29,111,232,.08)] sm:p-5">
          {status === "success" ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center text-center">
              <span className="grid h-16 w-16 place-items-center rounded-full bg-site-green-tint">
                <CheckCircle2 className="h-9 w-9 text-site-green" />
              </span>
              <p className="mt-4 text-[22px] font-bold text-black">Thank you!</p>
              <p className="mt-2 max-w-sm text-[15px] leading-[1.55] text-[#3D4557]">
                We&apos;ve received your request. Our team will reach out within 24 hours.
              </p>
              <button
                type="button"
                onClick={() => setStatus("idle")}
                className="mt-5 rounded-full border border-site-blue/40 px-5 py-2 text-[14px] font-semibold text-site-blue hover:bg-site-blue-tint"
              >
                Submit another response
              </button>
            </div>
          ) : (
            <form onSubmit={onSubmit} className="flex flex-col gap-[10px]">
              <IconField icon={<UserRound />}>
                <input name="name" required placeholder="Full name *" aria-label="Full name" className={field} />
              </IconField>
              <IconField icon={<Mail />}>
                <input
                  name="email"
                  type="email"
                  required
                  placeholder="Work email *"
                  aria-label="Work email"
                  className={field}
                />
              </IconField>
              <div className="grid gap-[10px] sm:grid-cols-2">
                <IconField icon={<Landmark />}>
                  <input name="school" required placeholder="School name *" aria-label="School name" className={field} />
                </IconField>
                <IconField icon={<Phone />}>
                  <input name="phone" placeholder="Phone" aria-label="Phone" className={field} />
                </IconField>
              </div>
              <IconField icon={<MessageSquareText />} top>
                <textarea
                  name="message"
                  rows={3}
                  placeholder="Message"
                  aria-label="Message"
                  className={`${field} resize-y`}
                />
              </IconField>

              {/* Honeypot — the backend treats a filled `website` as a bot
                  and silently accepts. Hidden from humans and from AT. */}
              <input
                type="text"
                name="website"
                tabIndex={-1}
                autoComplete="off"
                aria-hidden="true"
                className="hidden"
              />

              {status === "error" && (
                <p className="rounded-[10px] border border-red-200 bg-red-50 px-3 py-2 text-[13.5px] font-medium text-red-600">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={status === "submitting"}
                className="relative mt-1 inline-flex h-[46px] w-full items-center justify-center gap-2 overflow-hidden rounded-full text-[15px] font-semibold text-white shadow-[0_10px_24px_rgba(255,90,0,.25)] transition-transform hover:-translate-y-[2px] disabled:opacity-80"
                style={{ background: "linear-gradient(90deg,#FF5A00,#F98A2B)" }}
              >
                {status === "submitting" ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Submitting…
                  </>
                ) : (
                  <>Request Demo →</>
                )}
                <span
                  aria-hidden
                  className="absolute left-0 top-0 h-full w-[40%] [animation:sbShine_3.2s_ease-in-out_infinite]"
                  style={{ background: "linear-gradient(90deg,transparent,rgba(255,255,255,.4),transparent)" }}
                />
              </button>
            </form>
          )}
        </div>
      </div>
    </section>
  );
}

function ContactRow({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="flex items-center gap-[10px]">
      <span className="grid h-[20px] w-[20px] shrink-0 place-items-center rounded-full bg-site-blue text-white">
        {icon}
      </span>
      {children}
    </span>
  );
}

/** Positions a small grey lucide icon inside the left padding of an input. */
function IconField({ icon, children, top = false }: { icon: ReactNode; children: ReactNode; top?: boolean }) {
  return (
    <label className="relative block">
      <span
        aria-hidden
        className={`pointer-events-none absolute left-[14px] text-[#8A93A6] [&>svg]:h-[16px] [&>svg]:w-[16px] ${
          top ? "top-[14px]" : "top-1/2 -translate-y-1/2"
        }`}
      >
        {icon}
      </span>
      {children}
    </label>
  );
}

/** Tilted white dashboard card with a waving robot in front of it. Decorative. */
function DemoIllustration() {
  return (
    <div className="absolute inset-0">
      <span className="absolute left-[4%] top-[18%] h-[190px] w-[190px] rounded-full bg-site-blue/[.07]" />
      <span className="absolute bottom-[-6%] left-[18%] h-[120px] w-[120px] rounded-full bg-site-blue/[.06]" />

      {/* Dashboard card */}
      <div className="absolute right-0 top-[4%] w-[78%] [perspective:900px]">
        <div
          className="flex overflow-hidden rounded-[16px] border border-white bg-white/95 shadow-[0_30px_60px_rgba(29,111,232,.16)]"
          style={{ transform: "rotateY(-16deg) rotateZ(-5deg)", transformOrigin: "left center" }}
        >
          <div className="flex w-[34px] flex-col items-center gap-3 bg-site-navy py-4 text-white/80">
            <UserRound className="h-[13px] w-[13px]" />
            <Users className="h-[13px] w-[13px]" />
            <CalendarDays className="h-[13px] w-[13px]" />
          </div>
          <div className="flex-1 p-3">
            <div className="flex items-center justify-between">
              <p className="text-[10.5px] font-semibold text-black">Skolar Bot</p>
              <span className="flex items-center gap-1">
                <span className="h-[5px] w-[5px] rounded-full bg-[#C9D6EA]" />
                <span className="h-[5px] w-[5px] rounded-full bg-[#C9D6EA]" />
                <span className="h-[9px] w-[26px] rounded-full bg-site-blue" />
              </span>
            </div>
            <div className="mt-3 flex items-start justify-between">
              <p className="text-[13px] font-semibold leading-[1.2] text-black">
                Welcome to
                <br />
                Smarter Schools
              </p>
              <span className="mt-1 flex flex-col gap-1">
                <span className="h-[4px] w-[26px] rounded-full bg-[#E3EAF5]" />
                <span className="h-[4px] w-[20px] rounded-full bg-[#E3EAF5]" />
              </span>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <Tile className="bg-white">
                <span className="h-[18px] w-[18px] rounded-full" style={{ background: "conic-gradient(#1D6FE8 0 30%,#F26A21 30% 75%,#E3EAF5 75%)" }} />
              </Tile>
              <Tile className="bg-site-green-tint text-site-green"><Users className="h-[16px] w-[16px]" /></Tile>
              <Tile className="bg-site-blue-tint text-site-blue"><CalendarDays className="h-[16px] w-[16px]" /></Tile>
              <Tile className="bg-white text-site-blue-light"><BarChart3 className="h-[16px] w-[16px]" /></Tile>
              <Tile className="bg-site-orange-tint text-site-orange"><BarChart3 className="h-[16px] w-[16px]" /></Tile>
              <div className="flex flex-col justify-center gap-[5px] px-1">
                <span className="h-[4px] w-full rounded-full bg-[#E3EAF5]" />
                <span className="h-[4px] w-4/5 rounded-full bg-[#E3EAF5]" />
                <span className="h-[4px] w-3/5 rounded-full bg-[#E3EAF5]" />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Dotted grid, bottom */}
      <span
        className="absolute bottom-[4%] right-[14%] h-[34px] w-[90px] opacity-60"
        style={{ backgroundImage: "radial-gradient(#9DB5DA 1px,transparent 1.3px)", backgroundSize: "12px 12px" }}
      />

      {/* Robot */}
      <svg viewBox="0 0 160 200" className="absolute bottom-[-2%] left-[2%] w-[46%] drop-shadow-[0_18px_24px_rgba(29,111,232,.18)] [animation:sbFloat_6s_ease-in-out_infinite]">
        <defs>
          <linearGradient id="bdBody" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#FFFFFF" />
            <stop offset="1" stopColor="#E6EEFA" />
          </linearGradient>
        </defs>
        {/* antenna + sparks */}
        <line x1="72" y1="30" x2="72" y2="14" stroke="#9DB5DA" strokeWidth="3" strokeLinecap="round" />
        <circle cx="72" cy="11" r="5" fill="#F26A21" />
        <path d="M58 6l-4-6M70 -1l0 0M86 4l5-5M90 12l7-1" stroke="#F98A2B" strokeWidth="2.5" strokeLinecap="round" />
        {/* ears */}
        <rect x="18" y="52" width="12" height="26" rx="5" fill="#1D6FE8" />
        <rect x="114" y="52" width="12" height="26" rx="5" fill="#1D6FE8" />
        {/* head */}
        <rect x="26" y="28" width="92" height="74" rx="32" fill="url(#bdBody)" stroke="#D6E3F7" />
        <rect x="36" y="42" width="72" height="46" rx="22" fill="#0B1B3A" />
        <path d="M52 64q6-7 12 0M80 64q6-7 12 0" stroke="#5B9BFF" strokeWidth="4" fill="none" strokeLinecap="round" />
        <path d="M64 74q8 7 16 0" stroke="#5B9BFF" strokeWidth="3.5" fill="none" strokeLinecap="round" />
        {/* body */}
        <rect x="40" y="104" width="64" height="62" rx="24" fill="url(#bdBody)" stroke="#D6E3F7" />
        <circle cx="72" cy="134" r="15" fill="#0B1B3A" />
        <path d="M67 126l13 8-13 8z" fill="#FFFFFF" />
        {/* arms */}
        <path d="M100 118q20-6 30-26" stroke="#D6E3F7" strokeWidth="14" strokeLinecap="round" fill="none" />
        <path d="M100 118q20-6 30-26" stroke="#FFFFFF" strokeWidth="11" strokeLinecap="round" fill="none" />
        <circle cx="132" cy="88" r="8" fill="#1D6FE8" />
        <path d="M44 120q-14 10-14 28" stroke="#D6E3F7" strokeWidth="14" strokeLinecap="round" fill="none" />
        <path d="M44 120q-14 10-14 28" stroke="#FFFFFF" strokeWidth="11" strokeLinecap="round" fill="none" />
        <circle cx="30" cy="150" r="7" fill="#1D6FE8" />
        {/* feet */}
        <rect x="50" y="166" width="16" height="22" rx="7" fill="#E6EEFA" stroke="#D6E3F7" />
        <rect x="78" y="166" width="16" height="22" rx="7" fill="#E6EEFA" stroke="#D6E3F7" />
        <ellipse cx="58" cy="191" rx="11" ry="5" fill="#1D6FE8" />
        <ellipse cx="86" cy="191" rx="11" ry="5" fill="#F26A21" />
      </svg>
    </div>
  );
}

function Tile({ className, children }: { className: string; children: ReactNode }) {
  return (
    <span className={`grid h-[38px] place-items-center rounded-[8px] shadow-[0_2px_8px_rgba(11,27,58,.05)] ${className}`}>
      {children}
    </span>
  );
}
