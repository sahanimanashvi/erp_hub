"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api, type StudentRecord } from "@skolar/api";
import { ArrowLeft, Printer, Search, Loader2, AlertTriangle, Users, ChevronDown } from "lucide-react";
import { IdCardView, PrintIdCardsModal, resolveIdTemplate, savedIdCardOptions, type IdCardData, type IdCardOptions, type IdCardTemplate } from "@skolar/ui";
import { Avatar, Card } from "@principal/components/ui";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { IdTypeSwitch } from "@principal/components/IdTypeSwitch";
import { Toast, useToast } from "@principal/components/actions";
import { useAuth } from "@principal/lib/auth";
import { useSessionNames, useSessionLabel } from "@principal/lib/academics";
import { emergencyFrom, guardianRow, idCardValidTill, schoolAddressOf, type SchoolGeneral } from "@principal/lib/id-cards";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");


type Scope = "course" | "particular";
type Orientation = "vertical" | "horizontal";
/** The design a card prints in: the school's own, saved in Setup → ID Card
 *  Templates, or one of the twelve below. */
type TemplatePick = "saved" | number;
/** The saved Setup → ID Card Templates document, as far as this page reads it. */
type SavedIdTemplate = { theme?: string; accent?: string; customHex?: string; orientation?: string; fields?: { key: string; on: boolean }[] };

const SCOPES: { key: Scope; label: string }[] = [
  { key: "course", label: "Course Wise Student" },
  { key: "particular", label: "Course Wise Particular Student" },
];

const ID_TYPES = ["Student", "Day Scholar", "Hosteller", "Transport"];
/** The title each ID type prints; Student keeps the template's own. */
const ID_TYPE_TITLES: Record<string, string | undefined> = {
  "Day Scholar": "Day Scholar ID Card",
  Hosteller: "Hostel ID Card",
  Transport: "Transport ID Card",
};

// 12 distinct card designs — matches the Employee Id Print page: each carries a
// print `theme` + `hex` so the SELECTED template actually drives the generated ID
// card (rendered with the shared IdCardView), not just a flat colour swatch.
type Accent = { header: string; badge: string; hex: string; theme: string };
const TEMPLATE_ACCENTS: Accent[] = [
  { header: "from-emerald-500 to-teal-500", badge: "bg-emerald-100 text-emerald-700", hex: "#10b981", theme: "classic" },
  { header: "from-blue-500 to-brand-600", badge: "bg-blue-100 text-blue-700", hex: "#3b82f6", theme: "wave" },
  { header: "from-pink-500 to-rose-500", badge: "bg-pink-100 text-pink-700", hex: "#ec4899", theme: "band" },
  { header: "from-amber-500 to-orange-500", badge: "bg-amber-100 text-amber-700", hex: "#f59e0b", theme: "corner" },
  { header: "from-brand-500 to-purple-500", badge: "bg-brand-100 text-brand-700", hex: "#0054F8", theme: "curve" },
  { header: "from-slate-600 to-slate-800", badge: "bg-slate-100 text-slate-700", hex: "#475569", theme: "modern" },
  { header: "from-cyan-500 to-sky-500", badge: "bg-cyan-100 text-cyan-700", hex: "#06b6d4", theme: "wave" },
  { header: "from-fuchsia-500 to-pink-500", badge: "bg-fuchsia-100 text-fuchsia-700", hex: "#d946ef", theme: "band" },
  { header: "from-lime-500 to-green-500", badge: "bg-lime-100 text-lime-700", hex: "#84cc16", theme: "classic" },
  { header: "from-red-500 to-rose-600", badge: "bg-red-100 text-red-700", hex: "#ef4444", theme: "corner" },
  { header: "from-brand-600 to-blue-600", badge: "bg-brand-100 text-brand-800", hex: "#1A6CF8", theme: "minimal" },
  { header: "from-teal-500 to-cyan-600", badge: "bg-teal-100 text-teal-700", hex: "#14b8a6", theme: "curve" },
];

