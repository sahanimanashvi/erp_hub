"use client";

/**
 * The building blocks of a person's profile page: a bordered panel, its
 * heading, an icon row, a label/value row, a stat tile, the status pill and
 * the photo tile. They copy the student profile (/students/[id]) so the
 * employee profile reads the same way; the student page keeps its own copies.
 * The teacher portal's student profile and Account page are built from them
 * too, so a profile looks the same in every portal.
 */

import { useState, type ReactNode } from "react";
import { UserRound } from "lucide-react";

export function Panel({ className = "", children, testId }: { className?: string; children: ReactNode; testId?: string }) {
  return (
    <section data-testid={testId} className={`min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>
      {children}
    </section>
  );
}

export function PanelHead({ icon, title, action }: { icon?: ReactNode; title: string; action?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-5 py-4">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-ink-900">
        {icon && <span className="text-brand-600">{icon}</span>}
        {title}
      </h2>
      {action}
    </div>
  );
}

/** An icon in a soft tile, the label small above the value, as on a contact card. */
export function IconRow({ icon, label, value, wrap }: { icon: ReactNode; label: string; value: ReactNode; wrap?: boolean }) {
  return (
    <div className="flex items-center gap-4 py-2.5">
      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg border border-slate-200 bg-slate-50 text-slate-500">{icon}</span>
      <div className="min-w-0">
        <p className="text-xs text-slate-500">{label}</p>
        <p className={`text-sm font-medium text-ink-900 ${wrap ? "break-words" : "truncate"}`}>{value}</p>
      </div>
    </div>
  );
}

/** Label on the left, value on the right, one fact per line. */
export function KeyValue({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-6 py-2.5">
      <dt className="shrink-0 text-sm text-slate-500">{label}</dt>
      <dd className="min-w-0 break-words text-right text-sm font-medium text-ink-900">{value}</dd>
    </div>
  );
}

/** A figure with what it counts, and a coloured icon tile on the right. */
export function StatTile({ label, value, icon, tint, hint, hintTone }: { label: string; value: ReactNode; icon: ReactNode; tint: string; hint?: string; hintTone?: string }) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="min-w-0">
        <p className="text-sm text-slate-500">{label}</p>
        <p className="mt-2 truncate text-2xl font-bold tabular-nums text-ink-900">{value}</p>
        {hint && <p className={`mt-0.5 truncate text-xs ${hintTone ?? "text-slate-400"}`}>{hint}</p>}
      </div>
      <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl text-white shadow-sm ${tint}`}>{icon}</span>
    </div>
  );
}

export function StatusPill({ label, on }: { label: string; on: boolean }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-semibold ${on ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${on ? "bg-emerald-500" : "bg-slate-400"}`} />
      {label}
    </span>
  );
}

export function Chip({ children }: { children: ReactNode }) {
  return <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-700">{children}</span>;
}

/** The person's photo, or their initials on a brand tile when there is none. */
export function ProfileTile({ name, photoUrl }: { name: string; photoUrl: string | null }) {
  const [ok, setOk] = useState(true);
  const letters = name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0] ?? "").join("").toUpperCase();
  return (
    <span className="relative grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-brand-500 to-brand-700 text-xl font-bold text-white shadow-sm">
      {photoUrl && ok ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={photoUrl} alt={name} onError={() => setOk(false)} className="absolute inset-0 h-full w-full object-cover" />
      ) : (
        letters || <UserRound className="h-7 w-7" />
      )}
    </span>
  );
}

export type ProfileTab<K extends string> = { key: K; label: string; count?: number };

/** The row of tabs under the identity card. */
export function ProfileTabs<K extends string>({ tabs, value, onChange }: { tabs: ProfileTab<K>[]; value: K; onChange: (k: K) => void }) {
  return (
    <Panel className="overflow-x-auto">
      <div role="tablist" className="flex min-w-max gap-1 px-3">
        {tabs.map((t) => {
          const on = value === t.key;
          return (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => onChange(t.key)}
              className={`relative -mb-px inline-flex items-center gap-1.5 whitespace-nowrap border-b-2 px-3.5 py-3 text-sm font-medium transition ${on ? "border-brand-600 text-brand-700" : "border-transparent text-slate-600 hover:text-ink-900"}`}
            >
              {t.label}
              {t.count != null && t.count > 0 && (
                <span className={`rounded-full px-1.5 text-[11px] font-semibold ${on ? "bg-brand-50 text-brand-700" : "bg-slate-100 text-slate-500"}`}>{t.count}</span>
              )}
            </button>
          );
        })}
      </div>
    </Panel>
  );
}
