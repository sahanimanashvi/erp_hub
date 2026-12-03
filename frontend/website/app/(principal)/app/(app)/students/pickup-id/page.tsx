"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useQuery } from "@tanstack/react-query";
import { api, type StudentRecord } from "@skolar/api";
import { ArrowLeft, Printer, Search, Loader2, AlertTriangle, Users, ChevronDown, User, ShieldCheck } from "lucide-react";
import { Avatar, Card } from "@principal/components/ui";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { ModalShell, Toast, useToast } from "@principal/components/actions";
import { useAuth } from "@principal/lib/auth";
import { useSessionNames, useClassNames, useSessionLabel } from "@principal/lib/academics";
import { schoolAddressOf, type SchoolGeneral } from "@principal/lib/id-cards";
import { isRealClassName } from "@principal/lib/name-rules";
import { compareClasses } from "@principal/lib/class-order";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const errMsg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong");


type Scope = "course" | "particular";
type Orientation = "vertical" | "horizontal";

const SCOPES: { key: Scope; label: string }[] = [
  { key: "course", label: "Course Wise Student" },
  { key: "particular", label: "Course Wise Particular Student" },
];

/* 12 distinct card accents — tint background, border and a header text colour. */
// `solid` fills the pass banner and the footer bar, `swoosh` the corner arc —
// the reference card is mostly white with two saturated bands, so a 50-tint
// alone can't carry it.
type Accent = { tint: string; border: string; text: string; solid: string; swoosh: string };
const ACCENTS: Accent[] = [
  { tint: "bg-emerald-50", border: "border-emerald-300", text: "text-emerald-700", solid: "bg-emerald-700", swoosh: "bg-emerald-500" },
  { tint: "bg-pink-50", border: "border-pink-300", text: "text-pink-700", solid: "bg-pink-700", swoosh: "bg-pink-500" },
  { tint: "bg-sky-50", border: "border-sky-300", text: "text-sky-700", solid: "bg-sky-700", swoosh: "bg-sky-500" },
  { tint: "bg-blue-50", border: "border-blue-300", text: "text-blue-700", solid: "bg-blue-800", swoosh: "bg-green-500" },
  { tint: "bg-amber-50", border: "border-amber-300", text: "text-amber-700", solid: "bg-amber-600", swoosh: "bg-amber-400" },
  { tint: "bg-brand-50", border: "border-brand-300", text: "text-brand-700", solid: "bg-brand-700", swoosh: "bg-brand-500" },
  { tint: "bg-rose-50", border: "border-rose-300", text: "text-rose-700", solid: "bg-rose-700", swoosh: "bg-rose-500" },
  { tint: "bg-cyan-50", border: "border-cyan-300", text: "text-cyan-700", solid: "bg-cyan-700", swoosh: "bg-cyan-500" },
  { tint: "bg-lime-50", border: "border-lime-300", text: "text-lime-700", solid: "bg-lime-700", swoosh: "bg-lime-500" },
  { tint: "bg-brand-50", border: "border-brand-300", text: "text-brand-800", solid: "bg-brand-800", swoosh: "bg-brand-600" },
  { tint: "bg-teal-50", border: "border-teal-300", text: "text-teal-700", solid: "bg-teal-700", swoosh: "bg-teal-500" },
  { tint: "bg-fuchsia-50", border: "border-fuchsia-300", text: "text-fuchsia-700", solid: "bg-fuchsia-700", swoosh: "bg-fuchsia-500" },
];

/* Two render sizes: the template grid preview and the print modal. */
type Size = "sm" | "lg";

/**
 * One pass = one authorised adult for one student.
 *
 * The card is explicitly per-person — it names a single parent and its own back
 * states "valid only for the above parent/guardian" — so a student with both
 * parents listed gets a pass each, rather than the previous single card that
 * put four photos side by side and could not be tied to whoever presented it.
 */
type PickupPass = {
  parentName: string;
  relation: string;
  studentName: string;
  className: string;
  section: string;
  pickupId: string;
  contact: string;
  address: string;
  validUpto: string;
  photoUrl: string | null;
};

// The design preview. Placeholder labels, not a made-up family: a preview that
// shows a realistic name and phone number is easy to mistake for a real pass.
const SAMPLE_PASS: PickupPass = {
  parentName: "Parent name", relation: "Relation", studentName: "Student name",
  className: "Class", section: "Sec", pickupId: "PASS-NUMBER",
  contact: "Parent's phone",
  address: "Parent's address",
  validUpto: "Valid until", photoUrl: null,
};

