"use client";

/**
 * Renders a certificate on a school-letterhead layout (inline-styled so it looks
 * identical on screen and in the print window) with a print / save-as-PDF action.
 * Self-contained modal — no dependency on a shared modal shell.
 */

import { useRef } from "react";
import { Download, Loader2, Printer, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { api, type Certificate, type CertType } from "@skolar/api";
import { useModalBehaviour } from "@parent/lib/modal";
import { DOCUMENT_SANDBOX, downloadDocument, inertDocumentHtml, printDocument } from "@/lib/safe-document";

export const CERT_TYPE_LABEL: Record<CertType, string> = {
  bonafide: "Bonafide Certificate",
  transfer: "School Leaving Certificate",
  character: "Character Certificate",
  study: "Study Certificate",
  fee: "No Dues Certificate",
  conduct: "Conduct Certificate",
  migration: "Migration Certificate",
  provisional: "Provisional Certificate",
  attendance: "Attendance Certificate",
  experience: "Experience Certificate",
  salary: "Salary Certificate",
  insurance: "Insurance Certificate",
};

/**
 * One of a child's certificates as the school printed it — rendered by the
 * backend from the school's own template. This used to build its own certificate
 * in the browser, with a placeholder phone number and a hard-coded 2025–26
 * session, so a family's copy never matched the school's.
 */
export function CertificatePreview({ cert, onClose }: { cert: Certificate; schoolName?: string; onClose: () => void }) {
  const panel = useRef<HTMLDivElement>(null);
  // Escape to close, focus trapped inside, page behind locked.
  useModalBehaviour(panel, onClose);
  const copyQ = useQuery({
    queryKey: ["child-certificate-document", cert.student_id, cert.id],
    queryFn: () => api.childCertificateDocument(cert.student_id ?? "", cert.id),
    enabled: !!cert.student_id,
  });
  const html = copyQ.data?.html ?? "";

  function print() {
    if (!html) return;
    printCertificateHtml(html);
  }

  function download() {
    if (!html) return;
    saveCertificateHtml(cert, html);
  }

  return (
    <div className="fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div ref={panel} className="relative z-10 h-full w-full overflow-y-auto bg-white shadow-2xl">
        <div className="sticky top-0 flex items-start justify-between border-b border-slate-100 bg-white px-6 py-5">
          <div>
            <h2 className="text-lg font-bold text-ink-900">Certificate Preview</h2>
            <p className="mt-0.5 text-sm text-slate-500">{cert.student_name} · {CERT_TYPE_LABEL[cert.cert_type]}</p>
          </div>
          <button onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="px-6 py-5">
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            {copyQ.isLoading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
            ) : copyQ.isError ? (
              <p className="py-16 text-center text-sm text-red-600">{copyQ.error instanceof Error ? copyQ.error.message : "Couldn’t load this certificate."}</p>
            ) : (
              // Sandboxed with nothing allowed: the certificate carries names
              // typed by the public (the admission enquiry form), so it must
              // never be able to run script in this session.
              <iframe title={CERT_TYPE_LABEL[cert.cert_type]} sandbox={DOCUMENT_SANDBOX} srcDoc={inertDocumentHtml(html)} className="mx-auto h-[65vh] w-full rounded-lg bg-white shadow-sm" />
            )}
          </div>
          {copyQ.data?.revoked && (
            <p className="mt-3 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">The school has revoked this certificate.</p>
          )}
          {copyQ.data?.current_school && copyQ.data.issued_school && (
            // Issued under the school's earlier name, which a certificate keeps
            // (Parent BUG-105, BUG-109): said here rather than left unexplained.
            <p className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
              This certificate was issued when the school was called {copyQ.data.issued_school}. The school is now {copyQ.data.current_school}; ask the school office for a fresh copy if you need one under the new name.
            </p>
          )}
          <div className="mt-5 flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
            <button onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Close</button>
            <button onClick={download} disabled={!html} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-50"><Download className="h-4 w-4" /> Download</button>
            <button onClick={print} disabled={!html} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Printer className="h-4 w-4" /> Print / Save as PDF</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** The print dialog for the certificate alone, where "Save as PDF" lives.
 *  Printed from a hidden script-less frame (lib/safe-document), not written into
 *  a same-origin window: the HTML is the server's, with names in it. */
export function printCertificateHtml(html: string) {
  printDocument(html);
}

/**
 * Keep a copy: the certificate as a file that opens and prints anywhere
 * (BUG-106, BUG-108). It is the school's own HTML page; there is no PDF route
 * for documents, so a PDF comes from Print > Save as PDF.
 */
export function saveCertificateHtml(cert: Certificate, html: string) {
  // Saved inert (no script, CSP inside), so opening the file later runs nothing.
  downloadDocument(html, `${CERT_TYPE_LABEL[cert.cert_type].replace(/[^a-z0-9]+/gi, "-")}-${cert.certificate_no.replace(/[^a-z0-9]+/gi, "-")}.html`);
}
