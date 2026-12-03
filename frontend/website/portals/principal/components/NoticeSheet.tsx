"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { NoticeBody } from "@skolar/ui";
import { LetterheadFooter, LetterheadHeader, type PrintHeaderFooterDoc } from "@principal/components/shell/PrintLetterhead";

/**
 * A printed notice, laid out on an A4 sheet (Principal BUG-357).
 *
 * The old print was the notice dropped at the top of the page in a narrow
 * column: the shared letterhead (when one was set) printed above it as well as
 * the notice's own heading, the body ran wherever it ran, and the signature
 * floated after it, so nothing sat where a circular's parts sit. This is a real
 * A4 sheet, the same on screen and on paper: the school's header at the top
 * (its saved letterhead from Setup > Print Header / Footer, or its name), the
 * reference and date, the title, the body in the space left, and the
 * signature and footer at the foot of the page. "Notices per page" puts 1, 2 or
 * 4 copies on the sheet, each laid out the same way.
 *
 * The body's text size is fitted to the space (useNoticeFit): a long notice is
 * set smaller so it still fits on one page; one too long even at the smallest
 * size is said on screen rather than cut off.
 */

export type NoticePaper = {
  title: string;
  html: string;
  refNo: string;
  dateText: string;
  schoolName: string;
  logoUrl: string;
  letterhead: PrintHeaderFooterDoc | null;
  perPage: 1 | 2 | 4;
};

/** A hair under A4's 297 mm, so the sheet never spills onto a second page. */
export const SHEET_MM = { w: 210, h: 296 };
const MM = 96 / 25.4; // CSS pixels in a millimetre

const LAYOUT = {
  1: { cols: 1, rows: 1, pad: "16mm 18mm 14mm", base: 12, min: 8, title: 16, zoom: 1 },
  2: { cols: 1, rows: 2, pad: "9mm 16mm 8mm", base: 10, min: 7, title: 13, zoom: 0.8 },
  4: { cols: 2, rows: 2, pad: "7mm 7mm 6mm", base: 8, min: 6, title: 10.5, zoom: 0.6 },
} as const;

