"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type Certificate, type StudentDocument } from "@skolar/api";
import { CertificatePreview, CERT_TYPE_LABEL, printCertificateHtml, saveCertificateHtml } from "@parent/components/CertificatePreview";
import { useDates } from "@parent/lib/preferences";
import { Download, Eye, FileCheck2, FileText, Loader2, Printer, ScrollText, Search } from "lucide-react";
import { Card, LoadFailed, PageHeader } from "@parent/components/ui";
import { useAuth } from "@parent/lib/auth";
import { useChildren } from "@parent/lib/children";

/**
 * Everything the school has issued or shared for a child, in one list.
 *
 * The page used to count "18 Total Documents / 14 Ready to Download" and list
 * files that did not exist. It now draws from the two stores that actually hold
 * documents: certificates issued to the child, and the documents the family
 * has given the school. Study material is under Learning. Fee receipts are not here — they live on the Fees page,
 * and duplicating them would mean inventing a second copy.
 */
const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type Row = {
  id: string;
  title: string;
  kind: "Certificate" | "On file";
  date: string | null;
  sub: string | null;
  download?: () => void;
  /** An issued certificate opens here, as it does on Certificates. */
  view?: () => void;
  /** The certificate itself, so the row can save or print it without the preview (BUG-106). */
  cert?: Certificate;
};


