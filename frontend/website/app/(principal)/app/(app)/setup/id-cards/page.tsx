"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { IdCardView, resolveIdTemplate, savedIdCardOptions, type IdCardData } from "@skolar/ui";
import {
  Check, IdCard, Save, Star, User, Users, Image as ImageIcon, GraduationCap, Hash,
  Droplet, MapPin, Phone, Calendar, MoreVertical, RotateCcw, Pencil, ChevronUp, ChevronDown, EyeOff,
  Loader2,
} from "lucide-react";
import { Card, PageHeader } from "@principal/components/ui";
import { useSchools } from "@principal/lib/schools";

// The persisted ID-card template documents. Student cards keep the original
// school setting key "id_card_template"; staff cards have their own
// ("staff_id_card_template"), read with the student one as its fallback so a
// school's existing design carries over until it saves a staff one. One shared
// document meant choosing a student design silently restyled every staff card.
const TEMPLATE_KEY: Record<"Student" | "Staff", string> = {
  Student: "id_card_template",
  Staff: "staff_id_card_template",
};
type SavedTemplate = {
  theme?: string; accent?: string; customHex?: string; orientation?: string; cardSize?: string;
  fields?: { key: string; on: boolean }[];
};

type CardType = "Student" | "Staff";
type Orientation = "Portrait" | "Landscape";
type FieldKey = "photo" | "name" | "classDesig" | "idNo" | "blood" | "address" | "phone" | "validTill";

type Theme = "modern" | "curve" | "corner" | "classic" | "wave" | "band" | "minimal";
const THEMES: { key: Theme; label: string; desc: string }[] = [
  { key: "modern", label: "Modern Ribbon", desc: "Ribbon + curved corner" },
  { key: "curve", label: "Curve", desc: "Round photo + barcode" },
  { key: "corner", label: "Corner", desc: "Diagonal corners" },
  { key: "classic", label: "Classic", desc: "Solid gradient header" },
  { key: "wave", label: "Wave", desc: "Curved header edge" },
  { key: "band", label: "Band", desc: "Left accent band" },
  { key: "minimal", label: "Minimal", desc: "Clean white header" },
];

type Accent = "brand" | "blue" | "green" | "amber" | "red" | "teal";
const ACCENTS: { key: Accent; label: string; swatch: string; hex: string; from: string; to: string }[] = [
  { key: "brand", label: "Blue", swatch: "bg-brand-600", hex: "#6C4BFF", from: "#7C5CFF", to: "#5B3BE0" },
  { key: "blue", label: "Sky", swatch: "bg-blue-500", hex: "#3b82f6", from: "#60a5fa", to: "#2563eb" },
  { key: "green", label: "Green", swatch: "bg-emerald-500", hex: "#10b981", from: "#34d399", to: "#059669" },
  { key: "amber", label: "Amber", swatch: "bg-amber-500", hex: "#f59e0b", from: "#fbbf24", to: "#d97706" },
  { key: "red", label: "Red", swatch: "bg-red-500", hex: "#ef4444", from: "#f87171", to: "#dc2626" },
  { key: "teal", label: "Teal", swatch: "bg-teal-500", hex: "#14b8a6", from: "#2dd4bf", to: "#0d9488" },
];

// Ready-made ID-card designs (theme + colour presets). Clicking one applies and
// saves it as the active template. Grouped by the card type they suit.
type Preset = { name: string; cardType: CardType; theme: Theme; accent: Accent };
const PRESETS: Preset[] = [
  { name: "Navy Gold", cardType: "Staff", theme: "corner", accent: "amber" },
  { name: "Royal Purple", cardType: "Staff", theme: "curve", accent: "brand" },
  { name: "Teal Wave", cardType: "Staff", theme: "wave", accent: "teal" },
  { name: "Ocean Blue", cardType: "Staff", theme: "wave", accent: "blue" },
  { name: "Accent Band", cardType: "Staff", theme: "band", accent: "blue" },
  { name: "Sky Blue", cardType: "Student", theme: "wave", accent: "blue" },
  { name: "Emerald", cardType: "Student", theme: "band", accent: "green" },
  { name: "Crimson", cardType: "Student", theme: "corner", accent: "red" },
  { name: "Curve Blue", cardType: "Student", theme: "curve", accent: "blue" },
  { name: "Violet Wave", cardType: "Student", theme: "wave", accent: "brand" },
];

