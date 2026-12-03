"use client";

/**
 * Public document verification — where the QR code on a certificate or report
 * card lands (master spec §51).
 *
 * Outside the (app) group on purpose: whoever is holding the paper (an admissions
 * office at another school, an embassy) has no account here and should not need
 * one. It shows only what is printed on the document itself — who issued it, what
 * it is, to whom, when, and whether it still stands.
 *
 * It lives on the principal portal rather than the marketing site because the
 * document is held by the server its school is on; this portal is always served
 * by that server.
 */

import { use } from "react";
import { useQuery } from "@tanstack/react-query";
import { BadgeCheck, Loader2, ShieldAlert, ShieldX } from "lucide-react";
import { api } from "@skolar/api";

function fmt(iso?: string | null) {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export default function VerifyDocumentPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const q = useQuery({
    queryKey: ["verify-document", token],
    queryFn: () => api.verifyDocument(token),
    retry: false,
  });
  const r = q.data;

  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-slate-100 bg-white p-6 shadow-sm sm:p-8">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Document verification</p>
        {q.isLoading ? (
          <div className="flex items-center gap-2 py-10 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> Checking…
          </div>
        ) : q.isError ? (
          <div className="py-8">
            <ShieldAlert className="h-10 w-10 text-amber-500" />
            <h1 className="mt-3 text-xl font-bold text-ink-900">Couldn’t check this code</h1>
            <p className="mt-2 text-sm text-slate-500">The verification service did not answer. Try again in a moment.</p>
          </div>
        ) : r?.valid ? (
          <div className="py-4">
            <BadgeCheck className="h-10 w-10 text-emerald-600" />
            <h1 className="mt-3 text-xl font-bold text-ink-900">This document is genuine</h1>
            <dl className="mt-5 space-y-3 text-sm">
              <Row label="Issued by" value={r.school} />
              <Row label="Document" value={r.document} />
              <Row label="Number" value={r.number} mono />
              <Row label="Issued to" value={r.issued_to ?? "—"} />
              <Row label="Issued on" value={fmt(r.issued_on)} />
            </dl>
          </div>
        ) : (
          <div className="py-4">
            <ShieldX className="h-10 w-10 text-red-600" />
            <h1 className="mt-3 text-xl font-bold text-ink-900">{r?.revoked ? "This document was revoked" : "No such document"}</h1>
            <p className="mt-2 text-sm text-slate-600">{r?.message}</p>
            {r?.revoked && (
              <dl className="mt-5 space-y-3 text-sm">
                <Row label="Issued by" value={r.school} />
                <Row label="Document" value={r.document} />
                <Row label="Number" value={r.number} mono />
              </dl>
            )}
          </div>
        )}
      </div>
    </main>
  );
}

function Row({ label, value, mono }: { label: string; value?: string | null; mono?: boolean }) {
  return (
    <div className="flex justify-between gap-4 border-b border-slate-50 pb-2">
      <dt className="text-slate-500">{label}</dt>
      <dd className={`text-right font-medium text-ink-800 ${mono ? "font-mono text-xs" : ""}`}>{value || "—"}</dd>
    </div>
  );
}
