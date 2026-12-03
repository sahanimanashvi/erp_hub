"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type StudentDocument } from "@skolar/api";
import { StudentPortfolioView } from "@skolar/ui";
import { FileText, Printer } from "lucide-react";
import { Card, LoadFailed, PageHeader, Spinner } from "@parent/components/ui";
import { useChildren } from "@parent/lib/children";

/**
 * Your child's portfolio: published exam results with their standing, attendance, achievements, activities and
 * teachers' ratings over the years, ready to print. Below it, the documents the school holds for the child, and
 * whether each has been checked.
 */

const STATUS: Record<string, string> = { pending: "Being checked", verified: "Verified", rejected: "Please send again" };

function openFile(f: { file_name: string; file_type: string; file_data: string }) {
  const bin = atob(f.file_data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const url = URL.createObjectURL(new Blob([bytes], { type: f.file_type || "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  if (/^(application\/pdf|image\/)/.test(f.file_type)) a.target = "_blank";
  else a.download = f.file_name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export default function PortfolioPage() {
  // The top bar's child, not a selection of this page's own (PP-019).
  const { activeChild, isError } = useChildren();
  const active = activeChild?.id ?? "";
  const q = useQuery({ queryKey: ["child-portfolio", active], queryFn: () => api.childPortfolio(active), enabled: !!active });
  const docs = useQuery({ queryKey: ["child-docs", active], queryFn: () => api.childDocuments(active), enabled: !!active });
  const [failed, setFailed] = useState("");

  if (isError || q.isError) {
    return (
      <>
        <PageHeader title="Portfolio & Assessment" />
        <LoadFailed what="the portfolio" onRetry={() => window.location.reload()} />
      </>
    );
  }
  return (
    <>
      <div className="print:hidden">
        <PageHeader
          title="Portfolio & Assessment"
          subtitle="Your child's results, attendance, achievements and activities over the years."
          action={
            <button type="button" onClick={() => window.print()} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-ink-800 hover:border-brand-300">
              <Printer className="h-4 w-4" /> Print
            </button>
          }
        />
      </div>
      {!active ? (
        <Card><p className="py-10 text-center text-sm text-slate-500">No child is linked to your account yet.</p></Card>
      ) : q.isLoading ? (
        <Spinner />
      ) : q.data ? (
        <StudentPortfolioView data={q.data} />
      ) : null}
      {(docs.data ?? []).length > 0 && (
        <Card className="mt-4 print:hidden">
          <h2 className="mb-3 flex items-center gap-2 text-base font-bold text-ink-900"><FileText className="h-4 w-4 text-brand-600" /> Documents with the school</h2>
          <ul className="divide-y divide-slate-50">
            {(docs.data ?? []).map((d: StudentDocument) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-sm">
                <div>
                  <button
                    type="button"
                    onClick={() => api.childDocumentFile(active, d.id).then(openFile).catch(() => setFailed(d.id))}
                    className="font-medium text-ink-800 hover:text-brand-700 hover:underline"
                  >
                    {d.title}
                  </button>
                  <p className="text-xs text-slate-400">{d.type_label}{d.status === "rejected" && d.note ? ` · ${d.note}` : ""}{failed === d.id ? " · could not open" : ""}</p>
                </div>
                <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${d.status === "verified" ? "bg-emerald-50 text-emerald-700" : d.status === "rejected" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700"}`}>
                  {STATUS[d.status] ?? d.status}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