function Cell({ paper, fontPt, bodyRef, allowOverflow }: {
  paper: NoticePaper; fontPt: number; bodyRef?: RefObject<HTMLDivElement | null>; allowOverflow?: boolean;
}) {
  const L = LAYOUT[paper.perPage];
  const lh = paper.letterhead;
  return (
    <div className={`flex min-h-0 flex-col text-ink-900 ${allowOverflow ? "" : "h-full overflow-hidden"}`} style={{ padding: L.pad }}>
      <div style={{ zoom: L.zoom }}>
        {lh?.header ? (
          <LetterheadHeader h={lh.header} logoUrl={lh.header.logoUrl || paper.logoUrl} schoolName={paper.schoolName || lh.header.schoolName || ""} />
        ) : (
          <div className="border-b-[3px] border-double border-slate-800 pb-2 text-center">
            <div className="text-[20px] font-bold uppercase tracking-[0.1em]">{paper.schoolName || "School"}</div>
            <div className="mt-0.5 text-[10px] uppercase tracking-[0.2em] text-slate-600">Office of the Principal</div>
          </div>
        )}
      </div>
      <div className="mt-[3mm] flex items-baseline justify-between gap-4" style={{ fontSize: `${Math.max(7, L.base - 2)}pt` }}>
        <span className="font-semibold">Ref: {paper.refNo}</span>
        <span>Date: {paper.dateText}</span>
      </div>
      <div className="mt-[4mm] text-center font-bold uppercase tracking-wide underline underline-offset-4" style={{ fontSize: `${L.title}pt` }}>
        {paper.title.trim() || "Notice"}
      </div>
      <div
        ref={bodyRef}
        data-testid="notice-sheet-body"
        className={`mt-[4mm] min-h-0 flex-1 text-justify ${allowOverflow ? "" : "overflow-hidden"}`}
        style={{ fontSize: `${fontPt}pt`, lineHeight: 1.55 }}
      >
        <NoticeBody body={paper.html} />
      </div>
      <div className="mt-[4mm] shrink-0" style={{ zoom: L.zoom }}>
        {lh?.footer ? (
          <LetterheadFooter f={lh.footer} contactLine={lh.header?.contactLine} page="1" pages="1" />
        ) : (
          <div className="flex justify-end">
            <div className="text-center">
              <div className="mb-1 h-8 w-40 border-b border-slate-700" />
              <div className="text-[11px] font-semibold">Principal</div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** The sheet: 1, 2 or 4 copies of the notice on one A4 page. */
export function NoticeSheet({ paper, fontPt, bodyRef, allowOverflow = false }: {
  paper: NoticePaper;
  fontPt: number;
  /** The first copy's body, measured by useNoticeFit. */
  bodyRef?: RefObject<HTMLDivElement | null>;
  /** On paper, a notice too long for the page continues instead of being cut. */
  allowOverflow?: boolean;
}) {
  const L = LAYOUT[paper.perPage];
  const copies = L.cols * L.rows;
  return (
    <div
      data-testid="notice-sheet"
      className="box-border bg-white"
      style={{
        width: `${SHEET_MM.w}mm`,
        ...(allowOverflow ? { minHeight: `${SHEET_MM.h}mm` } : { height: `${SHEET_MM.h}mm` }),
        display: "grid",
        gridTemplateColumns: `repeat(${L.cols}, minmax(0, 1fr))`,
        gridTemplateRows: allowOverflow && copies === 1 ? "auto" : `repeat(${L.rows}, minmax(0, 1fr))`,
        breakInside: "avoid",
      }}
    >
      {Array.from({ length: copies }, (_, i) => (
        <div
          key={i}
          className="min-h-0"
          // Where to cut the sheet when it holds more than one notice.
          style={{
            borderTop: i >= L.cols ? "1px dashed #94a3b8" : undefined,
            borderLeft: i % L.cols ? "1px dashed #94a3b8" : undefined,
          }}
        >
          <Cell paper={paper} fontPt={fontPt} bodyRef={i === 0 ? bodyRef : undefined} allowOverflow={allowOverflow && copies === 1} />
        </div>
      ))}
    </div>
  );
}

/**
 * The body's text size, fitted to the space a copy leaves it: the layout's
 * size, made smaller in half points until the body fits, down to a floor.
 * `overflow` is true when it does not fit even then.
 */
export function useNoticeFit(paper: NoticePaper) {
  const bodyRef = useRef<HTMLDivElement>(null);
  const L = LAYOUT[paper.perPage];
  const [fit, setFit] = useState<{ pt: number; overflow: boolean }>({ pt: L.base, overflow: false });
  const lhKey = JSON.stringify(paper.letterhead ?? null);
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    let pt: number = L.base;
    el.style.fontSize = `${pt}pt`;
    while (el.scrollHeight > el.clientHeight + 1 && pt > L.min) {
      pt -= 0.5;
      el.style.fontSize = `${pt}pt`;
    }
    setFit({ pt, overflow: el.scrollHeight > el.clientHeight + 1 });
  }, [paper.html, paper.title, paper.perPage, paper.schoolName, lhKey, L.base, L.min]);
  return { bodyRef, fontPt: fit.pt, overflow: fit.overflow };
}

/** The sheet drawn to fit the width it is given, as it will print. */
export function NoticeSheetPreview({ paper, fontPt }: { paper: NoticePaper; fontPt: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.6);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => setScale(Math.min(1, el.clientWidth / (SHEET_MM.w * MM)));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="w-full">
      <div
        className="relative mx-auto overflow-hidden rounded-md shadow-[0_1px_6px_rgba(15,23,42,0.18)] ring-1 ring-slate-200"
        style={{ width: SHEET_MM.w * MM * scale, height: SHEET_MM.h * MM * scale }}
      >
        <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `scale(${scale})` }}>
          <NoticeSheet paper={paper} fontPt={fontPt} />
        </div>
      </div>
    </div>
  );
}
