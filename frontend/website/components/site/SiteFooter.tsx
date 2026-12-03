"use client";

import Link from "next/link";
import {
  BarChart3, BookOpen, Brain, Building2, ChevronRight, CirclePlay, FileText, FlaskConical, GraduationCap, LayoutGrid, LogIn,
  Mail, MessageCircle, MonitorPlay, Phone, School, ShieldCheck, Smartphone, Smile, Trash2, Users, type LucideIcon,
} from "lucide-react";
import { site, social } from "@/lib/site";

/**
 * Footer plus the fixed WhatsApp button.
 *
 * A frosted-glass card over a softly blurred photograph, in three columns:
 * brand (mark, tagline, description, four tinted value tiles, and the phone,
 * WhatsApp and email the site publishes), a "Products" list and a "Company"
 * list — each heading a tinted pill with an icon, each link with its own
 * coloured icon and a trailing chevron; then a hairline and the copyright /
 * follow / attribution row.
 *
 * The WhatsApp link is a real wa.me deep link built from the number the site
 * publishes, not a "#" placeholder — a floating chat button that goes nowhere
 * is worse than none, because the visitor has already decided to talk to you.
 */
// Derived from the one phone number the site publishes, so the button and the
// contact block can never disagree. wa.me wants digits only, no + or spaces.
const WHATSAPP_NUMBER = site.phone.replace(/\D/g, "");

const PRODUCTS: { label: string; Icon: LucideIcon; colour: string }[] = [
  { label: "School ERP", Icon: School, colour: "#1D6FE8" },
  { label: "AI Tutor", Icon: Brain, colour: "#7C3AED" },
  { label: "Live Learning Workspace", Icon: MonitorPlay, colour: "#16A34A" },
  { label: "Kids Learning", Icon: Smile, colour: "#F26A21" },
  { label: "AI Lab", Icon: FlaskConical, colour: "#0891B2" },
];

const COMPANY: { label: string; href: string; Icon: LucideIcon }[] = [
  // First: the footer is where a visitor looks once the nav has scrolled away,
  // and "Login" was the one thing this list never carried — a school whose
  // principal landed on the homepage had no way to their own data from it.
  // "Live Demo" below is the sandbox, which is not the same door.
  { label: "Login", href: "/login", Icon: LogIn },
  { label: "Live Demo", href: "/demo", Icon: CirclePlay },
  { label: "Get the App (Android)", href: "/apps", Icon: Smartphone },
  { label: "About Us", href: "/#about", Icon: Users },
  { label: "Blog", href: "/blog", Icon: BookOpen },
  { label: "Contact", href: "/#demo", Icon: Mail },
  { label: "Privacy Policy", href: "/privacy", Icon: ShieldCheck },
  { label: "Terms", href: "/terms", Icon: FileText },
  { label: "Data Deletion", href: "/data-deletion", Icon: Trash2 },
];

const VALUES = [
  { label: "Smarter Learning", icon: GraduationCap, cls: "bg-site-blue-tint text-site-blue" },
  { label: "Connected Schools", icon: Users, cls: "bg-site-orange-tint text-site-orange" },
  { label: "Secure & Reliable", icon: ShieldCheck, cls: "bg-site-green-tint text-site-green" },
  { label: "Better Futures", icon: BarChart3, cls: "bg-site-purple-tint text-site-purple" },
];

const linkCls =
  "group flex items-center gap-4 rounded-[10px] px-2 py-[7px] text-[16px] text-[#1F2433] transition-colors hover:bg-white/70 hover:text-site-blue";

