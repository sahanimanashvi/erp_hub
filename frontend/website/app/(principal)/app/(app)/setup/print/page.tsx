"use client";

import { useEffect, useState } from "react";
import {
  Check, Image as ImageIcon, Save, Star, Printer, FileText, X, ChevronDown, CircleCheck, Upload,
} from "lucide-react";
import { Card, PageHeader } from "@principal/components/ui";
import { useSchools } from "@principal/lib/schools";
import { ModalShell } from "@principal/components/actions";
import { useSetupSetting } from "@principal/lib/setup-settings";
import { useUnsavedChanges } from "@principal/lib/unsaved-changes";
import Link from "@principal/link";
import { printIsolated } from "@principal/lib/print";
import { useSchoolLogo } from "@principal/lib/school-branding";
import {
  BODY_FONTS, LetterheadFooter, LetterheadHeader, PAPER_MM, type PrintHeaderFooterDoc, type PrintSize,
} from "@principal/components/shell/PrintLetterhead";

/** Limits the API holds too (app/setting_rules.py, print_header_footer): BUG-320, BUG-323.
 *  The footer is a line or two of small print: 200 characters still let a
 *  footer run to five lines and push the body up, so it is 120 now, about two
 *  printed lines on A4. */
const MARGIN_MAX = 50;
const FOOTER_MAX = 120;
const LINE_MAX = 150;
const SIZES: PrintSize[] = ["Small", "Medium", "Large"];

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const sel =
  "w-full appearance-none rounded-xl border border-slate-200 bg-white px-3 py-2.5 pr-9 text-sm text-slate-700 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type Align = "Left" | "Center" | "Right";
const ALIGN: Align[] = ["Left", "Center", "Right"];

const ALL_DOCS = ["Report Cards", "Fee Receipts", "Certificates", "Letters", "ID Cards", "Admit Cards"];

function Switch({ on, onClick }: { on: boolean; onClick: () => void }) {
  return (
    <button type="button" data-feedback="off" onClick={onClick} className={"relative h-6 w-11 shrink-0 rounded-full transition " + (on ? "bg-brand-600" : "bg-slate-200")}>
      <span className={"absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition " + (on ? "left-[1.375rem]" : "left-0.5")} />
    </button>
  );
}

function Select({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: string[] }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={sel}>{options.map((o) => <option key={o}>{o}</option>)}</select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}

/** A margin in millimetres: typed as written ("-5" and "abc" are shown as
 *  errors, not quietly turned into 5 and 0), stepped between 0 and MARGIN_MAX. */
function Stepper({ label, value, onChange, error }: { label: string; value: string; onChange: (v: string) => void; error?: boolean }) {
  const n = Number(value);
  return (
    <div>
      <label className="mb-1.5 block text-xs font-medium text-slate-500">{label}</label>
      <div className={`flex items-center rounded-xl border ${error ? "border-rose-400" : "border-slate-200"}`}>
        <input value={value} onChange={(e) => onChange(e.target.value.trim())} inputMode="numeric" aria-invalid={error} className="w-full rounded-l-xl px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:ring-2 focus:ring-brand-100" />
        <div className="flex flex-col border-l border-slate-200">
          <button type="button" data-feedback="off" onClick={() => onChange(String(Math.min(MARGIN_MAX, (Number.isFinite(n) ? Math.round(n) : 0) + 1)))} className="grid h-[21px] w-8 place-items-center text-slate-400 hover:text-slate-700"><ChevronDown className="h-3.5 w-3.5 rotate-180" /></button>
          <button type="button" data-feedback="off" onClick={() => onChange(String(Math.max(0, (Number.isFinite(n) ? Math.round(n) : 0) - 1)))} className="grid h-[21px] w-8 place-items-center border-t border-slate-200 text-slate-400 hover:text-slate-700"><ChevronDown className="h-3.5 w-3.5" /></button>
        </div>
      </div>
    </div>
  );
}

/** The documents "Preview for" can show under the letterhead (BUG-322). */
const PREVIEW_KINDS = ["Certificate", "Report Card", "Fee Receipt", "Letter"] as const;

