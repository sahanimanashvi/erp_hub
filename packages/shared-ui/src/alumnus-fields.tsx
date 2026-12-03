"use client";

import type { ReactNode } from "react";

/** The fields of an alumni record, filled in by the office or by the graduate. Controlled: the caller holds the value. */
export interface AlumnusValue {
  email: string; phone: string; city: string; occupation: string; organisation: string; designation: string; linkedin: string; consent: boolean;
}

export const OCCUPATION_OPTIONS = [
  { key: "employed", label: "Employed" }, { key: "higher_studies", label: "Higher studies" }, { key: "business", label: "Own business" }, { key: "other", label: "Other" },
];

const inp = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

export function AlumnusFields({ value, onChange, self = false }: { value: AlumnusValue; onChange: (v: AlumnusValue) => void; self?: boolean }) {
  const set = (k: keyof AlumnusValue) => (e: { target: { value: string } }) => onChange({ ...value, [k]: e.target.value });
  const org = value.occupation === "higher_studies" ? "Institution" : value.occupation === "business" ? "Business" : "Organisation";
  const role = value.occupation === "higher_studies" ? "Course" : "Designation";
  const field = (label: string, el: ReactNode) => <label className="block"><span className="mb-1.5 block text-sm font-medium text-ink-700">{label}</span>{el}</label>;
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {field("Now", <select value={value.occupation} onChange={set("occupation")} className={inp}><option value="">Not known</option>{OCCUPATION_OPTIONS.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}</select>)}
      {field("City", <input value={value.city} onChange={set("city")} maxLength={120} placeholder="Bengaluru" className={inp} />)}
      {value.occupation && value.occupation !== "other" && field(org, <input value={value.organisation} onChange={set("organisation")} maxLength={200} className={inp} />)}
      {value.occupation && value.occupation !== "other" && field(role, <input value={value.designation} onChange={set("designation")} maxLength={160} className={inp} />)}
      {field("Email", <input type="email" value={value.email} onChange={set("email")} maxLength={160} className={inp} />)}
      {field("Phone", <input value={value.phone} onChange={set("phone")} maxLength={30} className={inp} />)}
      <div className="sm:col-span-2">{field("LinkedIn", <input value={value.linkedin} onChange={set("linkedin")} maxLength={240} placeholder="https://www.linkedin.com/in/…" className={inp} />)}</div>
      <label className="flex items-start gap-2 text-sm text-ink-800 sm:col-span-2">
        <input type="checkbox" checked={value.consent} onChange={(e) => onChange({ ...value, consent: e.target.checked })} className="mt-0.5" />
        <span>{self ? "The college may contact me about alumni events, mentoring and placements" : "Agrees to be contacted by the college"}</span>
      </label>
    </div>
  );
}

/** An alumni record as the form holds it, from what the API returned. */
export function toAlumnusValue(r: Partial<Record<keyof AlumnusValue, string | boolean | null>> | null | undefined): AlumnusValue {
  const s = (k: keyof AlumnusValue) => (typeof r?.[k] === "string" ? (r![k] as string) : "");
  return { email: s("email"), phone: s("phone"), city: s("city"), occupation: s("occupation"), organisation: s("organisation"), designation: s("designation"),
    linkedin: s("linkedin"), consent: r?.consent === true };
}

/** The value as the API takes it: blanks as null. */
export function fromAlumnusValue(v: AlumnusValue) {
  const n = (x: string) => x.trim() || null;
  return { email: n(v.email), phone: n(v.phone), city: n(v.city), occupation: (n(v.occupation) as "employed" | "higher_studies" | "business" | "other" | null),
    organisation: n(v.organisation), designation: n(v.designation), linkedin: n(v.linkedin), consent: v.consent };
}
