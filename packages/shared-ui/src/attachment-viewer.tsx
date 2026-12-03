"use client";

import { useEffect, useState } from "react";
import { Download, FileText, ImageIcon, Loader2, X } from "lucide-react";

/** The shape every portal stores an attachment in — a name, a MIME type and a
 *  `data:` URI. Declared structurally rather than imported from @skolar/api so
 *  this package keeps no dependency on the API types. */
export interface ViewableAttachment {
  name: string;
  type: string;
  url: string;
}

/** Read a PDF or image in place, without leaving the page it belongs to.
 *
 *  Attachments are stored as `data:` URIs, and Chrome refuses to render a data:
 *  URI inside a frame. So for PDFs we decode the base64 into a Blob and frame a
 *  `blob:` URL instead, which embeds reliably; it is revoked on close so the
 *  bytes aren't held for the session. Images need none of that — `<img>` renders
 *  a data: URI directly.
 *
 *  Shared by the teacher's marking drawer and the student's assignment list:
 *  both had the same need, and a downloaded file is a worse answer than a
 *  preview for "what does this say?".
 */
export function AttachmentViewer({
  file,
  onClose,
}: {
  file: ViewableAttachment;
  onClose: () => void;
}) {
  const isPdf = file.type === "application/pdf";
  const isImage = file.type.startsWith("image/");
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!isPdf) return;
    let url: string | null = null;
    try {
      const base64 = file.url.split(",")[1] ?? "";
      const bin = atob(base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
      url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      setBlobUrl(url);
    } catch {
      // A truncated or malformed data: URI — offer the download instead of a blank frame.
      setFailed(true);
    }
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [file.url, isPdf]);

  // Esc closes the viewer, not whatever sits underneath it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // stopPropagation on the backdrop: this can render inside a modal whose own
  // backdrop also closes on click — without it, dismissing the preview would
  // close that too and lose the reader's place.
  return (
    <div
      className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-[60] flex flex-col bg-slate-900/70"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        className="flex h-full w-full flex-col overflow-hidden bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3">
          {isPdf ? (
            <FileText className="h-5 w-5 shrink-0 text-brand-600" />
          ) : (
            <ImageIcon className="h-5 w-5 shrink-0 text-brand-600" />
          )}
          <p className="min-w-0 flex-1 truncate text-sm font-semibold text-ink-800">{file.name}</p>
          <a
            href={file.url}
            download={file.name}
            onClick={(e) => e.stopPropagation()}
            className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
          >
            <Download className="h-4 w-4" /> Download
          </a>
          <button
            onClick={onClose}
            aria-label="Close preview"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-auto bg-slate-100">
          {isPdf && blobUrl && !failed ? (
            <iframe src={blobUrl} title={file.name} className="h-full w-full border-0" />
          ) : isImage ? (
            <div className="grid min-h-full place-items-center p-4">
              {/* Data URI of an already-loaded attachment — next/image would add no value here. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={file.url} alt={file.name} className="max-h-full max-w-full object-contain" />
            </div>
          ) : failed ? (
            <p className="grid min-h-full place-items-center p-8 text-center text-sm text-slate-500">
              This file couldn&apos;t be previewed. Use Download to open it.
            </p>
          ) : (
            <p className="flex items-center justify-center gap-2 p-8 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading preview…
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
