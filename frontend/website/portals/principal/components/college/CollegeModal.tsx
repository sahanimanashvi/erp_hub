"use client";

import type { ReactNode } from "react";
import { X } from "lucide-react";

/** The dialog the college screens share. */
export function CollegeModal({ title, sub, onClose, children, compact = false }: {
  title: string;
  sub?: string;
  onClose: () => void;
  children: ReactNode;
  /** A prompt or a short form: a small centred box. Everything else fills the area beside the sidebar. */
  compact?: boolean;
}) {
  return (
    <div className={compact ? "fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40"} role="dialog" aria-modal="true" aria-label={title}>
      <div className={compact ? "max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-xl" : "h-full w-full overflow-y-auto bg-white p-6 shadow-xl"}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-ink-900">{title}</h2>
            {sub && <p className="mt-1 text-sm text-slate-500">{sub}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
