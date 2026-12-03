"use client";

import type { ReactNode } from "react";
import {
  ArrowRight, ChevronRight, GraduationCap, KeyRound,
  School, ShieldCheck, UserRound, Users, UsersRound,
} from "lucide-react";
import { portalUrl } from "@skolar/ui";
import { firstThisSession, track } from "@/lib/track";
import { portals, type Portal } from "@/lib/site";

/**
 * The demo door — one card per portal, each with its own "Login as" button.
 *
 * Every portal behind it runs a pre-signed-in demo account, so there is
 * nothing to type: the email-and-password form this used to be only ever held
 * a demo address the visitor had just picked from a tile underneath it. The
 * card IS that pick, and pressing it opens the portal.
 */

export type Tone = { ring: string; dot: string; text: string; soft: string };

// Positional, matching the portals array: Principal amber, Staff cyan,
// Student blue, Parent emerald — the hues each portal already had.
// Shared with RealLogin's tiles.
export const TONES: Tone[] = [
  { ring: "ring-amber-200", dot: "bg-amber-500", text: "text-amber-700", soft: "bg-amber-50" },
  { ring: "ring-cyan-200", dot: "bg-cyan-500", text: "text-cyan-700", soft: "bg-cyan-50" },
  { ring: "ring-blue-200", dot: "bg-blue-500", text: "text-blue-700", soft: "bg-blue-50" },
  { ring: "ring-emerald-200", dot: "bg-emerald-500", text: "text-emerald-700", soft: "bg-emerald-50" },
];

// The role names the Meta event reports, by portal slug. The teacher portal is
// "Staff" everywhere a visitor sees it.
const PORTAL_LABEL: Record<string, string> = {
  principal: "Principal",
  teacher: "Staff",
  student: "Student",
  parent: "Parent",
};

export const field =
  "h-12 w-full rounded-xl border border-slate-200 bg-white pl-11 pr-4 text-sm text-ink-900 outline-none transition placeholder:text-slate-400 focus:border-brand-400 focus:ring-4 focus:ring-brand-50";

type DemoCard = {
  title: string;
  caption: string;
  action: string;
  icon: ReactNode;
  /** Card border and its faint wash. */
  card: string;
  /** The round icon well. */
  well: string;
  chevron: string;
  button: string;
};

// Keyed by portal slug, so the cards follow the portals list rather than
// restating where each one lives.
const CARDS: Record<string, DemoCard> = {
  principal: {
    title: "Principal Portal",
    caption: "For School Administrators and Principals",
    action: "Login as Principal",
    icon: <School className="h-9 w-9" strokeWidth={2.2} />,
    card: "border-orange-200/80 bg-gradient-to-br from-orange-50/70 via-white to-white",
    well: "bg-orange-100/70 text-orange-600",
    chevron: "text-orange-300",
    button: "from-orange-500 to-orange-600 shadow-[0_14px_30px_-14px_rgba(234,88,12,.8)]",
  },
  teacher: {
    title: "Staff Portal",
    caption: "For Teachers and School Staff",
    action: "Login as Staff",
    icon: <Users className="h-9 w-9" strokeWidth={2.2} />,
    card: "border-sky-200/80 bg-gradient-to-br from-sky-50/70 via-white to-white",
    well: "bg-sky-100/70 text-sky-600",
    chevron: "text-sky-300",
    button: "from-sky-500 to-sky-600 shadow-[0_14px_30px_-14px_rgba(2,132,199,.8)]",
  },
  student: {
    title: "Student Portal",
    caption: "For Students",
    action: "Login as Student",
    icon: <GraduationCap className="h-9 w-9" strokeWidth={2.2} />,
    card: "border-blue-200/80 bg-gradient-to-br from-blue-50/70 via-white to-white",
    well: "bg-blue-100/70 text-blue-600",
    chevron: "text-blue-300",
    button: "from-blue-500 to-blue-600 shadow-[0_14px_30px_-14px_rgba(37,99,235,.8)]",
  },
  parent: {
    title: "Parent Portal",
    caption: "For Parents and Guardians",
    action: "Login as Parent",
    icon: <UsersRound className="h-9 w-9" strokeWidth={2.2} />,
    card: "border-emerald-200/80 bg-gradient-to-br from-emerald-50/70 via-white to-white",
    well: "bg-emerald-100/70 text-emerald-600",
    chevron: "text-emerald-300",
    button: "from-emerald-500 to-emerald-600 shadow-[0_14px_30px_-14px_rgba(5,150,105,.8)]",
  },
};