const PICKUP_RULES = [
  "This pass is valid only for the above parent/guardian.",
  "Carry this pass every time you pick up the student.",
  "Present this pass for verification at the school gate.",
  "School reserves the right to verify identity.",
  "In case of loss, inform the school immediately.",
  "This pass is non-transferable and non-refundable.",
];

type School = {
  name: string; tagline: string; address: string; contact: string;
  email: string; website: string; emergencyName: string; emergencyPhone: string;
};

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

function Barcode({ className }: { className?: string }) {
  const seq = [3, 1, 2, 1, 1, 3, 2, 1, 1, 2, 3, 1, 2, 1, 1, 2, 1, 3, 1, 2, 2, 1, 3, 1, 1, 2, 1, 2, 3, 1, 1, 2, 2, 1, 1, 3];
  let x = 0;
  const bars: React.ReactNode[] = [];
  seq.forEach((w, i) => { if (i % 2 === 0) bars.push(<rect key={i} x={x} width={w} y={0} height={30} fill="#0f172a" />); x += w; });
  return <svg viewBox={`0 0 ${x} 30`} className={className} preserveAspectRatio="none">{bars}</svg>;
}

function QrBlock({ className }: { className?: string }) {
  const cells = [
    "1111111010001011111111", "1000001011101010000011", "1011101000101010111011", "1011101011011010111011",
    "1011101001001010111011", "1000001010100010000011", "1111111010101011111111", "0000000011000000000000",
    "1101011101011101101101", "0010110010110100101010", "1101001011001011010101", "0110101100101101011010",
    "1011010011010010110101", "0101101010101101010110", "1100110011001100110011", "0011001100110011001100",
    "1111111010110011010101", "1000001011001010110010", "1011101001101101001011", "1011101010010110110100",
    "1011101011011001011010", "1111111000101010101101",
  ];
  return (
    <svg viewBox="0 0 22 22" className={className} shapeRendering="crispEdges">
      {cells.map((row, y) => row.split("").map((c, x) => (c === "1" ? <rect key={`${x}-${y}`} x={x} y={y} width="1" height="1" fill="#0f172a" /> : null)))}
    </svg>
  );
}

/** School crest — the shield mark from the reference header. */
function Crest({ className, solidClass }: { className?: string; solidClass: string }) {
  return (
    <span className={`grid shrink-0 place-items-center rounded ${solidClass} ${className}`}>
      <ShieldCheck className="h-2/3 w-2/3 text-white" />
    </span>
  );
}

/**
 * Parent Pickup Pass — the card the school gate actually checks.
 *
 * Landscape by design (that is how the printed pass is carried); the vertical
 * option stacks the same blocks so the orientation toggle keeps working rather
 * than silently producing a squashed card.
 */
