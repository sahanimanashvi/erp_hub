"use client";

import { useRef, useState, type FormEvent, type ReactNode } from "react";
import { ExternalLink, X } from "lucide-react";
import { useFocusTrap } from "@principal/lib/focus-trap";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/* ---------------- Modal shell ---------------- */

export function ModalShell({
  title,
  subtitle,
  onClose,
  children,
  compact,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  /** A prompt or a short form: a small centred box. Everything else fills the area beside the sidebar. */
  compact?: boolean;
}) {
  // A dialog owes the keyboard four things: focus moves in when it opens, Tab
  // stays inside, Escape closes it, and focus goes back to whatever opened it.
  // None of that happened before — Tab walked straight out into the page behind.
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, onClose);
  return (
    <div className={compact ? "fixed inset-0 z-50 flex items-center justify-center p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex"}>
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative z-10 w-full overflow-y-auto bg-white shadow-2xl ${compact ? "max-h-[90vh] max-w-lg rounded-2xl" : "h-full"}`}
      >
        <div className="sticky top-0 flex items-start justify-between border-b border-slate-100 bg-white px-6 py-5">
          <div>
            <h2 className="text-lg font-bold text-ink-900">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
          </div>
          <button onClick={onClose} aria-label={`Close ${title}`} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

/* ---------------- Field-driven form modal ---------------- */

export type Field = {
  name: string;
  label: string;
  type?: "text" | "number" | "date" | "time" | "email" | "tel" | "select" | "textarea";
  /**
   * A fixed list, or a function of the form's current values for a select that
   * depends on another — e.g. Section listing only the chosen Class's sections.
   */
  options?: string[] | ((values: FormValues) => string[]);
  /** Go back to the first option whenever this other field changes, even if the
   *  current choice is still on offer: Section "B" of one class is not Section
   *  "B" of the next. The field named has to come earlier in the form. */
  resetOn?: string;
  required?: boolean;
  /** On a select, the form starts with nothing chosen and this as the blank
   *  first choice, so a required one has to be picked rather than defaulted. */
  placeholder?: string;
  full?: boolean; // span both columns
  defaultValue?: string;
  /** Bounds on a date (YYYY-MM-DD), fixed or read from the form, e.g. a Due Date
   *  no earlier than the Assigned Date above it. The picker greys out the rest and
   *  Submit says which bound a typed date broke. */
  min?: string | ((values: FormValues) => string | undefined);
  max?: string | ((values: FormValues) => string | undefined);
  /** What the bound is, for the message: "the assigned date". */
  minLabel?: string;
  maxLabel?: string;
  /** Filled in from another field when that one changes, e.g. Teacher from the
   *  chosen Subject's teacher. `value` returning undefined leaves it as it is;
   *  the user can still change it after. The field named has to come earlier. */
  fillFrom?: { field: string; value: (values: FormValues) => string | undefined };
};

const boundOf = (b: Field["min"], values: FormValues) => (typeof b === "function" ? b(values) : b) || undefined;

export type FormValues = Record<string, string>;

/** A field's choices, resolving the dependent-select form against `values`. */
function optionsOf(f: Field, values: FormValues): string[] {
  return typeof f.options === "function" ? f.options(values) : f.options ?? [];
}

export function FormModal({
  title,
  subtitle,
  fields,
  submitLabel = "Save",
  submitIcon,
  onClose,
  onSubmit,
  error: externalError,
}: {
  title: string;
  subtitle?: string | ((values: FormValues) => string);
  fields: Field[];
  submitLabel?: string;
  submitIcon?: ReactNode;
  onClose: () => void;
  onSubmit: (values: FormValues) => void;
  /** A server-side rejection (e.g. a 409 clash) shown inside the form, next to the fields it concerns. */
  error?: string;
}) {
  // Built in field order so a dependent select can resolve against the values
  // decided before it (Section reads the Class chosen above it).
  const [values, setValues] = useState<FormValues>(() => {
    const init: FormValues = {};
    for (const f of fields) {
      init[f.name] = f.defaultValue ?? (f.type === "select" && !f.placeholder ? optionsOf(f, init)[0] ?? "" : "");
    }
    return init;
  });
  const [error, setError] = useState("");

  function set(name: string, v: string) {
    setValues((prev) => {
      const next = { ...prev, [name]: v };
      for (const f of fields) {
        if (f.fillFrom?.field !== name) continue;
        const filled = f.fillFrom.value(next);
        if (filled !== undefined) next[f.name] = filled;
      }
      // Re-point any dependent select whose current choice is no longer on
      // offer, so the form can never submit a stale pairing like Class 6 – D.
      for (const f of fields) {
        if (f.type !== "select" || typeof f.options !== "function") continue;
        const opts = optionsOf(f, next);
        const moved = !!f.resetOn && next[f.resetOn] !== prev[f.resetOn];
        const blank = !!f.placeholder && !next[f.name];
        if (moved || (!blank && !opts.includes(next[f.name] ?? ""))) next[f.name] = f.placeholder ? "" : opts[0] ?? "";
      }
      return next;
    });
    setError("");
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const missing = fields.find((f) => f.required && !String(values[f.name] ?? "").trim());
    if (missing) return setError(`${missing.label} is required.`);
    for (const f of fields) {
      const v = String(values[f.name] ?? "");
      if (!v) continue;
      const lo = boundOf(f.min, values), hi = boundOf(f.max, values);
      if (lo && v < lo) return setError(`${f.label} cannot be before ${f.minLabel ?? lo}.`);
      if (hi && v > hi) return setError(`${f.label} cannot be after ${f.maxLabel ?? hi}.`);
    }
    onSubmit(values);
  }

  return (
    // A short form (four fields or fewer) is a small centred box; a longer one opens beside the sidebar.
    <ModalShell title={title} subtitle={typeof subtitle === "function" ? subtitle(values) : subtitle} onClose={onClose} compact={fields.length <= 4}>
      <form onSubmit={submit} className="space-y-4 px-6 py-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {fields.map((f) => (
            <div key={f.name} className={f.full || f.type === "textarea" ? "sm:col-span-2" : ""}>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">
                {f.label} {f.required && <span className="text-red-500">*</span>}
              </label>
              {f.type === "select" ? (
                <select value={values[f.name]} onChange={(e) => set(f.name, e.target.value)} className={inp}>
                  {f.placeholder && <option value="" disabled>{f.placeholder}</option>}
                  {optionsOf(f, values).map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>
              ) : f.type === "textarea" ? (
                <textarea value={values[f.name]} onChange={(e) => set(f.name, e.target.value)} rows={3} placeholder={f.placeholder} className={inp} />
              ) : (
                <input type={f.type ?? "text"} value={values[f.name]} min={boundOf(f.min, values)} max={boundOf(f.max, values)} onChange={(e) => set(f.name, e.target.value)} placeholder={f.placeholder} className={inp} />
              )}
            </div>
          ))}
        </div>
        {(error || externalError) && <p className="text-sm font-medium text-red-600" role="alert">{error || externalError}</p>}
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
            Cancel
          </button>
          <button type="submit" className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">
            {submitIcon}
            {submitLabel}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/* ---------------- Confirm / action modal ---------------- */

export function ConfirmModal({
  title,
  message,
  confirmLabel = "Confirm",
  confirmIcon,
  tone = "brand",
  onClose,
  onConfirm,
  busy = false,
}: {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  confirmIcon?: ReactNode;
  tone?: "brand" | "danger";
  onClose: () => void;
  onConfirm: () => void;
  /** The action is running: the confirm button is disabled so a second click can't repeat it. */
  busy?: boolean;
}) {
  return (
    <ModalShell compact title={title} onClose={onClose}>
      <div className="space-y-5 px-6 py-5">
        <div className="text-sm text-ink-700">{message}</div>
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
          <button onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
            Cancel
          </button>
          <button
            onClick={onConfirm}
            disabled={busy}
            className={`inline-flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold text-white transition disabled:opacity-60 ${
              tone === "danger" ? "bg-red-600 hover:bg-red-700" : "bg-gradient-to-r from-accent-400 to-accent-500 hover:brightness-95"
            }`}
          >
            {confirmIcon}
            {confirmLabel}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

/* ---------------- Toast ---------------- */

export function Toast({ message, href }: { message: string; href?: string }) {
  if (!message) return null;
  return (
    <div className="fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 items-center gap-2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-medium text-white shadow-xl">
      <span>{message}</span>
      {href && (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 font-semibold text-white underline decoration-white/40 underline-offset-2 transition hover:bg-white/20 hover:decoration-white"
        >
          {href.replace(/^https?:\/\//, "").replace(/\/$/, "")}
          <ExternalLink className="h-3.5 w-3.5 shrink-0" />
        </a>
      )}
    </div>
  );
}

/**
 * Hook: a success toast that auto-dismisses. Returns [message, notify, href].
 *
 * The third element is optional on both sides — every existing caller
 * destructures two and renders ``<Toast message={toast} />``, and keeps working
 * untouched. Pass a URL as the second argument to ``notify`` and the toast
 * carries a real link.
 *
 * A linked toast stays up four times as long. 2.6 seconds is fine for "Saved ✓",
 * which is only telling you something already happened; it is not enough time to
 * read an address, decide to open it, and move a mouse to it — a link nobody can
 * catch is worse than no link, because it was visibly offered.
 */
export function useToast(): [string, (msg: string, href?: string) => void, string] {
  const [msg, setMsg] = useState("");
  const [link, setLink] = useState("");
  function notify(m: string, to = "") {
    setMsg(m);
    setLink(to);
    setTimeout(() => {
      setMsg("");
      setLink("");
    }, to ? 10_000 : 2600);
  }
  return [msg, notify, link];
}

/* ---------------- CSV download ---------------- */

export function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const csv = [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
  // No byte-order mark here: this also writes the upload templates, and the
  // import side does not strip one, so it would land in the first header.
  // Reports use lib/exports' downloadCsv, which adds it.
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename.endsWith(".csv") ? filename : `${filename}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}
