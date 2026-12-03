"use client";

/**
 * Message Reports.
 *
 * A parent, student or member of staff can report the other person in a 1:1
 * chat (Messages > Report), one message or the chat as a whole. The report comes
 * here and rings the principal's bell. This is the "someone acts on reports"
 * half of Apple's App Review guideline 1.2; block is the other half, and lives
 * in Messages itself.
 *
 * The messages shown are the copy kept when the report was made, so an edit or
 * a delete afterwards does not hide them. Only principals can open this page
 * and its API (comm-service message_reports), not teachers, who could otherwise
 * read reports made about themselves.
 */

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, apiFetch, fetchAllPages, MESSAGE_REPORT_REASONS, type MessageReport, type Page } from "@skolar/api";
import { Check, Flag, RotateCcw, X } from "lucide-react";
import { FilterBar, FilterSearch, FilterSelect, Pager } from "@skolar/ui";
import { useClampedOffset } from "@principal/lib/ops-filters";
import { Card, EmptyState, ErrorState, Spinner, StatCard, statGrid } from "@principal/components/ui";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { Toast, useToast } from "@principal/components/actions";

const PER = 20;

const STATUS_OPTIONS = [
  { value: "open", label: "Open" },
  { value: "reviewed", label: "Reviewed" },
  { value: "dismissed", label: "Dismissed" },
];

const STATUS_STYLE: Record<string, string> = {
  open: "bg-amber-100 text-amber-700",
  reviewed: "bg-emerald-100 text-emerald-700",
  dismissed: "bg-slate-100 text-ink-700",
};

const REASON_LABEL = Object.fromEntries(MESSAGE_REPORT_REASONS.map((r) => [r.value, r.label]));

