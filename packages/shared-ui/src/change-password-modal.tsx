"use client";

import { useState } from "react";
import { useModalA11y } from "./lib/modal-a11y";
import { Eye, EyeOff, Lock, X, Loader2 } from "lucide-react";

/** The server's rule (auth-service ChangePasswordRequest): 8 to 128 characters. */
export const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;

/**
 * Shared change-password modal. API-agnostic: the host passes `onSubmit`, which
 * calls the backend (`api.changePassword`). Handles validation, busy + inline
 * success/error so it works in any portal regardless of its toast setup.
 */
export function ChangePasswordModal({
  onClose,
  onSubmit,
  onChanged,
}: {
  onClose: () => void;
  onSubmit: (currentPassword: string, newPassword: string) => Promise<unknown>;
  /**
   * After a change the server signs every session out; the portal should too,
   * or this one stays signed in until its access token runs out (Parent BUG-118).
   */
  onChanged?: () => void;
}) {
  const [cur, setCur] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [show, setShow] = useState(false);
  // Focus in, Tab trapped, Escape closes, focus restored on the way out.
  // Escape is disabled while a save is in flight, for the same reason the
  // backdrop click and the X button are: the request cannot be recalled.
  const dialogRef = useModalA11y<HTMLDivElement>(onClose, { closeOnEscape: !busy });

  const field =
    "h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100";

  async function save() {
    setMsg(null);
    if (!cur || !next || !confirm) return setMsg({ ok: false, text: "Fill in all password fields." });
    if (next.length < PASSWORD_MIN) return setMsg({ ok: false, text: `The new password needs at least ${PASSWORD_MIN} characters.` });
    if (next.length > PASSWORD_MAX) return setMsg({ ok: false, text: `The new password can be at most ${PASSWORD_MAX} characters.` });
    if (next === cur) return setMsg({ ok: false, text: "The new password must be different from the current one." });
    if (next !== confirm) return setMsg({ ok: false, text: "New passwords do not match." });
    setBusy(true);
    try {
      await onSubmit(cur, next);
      setCur(""); setNext(""); setConfirm("");
      if (onChanged) {
        setMsg({ ok: true, text: "Password changed. Signing you out: sign in again with the new password." });
        setTimeout(onChanged, 1500);
      } else {
        setMsg({ ok: true, text: "Password changed successfully." });
        setTimeout(onClose, 900);
      }
    } catch {
      setMsg({ ok: false, text: "Couldn't change password — check your current password." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={busy ? undefined : onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Change password"
        className="w-full max-w-sm rounded-2xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="flex items-center gap-2 text-base font-bold text-ink-900"><Lock className="h-4 w-4 text-brand-600" /> Change Password</h3>
          <button onClick={onClose} disabled={busy} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 disabled:opacity-40"><X className="h-4 w-4" /></button>
        </div>
        <div className="space-y-3 px-5 py-5">
          {/* What the password needs, said before it is typed (Parent BUG-115). */}
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
            At least {PASSWORD_MIN} characters, different from the current one. A mix of words, numbers and symbols is harder to guess.
          </p>
          {([
            ["Current Password", cur, setCur, "current-password"],
            ["New Password", next, setNext, "new-password"],
            ["Confirm New Password", confirm, setConfirm, "new-password"],
          ] as const).map(([label, val, set, auto], i) => (
            <div key={label}>
              <label htmlFor={`pw-${i}`} className="mb-1.5 block text-xs font-semibold text-slate-700">{label} <span className="text-rose-500">*</span></label>
              <div className="relative">
                {/* Shown or hidden together; autocomplete lets a password manager fill and save them (BUG-116). */}
                <input
                  id={`pw-${i}`}
                  type={show ? "text" : "password"}
                  value={val}
                  onChange={(e) => set(e.target.value)}
                  autoComplete={auto}
                  required
                  minLength={i === 0 ? undefined : PASSWORD_MIN}
                  maxLength={PASSWORD_MAX}
                  className={`${field} pr-10`}
                />
                <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Hide passwords" : "Show passwords"} title={show ? "Hide passwords" : "Show passwords"} className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-md text-slate-400 hover:text-slate-700">
                  {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {i === 1 && next.length > 0 && next.length < PASSWORD_MIN && <p className="mt-1 text-[11px] text-amber-600">{PASSWORD_MIN - next.length} more character{PASSWORD_MIN - next.length === 1 ? "" : "s"}</p>}
            </div>
          ))}
          {msg && <p className={`rounded-lg px-3 py-2 text-xs ${msg.ok ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-600"}`}>{msg.text}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button onClick={onClose} disabled={busy} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button onClick={save} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">{busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Updating…</> : "Update Password"}</button>
        </div>
      </div>
    </div>
  );
}
