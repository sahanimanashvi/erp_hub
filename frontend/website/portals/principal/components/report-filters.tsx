"use client";

import { ChevronDown } from "lucide-react";

/** The filter-bar primitives shared by the report screens. */
export const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

export const opts = (arr: string[]) => arr.map((o) => ({ value: o, label: o }));

export function Sel({ value, onChange, options, placeholder, name }: { value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder: string; name?: string }) {
  return (
    <div className="relative">
      <select name={name} value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o.value} value={o.value} className="text-ink-800">{o.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
export function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}
export function DateInput({ value, onChange, name, placeholder }: { value: string; onChange: (v: string) => void; name: string; placeholder: string }) {
  return <input type="date" name={name} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={`${inp} ${value ? "" : "text-slate-400"}`} />;
}
export function Radio({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-full border-2 transition ${checked ? "border-emerald-500" : "border-slate-300"}`}>
        {checked && <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />}
      </span>
      <input type="radio" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}
export function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-md border transition ${checked ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300 bg-white"}`}>
        {checked && <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor"><path d="M8 13.5l-3.5-3.5 1.4-1.4L8 10.7l6.1-6.1 1.4 1.4z" /></svg>}
      </span>
      <input type="checkbox" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}
export function FilterCard({ title, onSubmit, busy, children, submitLabel = "Submit" }: { title: string; onSubmit: () => void; busy?: boolean; children: React.ReactNode; submitLabel?: string }) {
  return (
    <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
      <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">{title}</h2>
      {children}
      <div className="mt-4 flex justify-end">
        <button onClick={onSubmit} disabled={busy} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{busy ? "Generating…" : submitLabel}</button>
      </div>
    </section>
  );
}
