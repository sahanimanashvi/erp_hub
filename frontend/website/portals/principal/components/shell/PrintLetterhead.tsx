"use client";

/**
 * The school letterhead and footer that Setup → Print Header / Footer configures,
 * rendered into every printed page of the portal.
 *
 * Setup → Print Header/Footer used to be a preview and nothing else: Save kept
 * the letterhead in React state, so nothing was stored and no printed document
 * ever carried it. The screen now writes a `print_header_footer` document
 * (see `usePrintHeaderFooter` below) and this pair of components — mounted once
 * in the app shell, around `{children}` — prints it above and below whatever
 * the page is printing.
 *
 * The header and footer are drawn by `LetterheadHeader` / `LetterheadFooter`,
 * which the setup screen's live preview uses too, so what the preview shows is
 * what prints: header layout, logo and heading size, signature, page size and
 * orientation, margins, body font and colour (Principal BUG-315 to BUG-318).
 *
 * Both are `hidden print:block`: nothing changes on screen. They render nothing
 * at all until the school has actually saved a letterhead, so a school that has
 * never opened the screen prints exactly what it printed before.
 */

import { useEffect, useRef } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { useSchoolLogo } from "@principal/lib/school-branding";
import { useSchools } from "@principal/lib/schools";

export type PrintAlign = "Left" | "Center" | "Right";
export type PrintSize = "Small" | "Medium" | "Large";

export type PrintHeaderFooterDoc = {
  enabled?: boolean;
  header?: {
    showLogo?: boolean; logoUrl?: string; logoLabel?: string; logoPos?: PrintAlign;
    headerLayout?: string; showName?: boolean; schoolName?: string; tagline?: string;
    addressLine?: string; contactLine?: string;
    separator?: boolean; lineStyle?: string; lineColor?: string; docs?: string[];
    logoSize?: PrintSize; nameSize?: PrintSize;
  };
  footer?: {
    footerText?: string; showPageNumber?: boolean; pageFormat?: string;
    showSignatory?: boolean; signatoryLabel?: string; showSeal?: boolean;
    sealNote?: string; contactRepeat?: boolean; footerAlign?: PrintAlign;
    /** The principal's signature, an image shown above the signatory label. */
    signatureUrl?: string;
  };
  page?: {
    paperSize?: string; orientation?: string; margins?: { top: number; bottom: number; left: number; right: number }; colorMode?: string;
    bodyFont?: string; bodyColor?: string;
  };
};

export const textFor: Record<PrintAlign, string> = { Left: "text-left", Center: "text-center", Right: "text-right" };
const flexFor: Record<PrintAlign, string> = { Left: "justify-start", Center: "justify-center", Right: "justify-end" };
const LOGO_PX: Record<PrintSize, number> = { Small: 40, Medium: 56, Large: 76 };
const NAME_PX: Record<PrintSize, number> = { Small: 15, Medium: 18, Large: 23 };
export const BODY_FONTS: Record<string, string> = {
  Inter: "Inter, system-ui, sans-serif",
  Serif: "Georgia, 'Times New Roman', serif",
  "Sans-serif": "Arial, Helvetica, sans-serif",
  Monospace: "'Courier New', monospace",
};
/** Paper in millimetres, portrait. */
export const PAPER_MM: Record<string, [number, number]> = { A4: [210, 297], A5: [148, 210], Letter: [216, 279], Legal: [216, 356] };

/** The saved letterhead, or null when the school has never configured one. */
export function usePrintHeaderFooter(): PrintHeaderFooterDoc | null {
  const q = useQuery({
    queryKey: ["setting", "print_header_footer"],
    queryFn: () => api.getSetting<PrintHeaderFooterDoc>("print_header_footer"),
    staleTime: 60_000,
  });
  const value = q.data?.value as PrintHeaderFooterDoc | undefined;
  if (!value || Object.keys(value).length === 0) return null;
  if (value.enabled === false) return null;
  return value;
}

/** The header as it prints, for the shell and for the setup screen's preview. */
export function LetterheadHeader({ h, logoUrl, schoolName }: { h: NonNullable<PrintHeaderFooterDoc["header"]>; logoUrl: string; schoolName: string }) {
  const borderStyle = h.lineStyle === "Dashed" ? "dashed" : h.lineStyle === "Double" ? "double" : "solid";
  const layout = h.headerLayout ?? "Standard";
  const compact = layout === "Compact";
  const centered = layout === "Centered";
  const minimal = layout === "Minimal";
  const pos: PrintAlign = centered ? "Center" : h.logoPos ?? "Left";
  const logoPx = Math.round(LOGO_PX[h.logoSize ?? "Medium"] * (compact ? 0.7 : 1));
  const namePx = Math.round(NAME_PX[h.nameSize ?? "Medium"] * (compact ? 0.85 : 1));
  const showLogo = h.showLogo !== false && !minimal;
  const logo = showLogo && (logoUrl
    /* eslint-disable-next-line @next/next/no-img-element */
    ? <img src={logoUrl} alt="" style={{ width: logoPx, height: logoPx }} className="shrink-0 object-contain" />
    : <span style={{ width: logoPx, height: logoPx }} className="grid shrink-0 place-items-center rounded-full border border-slate-400 text-base font-bold text-slate-700">{h.logoLabel || ""}</span>);
  const lines = (
    <div className={textFor[pos]}>
      {h.showName !== false && <div style={{ fontSize: namePx }} className="font-bold uppercase leading-tight tracking-wide text-ink-900">{schoolName}</div>}
      {!minimal && h.tagline ? <div className="text-[11px] text-slate-600">{h.tagline}</div> : null}
      {!minimal && !compact && h.addressLine ? <div className="text-[11px] text-slate-600">{h.addressLine}</div> : null}
      {!minimal && h.contactLine ? <div className="text-[11px] text-slate-600">{compact && h.addressLine ? `${h.addressLine} · ` : ""}{h.contactLine}</div> : null}
    </div>
  );
  return (
    <div>
      {centered ? (
        <div className="flex flex-col items-center gap-2">{logo}{lines}</div>
      ) : (
        <div className={`flex items-center ${compact ? "gap-2.5" : "gap-4"} ${flexFor[pos]} ${pos === "Right" ? "flex-row-reverse" : ""}`}>{logo}{lines}</div>
      )}
      {h.separator !== false && (
        <div className={compact ? "mt-1.5" : "mt-2"} style={{ borderTopWidth: borderStyle === "double" ? 3 : 2, borderTopStyle: borderStyle, borderTopColor: h.lineColor || "#0054F8" }} />
      )}
    </div>
  );
}

