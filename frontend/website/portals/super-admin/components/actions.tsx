"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { AlertTriangle, Loader2, Lock, Search, X } from "lucide-react";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/* ---------------- Modal shell ---------------- */

// Open modals, oldest first. Esc closes only the top one, so a confirmation
// opened over an edit panel goes first and the panel stays.
const openModals: symbol[] = [];

/** Esc closes the modal, as people expect, unless something inside used the key itself. */
function useEscapeToClose(onClose: () => void) {
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const id = Symbol("modal");
    openModals.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;
      if (openModals[openModals.length - 1] !== id) return;
      e.preventDefault();
      close.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      openModals.splice(openModals.indexOf(id), 1);
    };
  }, []);
}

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
  useEscapeToClose(onClose);
  return (
    <div className={compact ? "fixed inset-0 z-50 flex items-center justify-center p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex"} role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div className={`relative z-10 w-full overflow-y-auto bg-white shadow-2xl ${compact ? "max-h-[90vh] max-w-lg rounded-2xl" : "h-full"}`}>
        <div className="sticky top-0 flex items-start justify-between border-b border-slate-100 bg-white px-6 py-5">
          <div>
            <h2 className="text-lg font-bold text-ink-900">{title}</h2>
            {subtitle && <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700">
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
  options?: string[];
  required?: boolean;
  placeholder?: string;
  full?: boolean; // span both columns
  defaultValue?: string;
};

export type FormValues = Record<string, string>;

export function FormModal({
  title,
  subtitle,
  fields,
  submitLabel = "Save",
  submitIcon,
  onClose,
  onSubmit,
}: {
  title: string;
  subtitle?: string;
  fields: Field[];
  submitLabel?: string;
  submitIcon?: ReactNode;
  onClose: () => void;
  onSubmit: (values: FormValues) => void;
}) {
  const [values, setValues] = useState<FormValues>(() =>
    Object.fromEntries(fields.map((f) => [f.name, f.defaultValue ?? (f.type === "select" ? f.options?.[0] ?? "" : "")])),
  );
  const [error, setError] = useState("");

  function set(name: string, v: string) {
    setValues((prev) => ({ ...prev, [name]: v }));
    setError("");
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const missing = fields.find((f) => f.required && !String(values[f.name] ?? "").trim());
    if (missing) return setError(`${missing.label} is required.`);
    onSubmit(values);
  }

  return (
    // A short form (four fields or fewer) is a small centred box; a longer one opens beside the sidebar.
    <ModalShell title={title} subtitle={subtitle} onClose={onClose} compact={fields.length <= 4}>
      <form onSubmit={submit} className="space-y-4 px-6 py-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {fields.map((f) => (
            <div key={f.name} className={f.full || f.type === "textarea" ? "sm:col-span-2" : ""}>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">
                {f.label} {f.required && <span className="text-red-500">*</span>}
              </label>
              {f.type === "select" ? (
                <select value={values[f.name]} onChange={(e) => set(f.name, e.target.value)} className={inp}>
                  {(f.options ?? []).map((o) => (
                    <option key={o} value={o}>{o}</option>
                  ))}
                </select>
              ) : f.type === "textarea" ? (
                <textarea value={values[f.name]} onChange={(e) => set(f.name, e.target.value)} rows={3} placeholder={f.placeholder} className={inp} />
              ) : (
                <input type={f.type ?? "text"} value={values[f.name]} onChange={(e) => set(f.name, e.target.value)} placeholder={f.placeholder} className={inp} />
              )}
            </div>
          ))}
        </div>
        {error && <p className="text-sm font-medium text-red-600">{error}</p>}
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
}: {
  title: string;
  message: ReactNode;
  confirmLabel?: string;
  confirmIcon?: ReactNode;
  tone?: "brand" | "danger";
  onClose: () => void;
  onConfirm: () => void;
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
            className={`inline-flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold text-white transition ${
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

/* ---------------- Row action menu (fixed-position, escapes overflow) ---------------- */

export function RowMenu({
  items,
  x,
  y,
  onClose,
}: {
  items: { label: string; onClick: () => void; danger?: boolean }[];
  x: number;
  y: number;
  onClose: () => void;
}) {
  return (
    <>
      <div className="fixed inset-0 z-40" onClick={onClose} />
      <div className="fixed z-50 w-44 rounded-xl border border-slate-100 bg-white py-1 shadow-xl" style={{ top: y + 4, left: Math.max(8, x - 176) }}>
        {items.map((it) => (
          <button
            key={it.label}
            onClick={() => { onClose(); it.onClick(); }}
            className={`block w-full px-3.5 py-2 text-left text-sm transition hover:bg-slate-50 ${it.danger ? "text-red-600 hover:bg-red-50" : "text-slate-700"}`}
          >
            {it.label}
          </button>
        ))}
      </div>
    </>
  );
}

/* ---------------- Search box ---------------- */

/**
 * Trailing debounce. Search hits the API on every change, so without this a
 * six-letter name fires six requests and the responses race — the last one to
 * ARRIVE wins, not the last one typed.
 */
export function useDebounced<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return settled;
}

/** Roster search box: icon, clear button, Escape to clear, live result count. */
export function SearchBar({
  value, onChange, placeholder, busy, result, label,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  busy?: boolean;
  result?: string | null;
  label: string;
}) {
  return (
    <div className="mb-4 flex items-center gap-3">
      <div className="relative flex-1 sm:max-w-md">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            // Esc clears a typed search first; only an empty box lets it close a modal around it.
            if (e.key === "Escape" && value) { e.preventDefault(); onChange(""); }
          }}
          placeholder={placeholder}
          aria-label={label}
          className="h-11 w-full rounded-xl border border-slate-200 bg-white pl-10 pr-10 text-sm outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
        />
        {busy ? (
          <Loader2 className="absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-brand-600" />
        ) : value ? (
          <button
            onClick={() => onChange("")}
            aria-label="Clear search"
            className="absolute right-2.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>
      {result && <span className="text-sm text-slate-500">{result}</span>}
    </div>
  );
}

/* ---------------- Toast ---------------- */

export function Toast({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="fixed bottom-6 left-1/2 z-[60] -translate-x-1/2 rounded-xl bg-slate-900 px-5 py-3 text-sm font-medium text-white shadow-xl">
      {message}
    </div>
  );
}

/**
 * Hook: a success toast that auto-dismisses. Returns [message, notify].
 *
 * The timer is tracked and cancelled — on the next toast and on unmount. Left
 * uncancelled, every notification pinned a closure over this component's state
 * for 2.6 seconds after the page had navigated away, and a burst of them (a bulk
 * suspend, a CSV import) left a queue of setState calls firing into unmounted
 * trees. Small individually; the kind of thing that shows up as heap that never
 * comes back down over a long session.
 */
export function useToast(): [string, (msg: string, ms?: number) => void] {
  const [msg, setMsg] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // `ms`: how long it stays. An error worth reading needs longer than "Saved." does.
  const notify = useCallback((m: string, ms = 2600) => {
    if (timer.current) clearTimeout(timer.current);
    setMsg(m);
    timer.current = setTimeout(() => setMsg(""), ms);
  }, []);

  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  return [msg, notify];
}

/* ---------------- CSV download ---------------- */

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


/* ---------------- Outage + scope states ---------------- */

/**
 * "This could not be read", said out loud.
 *
 * The failure mode this exists to prevent: a read fails, the page falls back to
 * zero, and a total outage renders identically to a platform with no schools, no
 * users and no revenue. An operator cannot tell those apart, and the wrong one is
 * a business-ending conclusion. So a failed read says so — and the figures beside
 * it show "—" rather than a number nothing measured.
 */
export function DataUnavailable({
  title,
  detail,
  onRetry,
  retrying,
}: {
  title: string;
  detail?: string;
  onRetry?: () => void;
  retrying?: boolean;
}) {
  return (
    <div role="alert" className="flex flex-wrap items-start gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3.5">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-rose-800">{title}</p>
        {detail && <p className="mt-0.5 text-sm text-rose-700">{detail}</p>}
      </div>
      {onRetry && (
        <button
          onClick={onRetry}
          disabled={retrying}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-700 transition hover:bg-rose-100 disabled:opacity-50"
        >
          {retrying && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          {retrying ? "Retrying…" : "Retry"}
        </button>
      )}
    </div>
  );
}

/**
 * A school-scoped screen reached at platform scope, refusing to guess.
 *
 * Reads pool every tenant into one undifferentiated list, and writes are routed
 * by the `sch` claim on the token — so with no school selected a new record has
 * nowhere to land. The bulk-import screen already refuses on exactly this
 * ground; the ERP list screens showed cross-tenant rows and an Add button
 * instead, which is the same hazard with none of the guard.
 */
export function ChooseSchoolFirst({ what }: { what: string }) {
  return (
    <div className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-6">
      <div className="flex items-start gap-3">
        <Lock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
        <div>
          <p className="font-semibold text-amber-900">Choose a school first</p>
          <p className="mt-1 max-w-2xl text-sm text-amber-800">
            {what} belong to one school. With no school selected this view would pool every
            tenant together with no way to tell the rows apart, and anything created here would be
            routed by the school on your session token — which currently names none.
          </p>
          <p className="mt-2 text-sm text-amber-800">
            Pick a school from the switcher in the top bar, then come back.
          </p>
        </div>
      </div>
    </div>
  );
}