function RadioDot({ on }: { on: boolean }) {
  return (
    <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full border ${on ? "border-emerald-500" : "border-slate-300"}`}>
      {on && <span className="h-2 w-2 rounded-full bg-emerald-500" />}
    </span>
  );
}

function Sel({ value, onChange, options, labelOf, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; labelOf?: (v: string) => string; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{labelOf ? labelOf(o) : o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
function Lbl({ children }: { children: React.ReactNode }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}</label>;
}

export default function StudentIdPrintPage() {
  const SESSIONS = useSessionNames();
  const sessionLabelOf = useSessionLabel();
  const { activeSchool } = useAuth();
  const [toast, notify] = useToast();

  const [scope, setScope] = useState<Scope>("course");
  const [session, setSession] = useState("");
  const [klass, setKlass] = useState("");
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState<Set<string>>(new Set());

  // Template selection — drives the generated card's theme + colour (see idTemplate).
  // Both start from the design saved in Setup → ID Card Templates (sheet round 12,
  // BUG-03): this page used to start on Template 1, in portrait, whatever was
  // designed there. `null` = not changed here, so the saved orientation applies.
  const [orientationPick, setOrientation] = useState<Orientation | null>(null);
  const [removeLogo, setRemoveLogo] = useState(false);
  const [idType, setIdType] = useState<string>(ID_TYPES[0] ?? "Student");
  const [template, setTemplate] = useState<TemplatePick>("saved");
  const [printOpen, setPrintOpen] = useState(false);

  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const templateQ = useQuery({ queryKey: ["setting", "id_card_template"], queryFn: () => api.getSetting("id_card_template") });
  // The school's own details, and the session the card belongs to. Both used to
  // be written into this page — see lib/id-cards.
  const generalQ = useQuery({ queryKey: ["setting", "general"], queryFn: () => api.getSetting<SchoolGeneral>("general") });
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });

  const classes = useMemo(() => classesQ.data?.items ?? [], [classesQ.data]);
  const sections = useMemo(() => sectionsQ.data?.items ?? [], [sectionsQ.data]);
  // Real class names (deduped) so "Select Class" matches how students are actually
  // classed — a static list silently filtered to 0 students and disabled Generate.
  const classNames = useMemo(() => [...new Set(classes.map((c) => c.name))], [classes]);

  const sectionInfo = useMemo(() => {
    const classById = new Map(classes.map((c) => [c.id, c] as const));
    const map = new Map<string, { className: string; sectionName: string }>();
    for (const s of sections) map.set(s.id, { className: classById.get(s.class_id)?.name ?? "", sectionName: s.name });
    return map;
  }, [classes, sections]);
  const classNameOf = (s: StudentRecord) => (s.section_id ? sectionInfo.get(s.section_id)?.className ?? "" : "");

  const schoolName = activeSchool?.school_name ?? "Your School";
  const schoolAddress = schoolAddressOf(generalQ.data?.value);
  const website = (generalQ.data?.value?.website ?? "").trim();
  const sessionValidTill = idCardValidTill(yearsQ.data?.items);

  // The generated ID card uses the SELECTED template's design (theme + colour),
  // keeping the field selection from the saved Setup → ID Card Templates config.
  // The first tile is that saved design itself - theme, colour, fields and
  // orientation - drawn with the same IdCardView as Setup's preview, so what was
  // designed there is what is previewed and printed here.
  const savedDoc = templateQ.data?.value as SavedIdTemplate | undefined;
  const hasSaved = !!savedDoc && Object.keys(savedDoc).length > 0;
  const savedFields = savedDoc?.fields;
  const savedOrientation = savedIdCardOptions(hasSaved ? savedDoc : null).orientation ?? "vertical";
  const orientation: Orientation = orientationPick ?? savedOrientation;
  const tiles = useMemo<{ key: TemplatePick; label: string; template: IdCardTemplate }[]>(() => [
    { key: "saved", label: hasSaved ? "Saved design" : "Default design", template: resolveIdTemplate(hasSaved ? savedDoc : null) },
    ...TEMPLATE_ACCENTS.map((a, i) => ({
      key: i, label: `Template ${i + 1}`,
      template: resolveIdTemplate({ theme: a.theme, accent: "custom", customHex: a.hex, fields: savedFields }),
    })),
  ], [hasSaved, savedDoc, savedFields]);
  const picked = tiles.find((t) => t.key === template) ?? tiles[0]!;
  const idTemplate = picked.template;

  // Orientation, Remove Logo and ID Type drive the card too - the tiles and the
  // printed sheet alike. They were never passed on, so a Horizontal, logo-less
  // Transport card printed as an upright Student ID Card (sheet round 9, BUG-03).
  const cardOptions: IdCardOptions = useMemo(() => ({
    orientation,
    hideLogo: removeLogo,
    title: ID_TYPE_TITLES[idType],
  }), [orientation, removeLogo, idType]);
  const horizontal = orientation === "horizontal";

  // A sample student card so each template tile previews the real, printable design.
  // The same brand and motto line as the printed card below: the tiles said
  // "Skolar AI" over no motto, the print "Skolar Bot" over an invented one (BUG-03).
  const previewData: IdCardData = {
    role: "student", brand: "Skolar Bot", schoolName, tagline: "",
    // Placeholder labels, not an invented pupil.
    name: "Student name", photoUrl: null,
    values: { classDesig: "Class · Section", idNo: "ID number", blood: "Blood group", address: schoolAddress, phone: "Phone", validTill: sessionValidTill },
    schoolAddress,
    emergency: { name: "—", relation: "—", phone: "—" }, email: "", website, validTill: sessionValidTill, backRows: [],
  };

  function studentCardData(s: StudentRecord): IdCardData {
    const p = (s.profile ?? {}) as Record<string, unknown>;
    const info = s.section_id ? sectionInfo.get(s.section_id) : undefined;
    const name = `${s.first_name} ${s.last_name ?? ""}`.trim();
    const validTill = (p.validTill as string) || sessionValidTill;
    return {
      role: "student",
      brand: "Skolar Bot",
      schoolName,
      // No invented motto on a real card, as on Search Student's print.
      tagline: "",
      name,
      photoUrl: (p.photoUrl as string) || null,
      values: {
        classDesig: info ? `${info.className} ${info.sectionName}`.trim() : "—",
        // The admission number first — see students/page.tsx (SP-050).
        idNo: s.admission_no || s.roll_no || "—",
        blood: (p.bloodGroup as string) || (p.blood as string) || "—",
        address: (p.address as string) || schoolAddress,
        phone: (p.contact as string) || (p.phone as string) || s.guardian_phone || "—",
        validTill,
      },
      schoolAddress,
      emergency: emergencyFrom(p, s),
      email: (p.email as string) || "",
      website,
      validTill,
      backRows: [
        guardianRow(p, s),
        { label: "DOB", value: s.date_of_birth ? new Date(s.date_of_birth).toLocaleDateString("en-GB") : (p.dob as string) || "—" },
        { label: "Admission No", value: s.admission_no },
      ],
    };
  }

  const items = studentsQ.data?.items ?? [];
  const inClass = useMemo(
    () => (klass ? items.filter((s) => classNameOf(s) === klass) : items),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, klass, sectionInfo],
  );

  const filteredStudents = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return inClass;
    return inClass.filter((s) => {
      const name = `${s.first_name} ${s.last_name ?? ""}`.trim();
      return [name, s.admission_no, s.roll_no ?? ""].some((v) => v.toLowerCase().includes(q));
    });
  }, [inClass, query]);
  const allShownChecked = filteredStudents.length > 0 && filteredStudents.every((s) => checked.has(s.id));
  const toggle = (id: string, on: boolean) =>
    setChecked((prev) => { const next = new Set(prev); if (on) next.add(id); else next.delete(id); return next; });

  const targetStudents = useMemo(
    () => (scope === "particular" ? inClass.filter((s) => checked.has(s.id)) : inClass),
    [inClass, scope, checked],
  );

  const { isLoading, isError, error, refetch } = studentsQ;

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Print ID Cards"}</PageTitle>
      <IdTypeSwitch current="student" />

      {/* 1. Select Student */}
      <Card className="space-y-4">
        <div className="flex items-center gap-3">
          <Link href="/students" aria-label="Back to students" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:bg-slate-50 hover:text-ink-800"><ArrowLeft className="h-4 w-4" /></Link>
          <h2 className="text-sm font-bold text-brand-700">Select Student</h2>
        </div>
        <div className="flex flex-wrap gap-x-8 gap-y-3">
          {SCOPES.map((s) => (
            <button key={s.key} type="button" data-feedback="off" onClick={() => setScope(s.key)} className="flex items-center gap-2 text-sm font-medium text-slate-700">
              <RadioDot on={scope === s.key} /> {s.label}
            </button>
          ))}
        </div>

        <div className="grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
          <div><Lbl>Select Session</Lbl><Sel value={session} onChange={setSession} options={SESSIONS} labelOf={sessionLabelOf} placeholder="Select Session" /></div>
          <div><Lbl>Select Class</Lbl><Sel value={klass} onChange={setKlass} options={classNames} placeholder="Select Class" /></div>
        </div>

        {/* Always-available student search — start typing to jump into "Particular". */}
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input value={query} onChange={(e) => { setQuery(e.target.value); if (e.target.value.trim() && scope !== "particular") setScope("particular"); }} placeholder="Search a student by name, admission no or roll no…" className={`${inp} pl-10`} />
        </div>

        {scope === "particular" && (
          <div className="pt-1">
            {isError ? (
              <div className="flex flex-col items-center gap-3 py-12 text-center">
                <span className="grid h-12 w-12 place-items-center rounded-2xl bg-rose-50 text-rose-500"><AlertTriangle className="h-6 w-6" /></span>
                <p className="font-semibold text-ink-800">Couldn&apos;t load students</p>
                <p className="max-w-sm text-sm text-slate-500">{errMsg(error)}</p>
                <button onClick={() => refetch()} className="mt-1 inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">Retry</button>
              </div>
            ) : isLoading ? (
              <div className="flex items-center justify-center gap-3 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading students…</div>
            ) : inClass.length === 0 ? (
              <div className="flex flex-col items-center gap-3 py-12 text-center">
                <span className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Users className="h-6 w-6" /></span>
                <p className="font-semibold text-ink-800">No students {klass ? `in ${klass}` : "yet"}</p>
                <p className="max-w-sm text-sm text-slate-500">Enrol students first, then come back to print their ID cards.</p>
              </div>
            ) : (
              <>
                <div className="mt-4 flex items-center justify-between border-b border-slate-100 pb-3">
                  <label className="flex items-center gap-2.5 text-sm font-medium text-ink-700">
                    <input
                      type="checkbox"
                      className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200"
                      checked={allShownChecked}
                      onChange={(e) => setChecked((prev) => { const next = new Set(prev); filteredStudents.forEach((s) => (e.target.checked ? next.add(s.id) : next.delete(s.id))); return next; })}
                    />
                    Select all ({filteredStudents.length})
                  </label>
                  <span className="text-sm text-slate-400">{checked.size} selected</span>
                </div>
                <ul className="max-h-72 divide-y divide-slate-50 overflow-y-auto">
                  {filteredStudents.map((s) => {
                    const name = `${s.first_name} ${s.last_name ?? ""}`.trim();
                    const info = s.section_id ? sectionInfo.get(s.section_id) : undefined;
                    const on = checked.has(s.id);
                    return (
                      <li key={s.id}>
                        <label className="flex cursor-pointer items-center gap-3 py-3 pr-1 transition hover:bg-slate-50/60">
                          <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200" checked={on} onChange={(e) => toggle(s.id, e.target.checked)} />
                          <Avatar name={name} seed={s.admission_no} className="h-9 w-9" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium text-ink-800">{name}</p>
                            <p className="truncate text-xs text-slate-400">{info ? `${info.className} ${info.sectionName}`.trim() : "—"}{s.roll_no ? ` · Roll ${s.roll_no}` : ""}</p>
                          </div>
                          <span className="shrink-0 font-mono text-xs text-slate-500">{s.admission_no}</span>
                        </label>
                      </li>
                    );
                  })}
                  {filteredStudents.length === 0 && <li className="py-8 text-center text-sm text-slate-400">No students match your search.</li>}
                </ul>
              </>
            )}
          </div>
        )}
      </Card>

      {/* 2. Template Type */}
      <Card className="space-y-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-bold text-brand-700">Template Type</h2>
          <p className="text-xs text-slate-500">
            {hasSaved ? "Saved design" : "Default design"} is the one made in{" "}
            <Link href="/setup/id-cards" className="font-semibold text-brand-600 hover:text-brand-700">Setup → ID Card Templates</Link>.
          </p>
        </div>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center gap-6">
              {(["vertical", "horizontal"] as Orientation[]).map((o) => (
                <button key={o} type="button" data-feedback="off" onClick={() => setOrientation(o)} className="flex items-center gap-2 text-sm font-medium capitalize text-slate-700">
                  <RadioDot on={orientation === o} /> {o}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2.5 text-sm font-medium text-ink-700">
              <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-200" checked={removeLogo} onChange={(e) => setRemoveLogo(e.target.checked)} />
              Remove Logo
            </label>
          </div>
          <div className="w-full sm:w-56">
            <label className="mb-1.5 block text-xs font-medium text-slate-500">ID Type</label>
            <select value={idType} onChange={(e) => setIdType(e.target.value)} className={inp}>
              {ID_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
        </div>

        {/* Each tile at least as wide as its 165px card: six fixed columns made
            tiles narrower than the card, which spilled into its neighbours
            (Principal BUG-023). As many as fit, then the row wraps. */}
        <div data-testid="id-template-grid" className="grid grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] gap-3">
          {tiles.map((tile) => {
            const on = template === tile.key;
            return (
              <button
                key={tile.key}
                type="button"
                data-feedback="off"
                onClick={() => setTemplate(tile.key)}
                className={`rounded-xl border p-2 text-left transition ${on ? "border-brand-300 ring-2 ring-brand-500" : "border-slate-200 hover:border-slate-300"}`}
              >
                <div className="mb-2 flex items-center gap-1.5">
                  <RadioDot on={on} />
                  <span className="text-xs font-medium text-ink-700">{tile.label}</span>
                </div>
                {/* Real, printable card preview (scaled to fit the tile). */}
                <div className="mx-auto max-w-full overflow-hidden" style={horizontal ? { width: 168, height: 107 } : { width: 165, height: 261 }}>
                  <div style={{ transform: `scale(${horizontal ? 0.4 : 0.62})`, transformOrigin: "top left" }}>
                    <IdCardView
                      template={tile.template}
                      data={previewData}
                      side="front"
                      options={cardOptions}
                    />
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </Card>

      {/* 3. Generate */}
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          {targetStudents.length > 0
            ? `${targetStudents.length} student${targetStudents.length === 1 ? "" : "s"} ready — ${picked.label}.`
            : "Select at least one student to generate ID cards."}
        </p>
        <button
          onClick={() => (targetStudents.length ? setPrintOpen(true) : notify("Select at least one student first"))}
          disabled={targetStudents.length === 0}
          title={targetStudents.length === 0 ? "Select students to print" : ""}
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
        >
          <Printer className="h-4 w-4" /> Generate ID Cards{targetStudents.length > 0 ? ` (${targetStudents.length})` : ""}
        </button>
      </Card>

      {printOpen && (
        <PrintIdCardsModal
          template={idTemplate}
          cards={targetStudents.map(studentCardData)}
          onClose={() => setPrintOpen(false)}
          // The design is the Template picked above, so the sheet does not say
          // "No saved template found - using the default design": it read as
          // though the pick had been ignored (sheet round 11, BUG-03). Only the
          // first tile with nothing saved in Setup is that default design.
          hasTemplate={template !== "saved" || hasSaved}
          options={cardOptions}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}