/** The footer as it prints. */
export function LetterheadFooter({ f, contactLine, page = "X", pages = "Y" }: { f: NonNullable<PrintHeaderFooterDoc["footer"]>; contactLine?: string; page?: string; pages?: string }) {
  const align: PrintAlign = f.footerAlign ?? "Center";
  return (
    <div>
      {f.showSignatory !== false && (
        <div className="mb-3 flex justify-end">
          <div className="text-center">
            {f.signatureUrl
              /* eslint-disable-next-line @next/next/no-img-element */
              ? <img src={f.signatureUrl} alt="" className="mx-auto mb-1 h-10 max-w-[150px] object-contain" />
              : <div className="mb-1 h-8 w-36 border-b border-slate-300" />}
            <div className="text-[11px] font-semibold text-ink-900">{f.signatoryLabel}</div>
          </div>
        </div>
      )}
      <div className={`border-t border-slate-300 pt-2 text-[10px] text-slate-600 ${textFor[align]}`}>
        {/* At most three lines: a footer saved before the 120-character limit
            (Principal BUG-323) ran to nine and pushed the document up the page. */}
        {f.footerText ? <div data-footer-text className="line-clamp-3 break-words">{f.footerText}</div> : null}
        {f.contactRepeat && contactLine ? <div>{contactLine}</div> : null}
        {f.showSeal !== false && f.sealNote ? <div>{f.sealNote}</div> : null}
        {f.showPageNumber !== false && f.pageFormat ? <div>{f.pageFormat.replace("X", page).replace("Y", pages)}</div> : null}
      </div>
    </div>
  );
}

/** Paper, orientation, margins, body font and colour for the printed page. */
/**
 * Whether what is being printed is a document with its own look: an isolated
 * print (hall tickets, demand receipts, report sheets: printIsolated), a
 * certificate preview (print-isolate too), the ID card sheet (.id-print-root),
 * or any page that marks its document with data-print-own-look (admission and
 * fee receipts, pickup ID cards). Those keep their own paper, margins, fonts
 * and colours, and do not get the shared letterhead around them.
 */
export const OWN_LOOK = ".id-print-root, [data-print-own-look]";
export function printsOwnLook(): boolean {
  return typeof document !== "undefined" && (document.body.classList.contains("print-isolate") || !!document.querySelector(OWN_LOOK));
}

export function PrintPageStyle({ page }: { page?: PrintHeaderFooterDoc["page"] }) {
  const ref = useRef<HTMLStyleElement>(null);
  // Decided as the print starts, when the document on screen is known. A
  // style switched to media="not all" is ignored by that print, @page included.
  useEffect(() => {
    const before = () => {
      const own = printsOwnLook();
      if (ref.current) ref.current.media = own ? "not all" : "print";
      document.body.classList.toggle("print-own-look", own);
    };
    const after = () => {
      if (ref.current) ref.current.media = "print";
      document.body.classList.remove("print-own-look");
    };
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => { window.removeEventListener("beforeprint", before); window.removeEventListener("afterprint", after); };
  }, []);
  if (!page) return null;
  const m = page.margins;
  const size = `${page.paperSize ?? "A4"} ${String(page.orientation ?? "Portrait").toLowerCase()}`;
  const font = BODY_FONTS[page.bodyFont ?? ""] ?? "";
  const gray = page.colorMode === "Grayscale" || page.colorMode === "Black & White";
  const css = [
    `@page { size: ${size};${m ? ` margin: ${m.top}mm ${m.right}mm ${m.bottom}mm ${m.left}mm;` : ""} }`,
    `body {${font ? ` font-family: ${font};` : ""}${page.bodyColor ? ` color: ${page.bodyColor};` : ""}${gray ? " filter: grayscale(1);" : ""} }`,
  ].join("\n");
  return <style ref={ref} media="print">{css}</style>;
}

export function PrintLetterhead() {
  const doc = usePrintHeaderFooter();
  // Falls back to the logo uploaded on Setup → General when the letterhead
  // screen has none of its own, so one upload covers both.
  const schoolLogo = useSchoolLogo();
  // The name printed is the school's own (BUG-314): the one School Profile keeps.
  const { active } = useSchools();
  const h = doc?.header;
  if (!doc || !h) return null;
  return (
    <div data-print-letterhead="header" className="hidden print:block print:mb-4">
      <PrintPageStyle page={doc.page} />
      <LetterheadHeader h={h} logoUrl={h.logoUrl || schoolLogo?.url || ""} schoolName={active.name || h.schoolName || ""} />
    </div>
  );
}

export function PrintFooterBlock() {
  const doc = usePrintHeaderFooter();
  const f = doc?.footer;
  if (!doc || !f) return null;
  return (
    <div data-print-letterhead="footer" className="hidden print:block print:mt-6">
      <LetterheadFooter f={f} contactLine={doc.header?.contactLine} />
    </div>
  );
}