/** Lighten (pct>0, toward white) or darken (pct<0, toward black) a #rrggbb hex. */
function shade(hex: string, pct: number): string {
  const h = hex.replace("#", "");
  if (h.length !== 6) return hex;
  const t = pct < 0 ? 0 : 255;
  const p = Math.abs(pct);
  const mix = (c: number) => Math.round((t - c) * p + c);
  const to2 = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0");
  return `#${to2(mix(parseInt(h.slice(0, 2), 16)))}${to2(mix(parseInt(h.slice(2, 4), 16)))}${to2(mix(parseInt(h.slice(4, 6), 16)))}`;
}

const FIELD_META: Record<FieldKey, { label: (staff: boolean) => string; icon: React.ReactNode }> = {
  photo: { label: () => "Photo", icon: <ImageIcon className="h-4 w-4" /> },
  name: { label: () => "Name", icon: <User className="h-4 w-4" /> },
  classDesig: { label: (s) => (s ? "Designation" : "Class / Section"), icon: <GraduationCap className="h-4 w-4" /> },
  // "ID No" for a student: this row is the admission number, which is what the
  // sample value below already calls it (SP-050).
  idNo: { label: (s) => (s ? "Employee ID" : "ID No"), icon: <Hash className="h-4 w-4" /> },
  blood: { label: () => "Blood Group", icon: <Droplet className="h-4 w-4" /> },
  address: { label: () => "Address", icon: <MapPin className="h-4 w-4" /> },
  phone: { label: () => "Phone", icon: <Phone className="h-4 w-4" /> },
  validTill: { label: () => "Valid Till", icon: <Calendar className="h-4 w-4" /> },
};

const DEFAULT_ORDER: { key: FieldKey; on: boolean }[] = [
  { key: "photo", on: true }, { key: "name", on: true }, { key: "classDesig", on: true }, { key: "idNo", on: true },
  { key: "blood", on: true }, { key: "address", on: false }, { key: "phone", on: true }, { key: "validTill", on: true },
];

/** What a card type shows before the school has saved a design for it. */
const DEFAULT_TEMPLATE = {
  theme: "modern", accent: "brand", customHex: "#6C4BFF", orientation: "Portrait",
  cardSize: "CR80 (Standard) 85.6 x 54 mm", fields: DEFAULT_ORDER,
};

function Switch({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button type="button" data-feedback="off" onClick={onClick} className={"relative h-6 w-11 shrink-0 rounded-full transition " + (on ? "bg-brand-600" : "bg-slate-200")}>
      <span className={"absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition " + (on ? "left-[1.375rem]" : "left-0.5")} />
    </button>
  );
}

/** Landscape is 420px wide: shown at this scale it fits the 380px preview column. */
const PREVIEW_LANDSCAPE_SCALE = 0.85;