export function PortalLogin() {
  function open(p: Portal) {
    // Meta's DemoPortalOpen: which roles a prospect looks at. Once per portal
    // per visit, so going back and forth between cards is not more interest.
    const portal = PORTAL_LABEL[p.slug];
    if (portal && firstThisSession(`portal.${p.slug}`)) track("demo_portal_open", { portal });
    // Straight to the portal's DASHBOARD, not to its login page. ?auto=1 tells
    // the portal to sign the demo account in as it boots, behind its own
    // loading state.
    // portalUrl, not p.href: href is compiled in from an env var that points
    // at the production subdomain, so signing in from a laptop or a phone on
    // the LAN used to land on the LIVE portal.
    const target = portalUrl(p.href, p.localPort).replace(/\/$/, "");
    // Beacon, so the count survives the navigation that follows.
    track("portal_opened", { portal: p.slug, product: "erp" });
    window.location.href = `${target}/dashboard?auto=1`;
  }

  return (
    <div className="mx-auto w-full max-w-[1040px]">
      {/* ── lock-up ── */}
      <div className="text-center">
        {/* The full Skolar Bot lockup — the same block the portals and the AI
            apps show, so a visitor meets one identity wherever they land. It
            carries the wordmark and tagline itself. */}
        <img
          src="/skolarbot-lockup.webp"
          width={1683}
          height={344}
          decoding="async"
          alt="Skolar Bot"
          className="mx-auto h-auto w-56 max-w-[75%]"
        />
      </div>

      <div className="mt-8 grid gap-5 md:grid-cols-2">
        {portals.map((p) => {
          const c = CARDS[p.slug];
          if (!c) return null;
          return (
            // The whole card opens the portal — the chevron says so — and the
            // "Login as" bar is its label, so one button, not two nested.
            <button
              key={p.slug}
              type="button"
              onClick={() => open(p)}
              aria-label={c.action}
              className={`group flex flex-col rounded-3xl border p-5 text-left shadow-[0_18px_40px_-28px_rgba(30,42,86,.35)] transition duration-300 hover:-translate-y-0.5 hover:shadow-[0_24px_48px_-26px_rgba(30,42,86,.45)] sm:p-6 ${c.card}`}
            >
              <span className="flex items-center gap-5">
                <span className={`grid h-20 w-20 shrink-0 place-items-center rounded-full sm:h-24 sm:w-24 ${c.well}`}>
                  {c.icon}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xl font-extrabold tracking-tight text-ink-900 sm:text-2xl">{c.title}</span>
                  <span className="mt-1 block text-sm leading-snug text-slate-500 sm:text-base">{c.caption}</span>
                </span>
                <ChevronRight
                  className={`h-6 w-6 shrink-0 transition group-hover:translate-x-0.5 ${c.chevron}`}
                />
              </span>
              <span
                className={`mt-5 inline-flex h-13 w-full items-center justify-center gap-2.5 rounded-2xl bg-gradient-to-r py-3.5 text-base font-semibold text-white transition group-hover:brightness-95 ${c.button}`}
              >
                {c.action} <ArrowRight className="h-5 w-5 transition group-hover:translate-x-0.5" />
              </span>
            </button>
          );
        })}
      </div>

      <div className="mt-6 flex flex-wrap items-center justify-center gap-x-8 gap-y-3 text-sm">
        <a href="/#contact" className="inline-flex items-center gap-1.5 font-semibold text-brand-600 hover:text-brand-700">
          <KeyRound className="h-4 w-4" /> Need access?
        </a>
        <a href="/download" className="inline-flex items-center gap-1.5 text-slate-500 hover:text-ink-900">
          <UserRound className="h-4 w-4" /> Get the app
        </a>
      </div>

      <p className="mt-6 flex items-center justify-center gap-2 text-center text-xs text-slate-400">
        <ShieldCheck className="h-4 w-4 shrink-0 text-brand-500" />
        Your data is secure with us. We never share your information.
      </p>
    </div>
  );
}

/**
 * One tile, used by BOTH cards.
 *
 * The two rows used to be written separately and drifted: different icon,
 * different padding, and a height that followed whichever label happened to
 * wrap. min-h pins the row so a two-line caption on one card cannot push its
 * tiles taller than the other's, and line-clamp-2 stops a long name doing the
 * same. That is what makes the two cards read as one design.
 */
export function PortalTile({
  title, caption, icon, tone, selected, onPick,
}: {
  title: string;
  caption: string;
  icon: ReactNode;
  tone: Tone;
  selected: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={selected}
      className={`flex min-h-[116px] flex-col items-center justify-start gap-2 rounded-2xl px-2.5 py-4 text-center ring-1 transition ${
        selected ? `${tone.soft} ${tone.ring} ring-2` : "bg-white ring-slate-200 hover:bg-slate-50"
      }`}
    >
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${tone.dot} text-white`}>
        {icon}
      </span>
      <span className={`line-clamp-2 text-xs font-bold leading-tight ${tone.text}`}>{title}</span>
      <span className="line-clamp-2 text-[11px] leading-tight text-slate-400">{caption}</span>
    </button>
  );
}
