"use client";

/**
 * Enquiries — the top of the admissions funnel.
 *
 * Report §4: "Enquiry sorting and funnel tracking — sort admission enquiries and
 * track them stage by stage; this also feeds the data layer."
 *
 * This adds no backend. /api/erp/admissions already models the whole funnel
 * (enquiry -> application -> interview -> offer -> enrolled); an enquiry is simply
 * an application nobody has progressed yet. So this is the early-stage view of
 * that pipeline, and advancing one here issues the same PATCH the Admissions page
 * does — one source of truth, so the two screens cannot disagree.
 */

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  api,
  type AdmissionApplication,
  type AdmissionSource,
  type AdmissionStage,
} from "@skolar/api";
import Link from "@principal/link";
import { ArrowRight, Download, Loader2, Mail, Phone, Plus, Search, Upload, Users } from "lucide-react";
import { Avatar, Button, Card, EmptyState, ErrorState, Spinner, StatCard, statGrid } from "@principal/components/ui";
import { Toast, downloadCsv, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const STAGE_ORDER: AdmissionStage[] = ["enquiry", "application", "interview", "offer", "enrolled"];
const STAGE_LABEL: Record<AdmissionStage, string> = {
  enquiry: "Enquiry",
  application: "Application",
  interview: "Interview",
  offer: "Offer Sent",
  enrolled: "Enrolled",
};
const stageStyles: Record<AdmissionStage, string> = {
  enquiry: "bg-brand-100 text-brand-700",
  application: "bg-blue-100 text-blue-700",
  interview: "bg-amber-100 text-amber-700",
  offer: "bg-pink-100 text-pink-700",
  enrolled: "bg-emerald-100 text-emerald-700",
};
const SOURCE_LABEL: Record<AdmissionSource, string> = {
  website: "Website",
  walk_in: "Walk-in",
  referral: "Referral",
  campaign: "Campaign",
  other: "Other",
};

/** Where an enquiry goes when someone acts on it. Null at the end of the funnel. */
function nextStage(s: AdmissionStage): AdmissionStage | null {
  const i = STAGE_ORDER.indexOf(s);
  // `?? null` because noUncheckedIndexedAccess widens the lookup to include
  // undefined; an unknown stage from the API must fall through to "no action".
  return i >= 0 && i < STAGE_ORDER.length - 1 ? (STAGE_ORDER[i + 1] ?? null) : null;
}

export default function EnquiriesPage() {
  const qc = useQueryClient();
  const [toast, showToast] = useToast();
  const [q, setQ] = useState("");
  const [source, setSource] = useState<"all" | AdmissionSource>("all");
  // The stage the list shows; a funnel card picks it (sheet round 9, BUG-58).
  const [stage, setStage] = useState<"all" | AdmissionStage>("all");

  // Every enquiry, page by page, under the Admission Enquiry list's cache key. It read one page of 100 under its
  // own key, so the counts above and the list below could be of different data.
  const { data, isLoading, isError, error } = useQuery({
    queryKey: ["admissions", "all"],
    queryFn: () => api.admissions(),
  });

  const all: AdmissionApplication[] = data?.items ?? [];

  // Counts across every stage — §4's "track them stage by stage".
  const funnel = useMemo(() => {
    const counts = Object.fromEntries(STAGE_ORDER.map((s) => [s, 0])) as Record<
      AdmissionStage,
      number
    >;
    for (const a of all) if (a.stage in counts) counts[a.stage] += 1;
    return counts;
  }, [all]);

  // The list holds what the cards count: every stage, or the one whose card was picked. It showed only Enquiry
  // and Application, so a board whose enquiries had moved on read "No open enquiries" under cards that counted
  // them (sheet round 9, BUG-58).
  const open = useMemo(() => (stage === "all" ? all : all.filter((a) => a.stage === stage)), [all, stage]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return open.filter((a) => {
      if (source !== "all" && a.source !== source) return false;
      if (!needle) return true;
      return [a.applicant_name, a.parent_name, a.phone, a.email, a.class_applied]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(needle));
    });
  }, [open, q, source]);

  const advance = useMutation({
    mutationFn: ({ id, stage }: { id: string; stage: AdmissionStage }) =>
      api.updateAdmission(id, { stage }),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ["admissions"] });
      showToast(`Moved to ${STAGE_LABEL[v.stage]}`);
    },
    onError: (e: unknown) => showToast(e instanceof Error ? e.message : "Could not update"),
  });

  return (
    <div className="space-y-6">
      <PageTitle>{"Enquiries"}</PageTitle>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-end">
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() =>
              downloadCsv(
                "enquiries.csv",
                ["Name", "Class", "Parent", "Phone", "Email", "Source", "Stage"],
                rows.map((a) => [
                  a.applicant_name,
                  a.class_applied ?? "",
                  a.parent_name ?? "",
                  a.phone ?? "",
                  a.email ?? "",
                  SOURCE_LABEL[a.source] ?? a.source,
                  STAGE_LABEL[a.stage] ?? a.stage,
                ]),
              )
            }
          >
            <Download className="h-4 w-4" /> Export
          </Button>
          {/* Upload Enquiry left the menu for this button (sheet round 9, BUG-57). */}
          <Link href="/admissions/upload-enquiry" className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50">
            <Upload className="h-4 w-4" /> Upload Enquiry
          </Link>
          {/* The one New Enquiry form, not a short form of its own (sheet round 9, BUG-57). */}
          <Link href="/admissions/enquiry/new?back=/enquiries" className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white transition hover:brightness-95">
            <Plus className="h-4 w-4" /> New Enquiry
          </Link>
        </div>
      </div>

      <Card className="p-5">
        <div className="mb-4 flex items-center gap-2 text-sm font-medium text-slate-700">
          <Users className="h-4 w-4 text-brand-600" /> Admission funnel
        </div>
        <div className={statGrid}>
          {STAGE_ORDER.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStage(stage === s ? "all" : s)}
              aria-pressed={stage === s}
              title={stage === s ? "Show every stage" : `Show only ${STAGE_LABEL[s]}`}
              className={`rounded-2xl text-left transition ${stage === s ? "ring-2 ring-brand-500" : "hover:ring-2 hover:ring-brand-200"}`}
            >
              <StatCard label={STAGE_LABEL[s]} value={funnel[s]} />
            </button>
          ))}
        </div>
      </Card>

      <Card className="p-5">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              className={`${inp} pl-9`}
              placeholder="Search name, parent, phone or email"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <select
            className={`${inp} sm:max-w-[190px]`}
            value={stage}
            aria-label="Stage"
            onChange={(e) => setStage(e.target.value as "all" | AdmissionStage)}
          >
            <option value="all">All stages ({all.length})</option>
            {STAGE_ORDER.map((s) => (
              <option key={s} value={s}>
                {STAGE_LABEL[s]} ({funnel[s]})
              </option>
            ))}
          </select>
          <select
            className={`${inp} sm:max-w-[190px]`}
            value={source}
            onChange={(e) => setSource(e.target.value as "all" | AdmissionSource)}
          >
            <option value="all">All sources</option>
            {(Object.keys(SOURCE_LABEL) as AdmissionSource[]).map((s) => (
              <option key={s} value={s}>
                {SOURCE_LABEL[s]}
              </option>
            ))}
          </select>
        </div>

        {isLoading ? (
          <Spinner />
        ) : isError ? (
          <ErrorState
            message={error instanceof Error ? error.message : "Could not load enquiries"}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title={all.length === 0 ? "No enquiries yet" : open.length === 0 ? `No enquiries at ${stage === "all" ? "any stage" : STAGE_LABEL[stage]}` : "Nothing matches that filter"}
            hint={
              all.length === 0
                ? "New enquiries appear here as they are captured from the website, walk-ins or referrals."
                : open.length === 0
                  ? "Pick another stage above."
                  : "Try clearing the search or source filter."
            }
          />
        ) : (
          <div className="hidden overflow-x-auto md:block">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-500">
                  <th className="pb-3 pr-4 font-medium">Applicant</th>
                  <th className="pb-3 pr-4 font-medium">Class</th>
                  <th className="pb-3 pr-4 font-medium">Contact</th>
                  <th className="pb-3 pr-4 font-medium">Source</th>
                  <th className="pb-3 pr-4 font-medium">Stage</th>
                  <th className="pb-3 font-medium">Action</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => {
                  const next = nextStage(a.stage);
                  const busy = advance.isPending && advance.variables?.id === a.id;
                  return (
                    <tr key={a.id} className="border-b border-slate-50 last:border-0">
                      <td className="py-3 pr-4">
                        <div className="flex items-center gap-3">
                          <Avatar name={a.applicant_name} />
                          <div>
                            <div className="font-medium text-ink-900">{a.applicant_name}</div>
                            {a.parent_name && (
                              <div className="text-xs text-slate-500">{a.parent_name}</div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 pr-4 text-ink-700">{a.class_applied ?? "—"}</td>
                      <td className="py-3 pr-4">
                        <div className="space-y-0.5 text-xs text-ink-700">
                          {a.phone && (
                            <div className="flex items-center gap-1.5">
                              <Phone className="h-3 w-3 text-slate-400" /> {a.phone}
                            </div>
                          )}
                          {a.email && (
                            <div className="flex items-center gap-1.5">
                              <Mail className="h-3 w-3 text-slate-400" /> {a.email}
                            </div>
                          )}
                          {!a.phone && !a.email && <span className="text-slate-400">—</span>}
                        </div>
                      </td>
                      <td className="py-3 pr-4 text-ink-700">
                        {SOURCE_LABEL[a.source] ?? a.source}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${
                            stageStyles[a.stage] ?? "bg-slate-100 text-ink-700"
                          }`}
                        >
                          {STAGE_LABEL[a.stage] ?? a.stage}
                        </span>
                      </td>
                      <td className="py-3">
                        {next === "enrolled" && !a.enrolled_student_id ? (
                          // Enrolling makes the student: Start Admission, not a stage label with no student behind it.
                          <Link href={`/admissions/start?enquiry=${a.id}`} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-50">
                            <ArrowRight className="h-3 w-3" /> Admit
                          </Link>
                        ) : next && next !== "enrolled" && (
                          <button
                            disabled={busy}
                            onClick={() => advance.mutate({ id: a.id, stage: next })}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-brand-300 hover:text-brand-700 disabled:opacity-50"
                          >
                            {busy ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <ArrowRight className="h-3 w-3" />
                            )}
                            Move to {STAGE_LABEL[next]}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Same data, card-per-enquiry, for phones. */}
        {!isLoading && !isError && rows.length > 0 && (
          <ul className="space-y-3 md:hidden">
            {rows.map((a) => {
              const next = nextStage(a.stage);
              const busy = advance.isPending && advance.variables?.id === a.id;
              return (
                <li key={a.id} className="rounded-xl border border-slate-100 p-4">
                  <div className="flex items-start gap-3">
                    <Avatar name={a.applicant_name} />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-ink-900">{a.applicant_name}</span>
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${
                            stageStyles[a.stage] ?? "bg-slate-100 text-ink-700"
                          }`}
                        >
                          {STAGE_LABEL[a.stage] ?? a.stage}
                        </span>
                      </div>
                      <div className="mt-1 text-sm text-slate-500">
                        {[a.class_applied, a.parent_name].filter(Boolean).join(" · ") || "—"}
                      </div>
                      <div className="mt-2 space-y-0.5 text-xs text-ink-700">
                        {a.phone && (
                          <div className="flex items-center gap-1.5">
                            <Phone className="h-3 w-3 text-slate-400" /> {a.phone}
                          </div>
                        )}
                        {a.email && (
                          <div className="flex items-center gap-1.5 break-all">
                            <Mail className="h-3 w-3 shrink-0 text-slate-400" /> {a.email}
                          </div>
                        )}
                      </div>
                      <div className="mt-3 flex items-center justify-between gap-2">
                        <span className="text-xs text-slate-400">
                          {SOURCE_LABEL[a.source] ?? a.source}
                        </span>
                        {next === "enrolled" && !a.enrolled_student_id ? (
                          <Link href={`/admissions/start?enquiry=${a.id}`} className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 px-3 py-1.5 text-xs font-medium text-emerald-700">
                            <ArrowRight className="h-3 w-3" /> Admit
                          </Link>
                        ) : next && next !== "enrolled" && (
                          <button
                            disabled={busy}
                            onClick={() => advance.mutate({ id: a.id, stage: next })}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 disabled:opacity-50"
                          >
                            {busy ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <ArrowRight className="h-3 w-3" />
                            )}
                            {STAGE_LABEL[next]}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Toast message={toast} />
    </div>
  );
}
