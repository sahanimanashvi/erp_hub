"use client";

/**
 * Reusable ID-card renderer — shared by the Setup → ID Card Templates designer
 * (live preview) and the Students / Staff "Print ID Cards" flow, so a printed
 * card looks exactly like the saved template. Purely presentational.
 */

import * as React from "react";
import { createPortal } from "react-dom";
import { Calendar, ShieldCheck, User, Building2, MapPin, Phone, Mail, Globe, GraduationCap, Hash, Droplet, Image as ImageIcon, Printer, X } from "lucide-react";
import { cn } from "./lib/cn";
import { useModalA11y } from "./lib/modal-a11y";

export type IdCardTheme = "modern" | "curve" | "corner" | "classic" | "wave" | "band" | "minimal";
export type IdCardFieldKey = "photo" | "name" | "classDesig" | "idNo" | "blood" | "address" | "phone" | "validTill";
export type IdCardSide = "front" | "back";

export interface IdCardTemplate {
  theme: IdCardTheme;
  accentHex: string;
  accentFrom: string;
  accentTo: string;
  fields: { key: IdCardFieldKey; on: boolean }[];
}

export interface IdCardData {
  role: "student" | "staff";
  brand: string;           // "Skolar AI"
  schoolName: string;      // "Green Valley School"
  tagline: string;         // "Learn • Lead • Succeed"
  name: string;
  photoUrl?: string | null;
  values: Partial<Record<IdCardFieldKey, string>>; // classDesig / idNo / blood / address / phone / validTill
  // back
  schoolAddress: string;
  emergency: { name: string; relation: string; phone: string };
  email: string;
  website: string;
  validTill: string;
  backRows: { label: string; value: string }[];
}

const FULL_TEMPLATES: IdCardTheme[] = ["modern", "curve", "corner"];

/**
 * What the print page picks beside the template (Principal sheet round 9, BUG-03):
 * the card's orientation, whether the school's logo badge shows, and the title
 * the ID type gives it ("Transport ID Card"). The template tiles and the printed
 * sheet are drawn with the same options, so what was picked is what prints.
 */
export interface IdCardOptions {
  orientation?: "vertical" | "horizontal";
  hideLogo?: boolean;
  /** Replaces "Student ID Card" / "Staff ID Card" on the card. */
  title?: string;
}

export const ID_ACCENTS: Record<string, { hex: string; from: string; to: string }> = {
  brand: { hex: "#6C4BFF", from: "#7C5CFF", to: "#5B3BE0" },
  blue: { hex: "#3b82f6", from: "#60a5fa", to: "#2563eb" },
  green: { hex: "#10b981", from: "#34d399", to: "#059669" },
  amber: { hex: "#f59e0b", from: "#fbbf24", to: "#d97706" },
  red: { hex: "#ef4444", from: "#f87171", to: "#dc2626" },
  teal: { hex: "#14b8a6", from: "#2dd4bf", to: "#0d9488" },
};

export const ID_DEFAULT_FIELDS: { key: IdCardFieldKey; on: boolean }[] = [
  { key: "photo", on: true }, { key: "name", on: true }, { key: "classDesig", on: true }, { key: "idNo", on: true },
  { key: "blood", on: true }, { key: "address", on: false }, { key: "phone", on: true }, { key: "validTill", on: true },
];

function shade(hex: string, pct: number): string {
  const h = hex.replace("#", "");
  if (h.length !== 6) return hex;
  const t = pct < 0 ? 0 : 255;
  const p = Math.abs(pct);
  const mix = (c: number) => Math.round((t - c) * p + c);
  const to2 = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
  return `#${to2(mix(parseInt(h.slice(0, 2), 16)))}${to2(mix(parseInt(h.slice(2, 4), 16)))}${to2(mix(parseInt(h.slice(4, 6), 16)))}`;
}

/** Turn a persisted `id_card_template` setting document into a renderable template. */
export function resolveIdTemplate(saved?: { theme?: string; accent?: string; customHex?: string; fields?: { key: string; on: boolean }[] } | null): IdCardTemplate {
  const theme = ((saved?.theme as IdCardTheme) || "modern");
  let hex: string, from: string, to: string;
  if (saved?.accent === "custom" && saved?.customHex) {
    hex = saved.customHex; from = shade(hex, 0.18); to = shade(hex, -0.2);
  } else {
    const a = ID_ACCENTS[saved?.accent || "brand"] ?? ID_ACCENTS.brand!;
    hex = a.hex; from = a.from; to = a.to;
  }
  const fields = (Array.isArray(saved?.fields) && saved!.fields!.length ? saved!.fields : ID_DEFAULT_FIELDS) as { key: IdCardFieldKey; on: boolean }[];
  return { theme, accentHex: hex, accentFrom: from, accentTo: to, fields };
}