export default function DocumentsPage() {
  const dates = useDates();
  const fmt = (iso: string | null) => dates.day(iso);
  // The child comes from the portal's own switcher in the top bar, like every
  // other page here. This one used to keep its own copy of the selection and
  // default it to children[0], so a parent of two who picked their second child
  // was still shown the first one's certificates — with the header above saying
  // "Viewing <the other child>". It also drew a second row of child buttons
  // labelled with first_name alone, which for two siblings whose names the
  // school typed into one box both read the same ("QA Student"), so there was no
  // telling them apart. The top bar's switcher is the one control, and it is
  // persisted, so the selection now survives a reload too.
  const { children, activeChild, isError: childrenError } = useChildren();
  const { activeSchool } = useAuth();
  const [preview, setPreview] = useState<Certificate | null>(null);
  const active = activeChild?.id ?? "";
  const [tab, setTab] = useState<"All" | "Certificates" | "On file">("All");
  const [q, setQ] = useState("");
  const [failed, setFailed] = useState<string | null>(null);
  // Which certificate row is fetching its copy, and for what.
  const [busy, setBusy] = useState<{ id: string; what: "download" | "print" } | null>(null);

  /** Download or print straight from the row: both used to sit only inside View (BUG-106). */
  async function certAction(c: Certificate, what: "download" | "print") {
    setBusy({ id: c.id, what });
    setFailed(null);
    try {
      const doc = await api.childCertificateDocument(c.student_id ?? active, c.id);
      if (!doc.html) throw new Error("empty");
      if (what === "print") printCertificateHtml(doc.html);
      else saveCertificateHtml(c, doc.html);
    } catch {
      setFailed(c.id);
    } finally {
      setBusy(null);
    }
  }

  const certsQ = useQuery({
    queryKey: ["child-certificates", active],
    queryFn: () => api.childCertificates(active),
    enabled: !!active,
  });
  // The child's documents on file with the school (birth certificate, photos,
  // previous school's TC). Study material is under Learning, not repeated here
  // (BUG-107).
  const matsQ = useQuery({
    queryKey: ["child-docs", active],
    queryFn: () => api.childDocuments(active),
    enabled: !!active,
  });

  /** Opens (PDF, image) or saves the file the family gave the school (BUG-104). */
  async function openOnFile(d: StudentDocument) {
    try {
      setFailed(null);
      const f = await api.childDocumentFile(active, d.id);
      let url = f.file_data;
      if (!/^https?:/.test(url)) {
        const bin = atob(f.file_data);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        url = URL.createObjectURL(new Blob([bytes], { type: f.file_type || "application/octet-stream" }));
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      const a = document.createElement("a");
      a.href = url;
      if (/^(application\/pdf|image\/)/.test(f.file_type)) a.target = "_blank";
      else a.download = f.file_name || d.title;
      document.body.appendChild(a);
      a.click();
      a.remove();
    } catch {
      setFailed(d.id);
    }
  }

  const rows: Row[] = useMemo(() => {
    const certs: Row[] = (certsQ.data ?? []).map((c: Certificate) => ({
      id: c.id,
      title: CERT_TYPE_LABEL[c.cert_type] ?? "Certificate",
      kind: "Certificate",
      date: c.issued_date ?? c.request_date ?? null,
      sub: c.certificate_no,
      // Issued ones open, as on Certificates. This row used to say "Collect
      // from the school office" for every certificate, while the Certificates
      // page offered View on the same one (PP-160).
      view: c.status === "issued" || c.status === "verified" ? () => setPreview(c) : undefined,
      cert: c.status === "issued" || c.status === "verified" ? c : undefined,
    }));
    const mats: Row[] = (matsQ.data ?? []).map((d: StudentDocument) => ({
      id: d.id,
      title: d.title,
      kind: "On file",
      date: d.uploaded_at,
      sub: d.type_label ?? null,
      download: () => openOnFile(d),
    }));
    const all = [...certs, ...mats].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    const needle = q.trim().toLowerCase();
    return all
      .filter((r) => tab === "All" || (tab === "Certificates" ? r.kind === "Certificate" : r.kind !== "Certificate"))
      .filter((r) => !needle || [r.title, r.sub ?? ""].some((x) => x.toLowerCase().includes(needle)));
  }, [certsQ.data, matsQ.data, tab, q]);

  const loading = certsQ.isLoading || matsQ.isLoading;
  const counts = {
    total: (certsQ.data?.length ?? 0) + (matsQ.data?.length ?? 0),
    certs: certsQ.data?.length ?? 0,
    mats: matsQ.data?.length ?? 0,
  };

  // With the API down this page said "No child is linked to your account yet",
  // which is a statement about the family rather than about the connection.
  if (childrenError || certsQ.isError || matsQ.isError) {
    return (
      <>
        <PageHeader title="Documents & Certificates" subtitle="Certificates and documents on file for your child." />
        <LoadFailed what="documents" onRetry={() => window.location.reload()} />
      </>
    );
  }

  if (children.length === 0) {
    return (
      <>
        <PageHeader title="Documents & Certificates" subtitle="Certificates and documents on file for your child." />
        <Card><p className="py-10 text-center text-sm text-slate-500">No child is linked to your account yet.</p></Card>
      </>
    );
  }

  return (
    <>
      <PageHeader title="Documents & Certificates" subtitle="Certificates the school has issued, and the documents you have given the school." />

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: "Documents", value: counts.total, icon: <FileText className="h-5 w-5" />, tile: "bg-brand-50 text-brand-600" },
          { label: "Certificates", value: counts.certs, icon: <ScrollText className="h-5 w-5" />, tile: "bg-emerald-50 text-emerald-600" },
          { label: "On file with the school", value: counts.mats, icon: <FileCheck2 className="h-5 w-5" />, tile: "bg-amber-50 text-amber-600" },
        ].map((k) => (
          <Card key={k.label} className="flex items-center gap-3">
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${k.tile}`}>{k.icon}</span>
            <div>
              <p className="text-2xl font-bold text-ink-900">{loading ? "—" : k.value}</p>
              <p className="text-sm text-slate-500">{k.label}</p>
            </div>
          </Card>
        ))}
      </div>

      <Card className="mt-6 p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
          <div className="flex gap-2">
            {(["All", "Certificates", "On file"] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTab(t)}
                className={`rounded-full px-3.5 py-1.5 text-sm font-semibold transition ${
                  tab === t ? "bg-brand-600 text-white" : "text-ink-700 hover:bg-slate-50"
                }`}
              >{t}</button>
            ))}
          </div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search documents…" className={`${inp} w-60 pl-9`} />
          </div>
        </div>

        {loading ? (
          <p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p>
        ) : rows.length === 0 ? (
          <p className="px-5 py-12 text-center text-sm text-slate-500">
            {q ? "Nothing matches that search." : "No documents yet. Certificates appear here as the school issues them, and documents you give the school as it files them."}
          </p>
        ) : (
          <div className="divide-y divide-slate-50">
            {rows.map((r) => (
              <div key={`${r.kind}-${r.id}`} className="flex flex-wrap items-center gap-3 px-5 py-3.5">
                <span className={`grid h-10 w-10 shrink-0 place-items-center rounded-2xl ${
                  r.kind === "Certificate" ? "bg-emerald-50 text-emerald-600" : "bg-amber-50 text-amber-600"
                }`}>
                  {r.kind === "Certificate" ? <ScrollText className="h-5 w-5" /> : <FileCheck2 className="h-5 w-5" />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-ink-900">{r.title}</p>
                  <p className="truncate text-xs text-slate-500">{r.kind} · {fmt(r.date)}{r.sub ? ` · ${r.sub}` : ""}</p>
                  {failed === r.id && <p className="mt-1 text-xs font-medium text-rose-600">Couldn&apos;t get the document — try again.</p>}
                </div>
                {r.download ? (
                  <button
                    onClick={r.download}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-3.5 text-sm font-semibold text-white transition hover:brightness-95"
                  >
                    <Eye className="h-4 w-4" /> Open
                  </button>
                ) : r.view ? (
                  <span className="inline-flex shrink-0 flex-wrap gap-1.5">
                    <button
                      onClick={r.view}
                      className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 text-sm font-semibold text-ink-700 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700"
                    >
                      <Eye className="h-4 w-4" /> View
                    </button>
                    {r.cert && (
                      <>
                        <button
                          onClick={() => certAction(r.cert!, "download")}
                          disabled={busy?.id === r.id}
                          title="Save the certificate as a file"
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 text-sm font-semibold text-ink-700 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700 disabled:opacity-50"
                        >
                          {busy?.id === r.id && busy.what === "download" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download
                        </button>
                        <button
                          onClick={() => certAction(r.cert!, "print")}
                          disabled={busy?.id === r.id}
                          title="Print, or Save as PDF from the print dialog"
                          className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 px-3.5 text-sm font-semibold text-ink-700 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-700 disabled:opacity-50"
                        >
                          {busy?.id === r.id && busy.what === "print" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />} Print / PDF
                        </button>
                      </>
                    )}
                  </span>
                ) : (
                  <span className="shrink-0 text-xs text-slate-400">Available once issued</span>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
      {preview && <CertificatePreview cert={preview} schoolName={activeSchool?.school_name ?? "School"} onClose={() => setPreview(null)} />}
    </>
  );
}