export default function IdCardTemplatesPage() {
  const { active } = useSchools();
  const code = active.slug.split("-").map((w) => w[0]?.toUpperCase() ?? "").join("");
  const [type, setType] = useState<CardType>("Student");
  const [orientation, setOrientation] = useState<Orientation>("Portrait");
  const [cardSize, setCardSize] = useState("CR80 (Standard) 85.6 x 54 mm");
  const [accent, setAccent] = useState<Accent | "custom">("brand");
  const [customHex, setCustomHex] = useState("#6C4BFF");
  const [theme, setTheme] = useState<Theme>("modern");
  const [side, setSide] = useState<"front" | "back">("front");
  const [order, setOrder] = useState(DEFAULT_ORDER);
  const [menuKey, setMenuKey] = useState<FieldKey | null>(null);
  const [saved, setSaved] = useState(false);
  const [toast, setToast] = useState("");

  // Load the persisted template and hydrate the designer once.
  const qc = useQueryClient();
  const savedQuery = useQuery({ queryKey: ["setting", "id_card_template"], queryFn: () => api.getSetting<SavedTemplate>("id_card_template") });
  const staffSavedQuery = useQuery({ queryKey: ["setting", "staff_id_card_template"], queryFn: () => api.getSetting<SavedTemplate>("staff_id_card_template") });
  const savedFor = (t: CardType): SavedTemplate | undefined => {
    const own = (t === "Staff" ? staffSavedQuery.data?.value : savedQuery.data?.value) ?? undefined;
    if (own && Object.keys(own).length) return own;
    return t === "Staff" ? savedQuery.data?.value ?? undefined : undefined;
  };
  // The school's own address for the preview, not an invented one.
  const schoolQ = useQuery({ queryKey: ["school", active.id], queryFn: () => api.school(active.id), enabled: !!active.id });
  const schoolAddress = [schoolQ.data?.address, schoolQ.data?.city].filter(Boolean).join(", ");
  /** Show a saved design; a card type with none saved starts from the defaults. */
  function load(v: SavedTemplate | undefined) {
    const d = { ...DEFAULT_TEMPLATE, ...v };
    setTheme(d.theme as Theme);
    setAccent(d.accent as Accent | "custom");
    setCustomHex(d.customHex);
    setOrientation(d.orientation as Orientation);
    setCardSize(d.cardSize);
    setOrder(Array.isArray(v?.fields) && v.fields.length ? (v.fields as typeof DEFAULT_ORDER) : DEFAULT_ORDER);
  }
  // Load the chosen card type's own design whenever the type changes (and once
  // both documents have arrived).
  const hydratedFor = useRef<CardType | null>(null);
  useEffect(() => {
    if (hydratedFor.current === type || !savedQuery.data || !staffSavedQuery.data) return;
    hydratedFor.current = type;
    load(savedFor(type));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type, savedQuery.data, staffSavedQuery.data]);

  const isStaff = type === "Staff";
  const accentDef =
    accent === "custom"
      ? { key: "custom", label: "Custom", swatch: "", hex: customHex, from: shade(customHex, 0.18), to: shade(customHex, -0.2) }
      : (ACCENTS.find((a) => a.key === accent) ?? ACCENTS[0]!);
  const themeDef = THEMES.find((t) => t.key === theme) ?? THEMES[0]!;
  const gradient = `linear-gradient(135deg, ${accentDef.from}, ${accentDef.to})`;
  const shownCount = order.filter((f) => f.on).length;

  function flash(m: string) { setToast(m); window.setTimeout(() => setToast(""), 1600); }
  function toggle(key: FieldKey) { setOrder((o) => o.map((f) => (f.key === key ? { ...f, on: !f.on } : f))); }
  function move(key: FieldKey, dir: -1 | 1) {
    setOrder((o) => {
      const i = o.findIndex((f) => f.key === key);
      const j = i + dir;
      if (j < 0 || j >= o.length) return o;
      const next = [...o];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
    setMenuKey(null);
  }
  const saveMut = useMutation({
    // `doc` lets a preset persist its values immediately (state updates are async),
    // and names the card type, which a preset may have just switched.
    mutationFn: async ({ cardType, doc }: { cardType: CardType; doc: SavedTemplate }) => {
      // Staff cards follow the shared design until the school saves one of their
      // own. Before a student design replaces it, hand that design to the staff
      // card, so restyling the students does not restyle the staff with it.
      const staffOwn = staffSavedQuery.data?.value;
      const shared = savedQuery.data?.value;
      if (cardType === "Student" && !(staffOwn && Object.keys(staffOwn).length)) {
        await api.putSetting(TEMPLATE_KEY.Staff, shared && Object.keys(shared).length ? shared : DEFAULT_TEMPLATE);
      }
      return api.putSetting(TEMPLATE_KEY[cardType], doc);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["setting", TEMPLATE_KEY.Student] });
      qc.invalidateQueries({ queryKey: ["setting", TEMPLATE_KEY.Staff] });
      setSaved(true);
      window.setTimeout(() => setSaved(false), 2200);
    },
    onError: () => flash("Couldn’t save — try again"),
  });
  function applyPreset(p: Preset) {
    // A preset restyles its own card type only: start from that type's saved
    // design (fields, size, colour), then lay the preset over it.
    const base = p.cardType === type
      ? { theme, accent, customHex, orientation, cardSize, fields: order }
      : { orientation: "Portrait", cardSize, fields: DEFAULT_ORDER, ...savedFor(p.cardType) };
    const doc: SavedTemplate = { ...base, theme: p.theme, accent: p.accent, orientation: "Portrait" };
    hydratedFor.current = p.cardType;
    setType(p.cardType);
    load(doc);
    saveMut.mutate({ cardType: p.cardType, doc });
    flash(`Applied & saved "${p.name}" ✓`);
  }
  function save() { saveMut.mutate({ cardType: type, doc: { theme, accent, customHex, orientation, cardSize, fields: order } }); }
  function resetDefault() { setOrder(DEFAULT_ORDER); flash("Reset to default"); }

  // The preview shows each field's name, not an invented person: a realistic
  // sample ("Aarav Sharma, 22 Green Park, Pune") reads as somebody's real card.
  const sample = isStaff
    ? { name: "Staff name", classDesig: "Designation", idNo: "Employee number", blood: "Blood group", address: "Address", phone: "Phone", validTill: "Valid until" }
    : { name: "Student name", classDesig: "Class – Section", idNo: "Admission number", blood: "Blood group", address: "Address", phone: "Phone", validTill: "Valid until" };


  // Role-specific BACK-of-card content — students and staff carry different info.
  const back = isStaff
    ? {
        emergency: { relation: "Relation", name: "Emergency contact", phone: "Phone" },
        email: "Email",
        rows: [
          { label: "Join Date", value: "Joining date" },
          { label: "Department", value: sample.classDesig },
        ],
        rules: [
          `This ID card is the property of ${active.name}.`,
          "It must be carried at all times on school premises and produced on request.",
          "If found, please return it to the school office.",
        ],
      }
    : {
        emergency: { relation: "Relation", name: "Parent / guardian", phone: "Phone" },
        email: "Parent's email",
        rows: [
          { label: "Valid Till", value: sample.validTill },
          { label: "Transport / Bus", value: "Route · Stop" },
          { label: "Parent / Guardian", value: "Parent's name" },
        ],
        rules: [
          `This ID card is the property of ${active.name}.`,
          "It must be carried to school daily and is non-transferable.",
          "It is valid for the current academic term only.",
          "In case of loss, inform the school office immediately.",
        ],
      };

  // What the preview draws: this design exactly as ID Card Print and the Print ID
  // Cards sheet read it back once saved (resolveIdTemplate + savedIdCardOptions),
  // filled with each field's name rather than an invented person.
  const landscape = orientation === "Landscape";
  const previewTemplate = resolveIdTemplate({ theme, accent, customHex, fields: order });
  const previewOptions = savedIdCardOptions({ orientation });
  const previewData: IdCardData = {
    role: isStaff ? "staff" : "student",
    brand: "Skolar Bot",
    schoolName: active.name,
    tagline: "",
    name: sample.name,
    photoUrl: null,
    values: { classDesig: sample.classDesig, idNo: sample.idNo, blood: sample.blood, address: sample.address, phone: sample.phone, validTill: sample.validTill },
    schoolAddress: schoolAddress || "Address not set — add it in School Setup → Profile",
    emergency: back.emergency,
    email: back.email,
    website: "School website",
    validTill: sample.validTill,
    backRows: back.rows,
  };

  return (
    <>
      <PageHeader
        title="ID Card Templates"
        action={
          <div className="flex items-center gap-2">
            <button data-feedback="off" onClick={save} disabled={saveMut.isPending} className={`inline-flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold text-white transition disabled:opacity-60 ${saved ? "bg-emerald-600" : "bg-gradient-to-r from-accent-400 to-accent-500 hover:brightness-95"}`}>
              {saveMut.isPending ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : saved ? <><Check className="h-4 w-4" /> Saved</> : <><Save className="h-4 w-4" /> Save Template</>}
            </button>
          </div>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        {/* SETTINGS */}
        <div className="space-y-6">
          <Card>
            <div className="mb-4 flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><IdCard className="h-5 w-5" /></span>
              <div>
                <h2 className="font-semibold text-ink-900">Template Type</h2>
                <p className="text-xs text-slate-500">Choose which card you are designing.</p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {(["Student", "Staff"] as CardType[]).map((t) => {
                const on = type === t;
                return (
                  <button key={t} type="button" data-feedback="off" onClick={() => setType(t)} className={`flex items-center gap-3 rounded-xl border p-4 text-left transition ${on ? "border-brand-500 bg-brand-50/60 ring-2 ring-brand-100" : "border-slate-200 hover:bg-slate-50"}`}>
                    <span className={`grid h-10 w-10 place-items-center rounded-lg ${on ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white" : "bg-slate-100 text-slate-500"}`}>{t === "Student" ? <User className="h-5 w-5" /> : <Users className="h-5 w-5" />}</span>
                    <span>
                      <span className="block text-sm font-semibold text-ink-800">{t} ID</span>
                      <span className="block text-xs text-slate-500">{t === "Student" ? "For enrolled students" : "For teachers & staff"}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </Card>

          <Card>
            <div className="mb-4 flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><IdCard className="h-5 w-5" /></span>
              <div>
                <h2 className="font-semibold text-ink-900">Ready-made Templates</h2>
                <p className="text-xs text-slate-500">Click a design to apply &amp; save it as the active ID-card template.</p>
              </div>
            </div>
            {(["Staff", "Student"] as CardType[]).map((ct) => (
              <div key={ct} className="mb-4 last:mb-0">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{ct === "Staff" ? "Teacher / Staff" : "Student"} designs</p>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
                  {PRESETS.filter((p) => p.cardType === ct).map((p) => {
                    const a = ACCENTS.find((x) => x.key === p.accent) ?? ACCENTS[0]!;
                    const on = type === p.cardType && theme === p.theme && accent === p.accent;
                    return (
                      <button key={p.name} type="button" data-feedback="off" onClick={() => applyPreset(p)} className={`overflow-hidden rounded-xl border text-left transition hover:shadow-sm ${on ? "border-brand-500 ring-2 ring-brand-100" : "border-slate-200 hover:border-brand-300"}`}>
                        <div className="h-12 w-full" style={{ background: `linear-gradient(135deg, ${a.from}, ${a.to})` }} />
                        <div className="px-2.5 py-1.5">
                          <p className="truncate text-xs font-semibold text-ink-800">{p.name}</p>
                          <p className="text-[10px] text-slate-400">{THEMES.find((t) => t.key === p.theme)?.label}</p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </Card>

          <Card>
            <div className="mb-4 flex items-start justify-between">
              <div>
                <h2 className="font-semibold text-ink-900">Fields to Show</h2>
                <p className="text-xs text-slate-500">Toggle the fields you want to display on the ID card.</p>
              </div>
              <button data-feedback="off" onClick={resetDefault} className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-600 transition hover:text-brand-700"><RotateCcw className="h-4 w-4" /> Reset to Default</button>
            </div>
            <div className="space-y-2.5">
              {order.map((f, i) => {
                const meta = FIELD_META[f.key];
                return (
                  <div key={f.key} className="flex items-center gap-2">
                    <div className="flex flex-1 items-center justify-between rounded-xl border border-slate-100 px-3.5 py-3">
                      <span className="flex items-center gap-3">
                        <span className="grid h-8 w-8 place-items-center rounded-lg bg-slate-50 text-slate-500">{meta.icon}</span>
                        <span className="text-sm font-medium text-ink-800">{meta.label(isStaff)}</span>
                      </span>
                      <Switch on={f.on} onClick={() => toggle(f.key)} />
                    </div>
                    <div className="relative">
                      <button data-feedback="off" onClick={() => setMenuKey(menuKey === f.key ? null : f.key)} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-ink-700" title="Options"><MoreVertical className="h-4 w-4" /></button>
                      {menuKey === f.key && (
                        <>
                          <div className="fixed inset-0 z-10" onClick={() => setMenuKey(null)} />
                          <div className="absolute right-0 top-10 z-20 w-40 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
                            <button data-feedback="off" disabled={i === 0} onClick={() => move(f.key, -1)} className="flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300"><ChevronUp className="h-4 w-4" /> Move Up</button>
                            <button data-feedback="off" disabled={i === order.length - 1} onClick={() => move(f.key, 1)} className="flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:text-slate-300"><ChevronDown className="h-4 w-4" /> Move Down</button>
                            <button data-feedback="off" onClick={() => { toggle(f.key); setMenuKey(null); }} className="flex w-full items-center gap-2 px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"><EyeOff className="h-4 w-4" /> {f.on ? "Hide field" : "Show field"}</button>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="mt-4 flex items-start gap-2.5 rounded-xl bg-brand-50/60 px-4 py-3 text-xs text-slate-500">
              <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600 text-[11px] font-bold">i</span>
              <p>Use the ⋮ menu to reorder the fields on the card.</p>
            </div>
          </Card>

          <div className="flex items-start gap-2.5 rounded-2xl border border-brand-100 bg-brand-50/60 px-5 py-4 text-sm text-ink-700">
            <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600 text-xs font-bold">i</span>
            <p>Changes you make here will be saved as a template and can be used while printing ID cards.</p>
          </div>
        </div>

        {/* LIVE PREVIEW */}
        <div>
          <div className="sticky top-6 space-y-5">
            <div>
              <div className="mb-3 flex items-center justify-between">
                <p className="text-sm font-medium text-slate-500">Live Preview</p>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                  {(["front", "back"] as const).map((s) => (
                    <button key={s} type="button" data-feedback="off" onClick={() => setSide(s)} className={`rounded-md px-3 py-1 text-xs font-semibold capitalize transition ${side === s ? "bg-gradient-to-r from-accent-400 to-accent-500 text-white" : "text-slate-500 hover:text-slate-700"}`}>{s}</button>
                  ))}
                </div>
              </div>
              {/* The card drawn by the same IdCardView that ID Card Print and the
                  Print ID Cards sheet use, so the preview here is what prints
                  (sheet round 12, BUG-03): this page drew its own copy of each
                  template, which had drifted from the printed card. Landscape is
                  scaled to fit the column. */}
              <div className="flex justify-center" data-testid="id-card-setup-preview">
                <div className="max-w-full overflow-hidden" style={landscape ? { width: 420 * PREVIEW_LANDSCAPE_SCALE, height: 266 * PREVIEW_LANDSCAPE_SCALE } : { width: 266, height: 420 }}>
                  <div style={landscape ? { transform: `scale(${PREVIEW_LANDSCAPE_SCALE})`, transformOrigin: "top left" } : undefined}>
                    <IdCardView template={previewTemplate} data={previewData} side={side} options={previewOptions} />
                  </div>
                </div>
              </div>
              <p className="mt-3 text-center text-xs text-slate-500">{themeDef.label} • {accentDef.label} Accent • {orientation} • {side === "back" ? "Back" : `${shownCount} Fields`}</p>
              <div className="mt-3 flex justify-center">
                <button data-feedback="off" onClick={() => document.getElementById("id-card-template-settings")?.scrollIntoView({ behavior: "smooth", block: "start" })} className="inline-flex h-9 items-center gap-2 rounded-lg border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50"><Pencil className="h-4 w-4" /> Change Style</button>
              </div>
            </div>

            {/* Template Settings */}
            <div id="id-card-template-settings" />
            <Card>
              <h3 className="mb-4 text-sm font-bold text-ink-900">Template Settings</h3>
              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-500">Template</label>
                  <div className="grid grid-cols-2 gap-2">
                    {THEMES.map((t) => {
                      const on = theme === t.key;
                      return (
                        <button
                          key={t.key} type="button" data-feedback="off" onClick={() => setTheme(t.key)}
                          className={`flex items-center gap-2.5 rounded-xl border p-2.5 text-left transition ${on ? "border-brand-500 bg-brand-50/60 ring-2 ring-brand-100" : "border-slate-200 hover:bg-slate-50"}`}
                        >
                          <span className="relative grid h-9 w-12 shrink-0 overflow-hidden rounded-md bg-white ring-1 ring-slate-200">
                            {t.key === "modern" && (
                              <>
                                <span className="absolute -right-1.5 -top-1.5 h-4 w-4 rounded-full" style={{ backgroundImage: gradient }} />
                                <span className="absolute inset-x-1 top-4 h-1.5 rounded-sm" style={{ backgroundImage: gradient }} />
                              </>
                            )}
                            {t.key === "curve" && (
                              <>
                                <span className="absolute inset-x-0 top-0 h-3.5 rounded-b-[50%]" style={{ backgroundImage: gradient }} />
                                <span className="absolute left-1/2 top-2 h-3 w-3 -translate-x-1/2 rounded-full bg-white ring-1 ring-slate-300" />
                              </>
                            )}
                            {t.key === "corner" && (
                              <>
                                <span className="absolute left-0 top-0 h-4 w-5" style={{ backgroundImage: gradient, clipPath: "polygon(0 0,100% 0,0 100%)" }} />
                                <span className="absolute bottom-0 right-0 h-4 w-5" style={{ backgroundImage: gradient, clipPath: "polygon(100% 0,100% 100%,0 100%)" }} />
                              </>
                            )}
                            {t.key === "classic" && <span className="absolute inset-x-0 top-0 h-3.5" style={{ backgroundImage: gradient }} />}
                            {t.key === "wave" && (
                              <>
                                <span className="absolute inset-x-0 top-0 h-4" style={{ backgroundImage: gradient }} />
                                <svg viewBox="0 0 48 12" preserveAspectRatio="none" className="absolute inset-x-0 top-2.5 h-2 w-full text-white"><path fill="currentColor" d="M0,6 C14,12 34,0 48,6 L48,12 L0,12 Z" /></svg>
                              </>
                            )}
                            {t.key === "band" && <span className="absolute inset-y-0 left-0 w-2" style={{ backgroundImage: gradient }} />}
                            {t.key === "minimal" && <span className="absolute inset-x-1.5 top-3.5 h-0.5 rounded" style={{ backgroundColor: accentDef.hex }} />}
                          </span>
                          <span className="min-w-0">
                            <span className="block text-xs font-semibold text-ink-800">{t.label}</span>
                            <span className="block truncate text-[10px] text-slate-400">{t.desc}</span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-500">Card Size</label>
                  <select value={cardSize} onChange={(e) => setCardSize(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
                    <option>CR80 (Standard) 85.6 x 54 mm</option>
                    <option>CR79 84 x 52 mm</option>
                    <option>A7 105 x 74 mm</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">Orientation</label>
                    <select value={orientation} onChange={(e) => setOrientation(e.target.value as Orientation)} className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
                      {(["Portrait", "Landscape"] as Orientation[]).map((o) => <option key={o}>{o}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">Color Accent</label>
                    <div className="flex min-h-[42px] flex-wrap items-center gap-2">
                      {ACCENTS.map((a) => {
                        const on = accent === a.key;
                        return (
                          <button key={a.key} type="button" data-feedback="off" title={a.label} onClick={() => setAccent(a.key)} className={`grid h-7 w-7 place-items-center rounded-full transition ${on ? "ring-2 ring-offset-1 ring-slate-400" : ""}`} style={{ background: on ? "#EEF" : a.hex }}>
                            {on ? <Check className="h-4 w-4" style={{ color: a.hex }} /> : null}
                          </button>
                        );
                      })}
                      {/* Custom colour — opens the OS colour picker (pick any colour with the cursor) */}
                      <label
                        title="Custom colour — pick any"
                        className={`relative grid h-7 w-7 cursor-pointer place-items-center overflow-hidden rounded-full transition ${accent === "custom" ? "ring-2 ring-offset-1 ring-slate-400" : ""}`}
                        style={{ background: accent === "custom" ? customHex : "conic-gradient(from 0deg, #ef4444, #f59e0b, #eab308, #10b981, #3b82f6, #0054F8, #ef4444)" }}
                      >
                        <input
                          type="color"
                          value={customHex}
                          onChange={(e) => { setCustomHex(e.target.value); setAccent("custom"); }}
                          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                        />
                        {accent === "custom" && <Check className="h-4 w-4 text-white drop-shadow" />}
                      </label>
                    </div>
                  </div>
                </div>
              </div>
            </Card>
          </div>
        </div>
      </div>

      {toast && <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-medium text-white shadow-lg">{toast}</div>}
    </>
  );
}