function when(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function person(name: string | null, role: string | null): string {
  return [name || "A school member", role].filter(Boolean).join(", ");
}

export default function MessageReportsPage() {
  const qc = useQueryClient();
  const [toast, showToast] = useToast();
  const [q, setQ] = useState("");
  // Open first: that is the queue someone has to work through.
  const [status, setStatus] = useState("open");
  const [notes, setNotes] = useState<Record<string, string>>({});

  const reports = useQuery({
    queryKey: ["message-reports", "all"],
    queryFn: () => fetchAllPages<MessageReport>((l, o) => apiFetch<Page<MessageReport>>(`/api/comm/message-reports?limit=${l}&offset=${o}`)),
  });
  const all = reports.data?.items ?? [];
  const count = (s: string) => all.filter((r) => r.status === s).length;

  const needle = q.trim().toLowerCase();
  const rows = all.filter((r) => {
    if (status && r.status !== status) return false;
    if (!needle) return true;
    return [r.reported_name, r.reporter_name, r.note, ...r.evidence.map((e) => e.body)]
      .some((t) => (t ?? "").toLowerCase().includes(needle));
  });
  const activeFilters = [q, status !== "open" ? status : ""].filter(Boolean).length;
  const [offset, setOffset] = useClampedOffset(rows.length, PER, [q, status].join("|"));
  const pageRows = rows.slice(offset, offset + PER);

  const resolve = useMutation({
    mutationFn: ({ id, next }: { id: string; next: "open" | "reviewed" | "dismissed" }) =>
      api.resolveMessageReport(id, next, notes[id]),
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ["message-reports"] });
      showToast(v.next === "reviewed" ? "Marked reviewed" : v.next === "dismissed" ? "Dismissed" : "Opened again");
    },
    onError: (e: unknown) => showToast(e instanceof Error ? e.message : "Could not update"),
  });

  return (
    <div className="space-y-6">
      <PageTitle>{"Message Reports"}</PageTitle>

      <div className={statGrid}>
        {[
          { label: "Open", value: count("open") },
          { label: "Reviewed", value: count("reviewed") },
          { label: "Dismissed", value: count("dismissed") },
          { label: "Total received", value: all.length },
        ].map((k) => <StatCard key={k.label} label={k.label} value={k.value} />)}
      </div>

      <Card className="p-4 sm:p-5">
        <div className="mb-4">
          <FilterBar active={activeFilters} onClear={() => { setQ(""); setStatus("open"); }}>
            <FilterSearch value={q} onChange={setQ} placeholder="Search by name, note or message" />
            <FilterSelect label="Status" value={status} onChange={setStatus} options={STATUS_OPTIONS} allLabel="All statuses" />
          </FilterBar>
        </div>

        {reports.isLoading ? (
          <Spinner />
        ) : reports.isError ? (
          <ErrorState message={reports.error instanceof Error ? reports.error.message : "Could not load reports"} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={all.length === 0 ? "No reports" : status === "open" && !needle ? "No open reports" : "Nothing matches that filter"}
            hint={all.length === 0
              ? "When someone reports a message in Messages, it appears here and on your bell."
              : "Try another status, or clear the search."}
          />
        ) : (
          <div className="space-y-3">
            {pageRows.map((r) => {
              const busy = resolve.isPending && resolve.variables?.id === r.id;
              return (
                <div key={r.id} className="space-y-3 rounded-xl border border-slate-100 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <Flag className="h-4 w-4 text-amber-600" />
                    <span className="font-medium text-ink-900">{person(r.reported_name, r.reported_role)}</span>
                    <span className="inline-flex rounded-full bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-700">
                      {REASON_LABEL[r.reason] ?? r.reason}
                    </span>
                    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium capitalize ${STATUS_STYLE[r.status] ?? "bg-slate-100 text-ink-700"}`}>
                      {r.status}
                    </span>
                    {r.prior_reports > 0 && (
                      <span className="text-xs font-medium text-rose-600">
                        Reported {r.prior_reports} time{r.prior_reports === 1 ? "" : "s"} before
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    Reported by {person(r.reporter_name, r.reporter_role)} on {when(r.created_at)},
                    {r.message_id ? " about one message." : " about the chat."}
                  </p>
                  {r.note && <p className="text-sm text-ink-700">&ldquo;{r.note}&rdquo;</p>}

                  {/* The copy kept at report time. */}
                  <div className="space-y-1.5 rounded-lg bg-slate-50 p-3">
                    {r.evidence.length === 0 ? (
                      <p className="text-xs text-slate-400">No message text was kept with this report.</p>
                    ) : r.evidence.map((e) => {
                      const theirs = e.sender_id === r.reported_user_id;
                      const reported = r.message_id === e.message_id;
                      return (
                        <div key={e.message_id} className={`rounded-lg px-3 py-2 text-sm ${reported ? "border border-amber-300 bg-white" : theirs ? "bg-white" : "bg-slate-100"}`}>
                          <p className="text-[11px] font-semibold text-slate-500">
                            {theirs ? r.reported_name || "Reported person" : r.reporter_name || "Reporter"} · {when(e.created_at)}
                          </p>
                          <p className="whitespace-pre-wrap break-words text-ink-800">{e.body || "(a photo or file)"}</p>
                        </div>
                      );
                    })}
                  </div>

                  {r.status === "open" ? (
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                      <input
                        value={notes[r.id] ?? ""}
                        onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value.slice(0, 1000) }))}
                        placeholder="What you did (optional, kept with the report)"
                        className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-1.5 text-sm outline-none focus:border-brand-400"
                      />
                      <div className="flex shrink-0 gap-2">
                        <button
                          disabled={busy}
                          onClick={() => resolve.mutate({ id: r.id, next: "reviewed" })}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" /> Reviewed
                        </button>
                        <button
                          disabled={busy}
                          onClick={() => resolve.mutate({ id: r.id, next: "dismissed" })}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-ink-700 hover:border-slate-300 disabled:opacity-50"
                        >
                          <X className="h-3.5 w-3.5" /> Dismiss
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        {r.status === "reviewed" ? "Reviewed" : "Dismissed"} {when(r.resolved_at)}
                        {r.resolution_note ? `: ${r.resolution_note}` : ""}
                      </span>
                      <button
                        disabled={busy}
                        onClick={() => resolve.mutate({ id: r.id, next: "open" })}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 font-semibold text-ink-700 hover:border-slate-300 disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> Open again
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            <Pager offset={offset} limit={PER} total={rows.length} onOffset={setOffset} />
          </div>
        )}
      </Card>

      <Toast message={toast} />
    </div>
  );
}
