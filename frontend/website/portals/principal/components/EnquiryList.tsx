"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Trash2, Search, Plus, UserPlus, X } from "lucide-react";
import Link from "@principal/link";
import { api, type AdmissionApplication } from "@skolar/api";
import { Card, PageHeader, Spinner, EmptyState, ErrorState, StatCard, StatsBar } from "@principal/components/ui";
import { ConfirmModal } from "@principal/components/actions";

const STAGE_STYLE: Record<string, string> = {
  enquiry: "bg-sky-50 text-sky-700",
  application: "bg-brand-50 text-brand-700",
  interview: "bg-amber-50 text-amber-700",
  offer: "bg-emerald-50 text-emerald-700",
  enrolled: "bg-brand-50 text-brand-700",
};
const STAGES = ["enquiry", "application", "interview", "offer", "enrolled"];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const inp = "rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-sm text-ink-800 outline-none focus:border-brand-400 focus:bg-white";
const fmtDate = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "—");
/** Digits only, so "98222 00001" matches "9822200001". */
const digits = (s: string) => s.replace(/\D/g, "");

/** Lists admission enquiries/applications (optionally scoped to one stage) with
 * search (applicant, parent, phone, enquiry number, email), status / source /
 * date-range filters, a per-row delete and a "Convert to admission" action that
 * opens the Start Admission form pre-filled from the enquiry.
 * Backed by the real admissions pipeline (/api/erp/admissions). */
