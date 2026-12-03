"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, Eye } from "lucide-react";
import { api, type Certificate, type CertStatus } from "@skolar/api";
import { Card, PageHeader, Spinner, EmptyState, ErrorState, Badge } from "@student/components/ui";
import { useStudents } from "@student/lib/student";
import { useAuth } from "@student/lib/auth";
import { CertificateDownloadModal, CertificatePreview, CERT_TYPE_LABEL } from "@student/components/CertificatePreview";

/** A certificate is only actionable once the school has actually issued it —
 *  the same rule for viewing and for saving, so the two buttons can never
 *  disagree about whether a row is ready. */
const isReady = (status: CertStatus) => status === "issued" || status === "verified";

function fmtDate(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}
const STATUS_TONE: Record<CertStatus, "green" | "amber" | "brand" | "slate"> = {
  issued: "green", verified: "green", pending: "amber", draft: "brand", rejected: "slate",
  // Never listed to a family (the server drops it), but the type includes it.
  revoked: "slate",
};

export default function CertificatesPage() {
  const { selected, isLoading: studentsLoading } = useStudents();
  const { activeSchool } = useAuth();
  const schoolName = activeSchool?.school_name ?? "School";
  // The staff register answers 403 for a student; this returns their own.
  const listQ = useQuery({ queryKey: ["my-certificates"], queryFn: () => api.myCertificates() });
  const [preview, setPreview] = useState<Certificate | null>(null);
  // The certificate the download popup is open for, if any.
  const [download, setDownload] = useState<Certificate | null>(null);
  const [blocked, setBlocked] = useState(false);

  // Already scoped to this student by the server — no client-side filtering.
  const mine = useMemo(() => listQ.data ?? [], [listQ.data]);

  const loading = studentsLoading || listQ.isLoading;

  return (
    <>
      <PageHeader title="My Certificates" subtitle="View and download certificates issued to you by the school." />

      {blocked && (
        <div className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">
          <span>Your browser blocked the certificate window. Allow pop-ups for this site, then try again.</span>
          <button onClick={() => setBlocked(false)} aria-label="Dismiss" className="shrink-0 font-semibold hover:underline">Dismiss</button>
        </div>
      )}

      {loading ? (
        <Spinner />
      ) : listQ.isError ? (
        <ErrorState message="Couldn’t load your certificates. Please try again." />
      ) : mine.length === 0 ? (
        <EmptyState title="No certificates yet" hint="Certificates issued to you by the school will appear here." />
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-6 py-3.5">Certificate</th>
                  <th className="px-6 py-3.5">Ref No.</th>
                  <th className="px-6 py-3.5">Issued</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {mine.map((c) => (
                  <tr key={c.id} className="border-b border-slate-50 transition last:border-0 hover:bg-slate-50/60">
                    <td className="px-6 py-3.5 font-medium text-ink-800">{CERT_TYPE_LABEL[c.cert_type]}</td>
                    <td className="px-6 py-3.5 font-mono text-xs text-slate-500">{c.certificate_no}</td>
                    <td className="px-6 py-3.5 text-ink-700">{fmtDate(c.issued_date ?? c.request_date)}</td>
                    <td className="px-6 py-3.5"><Badge tone={STATUS_TONE[c.status]}>{c.status.charAt(0).toUpperCase() + c.status.slice(1)}</Badge></td>
                    <td className="px-6 py-3.5">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          onClick={() => setPreview(c)}
                          disabled={!isReady(c.status)}
                          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-ink-700 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                          title={isReady(c.status) ? "View certificate" : "Available once issued"}
                        >
                          <Eye className="h-3.5 w-3.5" /> View
                        </button>
                        {/* Opens the download popup rather than jumping
                            straight into the print window: the reader confirms
                            which certificate they are saving before anything
                            takes over the screen. */}
                        <button
                          onClick={() => setDownload(c)}
                          disabled={!isReady(c.status)}
                          aria-label={`Download ${CERT_TYPE_LABEL[c.cert_type]}`}
                          className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-ink-700 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
                          title={isReady(c.status) ? "Download certificate" : "Available once issued"}
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {preview && <CertificatePreview cert={preview} schoolName={schoolName} onClose={() => setPreview(null)} />}
      {download && (
        <CertificateDownloadModal
          cert={download}
          schoolName={schoolName}
          onClose={() => setDownload(null)}
          onBlocked={() => setBlocked(true)}
        />
      )}
    </>
  );
}
