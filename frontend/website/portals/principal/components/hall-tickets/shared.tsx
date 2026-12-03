"use client";

import type { HallTicket } from "@skolar/api";

/**
 * What every hall-ticket template is handed.
 *
 * `ticket` comes straight from `GET /api/erp/exams/{id}/hall-tickets`; `school`
 * is the letterhead (the branded template prints it, the classic one shows only
 * the crest); `showSchedule` is the page's "Schedule Include" switch.
 */
export type TicketTemplateProps = {
  ticket: HallTicket;
  school: { name: string; address?: string | null; website?: string | null };
  showSchedule?: boolean;
};

export function fmtDate(d: string | null) {
  if (!d) return "—";
  try {
    return new Date(d).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }).toUpperCase();
  } catch { return d; }
}
export function weekday(d: string | null) {
  if (!d) return "";
  try { return new Date(d).toLocaleDateString("en-IN", { weekday: "long" }).toUpperCase(); } catch { return ""; }
}
export function fmtTime(t: string | null) {
  if (!t) return "—";
  const [h, m] = t.split(":");
  const hh = Number(h);
  return `${String(((hh + 11) % 12) + 1).padStart(2, "0")}:${m} ${hh < 12 ? "AM" : "PM"}`;
}

/** The exam's own instructions, one per line, or the standard set. */
export function instructionList(ticket: HallTicket): string[] {
  const own = (ticket.instructions ?? "")
    .split("\n")
    .map((l) => l.replace(/^\s*\d+[.)]\s*/, "").trim())
    .filter(Boolean);
  if (own.length) return own;
  return [
    "Candidates must report at the exam center on or before the reporting time.",
    "Carry this hall ticket along with a valid photo ID proof.",
    "Mobile phones, smart watches and other electronic gadgets are strictly prohibited.",
    "Follow all the instructions given by the invigilator.",
    "No candidate will be allowed to leave the exam hall before the completion of the exam.",
    "Any unfair means or misconduct will lead to disqualification.",
  ];
}

/** The school crest. An <img> when the school has a logo, else a drawn shield. */
export function Crest({ url, className = "h-14 w-14" }: { url?: string | null; className?: string }) {
  if (url) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt="" className={`${className} object-contain`} />;
  }
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden>
      <path d="M32 4l24 8v20c0 14-10 24-24 28C18 56 8 46 8 32V12z" fill="#1e3a8a" />
      <path d="M20 24h24v18a2 2 0 01-2 2H22a2 2 0 01-2-2z" fill="#fff" />
      <path d="M32 24v20M20 24c4-3 8-3 12 0M44 24c-4-3-8-3-12 0" stroke="#1e3a8a" strokeWidth="1.6" fill="none" />
      <circle cx="32" cy="10" r="2.4" fill="#fbbf24" />
    </svg>
  );
}

/** The passport-photo box: the student's photo, or the placeholder silhouette. */
export function PhotoBox({ url, className }: { url?: string | null; className?: string }) {
  return (
    <div className={`grid place-items-center overflow-hidden bg-slate-100 ${className ?? ""}`}>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="h-full w-full object-cover" />
      ) : (
        <svg viewBox="0 0 64 64" className="h-2/3 w-2/3 text-slate-300" aria-hidden>
          <circle cx="32" cy="22" r="12" fill="currentColor" />
          <path d="M8 60c0-13 11-20 24-20s24 7 24 20z" fill="currentColor" />
        </svg>
      )}
    </div>
  );
}

/**
 * The barcode / QR slot.
 *
 * Deliberately NOT a drawn pattern: this codebase has no barcode or QR encoder,
 * and bars that look scannable but decode to nothing would be worse than none at
 * an exam hall door. Prints the value in monospace so it can still be keyed or
 * read aloud. Adding `jsbarcode` + `qrcode` makes this a real symbol — one
 * dependency each, and only this component changes.
 */
export function CodeSlot({ value, label, className }: { value: string; label?: string; className?: string }) {
  return (
    <div className={`grid place-items-center border border-dashed border-slate-300 bg-white px-2 py-1 ${className ?? ""}`}>
      <span className="font-mono text-[10px] font-bold tracking-[0.18em] text-ink-800">{value || "—"}</span>
      {label && <span className="text-[8px] uppercase tracking-wide text-slate-400">{label}</span>}
    </div>
  );
}