export function SiteFooter() {
  return (
    <>
      <footer className="relative overflow-hidden px-4 pb-10 pt-12 sm:px-8 lg:px-12">
        {/* The backdrop: the sunlit study, blurred and washed pale. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/mission-room-960.webp"
          alt=""
          aria-hidden
          loading="lazy"
          decoding="async"
          className="absolute inset-0 h-full w-full scale-110 object-cover [filter:blur(10px)]"
        />
        <span aria-hidden className="absolute inset-0 bg-gradient-to-b from-white/70 via-[#EEF4FF]/75 to-white/80" />
        <div className="relative mx-auto max-w-site rounded-[28px] border border-white/80 bg-white/70 px-5 pb-6 pt-9 shadow-[inset_0_1px_0_#fff,0_30px_80px_-20px_rgba(11,27,58,.25)] backdrop-blur-xl sm:px-8 lg:px-12">
          <div className="grid gap-10 lg:grid-cols-[1.25fr_1fr_1fr] lg:gap-0">
            <div className="lg:pr-12">
              <div className="flex items-center gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/skolarbot-mark.png"
                  alt="Skolar Bot"
                  className="h-14 w-14 shrink-0 object-contain"
              loading="lazy"
              decoding="async"
                />
                <div>
                  <p className="text-[32px] font-bold leading-none tracking-[-.02em] text-black">
                    Skolar <span className="text-site-blue">Bot</span>
                  </p>
                  <p className="mt-[8px] text-[11px] font-medium uppercase tracking-[.18em] text-[#3D4557]">
                    {site.tagline}
                  </p>
                </div>
              </div>
              <p className="mt-6 max-w-[430px] text-[16px] leading-[1.6] text-[#1F2433]">
                A complete AI-powered education ecosystem — AI Tutors, Live Learning Workspace,
                School ERP, Kids Learning and AI Lab on one connected platform.
              </p>
              <ul className="mt-6 grid max-w-[460px] grid-cols-4 gap-3">
                {VALUES.map(({ label, icon: Icon, cls }) => (
                  <li key={label} className="flex flex-col items-center text-center">
                    <span className={`grid h-[56px] w-[56px] place-items-center rounded-[16px] shadow-[0_8px_18px_-8px_rgba(11,27,58,.25)] ${cls}`}>
                      <Icon className="h-6 w-6" />
                    </span>
                    <span className="mt-2 text-[13px] leading-[1.25] text-[#1F2433]">{label}</span>
                  </li>
                ))}
              </ul>

              {/* How to reach us: the one number and address the site publishes. */}
              <ul className="mt-6 flex flex-wrap gap-2 text-[14px]">
                <li>
                  <a
                    href={`tel:${site.phone.replace(/\s/g, "")}`}
                    className="inline-flex items-center gap-2 rounded-full border border-site-blue/20 bg-white/80 px-4 py-2 font-semibold text-site-navy transition-colors hover:border-site-blue hover:text-site-blue"
                  >
                    <Phone className="h-4 w-4 text-site-blue" /> {site.phone}
                  </a>
                </li>
                <li>
                  <a
                    href={`https://wa.me/${WHATSAPP_NUMBER}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 rounded-full border border-site-green/25 bg-white/80 px-4 py-2 font-semibold text-site-navy transition-colors hover:border-site-green hover:text-site-green"
                  >
                    <MessageCircle className="h-4 w-4 text-site-green" /> WhatsApp
                  </a>
                </li>
                <li>
                  <a
                    href={`mailto:${site.email}`}
                    className="inline-flex items-center gap-2 rounded-full border border-site-orange/25 bg-white/80 px-4 py-2 font-semibold text-site-navy transition-colors hover:border-site-orange hover:text-site-orange"
                  >
                    <Mail className="h-4 w-4 text-site-orange" /> {site.email}
                  </a>
                </li>
              </ul>
            </div>

            <div className="lg:border-l lg:border-[#DDE4EF] lg:px-10">
              <p className="inline-flex items-center gap-2 rounded-full bg-site-blue-tint px-5 py-[8px] text-[12px] font-semibold uppercase tracking-[.16em] text-site-blue">
                <LayoutGrid className="h-4 w-4" /> Products
              </p>
              <ul className="mt-4 flex flex-col">
                {PRODUCTS.map(({ label, Icon, colour }) => (
                  <li key={label}>
                    <Link href="/#products" className={linkCls}>
                      <Icon className="h-6 w-6 shrink-0" style={{ color: colour }} strokeWidth={1.9} />
                      <span className="flex-1">{label}</span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-site-blue transition-transform group-hover:translate-x-[2px]" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="lg:border-l lg:border-[#DDE4EF] lg:pl-10">
              <p className="inline-flex items-center gap-2 rounded-full bg-site-orange-tint px-5 py-[8px] text-[12px] font-semibold uppercase tracking-[.16em] text-site-orange">
                <Building2 className="h-4 w-4" /> Company
              </p>
              <ul className="mt-4 flex flex-col">
                {COMPANY.map((c) => (
                  <li key={c.label}>
                    <Link href={c.href} className={`${linkCls} !py-[5px]`}>
                      <c.Icon className="h-5 w-5 shrink-0 text-site-blue" strokeWidth={1.9} />
                      <span className="flex-1">{c.label}</span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-site-blue transition-transform group-hover:translate-x-[2px]" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="mt-8 flex flex-wrap items-center justify-between gap-[10px] border-t border-[#DDE4EF] pt-5 text-[13px] text-[#3D4557]">
            <span>{`© 2026 Skolar Bot by ${site.company}. All rights reserved.`}</span>
            <div className="order-last flex items-center gap-3 sm:order-none">
              <span className="text-[13px] font-semibold text-[#1F2433]">Follow us</span>
              <ul className="flex items-center gap-[10px]">
                {social.map(({ label, href, icon: Icon, idle, hover }) => (
                  <li key={label}>
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={`Skolar Bot on ${label}`}
                      title={label}
                      className={`grid h-10 w-10 place-items-center rounded-full transition-all duration-200 hover:-translate-y-[2px] ${idle} ${hover}`}
                    >
                      <Icon className="h-[20px] w-[20px]" strokeWidth={2} />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
            <span>www.skolarbot.com · Powered by {site.companyShort} Pvt. Ltd.</span>
          </div>
        </div>
      </footer>

      {/* A round icon button, not a labelled pill.
          The label went with the width: the mark carries the meaning, so the
          words were saying a second time what the green circle already says,
          and a 190px pill sat over the page's bottom-right corner on every
          screen. The name stays for anyone who cannot see it — aria-label for
          a screen reader, title for a hover. */}
      <a
        href={`https://wa.me/${WHATSAPP_NUMBER}`}
        target="_blank"
        rel="noopener noreferrer"
        title="Chat on WhatsApp"
        aria-label="Chat on WhatsApp"
        className="fixed bottom-[22px] right-[22px] z-[60] grid h-[52px] w-[52px] place-items-center rounded-full bg-site-green text-white shadow-[0_12px_30px_rgba(22,163,74,.45)] transition-transform hover:-translate-y-[3px]"
      >
        {/* The mark itself. lucide dropped its brand icons, and a letter "W"
            in a circle reads as nothing at 52px. */}
        <svg viewBox="0 0 24 24" aria-hidden className="h-[26px] w-[26px]" fill="currentColor">
          <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38a9.87 9.87 0 0 0 4.79 1.22h.01c5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2Zm0 18.15h-.01a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.23 8.25-8.23 2.2 0 4.27.86 5.83 2.41a8.18 8.18 0 0 1 2.41 5.83c0 4.54-3.7 8.23-8.24 8.23Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.24-.64.8-.78.97-.15.16-.29.18-.53.06-.25-.13-1.05-.39-1.99-1.23-.74-.66-1.24-1.47-1.38-1.72-.15-.25-.02-.38.11-.5.11-.11.25-.29.37-.44.12-.15.16-.25.25-.41.08-.17.04-.31-.02-.44-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.16 0-.43.06-.65.31-.23.25-.86.84-.86 2.05s.88 2.38 1 2.54c.12.17 1.73 2.64 4.2 3.7.59.26 1.04.41 1.4.52.59.19 1.12.16 1.55.1.47-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.06-.1-.23-.16-.48-.29Z" />
        </svg>
      </a>
    </>
  );
}
