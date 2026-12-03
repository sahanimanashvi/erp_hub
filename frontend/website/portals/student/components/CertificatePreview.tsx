"use client";

/**
 * A certificate as the school printed it, with a print / save-as-PDF action.
 *
 * The HTML comes from the backend, rendered from the school's own template (the
 * same document the school handed over). This component used to build its own
 * certificate in the browser — a placeholder "Ph: +91-00000-00000" letterhead and
 * the session hard-coded as 2025–26 on every school's certificates.
 */

import { Download, FileText, Loader2, Printer, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useModalA11y } from "@skolar/ui";
import { api, type Certificate, type CertType } from "@skolar/api";
import { DOCUMENT_SANDBOX, inertDocumentHtml, printDocument } from "@/lib/safe-document";

/** The rendered certificate for the logged-in student. */
export function useCertificateCopy(certId: string) {
  return useQuery({
    queryKey: ["my-certificate-document", certId],
    queryFn: () => api.myCertificateDocument(certId),
  });
}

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
 * Raise the print dialog for the certificate alone — where "Save as PDF" is the
 * destination. The page carries its own @page size and margins from the template.
 *
 * Exported so the row action and the preview's own button run the same code:
 * the certificate a student downloads from the table is byte-identical to the
 * one they see after opening it.
 *
 * Printed from a hidden, script-less frame (lib/safe-document) rather than
 * written into a same-origin pop-up: the HTML is the server's and has names in
 * it, and a pop-up shared this session's storage. No pop-up also means no
 * pop-up blocker; false is returned only if there is no page to print from.
 */
export function printCertificate(html: string): boolean {
  return printDocument(html);
}

export function CertificatePreview({ cert, onClose }: { cert: Certificate; schoolName?: string; onClose: () => void }) {
  const copyQ = useCertificateCopy(cert.id);
  const html = copyQ.data?.html ?? "";
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);

  /** Print the certificate, and only the certificate.
   *
   *  The pop-up window is the preferred route — it is a clean document with no
   *  portal chrome in it at all. When the browser blocks it, this falls back to
   *  printing the page in place, which is why the `@media print` block below
   *  exists: without it that fallback would have put the sidebar, top bar and
   *  modal furniture on the page alongside the certificate. The rule is the
   *  same one the report card on /grades already uses. */
  const print = () => {
    if (!html) return;
    if (printCertificate(html)) return;
    window.print();
  };

  return (
    <div
      ref={dialogRef}
      className="cert-print-root fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] print:top-0 print:left-0 z-50 flex"
      role="dialog"
      aria-modal="true"
      aria-label="Certificate preview"
    >
      <style>{`@media print {
        body > *:not(.cert-print-root) { display: none !important; }
        .cert-print-root { position: static !important; padding: 0 !important; background: #fff !important; }
        .cert-print-backdrop, .cert-print-chrome { display: none !important; }
        .cert-print-shell { max-height: none !important; max-width: none !important; overflow: visible !important; box-shadow: none !important; border-radius: 0 !important; }
        .cert-print-body { padding: 0 !important; }
        .cert-print-sheet { border: 0 !important; background: #fff !important; padding: 0 !important; }
      }`}</style>
      <div className="cert-print-backdrop absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div className="cert-print-shell relative z-10 h-full w-full overflow-y-auto bg-white shadow-2xl">
        <div className="cert-print-chrome sticky top-0 flex items-start justify-between border-b border-slate-100 bg-white px-6 py-5">
          <div>
            <h2 className="text-lg font-bold text-ink-900">Certificate Preview</h2>
            <p className="mt-0.5 text-sm text-slate-500">{cert.student_name} · {CERT_TYPE_LABEL[cert.cert_type]}</p>
          </div>
          <button onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="cert-print-body px-6 py-5">
          <div className="cert-print-sheet rounded-xl border border-slate-200 bg-slate-50 p-4">
            {copyQ.isLoading ? (
              <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</div>
            ) : copyQ.isError ? (
              <p className="py-16 text-center text-sm text-red-600">{copyQ.error instanceof Error ? copyQ.error.message : "Couldn’t load this certificate."}</p>
            ) : (
              // Sandboxed with nothing allowed: no script in it can run here.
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
          <div className="cert-print-chrome mt-5 flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
            <button onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Close</button>
            <button onClick={print} disabled={!html} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Printer className="h-4 w-4" /> Print / Save as PDF</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The step between clicking the download icon and the certificate opening.
 *
 * Going straight to the print window meant the click landed the reader in a
 * full-page view with a system dialog over it and no idea what had happened.
 * This says which certificate is about to be saved and what the button will do,
 * so the print window is something the reader asked for rather than something
 * that appeared.
 */
export function CertificateDownloadModal({
  cert, onClose, onBlocked,
}: {
  cert: Certificate;
  schoolName?: string;
  onClose: () => void;
  onBlocked: () => void;
}) {
  const dialogRef = useModalA11y<HTMLDivElement>(onClose);
  const copyQ = useCertificateCopy(cert.id);

  function download() {
    if (!copyQ.data?.html) return;
    const ok = printCertificate(copyQ.data.html);
    onClose();
    if (!ok) onBlocked();
  }

  return (
    <div ref={dialogRef} className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="cert-dl-title">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative z-10 w-full max-w-md rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 id="cert-dl-title" className="font-bold text-ink-900">Download Certificate</h2>
            <p className="mt-0.5 text-xs text-slate-500">Save a copy of this certificate.</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-5 py-4">
          <div className="flex items-start gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600">
              <FileText className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="truncate font-semibold text-ink-800">{CERT_TYPE_LABEL[cert.cert_type]}</p>
              <p className="mt-0.5 font-mono text-xs text-slate-500">{cert.certificate_no}</p>
              <p className="mt-0.5 text-xs text-slate-500">{cert.student_name}</p>
            </div>
          </div>

          {/* Said plainly: the browser's print dialog is where the PDF is made.
              Calling this a plain download would promise a file that never
              lands in the Downloads folder on its own. */}
          <p className="mt-3 text-xs leading-relaxed text-slate-500">
            Your print dialog opens with the certificate in it —
            choose <span className="font-semibold text-slate-600">Save as PDF</span> as the
            destination to keep a copy.
          </p>
        </div>

        <div className="flex justify-end gap-3 border-t border-slate-100 px-5 py-4">
          <button onClick={onClose} className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
            Cancel
          </button>
          <button onClick={download} disabled={!copyQ.data?.html} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">
            <Download className="h-4 w-4" /> Download PDF
          </button>
        </div>
      </div>
    </div>
  );
}