/**
 * The card options a saved `id_card_template` document carries: the orientation
 * picked in Setup → ID Card Templates ("Portrait" / "Landscape"). A flow that
 * prints the saved design passes these on with resolveIdTemplate, so a design
 * saved in landscape also prints in landscape (Principal sheet round 12, BUG-03).
 */
export function savedIdCardOptions(saved?: { orientation?: string } | null): IdCardOptions {
  return { orientation: saved?.orientation === "Landscape" ? "horizontal" : "vertical" };
}

const FIELD_META: Record<IdCardFieldKey, { label: (staff: boolean) => string; icon: React.ReactNode }> = {
  photo: { label: () => "Photo", icon: <ImageIcon className="h-4 w-4" /> },
  name: { label: () => "Name", icon: <User className="h-4 w-4" /> },
  classDesig: { label: (s) => (s ? "Designation" : "Class / Section"), icon: <GraduationCap className="h-4 w-4" /> },
  // A student's row here is their admission number — which is what the template
  // designer calls it, and what every caller puts in it. It was labelled "Roll No",
  // so a card read "Roll No : QA261024-S1" on the front and "Roll No. : 1" on the
  // back: one card, two roll numbers, neither of them an ID number (SP-050).
  idNo: { label: (s) => (s ? "Employee ID" : "ID No"), icon: <Hash className="h-4 w-4" /> },
  blood: { label: () => "Blood Group", icon: <Droplet className="h-4 w-4" /> },
  address: { label: () => "Address", icon: <MapPin className="h-4 w-4" /> },
  phone: { label: () => "Phone", icon: <Phone className="h-4 w-4" /> },
  validTill: { label: () => "Valid Till", icon: <Calendar className="h-4 w-4" /> },
};

function ShieldLogo({ color, className }: { color: string; className?: string }) {
  return (
    <svg viewBox="0 0 48 54" className={className ?? "h-11 w-11"} fill="none">
      <path d="M24 2 L44 10 V27 C44 41 35 49 24 52 C13 49 4 41 4 27 V10 Z" fill={color} />
      <path d="M24 12 l1.7 3.5 3.8.5 -2.8 2.6 .7 3.8 -3.4-1.9 -3.4 1.9 .7-3.8 -2.8-2.6 3.8-.5 Z" fill="#fff" />
      <path d="M13 26 c4-2 8-2 10.5 0 V39 c-2.5-2-6.5-2-10.5 0 Z" fill="#fff" />
      <path d="M35 26 c-4-2-8-2-10.5 0 V39 c2.5-2 6.5-2 10.5 0 Z" fill="#fff" fillOpacity="0.85" />
      <path d="M24 26 V39" stroke={color} strokeWidth="1.4" />
    </svg>
  );
}

/** A card value that says something: not blank and not the "—" a missing one is filled with. */
function known(v: string | null | undefined): boolean {
  const t = (v ?? "").trim();
  return t !== "" && t !== "\u2014";
}

function FakeBarcode() {
  const seq = [3, 1, 2, 1, 1, 3, 2, 1, 1, 2, 3, 1, 2, 1, 1, 2, 1, 3, 1, 2, 2, 1, 3, 1, 1, 2, 1, 2, 3, 1, 1, 2, 2, 1, 1, 3];
  let x = 0;
  const bars: React.ReactNode[] = [];
  seq.forEach((w, i) => { if (i % 2 === 0) bars.push(<rect key={i} x={x} width={w} y={0} height={30} fill="#0f172a" />); x += w; });
  return <svg viewBox={`0 0 ${x} 30`} className="h-full w-full" preserveAspectRatio="none">{bars}</svg>;
}

function FakeQR() {
  const cells = [
    "1111111010001011111111", "1000001011101010000011", "1011101000101010111011", "1011101011011010111011",
    "1011101001001010111011", "1000001010100010000011", "1111111010101011111111", "0000000011000000000000",
    "1101011101011101101101", "0010110010110100101010", "1101001011001011010101", "0110101100101101011010",
    "1011010011010010110101", "0101101010101101010110", "1100110011001100110011", "0011001100110011001100",
    "1111111010110011010101", "1000001011001010110010", "1011101001101101001011", "1011101010010110110100",
    "1011101011011001011010", "1111111000101010101101",
  ];
  return (
    <svg viewBox="0 0 22 22" className="h-full w-full" shapeRendering="crispEdges">
      {cells.map((row, y) => row.split("").map((c, x) => (c === "1" ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="#0f172a" /> : null)))}
    </svg>
  );
}

function Photo({ url, className }: { url?: string | null; className: string }) {
  if (url) return <img src={url} alt="" className={cn(className, "object-cover")} />;
  return <span className={cn(className, "grid place-items-center bg-slate-100")}><User className="h-1/2 w-1/2 text-slate-300" /></span>;
}

