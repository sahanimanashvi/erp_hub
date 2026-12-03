"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type AdmissionApplication } from "@skolar/api";
import { useAuth } from "@principal/lib/auth";
import { PageTitle } from "@principal/components/shell/PageTitle";

const fmtDT = (d?: string | null) => (d ? new Date(d).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");
const pick = (notes: string | null | undefined, key: string) => {
  const m = (notes ?? "").match(new RegExp(`${key}:\\s*([^\\n·]+)`, "i"));
  return m?.[1]?.trim() || "—";
};
const status = (stage: string) => {
  if (stage === "enrolled") return { label: "Admission Confirmed", cls: "bg-emerald-600 text-white" };
  if (stage === "rejected") return { label: "Enquiry Rejected", cls: "bg-red-600 text-white" };
  return { label: "Follow Up", cls: "bg-yellow-300 text-yellow-900" };
};

function Table({ rows, createdBy, withStatus }: { rows: AdmissionApplication[]; createdBy: string; withStatus?: boolean }) {
  const [query, setQuery] = useState("");
  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.applicant_name, r.parent_name, r.class_applied, r.academic_year].some((x) => (x ?? "").toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const start = (page - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);
  const cols = withStatus ? 11 : 10;

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm text-slate-500">Show
          <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
        </label>
        <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
      </div>
      <div className="overflow-x-auto rounded-xl border border-slate-100">
        <table className="w-full min-w-[1000px] text-sm">
          <thead>
            <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
              <th className="px-3 py-3">Id</th><th className="px-3 py-3">Father Name</th><th className="px-3 py-3">Student Name</th>
              {withStatus && <th className="px-3 py-3">Status</th>}
              <th className="px-3 py-3">Create Date</th><th className="px-3 py-3">Follow Up Date</th><th className="px-3 py-3">Session</th><th className="px-3 py-3">Class</th><th className="px-3 py-3">Created By</th><th className="px-3 py-3">Assigned To</th><th className="px-3 py-3">Student Dob</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.length === 0 ? (
              <tr><td colSpan={cols} className="px-3 py-8 text-center text-slate-400">No data available in table</td></tr>
            ) : pageRows.map((r) => {
              const st = status(r.stage);
              return (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-3 py-3 text-ink-700">{r.application_no}</td>
                  <td className="px-3 py-3 font-medium text-ink-800">{r.parent_name ?? "—"}</td>
                  <td className="px-3 py-3 text-slate-700">{r.applicant_name}</td>
                  {withStatus && <td className="px-3 py-3"><span className={`inline-flex rounded px-2.5 py-1 text-xs font-semibold ${st.cls}`}>{st.label}</span></td>}
                  <td className="px-3 py-3 whitespace-nowrap text-ink-700">{fmtDT(r.updated_at)}</td>
                  <td className="px-3 py-3 whitespace-nowrap text-ink-700">{pick(r.notes, "Follow-up")}</td>
                  <td className="px-3 py-3 text-ink-700">{r.academic_year}</td>
                  <td className="px-3 py-3 text-ink-700">{r.class_applied ?? "—"}</td>
                  <td className="px-3 py-3 text-ink-700">{createdBy}</td>
                  <td className="px-3 py-3 text-ink-700">{pick(r.notes, "Assigned")}</td>
                  <td className="px-3 py-3 text-ink-700">{pick(r.notes, "DOB")}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
        <span>Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries</span>
        <div className="flex items-center gap-1">
          <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page === 1} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Previous</button>
          {Array.from({ length: pageCount }, (_, i) => i + 1).slice(Math.max(0, page - 3), page + 2).map((n) => (
            <button key={n} onClick={() => setPage(n)} className={n === page ? "rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white" : "rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50"}>{n}</button>
          ))}
          <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={page === pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Next</button>
        </div>
      </div>
    </>
  );
}

export function AdmissionEnquiryTables({ pageTitle, allTitle }: { pageTitle: string; allTitle: string }) {
  const { activeSchool } = useAuth();
  const createdBy = activeSchool?.school_name ?? "—";
  const q = useQuery({ queryKey: ["admissions", "enquiry-list"], queryFn: () => api.admissions({ limit: 100 }) });
  const all = q.data?.items ?? [];
  const today = new Date().toISOString().slice(0, 10);
  const todays = all.filter((r) => (r.notes ?? "").includes(`Follow-up: ${today}`));

  return (
    <div className="w-full space-y-6">
      <PageTitle>{pageTitle}</PageTitle>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Today&apos;s Followup Admission Enquiry</h2>
        {q.isLoading ? <p className="py-6 text-center text-sm text-slate-400">Loading…</p> : <Table rows={todays} createdBy={createdBy} />}
      </section>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">{allTitle}</h2>
        {q.isLoading ? <p className="py-6 text-center text-sm text-slate-400">Loading…</p>
          : q.isError ? <p className="py-6 text-center text-sm text-red-500">Couldn&apos;t load enquiries.</p>
          : <Table rows={all} createdBy={createdBy} withStatus />}
      </section>
    </div>
  );
}
