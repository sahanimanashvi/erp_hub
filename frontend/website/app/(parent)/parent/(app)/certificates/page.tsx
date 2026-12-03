"use client";

import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, Loader2, Plus, Printer, X } from "lucide-react";
import { api, type Certificate, type CertStatus } from "@skolar/api";
import { Card, PageHeader, Spinner, EmptyState, LoadFailed, Badge } from "@parent/components/ui";
import { useDates } from "@parent/lib/preferences";
import { useChildren } from "@parent/lib/children";
import { useAuth } from "@parent/lib/auth";
import { CertificatePreview, CERT_TYPE_LABEL, printCertificateHtml } from "@parent/components/CertificatePreview";
import { useModalBehaviour } from "@parent/lib/modal";

/** What a family can ask the office for here (the API's FAMILY_CERT_TYPES). */
const REQUESTABLE = ["bonafide", "character", "study", "fee", "attendance", "conduct"] as const;

const STATUS_TONE: Record<CertStatus, "green" | "amber" | "brand" | "slate"> = {
  issued: "green", verified: "green", pending: "amber", draft: "brand", rejected: "slate",
  // Never listed to a family (the server drops it), but the type includes it.
  revoked: "slate",
};

export default function CertificatesPage() {
  const dates = useDates();
  const fmtDate = (iso?: string | null) => dates.day(iso);
  const { children, isLoading: childrenLoading, isError: childrenError } = useChildren();
  const { activeSchool } = useAuth();
  const schoolName = activeSchool?.school_name ?? "School";
  // Was the staff register (403 for a parent), then filtered client-side. Now one
  // ownership-verified call per child, so the server decides what this parent sees.
  const listQ = useQuery({
    queryKey: ["child-certificates", children.map((c) => c.id).join(",")],
    queryFn: async () => (await Promise.all(children.map((c) => api.childCertificates(c.id, true)))).flat(),
    enabled: children.length > 0,
  });
  const [preview, setPreview] = useState<Certificate | null>(null);
  const [asking, setAsking] = useState(false);
  const [printing, setPrinting] = useState<string | null>(null);
  const theirs = listQ.data ?? [];

  /** Print straight from the list, without opening the preview first (BUG-106, BUG-108). */
  async function printNow(c: Certificate) {
    setPrinting(c.id);
    try {
      const doc = await api.childCertificateDocument(c.student_id ?? "", c.id);
      if (doc.html) printCertificateHtml(doc.html);
    } finally {
      setPrinting(null);
    }
  }

  const loading = childrenLoading || listQ.isLoading;

  return (
    <>
      <PageHeader
        title="Certificates"
        subtitle="View, print or save the certificates issued to your children, or ask the school for one."
        action={
          children.length > 0 ? (
            <button type="button" onClick={() => setAsking(true)} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">
              <Plus className="h-4 w-4" /> Request a certificate
            </button>
          ) : undefined
        }
      />

      {loading ? (
        <Spinner />
      ) : childrenError || listQ.isError ? (
        <LoadFailed what="certificates" onRetry={() => window.location.reload()} />
      ) : theirs.length === 0 ? (
        <EmptyState title="No certificates yet" hint="Certificates issued to your children by the school will appear here." />
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="px-6 py-3.5">Child</th>
                  <th className="px-6 py-3.5">Certificate</th>
                  <th className="px-6 py-3.5">Ref No.</th>
                  <th className="px-6 py-3.5">Issued</th>
                  <th className="px-6 py-3.5">Status</th>
                  <th className="px-6 py-3.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {theirs.map((c) => (
                  <tr key={c.id} className="border-b border-slate-50 transition last:border-0 hover:bg-slate-50/60">
                    <td className="px-6 py-3.5 font-medium text-ink-800">{c.student_name}</td>
                    <td className="px-6 py-3.5 text-ink-700">{CERT_TYPE_LABEL[c.cert_type]}</td>
                    <td className="px-6 py-3.5 font-mono text-xs text-slate-500">{c.certificate_no}</td>
                    <td className="px-6 py-3.5 text-ink-700">{fmtDate(c.issued_date ?? c.request_date)}</td>
                    <td className="px-6 py-3.5"><Badge tone={STATUS_TONE[c.status]}>{c.status === "pending" ? "Requested" : c.status === "rejected" ? "Not approved" : c.status.charAt(0).toUpperCase() + c.status.slice(1)}</Badge></td>
                    <td className="px-6 py-3.5 text-right">
                      {c.status === "issued" || c.status === "verified" ? (
                        <span className="inline-flex gap-1.5">
                          <button onClick={() => setPreview(c)} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-ink-700 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700" title="View, download or print">
                            <Eye className="h-3.5 w-3.5" /> View
                          </button>
                          <button onClick={() => printNow(c)} disabled={printing === c.id} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 text-xs font-semibold text-ink-700 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700 disabled:opacity-50" title="Print, or Save as PDF from the print dialog">
                            {printing === c.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Printer className="h-3.5 w-3.5" />} Print / PDF
                          </button>
                        </span>
                      ) : (
                        <span className="text-xs text-slate-400">{c.status === "pending" ? "Waiting for the office" : "Not issued"}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {preview && <CertificatePreview cert={preview} schoolName={schoolName} onClose={() => setPreview(null)} />}
      {asking && <RequestModal onClose={() => setAsking(false)} />}
    </>
  );
}

/** Ask the office for a certificate (BUG-113). It is filed in the school's
 *  register as a request; the office issues it or says why not. */
function RequestModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const panel = useRef<HTMLDivElement>(null);
  const { children, activeChild } = useChildren();
  const [childId, setChildId] = useState(activeChild?.id ?? children[0]?.id ?? "");
  const [type, setType] = useState<string>("bonafide");
  const [purpose, setPurpose] = useState("");
  const [error, setError] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: () => api.requestChildCertificate(childId, { cert_type: type, purpose: purpose.trim() }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["child-certificates"] }); onClose(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't send the request."),
  });
  useModalBehaviour(panel, onClose, { dismissible: !send.isPending });
  const inp = "w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500";
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" role="dialog" aria-modal="true" aria-label="Request a certificate">
      <div ref={panel} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="text-lg font-bold text-ink-900">Request a certificate</h3>
            <p className="text-xs text-slate-500">A transfer certificate is arranged with the school office.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-3">
          {children.length > 1 && (
            <label className="block text-sm font-semibold text-slate-700">Child
              <select value={childId} onChange={(e) => setChildId(e.target.value)} className={`${inp} mt-1`}>
                {children.map((c) => <option key={c.id} value={c.id}>{`${c.first_name} ${c.last_name ?? ""}`.trim()}</option>)}
              </select>
            </label>
          )}
          <label className="block text-sm font-semibold text-slate-700">Certificate <span className="text-rose-500">*</span>
            <select value={type} onChange={(e) => setType(e.target.value)} className={`${inp} mt-1`}>
              {REQUESTABLE.map((t) => <option key={t} value={t}>{CERT_TYPE_LABEL[t]}</option>)}
            </select>
          </label>
          <label className="block text-sm font-semibold text-slate-700">What it is for <span className="text-rose-500">*</span>
            <input value={purpose} onChange={(e) => setPurpose(e.target.value)} maxLength={200} placeholder="e.g. Opening a bank account" className={`${inp} mt-1`} />
          </label>
          {error && <p role="alert" className="rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">{error}</p>}
          <button
            type="button"
            onClick={() => { setError(null); if (purpose.trim().length < 3) { setError("Say briefly what the certificate is for."); return; } send.mutate(); }}
            disabled={send.isPending}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
          >
            {send.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Send request
          </button>
        </div>
      </div>
    </div>
  );
}