/** One side of an ID card, rendered from a template + a person's data. */
export function IdCardView({ template, data, side, className, options }: { template: IdCardTemplate; data: IdCardData; side: IdCardSide; className?: string; options?: IdCardOptions }) {
  if (options?.orientation === "horizontal") return <IdCardLandscape template={template} data={data} side={side} className={className} options={options} />;
  const hex = template.accentHex;
  const hideLogo = !!options?.hideLogo;
  const cardTitle = options?.title?.trim() || (data.role === "staff" ? "Staff ID Card" : "Student ID Card");
  const identityTitle = options?.title?.trim() || (data.role === "staff" ? "Staff Identity Card" : "Student Identity Card");
  const gradient = `linear-gradient(135deg, ${template.accentFrom}, ${template.accentTo})`;
  const isStaff = data.role === "staff";
  const theme = template.theme;
  const on = (k: IdCardFieldKey) => template.fields.find((f) => f.key === k)?.on ?? false;
  // A field the school has no value for prints a dash. It used to print the
  // label, the colon and nothing at all — "Blood Group :" hanging off the edge
  // of a card somebody is about to laminate (SP-050).
  const val = (k: IdCardFieldKey) => (data.values[k] || "").trim() || "\u2014";
  const rows = template.fields.filter((f) => f.on && !["photo", "name", "validTill"].includes(f.key));

  const card = "relative grid h-[420px] w-[266px] overflow-hidden rounded-2xl bg-white shadow-lg ring-1 ring-slate-200";

  if (side === "back") {
    return (
      <div className={cn(card, className)}>
        <div className="relative flex flex-1 flex-col bg-white">
          <span className="pointer-events-none absolute right-0 top-0 h-16 w-20 overflow-hidden"><span className="absolute -right-5 -top-8 h-20 w-20 rounded-full" style={{ backgroundImage: gradient, opacity: 0.9 }} /></span>
          <div className="relative px-4 pt-4">
            <div className="flex items-start gap-2.5">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg" style={{ backgroundColor: hex + "1A", color: hex }}><Building2 className="h-5 w-5" /></span>
              <div className="min-w-0">
                <p className="text-[12px] font-extrabold uppercase tracking-wide" style={{ color: hex }}>{data.schoolName}</p>
                <p className="mt-0.5 flex items-start gap-1 text-[9px] leading-snug text-ink-700"><MapPin className="mt-0.5 h-3 w-3 shrink-0" style={{ color: hex }} /> {data.schoolAddress}</p>
              </div>
            </div>
          </div>
          <div className="mx-4 my-2.5 border-t border-slate-100" />
          <div className="px-4">
            <p className="text-[9px] font-bold uppercase tracking-wide" style={{ color: hex }}>Emergency Contact</p>
            <div className="mt-1.5 flex items-center gap-2 text-[10px]"><Phone className="h-3.5 w-3.5 shrink-0" style={{ color: hex }} /><span className="text-slate-700">{known(data.emergency.name) ? <><span className="font-semibold">{data.emergency.name}</span>{known(data.emergency.relation) && ` (${data.emergency.relation})`}{known(data.emergency.phone) && ` · ${data.emergency.phone}`}</> : "Not on file"}</span></div>
            <div className="mt-1.5 flex items-center gap-2 text-[10px]"><Mail className="h-3.5 w-3.5 shrink-0" style={{ color: hex }} /><span className="truncate text-slate-700">{data.email}</span></div>
          </div>
          <div className="mx-4 my-2.5 border-t border-slate-100" />
          <div className="space-y-1.5 px-4 text-[10px]">
            {data.backRows.map((r) => (
              <div key={r.label} className="flex items-center gap-2"><Calendar className="h-3.5 w-3.5 shrink-0" style={{ color: hex }} /><span className="w-24 shrink-0 text-ink-700">{r.label}</span><span className="text-slate-400">:</span><span className="truncate font-bold text-ink-800">{r.value}</span></div>
            ))}
          </div>
          <div className="mt-4 flex flex-col items-center"><span className="h-8 w-40"><FakeBarcode /></span><span className="mt-1 text-[9px] font-semibold tracking-[0.2em] text-slate-500">{(val("idNo") || "").replace(/[^A-Za-z0-9]/g, "")}</span></div>
          <div className="mt-3 flex flex-col items-center"><span className="text-base italic text-ink-700" style={{ fontFamily: "'Segoe Script','Brush Script MT',cursive" }}>Signature</span><span className="mt-1 w-32 border-t border-slate-300" /><span className="mt-1 text-[9px] text-slate-500">Authorized Signature</span></div>
          <div className="relative mt-auto text-white" style={{ backgroundImage: gradient }}>
            <svg viewBox="0 0 500 30" preserveAspectRatio="none" className="absolute inset-x-0 top-0 h-5 w-full text-white"><path fill="currentColor" d="M0,0 L500,0 L500,14 C340,40 160,-10 0,14 Z" /></svg>
            <div className="relative flex items-center justify-center gap-2 px-4 pb-3 pt-6 text-[10px] font-semibold"><Globe className="h-3 w-3" /> {data.website}</div>
          </div>
        </div>
      </div>
    );
  }

  // ---- FRONT ----
  const Header = (
    <div className="relative px-4 pt-4">
      <div className="flex items-center gap-2.5">
        {!hideLogo && <ShieldLogo color={hex} className="h-10 w-10 shrink-0" />}
        <div className="min-w-0">
          <p className="text-base font-extrabold leading-none text-ink-900">{data.brand}</p>
          <p className="truncate text-[12px] font-bold" style={{ color: hex }}>{data.schoolName}</p>
          <p className="mt-0.5 text-[9px] font-semibold" style={{ color: hex }}>{data.tagline}</p>
        </div>
      </div>
    </div>
  );

  const FieldsList = (
    <dl className="mx-auto mt-2 max-w-[230px] space-y-1.5 px-4 text-[11px]">
      {rows.map((f) => (
        <div key={f.key} className="flex items-center gap-2">
          <span className="shrink-0" style={{ color: hex }}>{FIELD_META[f.key].icon}</span>
          <span className="w-20 shrink-0 text-ink-700">{FIELD_META[f.key].label(isStaff)}</span>
          <span className="text-slate-400">:</span>
          <span className="truncate font-bold text-ink-800">{val(f.key)}</span>
        </div>
      ))}
    </dl>
  );

  let inner: React.ReactNode = null;

  if (theme === "modern") {
    inner = (
      <div className="relative flex flex-1 flex-col bg-white">
        <div className="pointer-events-none absolute right-0 top-0 h-20 w-28 overflow-hidden"><span className="absolute -right-7 -top-10 h-24 w-24 rounded-full" style={{ backgroundImage: gradient, opacity: 0.95 }} /><span className="absolute right-1 -top-12 h-20 w-20 rounded-full" style={{ backgroundColor: template.accentFrom, opacity: 0.45 }} /></div>
        <div className="pointer-events-none absolute right-7 top-5 h-8 w-10 opacity-40" style={{ backgroundImage: `radial-gradient(${hex} 1px, transparent 1px)`, backgroundSize: "5px 5px" }} />
        {Header}
        <div className="mt-3 flex justify-center"><div className="w-[82%] py-1.5 text-center text-white" style={{ backgroundImage: gradient, clipPath: "polygon(0 0, 100% 0, 95% 50%, 100% 100%, 0 100%, 5% 50%)" }}><p className="text-[12px] font-extrabold uppercase tracking-wide">{cardTitle}</p></div></div>
        {on("photo") && <div className="mt-3 flex justify-center"><Photo url={data.photoUrl} className="h-24 w-20 overflow-hidden rounded-lg ring-1 ring-slate-200" /></div>}
        {on("name") && <p className="mt-2 text-center text-base font-bold" style={{ color: hex }}>{data.name}</p>}
        {FieldsList}
        <div className="relative mt-auto text-white" style={{ backgroundImage: gradient }}>
          <svg viewBox="0 0 500 30" preserveAspectRatio="none" className="absolute inset-x-0 top-0 h-5 w-full text-white"><path fill="currentColor" d="M0,0 L500,0 L500,14 C340,40 160,-10 0,14 Z" /></svg>
          <div className="relative flex items-center justify-between px-4 pb-4 pt-6">
            <span className="h-14 w-14 rounded bg-white p-1"><FakeQR /></span>
            {on("validTill") && <div className="flex items-center gap-2"><span className="grid h-9 w-9 place-items-center rounded-full ring-2 ring-white/70"><Calendar className="h-4 w-4" /></span><div><p className="text-[9px] font-medium text-white/80">Valid Till</p><p className="text-[12px] font-bold">{data.validTill || "\u2014"}</p></div></div>}
          </div>
        </div>
      </div>
    );
  } else if (theme === "curve") {
    inner = (
      <div className="relative flex flex-1 flex-col bg-white">
        <div className="relative px-4 py-3 text-white" style={{ backgroundImage: gradient, borderBottomLeftRadius: "22px", borderBottomRightRadius: "22px" }}>
          <div className="flex items-center gap-2">{!hideLogo && <ShieldLogo color="#ffffff" className="h-8 w-8 shrink-0" />}<div className="min-w-0"><p className="text-[12px] font-extrabold leading-none">{data.brand}</p><p className="truncate text-[10px] font-semibold text-white/90">{data.schoolName}</p></div></div>
        </div>
        {on("photo") && <div className="relative z-10 -mt-8 flex justify-center"><Photo url={data.photoUrl} className="h-[74px] w-[74px] overflow-hidden rounded-full shadow-md ring-4 ring-white" /></div>}
        <div className="px-4 pt-1.5 text-center">{on("name") && <p className="text-base font-bold text-ink-900">{data.name}</p>}{on("classDesig") && <p className="text-[12px] font-semibold" style={{ color: hex }}>{val("classDesig")}</p>}</div>
        <dl className="mx-auto mt-2 max-w-[210px] space-y-1 px-4 text-[11px]">{rows.filter((f) => f.key !== "classDesig").map((f) => (<div key={f.key} className="flex items-center gap-2"><span className="w-20 shrink-0 text-slate-500">{FIELD_META[f.key].label(isStaff)}</span><span className="text-slate-400">:</span><span className="truncate font-bold text-ink-800">{val(f.key)}</span></div>))}</dl>
        <div className="mt-3 flex flex-col items-center"><span className="h-8 w-40"><FakeBarcode /></span><span className="mt-1 text-[9px] font-semibold tracking-[0.2em] text-slate-500">{(val("idNo") || "").replace(/[^A-Za-z0-9]/g, "")}</span></div>
        <div className="mt-auto py-1.5 text-center text-[10px] font-bold uppercase tracking-wider text-white" style={{ backgroundImage: gradient }}>{on("validTill") ? `Valid Till ${data.validTill || "\u2014"}` : data.website}</div>
      </div>
    );
  } else if (theme === "corner") {
    inner = (
      <div className="relative flex flex-1 flex-col overflow-hidden bg-white pb-5">
        <span className="pointer-events-none absolute left-0 top-0 h-16 w-24" style={{ backgroundImage: gradient, clipPath: "polygon(0 0, 100% 0, 0 100%)" }} />
        <span className="pointer-events-none absolute bottom-0 right-0 h-16 w-24" style={{ backgroundImage: gradient, clipPath: "polygon(100% 0, 100% 100%, 0 100%)" }} />
        <div className="relative px-4 pt-3 text-center">
          <div className="flex items-center justify-center gap-2">{!hideLogo && <ShieldLogo color={hex} className="h-8 w-8 shrink-0" />}<div className="text-left"><p className="text-[12px] font-extrabold leading-none text-ink-900">{data.brand}</p><p className="text-[10px] font-semibold" style={{ color: hex }}>{data.schoolName}</p></div></div>
          {on("photo") && <div className="mx-auto mt-3"><Photo url={data.photoUrl} className="h-20 w-20 overflow-hidden rounded-full" /></div>}
          {on("name") && <p className="mt-2 text-base font-bold text-ink-900">{data.name}</p>}
          {on("classDesig") && <p className="text-[12px] font-semibold" style={{ color: hex }}>{val("classDesig")}</p>}
        </div>
        <dl className="mx-auto mt-2 max-w-[210px] space-y-1 px-4 text-[11px]">{rows.filter((f) => f.key !== "classDesig").map((f) => (<div key={f.key} className="flex items-center gap-2"><span className="w-20 shrink-0 text-slate-500">{FIELD_META[f.key].label(isStaff)}</span><span className="text-slate-400">:</span><span className="truncate font-bold text-ink-800">{val(f.key)}</span></div>))}</dl>
        <div className="relative mt-auto flex flex-col items-center pt-3"><span className="h-8 w-40"><FakeBarcode /></span><span className="mt-1 text-[9px] font-semibold tracking-[0.2em] text-slate-500">{(val("idNo") || "").replace(/[^A-Za-z0-9]/g, "")}</span></div>
      </div>
    );
  } else {
    // classic / wave / band / minimal — header strip + shared body
    const HeaderStrip = () => {
      if (theme === "band") return (<><span className="absolute inset-y-0 left-0 w-2" style={{ backgroundImage: gradient }} /><div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3 pl-5">{!hideLogo && <span className="grid h-7 w-7 place-items-center rounded-lg" style={{ backgroundColor: hex + "1A", color: hex }}><ShieldCheck className="h-4 w-4" /></span>}<div><p className="truncate text-[13px] font-bold leading-tight" style={{ color: hex }}>{data.schoolName}</p><p className="text-[8px] uppercase tracking-widest text-slate-400">{identityTitle}</p></div></div></>);
      if (theme === "minimal") return (<div className="border-b-2 px-4 py-3" style={{ borderColor: hex }}><div className="flex items-center gap-2">{!hideLogo && <span className="grid h-7 w-7 place-items-center rounded-lg" style={{ backgroundColor: hex + "1A", color: hex }}><ShieldCheck className="h-4 w-4" /></span>}<div><p className="truncate text-[13px] font-bold leading-tight" style={{ color: hex }}>{data.schoolName}</p><p className="text-[8px] uppercase tracking-widest text-slate-400">{identityTitle}</p></div></div></div>);
      // classic / wave
      return (<div className={cn("px-4 py-3 text-white", theme === "wave" && "relative pb-7")} style={{ backgroundImage: gradient }}><div className="flex items-center gap-2">{!hideLogo && <span className="grid h-7 w-7 place-items-center rounded-lg bg-white/20"><ShieldCheck className="h-4 w-4" /></span>}<div><p className="truncate text-[13px] font-bold leading-tight">{data.schoolName}</p><p className="text-[8px] uppercase tracking-widest text-white/80">{identityTitle}</p></div></div>{theme === "wave" && <svg viewBox="0 0 500 40" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-5 w-full text-white"><path fill="currentColor" d="M0,22 C140,48 360,-6 500,22 L500,40 L0,40 Z" /></svg>}</div>);
    };
    inner = (
      <div className="relative flex flex-1 flex-col bg-white">
        <HeaderStrip />
        <div className="flex flex-1 flex-col px-4 py-4 text-center">
          {on("photo") && <Photo url={data.photoUrl} className="mx-auto h-24 w-20 overflow-hidden rounded-lg ring-1 ring-slate-200" />}
          {on("name") && <p className="mt-2 text-base font-bold text-ink-900">{data.name}</p>}
          {on("classDesig") && <p className="text-[12px] font-semibold" style={{ color: hex }}>{val("classDesig")}</p>}
          <dl className="mx-auto mt-3 space-y-1.5 text-left text-[11px]">{template.fields.filter((f) => f.on && !["photo", "name", "classDesig"].includes(f.key)).map((f) => (<div key={f.key} className="flex items-center gap-1.5"><span className="text-slate-400">{FIELD_META[f.key].icon}</span><span className="w-16 shrink-0 text-slate-500">{FIELD_META[f.key].label(isStaff)}</span><span className="text-slate-400">:</span><span className="truncate font-bold text-ink-800">{val(f.key)}</span></div>))}</dl>
          <div className="mt-auto flex items-end justify-between border-t border-slate-100 pt-3"><span className="text-[9px] text-slate-400">Scan to Verify</span><span className="h-12 w-12"><FakeQR /></span></div>
        </div>
      </div>
    );
  }

  return <div className={cn(card, className)}>{inner}</div>;
}

/**
 * A card in landscape (85.6 x 54 mm, drawn 420 x 266 like the portrait card turned).
 * Photo on the left, the template's fields on the right, under a header in the
 * template's own style. Every template used to share one gradient band here, so
 * a Horizontal card printed the same design whichever template was picked
 * (Principal sheet round 11, BUG-03): each now keeps its mark - Modern's circles
 * and waved footer, Curve's rounded header and round photo, Corner's corner
 * triangles, Wave's wave, Band's side band, Minimal's underline.
 */
function IdCardLandscape({ template, data, side, className, options }: { template: IdCardTemplate; data: IdCardData; side: IdCardSide; className?: string; options: IdCardOptions }) {
  const hex = template.accentHex;
  const gradient = `linear-gradient(135deg, ${template.accentFrom}, ${template.accentTo})`;
  const isStaff = data.role === "staff";
  const on = (k: IdCardFieldKey) => template.fields.find((f) => f.key === k)?.on ?? false;
  const val = (k: IdCardFieldKey) => (data.values[k] || "").trim() || "\u2014";
  const title = options.title?.trim() || (isStaff ? "Staff ID Card" : "Student ID Card");
  const card = "relative flex h-[266px] w-[420px] flex-col overflow-hidden rounded-2xl bg-white shadow-lg ring-1 ring-slate-200";
  const theme = template.theme;
  // A white header with coloured text; the rest sit on the template's gradient.
  const light = theme === "band" || theme === "minimal" || theme === "modern" || theme === "corner";
  const round = theme === "curve" || theme === "corner";
  const header = (
    <div
      className={cn(
        "relative flex items-center gap-2.5 px-4 py-2.5",
        light ? (theme === "band" || theme === "minimal" ? "border-b-2" : "") : "text-white",
        theme === "wave" && "pb-5",
        theme === "corner" && "pl-16",
      )}
      style={light ? { borderColor: hex } : { backgroundImage: gradient, ...(theme === "curve" ? { borderBottomLeftRadius: "22px", borderBottomRightRadius: "22px" } : {}) }}
    >
      {theme === "band" && <span className="absolute inset-y-0 left-0 w-2" style={{ backgroundImage: gradient }} />}
      {theme === "modern" && <span className="pointer-events-none absolute right-0 top-0 h-full w-32 overflow-hidden"><span className="absolute -right-6 -top-10 h-20 w-20 rounded-full" style={{ backgroundImage: gradient, opacity: 0.95 }} /><span className="absolute right-6 -top-12 h-16 w-16 rounded-full" style={{ backgroundColor: template.accentFrom, opacity: 0.45 }} /></span>}
      {theme === "wave" && <svg viewBox="0 0 500 40" preserveAspectRatio="none" className="absolute inset-x-0 bottom-0 h-3 w-full text-white"><path fill="currentColor" d="M0,22 C140,48 360,-6 500,22 L500,40 L0,40 Z" /></svg>}
      {!options.hideLogo && <ShieldLogo color={light ? hex : "#ffffff"} className="h-8 w-8 shrink-0" />}
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-[13px] font-extrabold leading-tight", light ? "" : "text-white")} style={light ? { color: hex } : undefined}>{data.schoolName}</p>
        <p className={cn("truncate text-[9px] font-semibold", light ? "text-slate-500" : "text-white/85")}>{data.tagline}</p>
      </div>
      <span className={cn("relative shrink-0 rounded-md px-2 py-1 text-[9px] font-extrabold uppercase tracking-wide", light ? "text-white" : "bg-white/20")} style={light ? { backgroundImage: gradient } : undefined}>{title}</span>
    </div>
  );
  const corners = theme === "corner" && (
    <>
      <span className="pointer-events-none absolute left-0 top-0 h-14 w-20" style={{ backgroundImage: gradient, clipPath: "polygon(0 0, 100% 0, 0 100%)" }} />
      <span className="pointer-events-none absolute bottom-0 right-0 h-14 w-20" style={{ backgroundImage: gradient, clipPath: "polygon(100% 0, 100% 100%, 0 100%)" }} />
    </>
  );
  // Modern's footer rises in a wave, as on the portrait card.
  const footerWave = theme === "modern" && <svg viewBox="0 0 500 30" preserveAspectRatio="none" className="absolute inset-x-0 -top-2.5 h-3 w-full text-white"><path fill="currentColor" d="M0,0 L500,0 L500,14 C340,40 160,-10 0,14 Z" /></svg>;
  if (side === "back") {
    return (
      <div className={cn(card, className)}>
        {corners}
        {header}
        <div className="grid flex-1 grid-cols-[1fr_auto] gap-3 px-4 py-3 text-[10px]">
          <div className="min-w-0 space-y-1.5">
            <p className="flex items-start gap-1 leading-snug text-ink-700"><MapPin className="mt-0.5 h-3 w-3 shrink-0" style={{ color: hex }} /> {data.schoolAddress}</p>
            <p className="text-[9px] font-bold uppercase tracking-wide" style={{ color: hex }}>Emergency Contact</p>
            <p className="flex items-center gap-1.5 text-slate-700"><Phone className="h-3 w-3 shrink-0" style={{ color: hex }} />{known(data.emergency.name) ? <span><span className="font-semibold">{data.emergency.name}</span>{known(data.emergency.relation) && ` (${data.emergency.relation})`}{known(data.emergency.phone) && ` · ${data.emergency.phone}`}</span> : "Not on file"}</p>
            {data.backRows.map((r) => (
              <p key={r.label} className="flex items-center gap-1.5"><span className="w-20 shrink-0 text-ink-700">{r.label}</span><span className="text-slate-400">:</span><span className="truncate font-bold text-ink-800">{r.value}</span></p>
            ))}
          </div>
          <div className="flex flex-col items-center justify-between">
            <span className="h-16 w-16"><FakeQR /></span>
            <div className="flex flex-col items-center"><span className="text-sm italic text-ink-700" style={{ fontFamily: "'Segoe Script','Brush Script MT',cursive" }}>Signature</span><span className="mt-0.5 w-24 border-t border-slate-300" /><span className="mt-0.5 text-[8px] text-slate-500">Authorized Signature</span></div>
          </div>
        </div>
        {theme === "corner"
          ? <div className="relative flex items-center gap-1.5 px-4 pb-2 text-[9px] font-semibold" style={{ color: hex }}><Globe className="h-3 w-3" /> {data.website}</div>
          : <div className="relative flex items-center justify-center gap-1.5 py-1 text-[9px] font-semibold text-white" style={{ backgroundImage: gradient }}>{footerWave}<Globe className="h-3 w-3" /> {data.website}</div>}
      </div>
    );
  }
  const rows = template.fields.filter((f) => f.on && !["photo", "name", "validTill"].includes(f.key));
  return (
    <div className={cn(card, className)}>
      {corners}
      {header}
      <div className="relative flex flex-1 gap-4 px-4 py-3">
        {on("photo") && <Photo url={data.photoUrl} className={round ? "h-24 w-24 shrink-0 overflow-hidden rounded-full ring-2 ring-slate-100" : "h-[118px] w-24 shrink-0 overflow-hidden rounded-lg ring-1 ring-slate-200"} />}
        <div className="flex min-w-0 flex-1 flex-col">
          {on("name") && <p className="truncate text-base font-bold" style={{ color: hex }}>{data.name}</p>}
          <dl className="mt-1.5 space-y-1 text-[11px]">
            {rows.map((f) => (
              <div key={f.key} className="flex items-center gap-1.5"><span className="w-[5.5rem] shrink-0 text-slate-500">{FIELD_META[f.key].label(isStaff)}</span><span className="text-slate-400">:</span><span className="truncate font-bold text-ink-800">{val(f.key)}</span></div>
            ))}
          </dl>
        </div>
        <span className="h-14 w-14 shrink-0 self-end"><FakeQR /></span>
      </div>
      {theme === "corner" ? (
        <div className="relative flex items-center gap-3 px-4 pb-2 text-[10px] font-bold uppercase tracking-wider" style={{ color: hex }}>
          <span>{title}</span>
          {on("validTill") && <span className="text-ink-700">Valid Till {data.validTill || "\u2014"}</span>}
        </div>
      ) : (
        <div className="relative flex items-center justify-between px-4 py-1.5 text-[10px] font-bold uppercase tracking-wider text-white" style={{ backgroundImage: gradient }}>
          {footerWave}
          <span>{title}</span>
          {on("validTill") && <span>Valid Till {data.validTill || "\u2014"}</span>}
        </div>
      )}
    </div>
  );
}

/** Print-ready sheet of ID cards (front/back/both) with a Print button + print CSS. */
export function PrintIdCardsModal({ template, cards, onClose, hasTemplate = true, options }: {
  template: IdCardTemplate;
  cards: IdCardData[];
  onClose: () => void;
  hasTemplate?: boolean;
  /** Orientation, logo and title as picked on the print page (see IdCardOptions). */
  options?: IdCardOptions;
}) {
  const [face, setFace] = React.useState<"front" | "back" | "both">("both");
  // Portal to <body> so `.id-print-root` is a DIRECT body child — otherwise the
  // print rule `body > *:not(.id-print-root){display:none}` hides the app-shell
  // wrapper that CONTAINS the cards, blanking the print. Rendering at the body
  // root also means the modal no longer sits inside the sidebar/topbar layout.
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  // Focus in, Tab trapped, Escape closes, focus restored. Declared before the
  // `mounted` bail-out so the hook order is stable, and gated on `mounted` so it
  // re-runs once the portal has actually put the element in the DOM.
  const dialogRef = useModalA11y<HTMLDivElement>(onClose, { enabled: mounted });
  if (!mounted) return null;
  return createPortal(
    <div ref={dialogRef} className="id-print-root fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] print:top-0 print:left-0 z-50 flex flex-col bg-slate-900/60 backdrop-blur-sm print:bg-white" role="dialog" aria-modal="true" aria-label="Print ID cards">
      {/* Browsers drop backgrounds when printing unless told to keep them, so the
          cards came out white (Principal BUG-133). */}
      {/* The sheet prints at the page's width, in full: a 1024px-wide sheet put a
          third card off the right edge, and the scroll box cut the cards after
          the first page (Principal BUG-023). */}
      <style>{`@media print { body > *:not(.id-print-root) { display: none !important; } .id-print-root { position: static !important; display: block !important; background: #fff !important; } .id-print-scroll { overflow: visible !important; height: auto !important; } .id-print-sheet { max-width: none !important; justify-content: flex-start !important; gap: 6mm !important; } .id-print-sheet .id-card-pair > div { box-shadow: none !important; } .id-print-toolbar { display: none !important; } .id-print-root, .id-print-root * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; color-adjust: exact !important; } }`}</style>
      <div className="flex min-h-0 flex-1 flex-col">
        <div className="id-print-toolbar flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
          <div>
            <p className="text-sm font-bold text-ink-900">Print ID Cards</p>
            <p className="text-xs text-slate-500">{cards.length} card{cards.length === 1 ? "" : "s"} · {template.theme} template</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-3">
            <div className="inline-flex rounded-lg border border-slate-200 p-0.5">
              {(["front", "back", "both"] as const).map((f) => (
                <button key={f} type="button" onClick={() => setFace(f)} className={cn("rounded-md px-3 py-1 text-xs font-semibold capitalize transition", face === f ? "bg-brand-600 text-white" : "text-slate-500 hover:text-slate-700")}>{f}</button>
              ))}
            </div>
            <button type="button" onClick={() => window.print()} className="inline-flex h-9 items-center gap-2 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95"><Printer className="h-4 w-4" /> Print</button>
            <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-slate-500 transition hover:bg-slate-100"><X className="h-5 w-5" /></button>
          </div>
        </div>
        {!hasTemplate && (
          <div className="id-print-toolbar bg-amber-50 px-6 py-2 text-center text-xs text-amber-700">No saved template found — using the default design. Save one in Setup → ID Card Templates to customise.</div>
        )}
        <div className="id-print-scroll min-h-0 flex-1 overflow-auto bg-slate-100 p-4 sm:p-6 print:bg-white print:p-0">
          <div className="id-print-sheet mx-auto flex max-w-5xl flex-wrap justify-center gap-5">
            {cards.map((c, i) => (
              <div key={i} className="id-card-pair flex shrink-0 flex-col gap-3 print:break-inside-avoid">
                {(face === "front" || face === "both") && <IdCardView template={template} data={c} side="front" options={options} />}
                {(face === "back" || face === "both") && <IdCardView template={template} data={c} side="back" options={options} />}
              </div>
            ))}
            {cards.length === 0 && <p className="py-16 text-sm text-slate-500">No records selected.</p>}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
