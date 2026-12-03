"use client";

/**
 * Sidebar and topbar styling, shared by every portal.
 *
 * The dashboards were restyled first, which left them looking richer than the
 * frame around them. These tokens carry the same language — violet gradients,
 * pill geometry, soft coloured shadows — out into the shell so a portal reads as
 * one design rather than a new dashboard bolted onto an old chrome.
 */

/** The rail itself: white at the top, fading into the same violet the canvas uses. */
// bg-white under the gradient: the tint fades to a see-through 70% at the
// bottom, and without a solid colour beneath it the page behind the menu drawer
// showed through its lower half.
export const shellAside = "border-r border-slate-100 bg-white bg-gradient-to-b from-white via-white to-brand-50/70";

/** The current page: a filled gradient pill that carries its own coloured shadow. */
export const shellNavActive = "bg-gradient-to-r from-brand-600 to-brand-700 text-white shadow-md shadow-brand-600/25";

/** Everything else, until hovered. */
export const shellNavIdle = "text-ink-700 hover:bg-brand-50 hover:text-brand-700";

/** A collapsible group's parent row when one of its children is current. */
export const shellNavOpen = "bg-brand-50 text-brand-700";

/** Frosted bar over the tinted canvas. */
export const shellTopbar =
  "border-b border-slate-100 bg-white/85 backdrop-blur-md supports-[backdrop-filter]:bg-white/70";

/** Round icon button in the topbar. */
export const shellIconBtn =
  "grid h-10 w-10 shrink-0 place-items-center rounded-full text-slate-400 transition hover:bg-brand-50 hover:text-brand-700";