export function EnquiryList({
  title, stage,
}: { title: string; stage?: string }) {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [stageF, setStageF] = useState("all");
  const [sourceF, setSourceF] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [delRow, setDelRow] = useState<AdmissionApplication | null>(null);

  const listQ = useQuery({
    queryKey: ["admissions", stage ?? "all"],
    queryFn: () => api.admissions(stage ? { stage, limit: 100 } : { limit: 100 }),
  });
  const rows = useMemo(() => listQ.data?.items ?? [], [listQ.data]);

  const del = useMutation({
    mutationFn: (id: string) => api.deleteAdmission(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["admissions"] }); qc.invalidateQueries({ queryKey: ["admissions-summary"] }); setDelRow(null); },
  });

  // Sources actually in use (built-ins + any school-defined Enquiry Source).
  const sources = useMemo(() => [...new Set(rows.map((r) => r.source))].sort(), [rows]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    // Phone matching is by digits, but ONLY when the query is itself a phone
    // number (digits plus the usual separators). Stripping the letters out of
    // "QA-ENQ-005" left a bare "005" that matched every phone containing it,
    // so searching an enquiry number returned unrelated enquiries too.
    const sd = /^[\d\s+()-]+$/.test(s) ? digits(s) : "";
    const fromT = from ? new Date(from).getTime() : null;
    const toT = to ? new Date(to).getTime() + 86_399_999 : null; // inclusive of the "to" day
    return rows.filter((r) => {
      if (stageF !== "all" && r.stage !== stageF) return false;
      if (sourceF !== "all" && r.source !== sourceF) return false;
      const created = new Date(r.created_at ?? r.updated_at ?? 0).getTime();
      if (fromT !== null && created < fromT) return false;
      if (toT !== null && created > toT) return false;
      if (!s) return true;
      const text = `${r.applicant_name} ${r.parent_name ?? ""} ${r.application_no} ${r.email ?? ""} ${r.class_applied ?? ""} ${r.source}`.toLowerCase();
      if (text.includes(s)) return true;
      return sd.length >= 3 && digits(r.phone ?? "").includes(sd);
    });
  }, [rows, q, stageF, sourceF, from, to]);

  const activeFilters = [stageF !== "all", sourceF !== "all", !!from, !!to, !!q.trim()].filter(Boolean).length;
  const clear = () => { setQ(""); setStageF("all"); setSourceF("all"); setFrom(""); setTo(""); };

  if (listQ.isLoading) return <Spinner />;
  if (listQ.isError) return <ErrorState message={`Could not load ${title}.`} />;

  const enquiries = rows.filter((r) => r.stage === "enquiry").length;
  const enrolled = rows.filter((r) => r.stage === "enrolled").length;
  const kpis = [
    { label: `Total ${title}`, value: rows.length },
    { label: "At enquiry", value: enquiries },
    { label: "Enrolled", value: enrolled },
  ];

  return (
    <>
      <PageHeader title={title} />
      <StatsBar
        actions={
          <Link href="/admissions/enquiry/new" className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">
            <Plus className="h-4 w-4" /> New Enquiry
          </Link>
        }
      >
        {kpis.map((k) => <StatCard key={k.label} label={k.label} value={k.value} />)}
      </StatsBar>

      <Card className="mt-6 p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <h2 className="font-semibold text-ink-900">{title} list <span className="text-sm font-normal text-slate-400" data-testid="enquiry-count">· {filtered.length} of {rows.length}</span></h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name, phone, enquiry no…" aria-label="Search enquiries" className={`${inp} w-52 pl-8`} />
            </div>
            {!stage && (
              <select value={stageF} onChange={(e) => setStageF(e.target.value)} aria-label="Status" className={inp}>
                <option value="all">All statuses</option>
                {STAGES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}
              </select>
            )}
            <select value={sourceF} onChange={(e) => setSourceF(e.target.value)} aria-label="Source" className={inp}>
              <option value="all">All sources</option>
              {sources.map((s) => <option key={s} value={s}>{cap(s.replace(/_/g, " "))}</option>)}
            </select>
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" className={inp} />
            <span className="text-xs text-slate-400">to</span>
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" className={inp} />
            {activeFilters > 0 && (
              <button type="button" onClick={clear} className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold text-slate-500 hover:bg-slate-100"><X className="h-3.5 w-3.5" /> Clear</button>
            )}
          </div>
        </div>
        {filtered.length === 0 ? (
          <EmptyState title={rows.length === 0 ? "No enquiries yet" : "No matches"} hint={rows.length === 0 ? "Add one from “New Enquiry”." : "Try a different search or clear the filters."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[960px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  {["Enquiry No", "Applicant", "Class", "Parent", "Phone", "Source", "Stage", "Date"].map((c) => <th key={c} className="px-5 py-3 font-semibold">{c}</th>)}
                  {/* Labelled, not blank: convert + delete live here and an
                      unnamed column reads as padding, so the actions go unnoticed. */}
                  <th className="px-5 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((r) => {
                  const converted = r.stage === "enrolled" || !!r.enrolled_student_id;
                  return (
                    <tr key={r.id} className="hover:bg-slate-50/50" data-testid="enquiry-row">
                      <td className="px-5 py-3 font-mono text-xs text-ink-700">{r.application_no}</td>
                      <td className="px-5 py-3 font-semibold text-ink-800">{r.applicant_name}</td>
                      <td className="px-5 py-3 text-ink-700">{r.class_applied ?? "—"}</td>
                      <td className="px-5 py-3 text-ink-700">{r.parent_name ?? "—"}</td>
                      <td className="px-5 py-3 text-ink-700">{r.phone ?? "—"}</td>
                      <td className="px-5 py-3 capitalize text-ink-700">{r.source.replace(/_/g, " ")}</td>
                      <td className="px-5 py-3">
                        <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${STAGE_STYLE[r.stage] ?? "bg-slate-100 text-slate-500"}`}>{converted ? "Converted" : cap(r.stage)}</span>
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-ink-700">{fmtDate(r.created_at ?? r.updated_at)}</td>
                      <td className="px-5 py-3 text-right">
                        <div className="flex items-center justify-end gap-1">
                          {converted ? (
                            r.enrolled_student_id ? <Link href={`/students/${r.enrolled_student_id}`} className="rounded-lg px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">View student</Link> : null
                          ) : (
                            <Link href={`/admissions/start?enquiry=${r.id}`} title="Convert to admission" className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50"><UserPlus className="h-3.5 w-3.5" /> Convert</Link>
                          )}
                          <button onClick={() => setDelRow(r)} title="Delete" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-500"><Trash2 className="h-4 w-4" /></button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {delRow && (
        <ConfirmModal
          title="Delete enquiry"
          message={`Delete the enquiry for ${delRow.applicant_name}? ${delRow.stage === "enrolled" ? "The enrolled student is kept — only this application record is removed." : "This removes the application record."}`}
          confirmLabel={del.isPending ? "Deleting…" : "Delete"}
          tone="danger"
          onClose={() => setDelRow(null)}
          onConfirm={() => del.mutate(delRow.id)}
        />
      )}
    </>
  );
}
