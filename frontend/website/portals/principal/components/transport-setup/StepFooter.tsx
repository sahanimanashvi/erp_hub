"use client";

/**
 * Back / Continue for a Transport setup step. School Setup's StageFooter is
 * pinned across the whole window, which suits its full-screen page; Transport
 * setup sits in the portal beside the sidebar, so this one stays inside the
 * content column, stuck to the bottom of the screen while the step scrolls.
 */

import { useContext } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { StageNav } from "@principal/components/school-setup/kit";

export function StepFooter() {
  const nav = useContext(StageNav);
  return (
    <div className="sticky bottom-0 z-10 -mx-1 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-soft backdrop-blur">
      {nav.back ? (
        <button type="button" onClick={nav.back.go} className="inline-flex h-10 items-center gap-2 rounded-xl px-3 text-sm font-semibold text-slate-600 transition hover:bg-slate-50">
          <ArrowLeft className="h-4 w-4" /> Back to {nav.back.label}
        </button>
      ) : (
        <span />
      )}
      {nav.next && (
        <button type="button" onClick={nav.next.go} className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white transition hover:bg-brand-700">
          Continue to {nav.next.label} <ArrowRight className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}
