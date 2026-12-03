"use client";

import { useState, useRef, useCallback, type ReactNode } from "react";
import { X } from "lucide-react";

/** Toast — a transient message with auto-dismiss. `const [toast, notify] = useToast()`. */
export function useToast(): [string, (msg: string) => void] {
  const [msg, setMsg] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = useCallback((m: string) => {
    setMsg(m);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setMsg(""), 2600);
  }, []);
  return [msg, notify];
}

export function Toast({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-lg">
      {message}
    </div>
  );
}

/**
 * A full-screen dialog with a sticky header — the shell every editing popup in this
 * portal sits inside. Mirrors the principal portal's; the two are separate Next
 * apps, so a component cannot be shared between them.
 */
export function ModalShell({
  title, subtitle, onClose, children, compact,
}: {
  title: string; subtitle?: string; onClose: () => void; children: ReactNode;
  /** A prompt or a short form: a small centred box. Everything else fills the area beside the sidebar. */
  compact?: boolean;
}) {
  return (
    <div className={compact ? "fixed inset-0 z-50 flex items-center justify-center p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex"} role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div className={`relative z-10 w-full overflow-y-auto bg-white shadow-2xl ${compact ? "max-h-[90vh] max-w-lg rounded-2xl" : "h-full"}`}>
        <div className="sticky top-0 flex items-start justify-between border-b border-slate-100 bg-white px-6 py-5">
          <div>
            <h2 className="text-lg font-bold text-slate-900">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmModal({
  title, message, confirmLabel = "Confirm", tone = "brand", onClose, onConfirm, busy = false, children,
}: {
  title: string; message: string; confirmLabel?: string; tone?: "brand" | "danger"; onClose: () => void; onConfirm: () => void;
  /** Anything the confirmation has to ask for, under the message. */
  children?: ReactNode;
  /** The action is running: the confirm button is disabled so a second click can't repeat it. */
  busy?: boolean;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">{title}</h3>
          <button onClick={onClose} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50"><X className="h-4 w-4" /></button>
        </div>
        <div className="px-5 py-5"><p className="text-sm text-ink-700">{message}</p>{children}</div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button onClick={onClose} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button onClick={onConfirm} disabled={busy} className={`inline-flex h-10 items-center rounded-xl px-4 text-sm font-semibold text-white transition disabled:opacity-60 ${tone === "danger" ? "bg-rose-600 hover:bg-rose-700" : "bg-gradient-to-r from-accent-400 to-accent-500 hover:brightness-95"}`}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}


/** Build a CSV in the browser and hand it to the user. Quotes are doubled so a
 *  value containing a comma or a quote survives the round trip. */
export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const csv = [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