/** The academic session a date falls in, April to March: "2026-27". */
function sessionOf(d: Date): string {
  const y = d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-${String((y + 1) % 100).padStart(2, "0")}`;
}

/**
 * What each "Preview for" document looks like under the school's own
 * letterhead (BUG-322). These used to be grey bars and dashes that looked the
 * same whichever document was picked; each is now the body that document
 * really carries - a bonafide certificate's wording, a report card's marks
 * table, a receipt's fee heads and total, a letter's reference, subject and
 * paragraphs - with the school's own name. The student and the figures are an
 * example, and the sheet says so at the top, so nobody reads it as a record.
 * The text inherits the body font and colour chosen under Print Options.
 */
function SampleBody({ kind, schoolName, code }: { kind: string; schoolName: string; code: string }) {
  const now = new Date();
  const today = now.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  const session = sessionOf(now);
  const school = schoolName.trim() || "the school";
  const ref = (code || "SCH").toUpperCase();
  const tag = (
    <p data-sample-tag className="mb-2 text-center text-[8px] font-semibold uppercase tracking-[0.18em] text-amber-600">
      Sample {kind.toLowerCase()} · example student and figures
    </p>
  );
  const row = "border-b border-slate-200";

  if (kind === "Certificate") return (
    <div data-sample-kind="Certificate" className="py-3 text-[10px] leading-relaxed">
      {tag}
      <div className="mb-2 flex justify-between text-[9px] opacity-80"><span>Certificate No. {ref}/BC/{session}/014</span><span>Date: {today}</span></div>
      <p className="mb-3 text-center text-[13px] font-bold uppercase tracking-[0.18em]">Bonafide Certificate</p>
      <p className="mb-2 text-justify">
        This is to certify that <b>Aarav Sharma</b>, son of Mr. Rakesh Sharma, is a bonafide student of {school},
        studying in <b>Class 8 - A</b> (Admission No. 2021/0457) during the academic session {session}.
      </p>
      <p className="mb-2 text-justify">His date of birth as per the school records is 14 August 2013. He bears a good moral character.</p>
      <p className="text-justify">This certificate is issued on his parent&apos;s request, for applying for a passport.</p>
    </div>
  );

  if (kind === "Report Card") {
    const marks: [string, number, string][] = [["English", 86, "A2"], ["Hindi", 78, "B1"], ["Mathematics", 92, "A1"], ["Science", 88, "A2"], ["Social Science", 81, "A2"]];
    const total = marks.reduce((a, [, m]) => a + m, 0);
    return (
      <div data-sample-kind="Report Card" className="py-3 text-[10px]">
        {tag}
        <p className="mb-2 text-center text-[12px] font-bold uppercase tracking-wide">Progress Report · Term 1, {session}</p>
        <div className="mb-2 grid grid-cols-2 gap-x-4 gap-y-0.5 text-[9px]">
          <span>Name: <b>Aarav Sharma</b></span><span>Class: <b>8 - A</b></span>
          <span>Roll No.: <b>12</b></span><span>Admission No.: <b>2021/0457</b></span>
        </div>
        <table className="w-full text-[9px]">
          <thead><tr className={`${row} text-left`}><th className="py-0.5">Subject</th><th className="text-right">Max</th><th className="text-right">Obtained</th><th className="text-right">Grade</th></tr></thead>
          <tbody>
            {marks.map(([s, m, g]) => <tr key={s} className={row}><td className="py-0.5">{s}</td><td className="text-right">100</td><td className="text-right">{m}</td><td className="text-right">{g}</td></tr>)}
            <tr className="font-semibold"><td className="py-0.5">Total</td><td className="text-right">{marks.length * 100}</td><td className="text-right">{total}</td><td className="text-right">{(total / marks.length).toFixed(1)}%</td></tr>
          </tbody>
        </table>
        <p className="mt-2 text-[9px]">Attendance: 182 / 196 days · Result: <b>Passed</b></p>
        <p className="mt-1 text-[9px]">Class teacher&apos;s remark: Consistent and attentive; can take part more in class discussions.</p>
      </div>
    );
  }

  if (kind === "Fee Receipt") {
    const heads: [string, number][] = [["Tuition fee (Jul - Sep)", 12500], ["Transport fee (Jul - Sep)", 3600], ["Activity fee", 1200]];
    const total = heads.reduce((a, [, x]) => a + x, 0);
    const inr = (n: number) => n.toLocaleString("en-IN");
    return (
      <div data-sample-kind="Fee Receipt" className="py-3 text-[10px]">
        {tag}
        <div className="mb-2 flex items-baseline justify-between"><span className="text-[12px] font-bold uppercase tracking-wide">Fee Receipt</span><span className="text-[9px]">Receipt No. RCPT-{session.slice(2, 4)}-0187 · {today}</span></div>
        <div className="mb-2 grid grid-cols-2 gap-x-4 gap-y-0.5 text-[9px]">
          <span>Student: <b>Aarav Sharma</b></span><span>Class: <b>8 - A</b></span>
          <span>Admission No.: <b>2021/0457</b></span><span>Session: <b>{session}</b></span>
        </div>
        <table className="w-full text-[9px]">
          <thead><tr className={`${row} text-left`}><th className="py-0.5">Fee head</th><th className="text-right">Amount (₹)</th></tr></thead>
          <tbody>
            {heads.map(([h, x]) => <tr key={h} className={row}><td className="py-0.5">{h}</td><td className="text-right">{inr(x)}</td></tr>)}
            <tr className="font-semibold"><td className="py-0.5">Total paid</td><td className="text-right">{inr(total)}</td></tr>
          </tbody>
        </table>
        <p className="mt-2 text-[9px]">Amount in words: Rupees Seventeen Thousand Three Hundred only</p>
        <p className="mt-0.5 text-[9px]">Paid by UPI · Ref. 4521 8890 1123 · Balance due: ₹0</p>
      </div>
    );
  }

  return (
    <div data-sample-kind="Letter" className="py-3 text-[10px] leading-relaxed">
      {tag}
      <div className="mb-2 flex justify-between text-[9px] opacity-80"><span>Ref. {ref}/PTM/{session}/032</span><span>Date: {today}</span></div>
      <p className="mb-2">To,<br />The Parent / Guardian of Aarav Sharma,<br />Class 8 - A</p>
      <p className="mb-2 font-semibold">Subject: Parent-teacher meeting for Term 1</p>
      <p className="mb-1.5">Dear Parent,</p>
      <p className="mb-1.5 text-justify">
        You are invited to the parent-teacher meeting on Saturday from 9:00 AM to 12:30 PM in the school auditorium.
        The class teacher will go over your ward&apos;s progress and the half-yearly answer scripts with you.
      </p>
      <p className="mb-2 text-justify">Kindly confirm your attendance through the school app.</p>
      <p>Regards,<br />For {school}</p>
    </div>
  );
}

export default function PrintHeaderFooterPage() {
  const { active } = useSchools();
  const code = active.slug.split("-").map((w) => w[0]?.toUpperCase() ?? "").join("");

  // Header
  const [logoUrl, setLogoUrl] = useState("");
  const [logoLabel, setLogoLabel] = useState(code);
  const [logoModal, setLogoModal] = useState(false);
  const [showLogo, setShowLogo] = useState(true);
  const [logoPos, setLogoPos] = useState<Align>("Left");
  const [headerLayout, setHeaderLayout] = useState("Standard");
  const [showName, setShowName] = useState(true);
  // The name printed is the school's own, kept on School Profile (BUG-314).
  const schoolName = active.name;
  const [logoSize, setLogoSize] = useState<PrintSize>("Medium");
  const [nameSize, setNameSize] = useState<PrintSize>("Medium");
  const schoolLogo = useSchoolLogo();
  // Empty until the school fills them in: these were a sample affiliation,
  // a Pune address and a greenvalley.edu contact line every new school printed.
  const [tagline, setTagline] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [contactLine, setContactLine] = useState("");
  const [separator, setSeparator] = useState(true);
  const [lineStyle, setLineStyle] = useState("Solid");
  const [lineColor, setLineColor] = useState("#0054F8");
  const [docs, setDocs] = useState<string[]>(["Report Cards", "Fee Receipts", "Certificates", "Letters"]);

  // Footer
  const [footerText, setFooterText] = useState("This is a computer-generated document.");
  const [showPageNumber, setShowPageNumber] = useState(true);
  const [pageFormat, setPageFormat] = useState("Page X of Y");
  const [showSignatory, setShowSignatory] = useState(true);
  const [signatoryLabel, setSignatoryLabel] = useState("Authorised Signatory");
  const [showSeal, setShowSeal] = useState(true);
  const [sealNote, setSealNote] = useState("For school use only");
  const [contactRepeat, setContactRepeat] = useState(false);
  const [footerAlign, setFooterAlign] = useState<Align>("Center");
  const [signatureUrl, setSignatureUrl] = useState("");

  // Print options
  const [paperSize, setPaperSize] = useState("A4");
  const [orientation, setOrientation] = useState("Portrait");
  const [margins, setMargins] = useState({ top: "15", bottom: "15", left: "15", right: "15" });
  const [bodyFont, setBodyFont] = useState("Inter");
  const [bodyColor, setBodyColor] = useState("#0b1220");
  const [previewFor, setPreviewFor] = useState("Certificate");
  const [colorMode, setColorMode] = useState("Color");

  const [saved, setSaved] = useState(false);
  const [toast, setToast] = useState("");

  // Save used to flash "Saved" and keep everything in React state, so no printed
  // document ever carried the letterhead. It now writes the `print_header_footer`
  // document that <PrintLetterhead /> in the app shell prints on every page.
  const cfg = useSetupSetting<PrintHeaderFooterDoc>("print_header_footer", (v) => {
    const h = v.header ?? {}; const f = v.footer ?? {}; const pg = v.page ?? {};
    if (typeof h.logoUrl === "string") setLogoUrl(h.logoUrl);
    if (typeof h.logoLabel === "string") setLogoLabel(h.logoLabel);
    if (typeof h.showLogo === "boolean") setShowLogo(h.showLogo);
    if (h.logoPos) setLogoPos(h.logoPos);
    if (typeof h.headerLayout === "string") setHeaderLayout(h.headerLayout);
    if (typeof h.showName === "boolean") setShowName(h.showName);
    if (h.logoSize) setLogoSize(h.logoSize);
    if (h.nameSize) setNameSize(h.nameSize);
    if (typeof h.tagline === "string") setTagline(h.tagline);
    if (typeof h.addressLine === "string") setAddressLine(h.addressLine);
    if (typeof h.contactLine === "string") setContactLine(h.contactLine);
    if (typeof h.separator === "boolean") setSeparator(h.separator);
    if (typeof h.lineStyle === "string") setLineStyle(h.lineStyle);
    if (typeof h.lineColor === "string") setLineColor(h.lineColor);
    if (Array.isArray(h.docs)) setDocs(h.docs);
    if (typeof f.footerText === "string") setFooterText(f.footerText);
    if (typeof f.showPageNumber === "boolean") setShowPageNumber(f.showPageNumber);
    if (typeof f.pageFormat === "string") setPageFormat(f.pageFormat);
    if (typeof f.showSignatory === "boolean") setShowSignatory(f.showSignatory);
    if (typeof f.signatoryLabel === "string") setSignatoryLabel(f.signatoryLabel);
    if (typeof f.showSeal === "boolean") setShowSeal(f.showSeal);
    if (typeof f.sealNote === "string") setSealNote(f.sealNote);
    if (typeof f.contactRepeat === "boolean") setContactRepeat(f.contactRepeat);
    if (f.footerAlign) setFooterAlign(f.footerAlign);
    if (typeof f.signatureUrl === "string") setSignatureUrl(f.signatureUrl);
    if (typeof pg.paperSize === "string") setPaperSize(pg.paperSize);
    if (typeof pg.orientation === "string") setOrientation(pg.orientation);
    if (pg.margins) setMargins({ top: String(pg.margins.top), bottom: String(pg.margins.bottom), left: String(pg.margins.left), right: String(pg.margins.right) });
    if (typeof pg.colorMode === "string") setColorMode(pg.colorMode);
    if (typeof pg.bodyFont === "string") setBodyFont(pg.bodyFont);
    if (typeof pg.bodyColor === "string") setBodyColor(pg.bodyColor);
  });

  function flash(m: string) { setToast(m); window.setTimeout(() => setToast(""), 2600); }

  function currentDoc(): PrintHeaderFooterDoc {
    return {
      enabled: true,
      header: { showLogo, logoUrl, logoLabel, logoPos, headerLayout, showName, schoolName, tagline, addressLine, contactLine, separator, lineStyle, lineColor, docs, logoSize, nameSize },
      footer: { footerText, showPageNumber, pageFormat, showSignatory, signatoryLabel, showSeal, sealNote, contactRepeat, footerAlign, signatureUrl },
      page: { paperSize, orientation, margins: { top: Number(margins.top), bottom: Number(margins.bottom), left: Number(margins.left), right: Number(margins.right) }, colorMode, bodyFont, bodyColor },
    };
  }

  // Explicit Save, so leaving the letterhead half-edited asks first.
  const [baseline, setBaseline] = useState("");
  const snapshot = JSON.stringify(currentDoc());
  useEffect(() => {
    if (cfg.loaded && baseline === "") setBaseline(snapshot);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cfg.loaded]);
  useUnsavedChanges(baseline !== "" && snapshot !== baseline);

  // What the API refuses too, said before Save (BUG-319, BUG-320, BUG-323).
  const [pw, ph] = (() => { const [w, hh] = PAPER_MM[paperSize] ?? PAPER_MM.A4!; return orientation === "Landscape" ? [hh, w] : [w, hh]; })();
  const badMargin = (Object.keys(margins) as (keyof typeof margins)[]).filter((k) => !/^\d{1,3}$/.test(margins[k]) || Number(margins[k]) > MARGIN_MAX);
  const effLogo = logoUrl || schoolLogo?.url || "";
  function problem(): string | null {
    if (badMargin.length) return `Margins are whole millimetres from 0 to ${MARGIN_MAX}: check the ${badMargin.join(", ")} margin.`;
    if (Number(margins.left) + Number(margins.right) > pw - 60) return `Left and right margins leave too little of a ${pw} mm wide page.`;
    if (Number(margins.top) + Number(margins.bottom) > ph - 80) return `Top and bottom margins leave too little of a ${ph} mm tall page.`;
    if (!showName && !(showLogo && (effLogo || logoLabel.trim()))) return "Show the school name or the logo, or the header prints empty.";
    if (showName && !schoolName.trim()) return "The school has no name yet: add it on School Profile.";
    if (footerText.length > FOOTER_MAX) return `The footer text can be at most ${FOOTER_MAX} characters.`;
    if ([tagline, addressLine, contactLine, sealNote].some((x) => x.length > LINE_MAX)) return `Header and footer lines can be at most ${LINE_MAX} characters.`;
    return null;
  }

  async function save() {
    const why = problem();
    if (why) return flash(why);
    try {
      await cfg.save(currentDoc());
      setBaseline(JSON.stringify(currentDoc()));
      setSaved(true); setTimeout(() => setSaved(false), 2200);
      flash("Letterhead saved");
    } catch (e) {
      flash((e as Error).message || "Could not save the letterhead");
    }
  }
  function removeDoc(d: string) { setDocs((p) => p.filter((x) => x !== d)); }
  function addDoc(d: string) { if (d && !docs.includes(d)) setDocs((p) => [...p, d]); }

  const avail = ALL_DOCS.filter((d) => !docs.includes(d));
  const headerOn = (showLogo && headerLayout !== "Minimal") || showName || !!(tagline || addressLine || contactLine) || separator;
  const footerOn = !!footerText || showPageNumber || showSignatory || (showSeal && !!sealNote) || (contactRepeat && !!contactLine);

  return (
    <>
      <PageHeader
        title="Letterhead"
        action={
          <div className="flex items-center gap-2">
            {cfg.loadError && (
              <span className="text-sm text-rose-600">
                Couldn&apos;t load the saved letterhead. <button type="button" onClick={cfg.retry} className="font-semibold underline">Retry</button>
              </span>
            )}
            {/* Print the preview as it stands, to check it on paper (BUG-316). */}
            <button data-feedback="off" onClick={() => printIsolated(`Letterhead sample ${previewFor}`)} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"><Printer className="h-4 w-4" /> Print sample</button>
            <button data-feedback="off" onClick={save} disabled={cfg.saving || !cfg.loaded} className={`inline-flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-semibold text-white transition disabled:opacity-60 ${saved ? "bg-emerald-600" : "bg-gradient-to-r from-accent-400 to-accent-500 hover:brightness-95"}`}>
              {saved ? <><Check className="h-4 w-4" /> Saved</> : <><Save className="h-4 w-4" /> {cfg.saving ? "Saving\u2026" : "Save"}</>}
            </button>
          </div>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_440px]">
        {/* SETTINGS */}
        <div className="space-y-6">
          {/* Header */}
          <Card>
            <div className="mb-5 flex items-center gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><ImageIcon className="h-5 w-5" /></span>
              <div>
                <h2 className="font-semibold text-ink-900">Header</h2>
                <p className="text-xs text-slate-500">Shown at the top of certificates, report cards, fee receipts and official letters.</p>
              </div>
            </div>

            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-slate-700">Show logo</span>
                  <Switch on={showLogo} onClick={() => setShowLogo((v) => !v)} />
                </div>
                <div>
                  <p className="mb-1.5 text-xs font-medium text-slate-500">Upload / Change logo</p>
                  <div className="flex items-center gap-3">
                    {logoUrl ? (
                      <img loading="lazy" decoding="async" src={logoUrl} alt="Logo" className="h-10 w-10 shrink-0 rounded-lg object-cover" />
                    ) : (
                      <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 text-sm font-bold text-white">{logoLabel || code}</span>
                    )}
                    <div>
                      <button data-feedback="off" onClick={() => setLogoModal(true)} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Change Logo</button>
                      <p className="mt-1 text-[11px] text-slate-400">PNG, JPG up to 2MB</p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-500">Logo position</label>
                  <Select value={logoPos} onChange={(v) => setLogoPos(v as Align)} options={ALIGN} />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-500">Header layout</label>
                  <Select value={headerLayout} onChange={setHeaderLayout} options={["Standard", "Compact", "Centered", "Minimal"]} />
                </div>
              </div>
              {/* Logo and heading balanced by size (BUG-315). */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-500">Logo size</label>
                  <Select value={logoSize} onChange={(v) => setLogoSize(v as PrintSize)} options={SIZES} />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-500">School name size</label>
                  <Select value={nameSize} onChange={(v) => setNameSize(v as PrintSize)} options={SIZES} />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-xs font-medium text-slate-500">School name line</label>
                    <Switch on={showName} onClick={() => setShowName((v) => !v)} />
                  </div>
                  <input value={schoolName} readOnly disabled className={`${inp} bg-slate-50`} />
                  <p className="mt-1 text-[11px] text-slate-400">The school&apos;s own name. <Link href="/setup/general" className="font-semibold text-brand-700 hover:underline">Change it on School Profile</Link>.</p>
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-500">Tagline / affiliation line</label>
                  <input value={tagline} onChange={(e) => setTagline(e.target.value)} maxLength={LINE_MAX} className={inp} />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-500">Address line</label>
                <input value={addressLine} onChange={(e) => setAddressLine(e.target.value)} maxLength={LINE_MAX} className={inp} />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-500">Contact line</label>
                <input value={contactLine} onChange={(e) => setContactLine(e.target.value)} maxLength={LINE_MAX} className={inp} />
              </div>

              <div className="grid gap-4 sm:grid-cols-[auto_1fr_1fr] sm:items-end">
                <div className="flex items-center justify-between gap-4">
                  <label className="text-xs font-medium text-slate-500">Header separator line</label>
                  <Switch on={separator} onClick={() => setSeparator((v) => !v)} />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-500">Line style</label>
                  <Select value={lineStyle} onChange={setLineStyle} options={["Solid", "Dashed", "Double"]} />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-500">Line color</label>
                  <div className="flex items-center rounded-xl border border-slate-200 px-2.5 py-2">
                    <input type="color" value={lineColor} onChange={(e) => setLineColor(e.target.value)} className="h-6 w-7 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" />
                    <span className="ml-2 flex-1 text-sm text-slate-700">{lineColor.toUpperCase()}</span>
                    <ChevronDown className="h-4 w-4 text-slate-400" />
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-500">Applies to documents</label>
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 px-3 py-2.5">
                  {docs.map((d) => (
                    <span key={d} className="inline-flex items-center gap-1.5 rounded-full bg-brand-50 py-1 pl-2.5 pr-1.5 text-xs font-medium text-brand-700">
                      {d}
                      <button data-feedback="off" onClick={() => removeDoc(d)} className="grid h-4 w-4 place-items-center rounded-full text-brand-400 hover:bg-brand-100 hover:text-brand-700"><X className="h-3 w-3" /></button>
                    </span>
                  ))}
                  {avail.length > 0 && (
                    <select value="" onChange={(e) => addDoc(e.target.value)} className="ml-auto bg-transparent text-xs text-slate-400 outline-none">
                      <option value="">+ Add…</option>
                      {avail.map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                  )}
                </div>
              </div>
            </div>
          </Card>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Footer */}
            <Card>
              <div className="mb-5 flex items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><FileText className="h-5 w-5" /></span>
                <div>
                  <h2 className="font-semibold text-ink-900">Footer</h2>
                  <p className="text-xs text-slate-500">Shown at the bottom of every printed document.</p>
                </div>
              </div>
              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-500">Footer text</label>
                  {/* A footer saved before this limit can be longer; it shows red and
                      Save is refused until it is cut down (BUG-323). */}
                  <input value={footerText} onChange={(e) => setFooterText(e.target.value)} maxLength={Math.max(FOOTER_MAX, footerText.length)} aria-invalid={footerText.length > FOOTER_MAX} className={`${inp} ${footerText.length > FOOTER_MAX ? "border-rose-400" : ""}`} />
                  <div className="mt-1 flex items-start justify-between gap-3 text-[11px]">
                    <span className={footerText.length > FOOTER_MAX ? "text-rose-600" : "text-slate-400"}>
                      {footerText.length > FOOTER_MAX
                        ? `${footerText.length - FOOTER_MAX} characters over the limit: shorten it to save.`
                        : `Up to ${FOOTER_MAX} characters, about two printed lines.`}
                    </span>
                    <span data-footer-counter className={`shrink-0 tabular-nums ${footerText.length > FOOTER_MAX ? "font-semibold text-rose-600" : footerText.length >= FOOTER_MAX - 20 ? "text-amber-600" : "text-slate-400"}`}>{footerText.length} / {FOOTER_MAX}</span>
                  </div>
                </div>
                <FooterRow label="Show page number" on={showPageNumber} onToggle={() => setShowPageNumber((v) => !v)} fieldLabel="Page number format">
                  <Select value={pageFormat} onChange={setPageFormat} options={["Page X of Y", "Page X", "X / Y", "- X -"]} />
                </FooterRow>
                <FooterRow label="Show authorized signatory line" on={showSignatory} onToggle={() => setShowSignatory((v) => !v)} fieldLabel="Signatory label">
                  <input value={signatoryLabel} onChange={(e) => setSignatoryLabel(e.target.value)} maxLength={60} className={inp} />
                </FooterRow>
                {showSignatory && (
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">Principal&apos;s signature (optional)</label>
                    <div className="flex items-center gap-3">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {signatureUrl ? <img src={signatureUrl} alt="Signature" className="h-10 max-w-[140px] rounded border border-slate-200 bg-white object-contain" /> : <span className="text-xs text-slate-400">No signature uploaded</span>}
                      <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-sm font-semibold text-brand-600 hover:bg-slate-50"><Upload className="h-4 w-4" /> {signatureUrl ? "Change" : "Upload"}
                        <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => {
                          const file = e.target.files?.[0]; e.target.value = "";
                          if (!file) return;
                          if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) return flash("The signature must be a PNG, JPG or WebP image.");
                          if (file.size > 300 * 1024) return flash("The signature image must be 300 KB or smaller.");
                          const r = new FileReader(); r.onload = () => setSignatureUrl(String(r.result ?? "")); r.readAsDataURL(file);
                        }} />
                      </label>
                      {signatureUrl && <button type="button" data-feedback="off" onClick={() => setSignatureUrl("")} className="text-xs font-semibold text-slate-500 hover:text-rose-600">Remove</button>}
                    </div>
                  </div>
                )}
                <FooterRow label="Show school seal note" on={showSeal} onToggle={() => setShowSeal((v) => !v)} fieldLabel="Additional note">
                  <input value={sealNote} onChange={(e) => setSealNote(e.target.value)} maxLength={LINE_MAX} className={inp} />
                </FooterRow>
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-slate-700">Show contact repeat in footer</span>
                  <Switch on={contactRepeat} onClick={() => setContactRepeat((v) => !v)} />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-500">Alignment</label>
                  <div className="grid grid-cols-3 overflow-hidden rounded-xl border border-slate-200">
                    {ALIGN.map((a) => (
                      <button key={a} data-feedback="off" onClick={() => setFooterAlign(a)} className={`py-2 text-sm font-medium transition ${footerAlign === a ? "bg-brand-50 text-brand-700" : "text-slate-500 hover:bg-slate-50"}`}>{a}</button>
                    ))}
                  </div>
                </div>
              </div>
            </Card>

            {/* Print options */}
            <Card>
              <div className="mb-5 flex items-center gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><Printer className="h-5 w-5" /></span>
                <div>
                  <h2 className="font-semibold text-ink-900">Print Options</h2>
                  <p className="text-xs text-slate-500">Paper, margins and preview mode.</p>
                </div>
              </div>
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">Paper size</label>
                    <Select value={paperSize} onChange={setPaperSize} options={["A4", "A5", "Letter", "Legal"]} />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">Orientation</label>
                    <Select value={orientation} onChange={setOrientation} options={["Portrait", "Landscape"]} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <Stepper label="Top margin (mm)" value={margins.top} error={badMargin.includes("top")} onChange={(v) => setMargins((m) => ({ ...m, top: v }))} />
                  <Stepper label="Bottom margin (mm)" value={margins.bottom} error={badMargin.includes("bottom")} onChange={(v) => setMargins((m) => ({ ...m, bottom: v }))} />
                  <Stepper label="Left margin (mm)" value={margins.left} error={badMargin.includes("left")} onChange={(v) => setMargins((m) => ({ ...m, left: v }))} />
                  <Stepper label="Right margin (mm)" value={margins.right} error={badMargin.includes("right")} onChange={(v) => setMargins((m) => ({ ...m, right: v }))} />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">Preview for</label>
                    <Select value={previewFor} onChange={setPreviewFor} options={[...PREVIEW_KINDS]} />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">Color mode</label>
                    <Select value={colorMode} onChange={setColorMode} options={["Color", "Grayscale", "Black & White"]} />
                  </div>
                </div>
                {/* Body text (BUG-316). */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">Body font</label>
                    <Select value={bodyFont} onChange={setBodyFont} options={Object.keys(BODY_FONTS)} />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">Body text colour</label>
                    <div className="flex items-center rounded-xl border border-slate-200 px-2.5 py-2">
                      <input type="color" value={bodyColor} onChange={(e) => setBodyColor(e.target.value)} className="h-6 w-7 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0" />
                      <span className="ml-2 flex-1 text-sm text-slate-700">{bodyColor.toUpperCase()}</span>
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-400">Margins are whole millimetres, 0 to {MARGIN_MAX}.</p>
              </div>
            </Card>
          </div>
        </div>

        {/* LIVE PREVIEW */}
        <div>
          <div className="sticky top-6">
            <div className="mb-3 flex items-center justify-between">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-400">Live Preview</p>
              <div className="flex items-center gap-2">
                {/* From what is switched on, not always green (BUG-321). */}
                {([["Header", headerOn], ["Footer", footerOn]] as const).map(([k, on]) => (
                  <span key={k} className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${on ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-500"}`}>
                    {on ? <CircleCheck className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />} {k} {on ? "active" : "off"}
                  </span>
                ))}
              </div>
            </div>

            {/* The document under the letterhead, switchable beside the sheet as
                well as under Print Options (BUG-322). */}
            <div role="tablist" aria-label="Preview for" className="mb-3 grid grid-cols-4 overflow-hidden rounded-xl border border-slate-200 bg-white">
              {PREVIEW_KINDS.map((k) => (
                <button key={k} type="button" role="tab" aria-selected={previewFor === k} data-feedback="off" onClick={() => setPreviewFor(k)} className={`px-2 py-2 text-xs font-medium transition ${previewFor === k ? "bg-brand-50 text-brand-700" : "text-slate-500 hover:bg-slate-50"}`}>{k}</button>
              ))}
            </div>
            <div className="rounded-2xl border border-slate-200 bg-slate-100 p-5">
              {/* The sheet keeps the paper's shape and margins, and draws the header
                  and footer with the components that print them (BUG-317, BUG-318). */}
              <div
                className="print-root mx-auto flex w-full flex-col bg-white shadow-lg ring-1 ring-slate-200"
                style={{
                  aspectRatio: `${pw} / ${ph}`, maxWidth: orientation === "Landscape" ? "100%" : `${Math.round(400 * pw / 210)}px`,
                  padding: `${(Number(margins.top) || 0) * 1.4}px ${(Number(margins.right) || 0) * 1.4}px ${(Number(margins.bottom) || 0) * 1.4}px ${(Number(margins.left) || 0) * 1.4}px`,
                  fontFamily: BODY_FONTS[bodyFont], color: bodyColor, filter: colorMode === "Color" ? undefined : "grayscale(1)",
                }}
              >
                {headerOn && <LetterheadHeader h={{ ...currentDoc().header!, showName }} logoUrl={effLogo} schoolName={schoolName} />}
                <div className="min-h-0 flex-1 overflow-hidden"><SampleBody key={previewFor} kind={previewFor} schoolName={schoolName} code={logoLabel || code} /></div>
                {footerOn && <div className="mt-auto"><LetterheadFooter f={currentDoc().footer!} contactLine={contactLine} page="1" pages="1" /></div>}
              </div>
              <p className="mt-2 text-center text-[11px] text-slate-400">{paperSize} · {orientation} · {pw} × {ph} mm</p>
            </div>
            <p className="mt-3 text-xs text-slate-400">Applies to {docs.join(", ") || "no documents"}</p>
          </div>
        </div>
      </div>

      {logoModal && (
        <LogoModal
          initialUrl={logoUrl}
          initialLabel={logoLabel}
          onClose={() => setLogoModal(false)}
          onSave={(url, label) => { setLogoUrl(url); setLogoLabel(label || code); setLogoModal(false); flash(url ? "Logo updated" : "Logo cleared"); }}
        />
      )}

      {toast && <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-slate-900 px-5 py-2.5 text-sm font-medium text-white shadow-lg">{toast}</div>}
    </>
  );
}

