"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown, Download, FileSpreadsheet, FileText, Image as ImageIcon, Loader2, Table2 } from "lucide-react";
import { downloadTable, type TableFormat, type TableSection } from "@principal/lib/table-files";

const LABEL: Record<TableFormat, { text: string; icon: typeof FileText }> = {
  pdf: { text: "PDF", icon: FileText },
  xlsx: { text: "Excel", icon: FileSpreadsheet },
  png: { text: "Image (PNG)", icon: ImageIcon },
  csv: { text: "CSV", icon: Table2 },
};

/**
 * One "Download" button with a choice of file: PDF, Excel and/or a picture of the list.
 * `sections` is read when a format is picked, so it always matches what is on screen
 * (sheet round 9, BUG-60, BUG-64, BUG-69, BUG-71).
 */
export function DownloadMenu({
  title,
  subtitle,
  sections,
  formats = ["pdf", "xlsx", "png"],
  label = "Download",
  disabled,
  onDone,
}: {
  title: string;
  subtitle?: string;
  sections: () => TableSection[];
  formats?: TableFormat[];
  label?: string;
  disabled?: boolean;
  onDone?: (msg: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<TableFormat | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("mousedown", off);
    window.addEventListener("keydown", esc);
    return () => { window.removeEventListener("mousedown", off); window.removeEventListener("keydown", esc); };
  }, [open]);

  const pick = async (f: TableFormat) => {
    setOpen(false);
    setBusy(f);
    try {
      await downloadTable(f, title, sections(), subtitle);
      onDone?.(`${LABEL[f].text} downloaded`);
    } catch (e) {
      onDone?.(e instanceof Error ? e.message : "Could not make the file");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        data-feedback="off"
        disabled={disabled || !!busy}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50 disabled:opacity-50"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} {label} <ChevronDown className="h-4 w-4" />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-30 mt-1 w-48 rounded-xl border border-slate-100 bg-white p-1.5 shadow-lg">
          {formats.map((f) => {
            const Icon = LABEL[f].icon;
            return (
              <button key={f} type="button" role="menuitem" onClick={() => pick(f)} className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-ink-800 hover:bg-slate-50">
                <Icon className="h-4 w-4 text-slate-400" /> {LABEL[f].text}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
