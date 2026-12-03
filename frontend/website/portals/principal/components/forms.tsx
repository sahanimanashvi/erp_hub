"use client";

import { useState } from "react";
import { Check, Copy, Eye, KeyRound, Mail, X } from "lucide-react";

// Shared form primitives — one place so every form validates the same way.

/**
 * Indian mobile number: exactly 10 digits, starting 6–9. The country code (+91)
 * is shown in the UI but NOT stored — we keep the bare 10-digit national number.
 */
export const INDIAN_PHONE_RE = /^[6-9]\d{9}$/;

export const isIndianPhone = (v: string | null | undefined): boolean =>
  INDIAN_PHONE_RE.test((v ?? "").trim());

/**
 * An address that could actually receive mail.
 *
 * Deliberately loose — enough to refuse "notanemail" and "a@b", not enough to
 * argue with a real address. It is the same shape the server enforces and the
 * same one the admission save uses to decide whether to create a login, so the
 * three cannot disagree: they used to, and the result was a student admitted
 * with an unusable address, no login, and no message saying so.
 */
export const isEmailish = (v: string | null | undefined): boolean =>
  /^[^\s@]+@[^\s@.]+\.[^\s@]{2,}$/.test((v ?? "").trim());

/** Today as yyyy-mm-dd, for a date input's `max` and for comparing one. */
export const today = (): string => new Date().toISOString().slice(0, 10);

/** Keep only digits; strip a leading 91 country code or leading zeros; cap at 10. */
export function sanitizePhone(raw: string): string {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.length > 10 && d.startsWith("91")) d = d.slice(2);
  d = d.replace(/^0+/, "");
  return d.slice(0, 10);
}

/**
 * Indian phone input with a fixed +91 prefix. Blocks anything that isn't a valid
 * 10-digit Indian mobile: non-digits are stripped on the way in, input is capped at
 * 10 digits, and an inline error shows until the number is valid. Emits the bare
 * 10-digit string via onChange.
 */
export function PhoneInput({
  value,
  onChange,
  placeholder = "10-digit mobile number",
  disabled,
  name,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  disabled?: boolean;
  name?: string;
}) {
  const invalid = value.length > 0 && !isIndianPhone(value);
  return (
    <div>
      <div
        className={`flex items-stretch overflow-hidden rounded-xl border bg-white transition focus-within:ring-2 ${
          invalid
            ? "border-red-400 focus-within:border-red-400 focus-within:ring-red-100"
            : "border-slate-200 focus-within:border-brand-500 focus-within:ring-brand-100"
        } ${disabled ? "opacity-60" : ""}`}
      >
        <span className="grid select-none place-items-center border-r border-slate-200 bg-slate-50 px-3 text-sm font-medium text-slate-500">
          +91
        </span>
        <input
          name={name}
          type="tel"
          inputMode="numeric"
          autoComplete="tel"
          maxLength={10}
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(sanitizePhone(e.target.value))}
          placeholder={placeholder}
          className="w-full bg-transparent px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 disabled:cursor-not-allowed"
        />
      </div>
      {invalid && (
        <p className="mt-1 text-xs font-medium text-red-500">Enter a valid 10-digit Indian mobile (starts 6–9).</p>
      )}
    </div>
  );
}

/**
 * Login-credentials dialog — shows the generated User ID (login email) and the
 * temporary password so the principal can hand them over. Used in two ways:
 *  - right after adding an employee/student (pass `emailed` to show delivery status);
 *  - as a "Login Details" viewer later (omit `emailed`).
 * `existingLogin`: the person already had a login (made earlier, or used at
 * another school), so it was linked as it is and no password was issued.
 */
export function LoginCredentialsModal({
  title = "Login Details",
  name,
  subtitle,
  email,
  password,
  emailed,
  existingLogin,
  onClose,
}: {
  title?: string;
  name?: string;
  subtitle?: string;
  email: string;
  password?: string;
  emailed?: boolean | null;
  existingLogin?: boolean;
  onClose: () => void;
}) {
  const [reveal, setReveal] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  const copy = async (label: string, value: string) => {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      /* clipboard blocked — ignore */
    }
  };

  const Field = ({ label, value, secret }: { label: string; value: string; secret?: boolean }) => (
    <div>
      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">{label}</p>
      <div className="flex items-center gap-2">
        <code className="flex-1 truncate rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-ink-800">
          {secret && !reveal ? "•".repeat(Math.max(8, value.length || 8)) : value || "—"}
        </code>
        {secret && value && (
          <button type="button" onClick={() => setReveal((v) => !v)} title={reveal ? "Hide" : "Show"} className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50">
            {reveal ? <Eye className="h-4 w-4" /> : <KeyRound className="h-4 w-4" />}
          </button>
        )}
        <button type="button" onClick={() => copy(label, value)} disabled={!value} title="Copy" className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-40">
          {copied === label ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
        </button>
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-2xl bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <h3 className="flex items-center gap-2 text-base font-bold text-ink-900"><KeyRound className="h-4 w-4 text-brand-600" /> {title}</h3>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-4 p-6">
          {(name || subtitle) && <p className="text-sm text-slate-500">{name}{subtitle ? ` · ${subtitle}` : ""}</p>}
          {emailed != null && (
            <div className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${emailed ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
              <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{emailed ? <>Credentials were <b>emailed to {email}</b>. Share the details below as a backup.</> : <>The email could <b>not</b> be sent — copy the credentials below and share them manually.</>}</span>
            </div>
          )}
          <Field label="User ID / Login Email" value={email} />
          {password ? <Field label="Temporary Password" value={password} secret /> : existingLogin ? (
            <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
              This email already had a login, so it was linked as it is and its password was not
              changed. They sign in with the password they already use, or “Forgot password” on
              the sign-in page.
            </p>
          ) : (
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Temporary Password</p>
              <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-500">
                Not readable — only a hash is kept, so no password can be shown after the
                moment it is issued. Use “Generate new password” to issue one.
              </p>
            </div>
          )}
          {password && (
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">The user signs in with the email above and this password, then changes it from Settings → Security.</p>
          )}
          <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 pt-4">
            <button type="button" onClick={() => copy("all", `Login email: ${email}${password ? `\nTemporary password: ${password}` : ""}`)} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
              {copied === "all" ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />} Copy credentials
            </button>
            <button type="button" onClick={onClose} className="inline-flex h-10 items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">Done</button>
          </div>
        </div>
      </div>
    </div>
  );
}