function LogoModal({ initialUrl, initialLabel, onClose, onSave }: { initialUrl: string; initialLabel: string; onClose: () => void; onSave: (url: string, label: string) => void }) {
  const [url, setUrl] = useState(initialUrl);
  const [label, setLabel] = useState(initialLabel);
  const [name, setName] = useState("");

  function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { setUrl(String(reader.result ?? "")); setName(file.name); };
    reader.readAsDataURL(file);
    e.target.value = "";
  }

  return (
    <ModalShell compact title="Change Logo" subtitle="Upload an image or paste a URL — shown in the header and footer preview." onClose={onClose}>
      <div className="space-y-4 px-6 py-5">
        <div className="flex items-center gap-3">
          {url ? (
            <img loading="lazy" decoding="async" src={url} alt="Logo preview" className="h-16 w-16 rounded-xl border border-slate-200 object-cover" />
          ) : (
            <span className="grid h-16 w-16 place-items-center rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 text-lg font-bold text-white">{label}</span>
          )}
          <p className="text-sm text-slate-500">{name || (url ? "Current logo" : "No image — showing initials")}</p>
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">Upload image</label>
          <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-brand-600 transition hover:bg-slate-50"><Upload className="h-4 w-4" /> Choose file<input type="file" accept="image/*" className="hidden" onChange={onFile} /></label>
          <p className="mt-1 text-[11px] text-slate-400">PNG, JPG up to 2MB</p>
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">Or image URL</label>
          <input value={url.startsWith("data:") ? "" : url} onChange={(e) => { setUrl(e.target.value); setName(""); }} placeholder="https://…/logo.png" className={inp} />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">Fallback initials (shown when no image)</label>
          <input value={label} onChange={(e) => setLabel(e.target.value.toUpperCase().slice(0, 4))} placeholder="ABC" className={inp} />
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-slate-100 px-6 py-4">
        <button type="button" onClick={() => { setUrl(""); setName(""); }} className="text-sm font-semibold text-slate-500 transition hover:text-red-600">Remove image</button>
        <div className="flex items-center gap-3">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="button" onClick={() => onSave(url.trim(), label.trim())} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Check className="h-4 w-4" /> Save Logo</button>
        </div>
      </div>
    </ModalShell>
  );
}

function FooterRow({ label, on, onToggle, fieldLabel, children }: { label: string; on: boolean; onToggle: () => void; fieldLabel: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-slate-700">{label}</span>
        <Switch on={on} onClick={onToggle} />
      </div>
      <div>
        <label className="mb-1.5 block text-xs font-medium text-slate-500">{fieldLabel}</label>
        {children}
      </div>
    </div>
  );
}
