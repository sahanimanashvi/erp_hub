"use client";

import type { ReactNode } from "react";

/**
 * One portal tile, shared by both doors — /demo's picker and /login's.
 *
 * It was written twice before (once per card inside PortalLogin) and the two
 * copies drifted: different icon, different padding, and a height that followed
 * whichever label happened to wrap. Now that the same tile has to appear on two
 * separate PAGES as well, a single definition is the only thing that keeps the
 * demo and the real sign-in looking like one product.
 *
 * min-h pins the row so a two-line caption cannot make one grid taller than
 * another, and line-clamp-2 stops a long name doing the same.
 */

export type Tone = { ring: string; dot: string; text: string; soft: string };

// Positional, matching the `portals` array: Principal amber, Staff cyan,
// Student blue, Parent emerald — the hues each portal already had.
export const TONES: Tone[] = [
  { ring: "ring-amber-200", dot: "bg-amber-500", text: "text-amber-700", soft: "bg-amber-50" },
  { ring: "ring-cyan-200", dot: "bg-cyan-500", text: "text-cyan-700", soft: "bg-cyan-50" },
  { ring: "ring-blue-200", dot: "bg-blue-500", text: "text-blue-700", soft: "bg-blue-50" },
  { ring: "ring-emerald-200", dot: "bg-emerald-500", text: "text-emerald-700", soft: "bg-emerald-50" },
];

export const AI_TONE: Tone = {
  ring: "ring-fuchsia-200",
  dot: "bg-fuchsia-500",
  text: "text-fuchsia-700",
  soft: "bg-fuchsia-50",
};

export function PortalTile({
  title,
  caption,
  icon,
  tone,
  selected,
  onPick,
  busy = false,
}: {
  title: string;
  caption: string;
  icon: ReactNode;
  tone: Tone;
  selected: boolean;
  onPick: () => void;
  /** This tile is the one opening. Dims the rest without moving anything. */
  busy?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={selected}
      className={`flex min-h-[116px] flex-col items-center justify-start gap-2 rounded-2xl px-2.5 py-4 text-center ring-1 transition ${
        selected ? `${tone.soft} ${tone.ring} ring-2` : "bg-white ring-slate-200 hover:bg-slate-50"
      } ${busy ? "cursor-wait opacity-60" : ""}`}
    >
      <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-full ${tone.dot} text-white`}>
        {icon}
      </span>
      <span className={`line-clamp-2 text-xs font-bold leading-tight ${tone.text}`}>{title}</span>
      <span className="line-clamp-2 text-[11px] leading-tight text-slate-400">{caption}</span>
    </button>
  );
}
