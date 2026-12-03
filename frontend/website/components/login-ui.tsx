"use client";

import type { ReactNode } from "react";

/** The sign-in card's look, shared by RealLogin and the password pages. */

export type Tone = { ring: string; dot: string; text: string; soft: string };

// Positional, matching the portals array (lib/site.ts): Principal amber, Staff
// cyan, Student blue, Parent emerald, the hues each portal already has.
export const TONES: Tone[] = [
  { ring: "ring-amber-200", dot: "bg-amber-500", text: "text-amber-700", soft: "bg-amber-50" },
  { ring: "ring-cyan-200", dot: "bg-cyan-500", text: "text-cyan-700", soft: "bg-cyan-50" },
  { ring: "ring-blue-200", dot: "bg-blue-500", text: "text-blue-700", soft: "bg-blue-50" },
  { ring: "ring-emerald-200", dot: "bg-emerald-500", text: "text-emerald-700", soft: "bg-emerald-50" },
];

export const field =
  "h-12 w-full rounded-xl border border-slate-200 bg-white pl-11 pr-4 text-sm text-ink-900 outline-none transition placeholder:text-slate-400 focus:border-brand-400 focus:ring-4 focus:ring-brand-50";

/**
 * One portal tile on the sign-in card. min-h pins the row so a two-line
 * caption on one tile cannot push it taller than the others, and line-clamp-2
 * stops a long name doing the same.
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