function PickupIdCard({ accent, orientation, size, school, pass, side = "front" }: {
  accent: Accent; orientation: Orientation; size: Size; school: School; pass: PickupPass; side?: "front" | "back";
}) {
  const horizontal = orientation === "horizontal";
  const lg = size === "lg";
  const t = lg
    ? { school: "text-[13px]", tag: "text-[7px]", band: "text-[8px]", lab: "text-[7px]", val: "text-[7px]", photo: "h-[74px] w-[62px]", qr: "h-11 w-11", bar: "h-5", pad: "p-3", crest: "h-7 w-7", rule: "text-[6.5px]" }
    : { school: "text-[7px]", tag: "text-[4px]", band: "text-[4.5px]", lab: "text-[4px]", val: "text-[4px]", photo: "h-9 w-7", qr: "h-5 w-5", bar: "h-2", pad: "p-1.5", crest: "h-4 w-4", rule: "text-[3.5px]" };

  const shell = `relative flex flex-col overflow-hidden rounded-lg border bg-white ${accent.border} ${horizontal ? "aspect-[85/54]" : "aspect-[54/85]"}`;

  const Header = (
    <div className={`relative flex items-center gap-1.5 ${t.pad} pb-1`}>
      <Crest className={t.crest} solidClass={accent.solid} />
      <div className="min-w-0">
        <p className={`truncate font-extrabold leading-tight ${accent.text} ${t.school}`}>{school.name}</p>
        <p className={`truncate leading-tight text-slate-500 ${t.tag}`}>{school.tagline}</p>
      </div>
    </div>
  );

  if (side === "back") {
    return (
      <div className={shell}>
        <div className={`flex flex-1 gap-2 ${t.pad}`}>
          <div className="min-w-0 flex-1 space-y-1.5">
            <div>
              <p className={`font-bold uppercase tracking-wide text-emerald-700 ${t.lab}`}>Emergency Contact</p>
              <p className={`mt-0.5 truncate text-slate-700 ${t.val}`}>{school.emergencyName}</p>
              <p className={`truncate text-slate-700 ${t.val}`}>{school.emergencyPhone}</p>
            </div>
            <div>
              <p className={`font-bold uppercase tracking-wide ${accent.text} ${t.lab}`}>School Address</p>
              <p className={`mt-0.5 leading-snug text-ink-700 ${t.val}`}>{school.name}</p>
              <p className={`leading-snug text-ink-700 ${t.val}`}>{school.address}</p>
            </div>
          </div>
          <div className="min-w-0 flex-1 border-l border-slate-100 pl-2">
            <p className={`font-bold uppercase tracking-wide ${accent.text} ${t.lab}`}>Pickup Guidelines</p>
            <ul className="mt-0.5 space-y-0.5">
              {PICKUP_RULES.map((r) => (
                <li key={r} className={`flex gap-1 leading-snug text-ink-700 ${t.rule}`}>
                  <span className={accent.text}>•</span><span>{r}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className={`flex items-center gap-2 ${accent.solid} px-2 py-1 text-white`}>
          <Crest className={t.crest} solidClass="bg-white/20" />
          <div className="min-w-0 flex-1">
            <p className={`truncate font-bold leading-tight ${t.band}`}>{school.name}</p>
            <p className={`truncate leading-tight text-white/80 ${t.tag}`}>{school.tagline}</p>
          </div>
          <div className={`min-w-0 text-right ${t.tag}`}>
            <p className="truncate">{school.contact}</p>
            <p className="truncate">{school.email}</p>
            <p className="truncate">{school.website}</p>
          </div>
        </div>
      </div>
    );
  }

  const Row = ({ k, v, strong }: { k: string; v: string; strong?: boolean }) => (
    <div className="flex gap-1">
      <span className={`w-[52px] shrink-0 text-slate-500 ${t.lab}`}>{k}</span>
      <span className={`shrink-0 text-slate-400 ${t.lab}`}>:</span>
      <span className={`min-w-0 flex-1 truncate ${strong ? `font-bold ${accent.text}` : "font-medium text-slate-700"} ${t.val}`}>{v || "—"}</span>
    </div>
  );

  return (
    <div className={shell}>
      {/* corner arc — the green/blue swoosh in the reference header */}
      <span className="pointer-events-none absolute right-0 top-0 h-1/2 w-1/3 overflow-hidden">
        <span className={`absolute -right-6 -top-8 h-16 w-16 rounded-full ${accent.swoosh} opacity-70`} />
        <span className={`absolute -right-3 -top-10 h-16 w-16 rounded-full ${accent.solid}`} />
      </span>

      {Header}

      <div className="flex items-center gap-1.5 px-2">
        <span className={`${accent.solid} px-2 py-0.5 font-bold uppercase tracking-wide text-white ${t.band}`} style={{ clipPath: "polygon(0 0, 100% 0, 92% 100%, 0 100%)" }}>
          Parent Pickup Pass
        </span>
        <span className={`flex items-center gap-0.5 font-bold uppercase leading-tight text-emerald-700 ${t.tag}`}>
          <ShieldCheck className={lg ? "h-3 w-3" : "h-1.5 w-1.5"} /> Authorized
        </span>
      </div>

      <div className={`flex flex-1 gap-2 ${t.pad} pt-1.5`}>
        <div className="flex shrink-0 flex-col items-center gap-1">
          <div
            className={`grid place-items-center overflow-hidden rounded bg-white ring-1 ring-slate-200 ${t.photo}`}
            style={pass.photoUrl ? { backgroundImage: `url(${pass.photoUrl})`, backgroundSize: "cover", backgroundPosition: "center" } : undefined}
          >
            {!pass.photoUrl && <User className="h-1/2 w-1/2 text-slate-300" />}
          </div>
          <span className={`rounded border border-emerald-300 bg-emerald-50 px-1 text-center font-bold uppercase leading-tight text-emerald-700 ${t.tag}`}>
            Authorized to pickup
          </span>
        </div>

        <div className="min-w-0 flex-1 space-y-0.5">
          <Row k="Parent Name" v={pass.parentName} strong />
          <Row k="Relation" v={pass.relation} />
          <Row k="Student Name" v={pass.studentName} strong />
          <Row k="Class" v={pass.className} />
          <Row k="Section" v={pass.section} />
          <Row k="Pickup ID No." v={pass.pickupId} strong />
          <Row k="Contact No." v={pass.contact} />
          <Row k="Valid Upto" v={pass.validUpto} strong />
        </div>

        <div className="flex shrink-0 flex-col items-center justify-center gap-0.5 border-l border-slate-100 pl-1.5">
          <QrBlock className={t.qr} />
          <span className={`text-center leading-tight ${accent.text} ${t.tag}`}>Scan to Verify</span>
          <Barcode className={`w-full ${t.bar}`} />
          <span className={`tracking-tight text-slate-500 ${t.tag}`}>{pass.pickupId}</span>
        </div>
      </div>

      <div className={`flex items-center justify-between ${accent.solid} px-2 py-1 text-white`}>
        <span className={`font-semibold ${t.band}`}>Valid Upto {pass.validUpto}</span>
        <span className={`italic text-white/90 ${t.tag}`}>Authorized Signature</span>
      </div>
    </div>
  );
}

export default function PickupIdPrintPage() {
  const SESSIONS = useSessionNames();
  const sessionLabelOf = useSessionLabel();
  const CLASSES = useClassNames();
  const { activeSchool } = useAuth();
  const [toast, notify] = useToast();

  const [scope, setScope] = useState<Scope>("course");
  const [session, setSession] = useState("");
  const [klass, setKlass] = useState("");
  const [query, setQuery] = useState("");
  const [checked, setChecked] = useState<Set<string>>(new Set());

  // Indian academic year ends 31 March, so a pass issued in April 2026 runs to
  // 31 Mar 2027 while one issued in January 2026 runs to 31 Mar 2026.
  const [validUpto] = useState(() => {
    const d = new Date();
    return `31 Mar ${d.getMonth() >= 3 ? d.getFullYear() + 1 : d.getFullYear()}`;
  });
  const [orientation, setOrientation] = useState<Orientation>("horizontal");
  const [idType, setIdType] = useState("Student");
  const [template, setTemplate] = useState(0);
  const [printOpen, setPrintOpen] = useState(false);

  const studentsQ = useQuery({ queryKey: ["students"], queryFn: () => api.students() });
  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  // The parents linked to each student - the records the student's profile and
  // the Parents screen show. The form fields in `profile` are only what the
  // admission form happened to collect, so a parent added or linked later never
  // reached the pass, which then printed the blank "Guardian" fallback.
  const guardiansQ = useQuery({ queryKey: ["guardians"], queryFn: () => api.guardians() });
  const guardiansOf = useMemo(() => {
    const map = new Map<string, { name: string; relation: string; phone: string; primary: boolean }[]>();
    for (const g of guardiansQ.data?.items ?? []) {
      const name = `${g.first_name} ${g.last_name ?? ""}`.trim();
      if (!name) continue;
      for (const link of g.students ?? []) {
        const list = map.get(link.student_id) ?? [];
        list.push({ name, relation: g.relation, phone: (g.phone ?? "").trim(), primary: link.is_primary });
        map.set(link.student_id, list);
      }
    }
    for (const list of map.values()) list.sort((a, b) => Number(b.primary) - Number(a.primary));
    return map;
  }, [guardiansQ.data]);

  const classes = useMemo(() => classesQ.data?.items ?? [], [classesQ.data]);
  const sections = useMemo(() => sectionsQ.data?.items ?? [], [sectionsQ.data]);
  // The Class list: the picked session's classes, by level, each name once, and
  // only real class names. Junk saved before the name rule ("@@@", "1234567",
  // "aaaa") and every other session's classes are left out of the picker; the
  // records themselves are untouched (Principal BUG-259).
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const yearId = useMemo(() => (yearsQ.data?.items ?? []).find((y) => y.name === session)?.id ?? "", [yearsQ.data, session]);
  const classNames = useMemo(
    () => [...new Set(
      [...classes]
        .filter((c) => !yearId || !c.academic_year_id || c.academic_year_id === yearId)
        .filter((c) => isRealClassName(c.name))
        .sort(compareClasses)
        .map((c) => c.name),
    )],
    [classes, yearId],
  );

  const sectionInfo = useMemo(() => {
    const classById = new Map(classes.map((c) => [c.id, c] as const));
    const map = new Map<string, { className: string; sectionName: string }>();
    for (const s of sections) map.set(s.id, { className: classById.get(s.class_id)?.name ?? "", sectionName: s.name });
    return map;
  }, [classes, sections]);
  const classNameOf = (s: StudentRecord) => (s.section_id ? sectionInfo.get(s.section_id)?.className ?? "" : "");

  // What Setup → General holds for the school. This printed "123 School Road,
  // Bangalore" and "+91 98765 43210" on every school's passes; a blank line is
  // the honest thing to print until the school fills its profile in.
  const generalQ = useQuery({ queryKey: ["setting", "general"], queryFn: () => api.getSetting<SchoolGeneral>("general") });
  const g = generalQ.data?.value;
  const school: School = {
    name: activeSchool?.school_name ?? "Your School",
    tagline: "",
    address: schoolAddressOf(g),
    contact: (g?.phone ?? "").trim(),
    email: (g?.email ?? "").trim(),
    website: (g?.website ?? "").trim(),
    emergencyName: "School Front Office",
    emergencyPhone: (g?.phone ?? "").trim(),
  };

  // Initials of the school + session year + admission digits, so two children of
  // the same parent still get distinct, reproducible pass numbers.
  const passNo = (s: StudentRecord, idx: number) => {
    const initials = (school.name.match(/\b[A-Za-z]/g) ?? ["S"]).join("").slice(0, 3).toUpperCase();
    const yr = (session || String(new Date().getFullYear())).replace(/\D/g, "").slice(0, 4);
    const adm = (s.admission_no ?? s.id).replace(/\D/g, "").slice(-4).padStart(4, "0");
    return `${initials}PP${yr}${adm}${idx}`;
  };

  /** One pass per authorised adult on record — the card names a single person. */
  function passesFor(s: StudentRecord): PickupPass[] {
    const p = (s.profile ?? {}) as Record<string, unknown>;
    const str = (...keys: string[]) => keys.map((k) => p[k]).find((v) => typeof v === "string" && v.trim()) as string | undefined;
    const info = s.section_id ? sectionInfo.get(s.section_id) : undefined;
    const base = {
      studentName: `${s.first_name} ${s.last_name ?? ""}`.trim() || "—",
      className: info?.className ?? "—",
      section: info?.sectionName ?? "—",
      contact: str("phone", "guardianPhone", "fatherPhone", "motherPhone") ?? school.contact,
      address: str("address") ?? school.address,
      validUpto: validUpto,
    };
    const adults: { relation: string; name?: string; photo?: string; phone?: string }[] = [
      { relation: "Father", name: str("fatherName", "father"), photo: str("fatherPhoto") },
      { relation: "Mother", name: str("motherName", "mother"), photo: str("motherPhoto") },
      { relation: "Guardian", name: str("guardianName", "parent"), photo: str("guardianPhoto") },
    ];
    const linked = guardiansOf.get(s.id) ?? [];
    const photoFor = (relation: string) => adults.find((a) => a.relation === relation)?.photo;
    const listed = linked.length
      ? linked.map((g) => {
          const relation = g.relation ? g.relation[0]!.toUpperCase() + g.relation.slice(1).toLowerCase() : "Guardian";
          return { relation, name: g.name, photo: photoFor(relation), phone: g.phone || undefined };
        })
      : adults.filter((a) => a.name);
    // No parent on record still needs a printable pass, or the student silently
    // drops out of the batch — fall back to a single blank-name guardian card.
    const rows = listed.length ? listed : [{ relation: "Guardian", name: "", photo: undefined }];
    return rows.map((a, i) => ({
      ...base,
      contact: ("phone" in a && a.phone) || base.contact,
      parentName: a.name || "—",
      relation: a.relation,
      pickupId: passNo(s, i + 1),
      photoUrl: a.photo ?? null,
    }));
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
      <PageTitle>{"Pickup Cards"}</PageTitle>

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
          <div><Lbl>Select Session</Lbl><Sel value={session} onChange={(v) => { setSession(v); setKlass(""); }} options={SESSIONS} labelOf={sessionLabelOf} placeholder="Select Session" /></div>
          <div><Lbl>Select Class</Lbl><Sel value={klass} onChange={setKlass} options={classNames} placeholder="Select Class" /></div>
        </div>

        {scope === "particular" && (
          <div className="border-t border-slate-100 pt-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by name, admission no or roll no…" className={`${inp} pl-10`} />
            </div>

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
                <p className="max-w-sm text-sm text-slate-500">Enrol students first, then come back to print their pickup passes.</p>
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

      {/* 2. Pickup Template Type */}
      <Card className="space-y-5">
        <h2 className="text-sm font-bold text-brand-700">Pickup Template Type</h2>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-6">
            {(["horizontal", "vertical"] as Orientation[]).map((o) => (
              <button key={o} type="button" data-feedback="off" onClick={() => setOrientation(o)} className="flex items-center gap-2 text-sm font-medium capitalize text-slate-700">
                <RadioDot on={orientation === o} /> {o}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm font-medium text-ink-700">
            ID Type
            <select value={idType} onChange={(e) => setIdType(e.target.value)} className="rounded-lg border border-slate-200 px-3 py-2 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100">
              <option value="Student">Student</option>
            </select>
          </label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {ACCENTS.map((accent, i) => {
            const on = template === i;
            return (
              <button
                key={i}
                type="button"
                data-feedback="off"
                onClick={() => setTemplate(i)}
                className={`rounded-xl border p-2 text-left transition ${on ? "border-brand-300 ring-2 ring-brand-500" : "border-slate-200 hover:border-slate-300"}`}
              >
                <div className="mb-2 flex items-center gap-1.5">
                  <RadioDot on={on} />
                  <span className="text-xs font-medium text-ink-700">Template {i + 1}</span>
                </div>
                <PickupIdCard accent={accent} orientation={orientation} size="sm" school={school} pass={SAMPLE_PASS} />
              </button>
            );
          })}
        </div>
      </Card>

      {/* 3. Generate */}
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-500">
          {targetStudents.length > 0
            ? `${targetStudents.length} pickup pass${targetStudents.length === 1 ? "" : "es"} ready — Template ${template + 1}, ${orientation}.`
            : "Select at least one student to generate pickup passes."}
        </p>
        <button
          onClick={() => (targetStudents.length ? setPrintOpen(true) : notify("Select at least one student first"))}
          // Until the parents have loaded every pass would print the blank fallback.
          disabled={targetStudents.length === 0 || guardiansQ.isLoading}
          title={targetStudents.length === 0 ? "Select students to print" : ""}
          className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
        >
          <Printer className="h-4 w-4" /> Generate Pickup Cards{targetStudents.length > 0 ? ` (${targetStudents.length})` : ""}
        </button>
      </Card>

      {printOpen && (
        <ModalShell title="Pickup Cards" subtitle={`${idType} · Template ${template + 1} · ${orientation}`} onClose={() => setPrintOpen(false)}>
          <div className="px-6 py-5">
            <div id="pickup-print-area" data-print-own-look className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {/* Front and back printed as a pair, so a pass can be cut out and
                  mounted back-to-back straight off the sheet. */}
              {targetStudents.flatMap((s) =>
                passesFor(s).flatMap((pass) => [
                  <PickupIdCard key={`${pass.pickupId}-f`} accent={ACCENTS[template] ?? ACCENTS[0]!} orientation={orientation} size="lg" school={school} pass={pass} side="front" />,
                  <PickupIdCard key={`${pass.pickupId}-b`} accent={ACCENTS[template] ?? ACCENTS[0]!} orientation={orientation} size="lg" school={school} pass={pass} side="back" />,
                ]),
              )}
            </div>
            <div className="no-print mt-5 flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
              <button onClick={() => setPrintOpen(false)} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Close</button>
              <button onClick={() => { window.print(); notify("Sent to printer ✓"); }} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">
                <Printer className="h-4 w-4" /> Print
              </button>
            </div>
          </div>
          <style>{`@media print { body { visibility: hidden !important; } #pickup-print-area, #pickup-print-area * { visibility: visible !important; } #pickup-print-area { position: fixed; inset: 0; padding: 16px; background: #fff; } .no-print { display: none !important; } }`}</style>
        </ModalShell>
      )}

      <Toast message={toast} />
    </div>
  );
}
