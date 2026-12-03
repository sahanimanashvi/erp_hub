"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, X } from "lucide-react";
import { api, type TransportRequest } from "@skolar/api";
import { Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";

const STATUS = {
  pending: "bg-amber-50 text-amber-700",
  approved: "bg-emerald-50 text-emerald-700",
  declined: "bg-slate-100 text-slate-600",
} as const;

/**
 * Families' transport requests (Parent BUG-084): change of stop, or stop using
 * school transport, from a date. Approving one does it (the stop moves, or the
 * child leaves the route); declining says why. The family is told either way.
 */
export default function TransportRequestsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [filter, setFilter] = useState<"pending" | "">("pending");
  const [declining, setDeclining] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const q = useQuery({ queryKey: ["transport-requests", filter], queryFn: () => api.transportRequests(filter || undefined) });
  const decide = useMutation({
    mutationFn: (v: { id: string; status: "approved" | "declined"; note?: string }) => api.decideTransportRequest(v.id, { status: v.status, note: v.note }),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["transport-requests"] });
      setDeclining(null); setNote("");
      notify(v.status === "approved" ? "Approved; the family has been told" : "Declined; the family has been told");
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't save that decision."),
  });
  const rows: TransportRequest[] = q.data ?? [];
  const fmt = (d?: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" }) : "");

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Transport Requests"}</PageTitle>
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-base font-bold text-ink-900">Requests from families</h2>
            <p className="text-xs text-slate-500">Approving one changes the child&apos;s stop, or takes them off the route. Bills already raised are not cancelled; cancel those in Billing if they should not pay.</p>
          </div>
          <div className="flex gap-1">
            {([["pending", "Waiting"], ["", "All"]] as const).map(([k, l]) => (
              <button key={l} type="button" onClick={() => setFilter(k)} className={`rounded-full px-3 py-1 text-xs font-semibold ${filter === k ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600"}`}>{l}</button>
            ))}
          </div>
        </div>
        {q.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : q.isError ? (
          <p className="py-10 text-center text-sm text-rose-600">Couldn&apos;t load the requests.</p>
        ) : rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-slate-400">{filter ? "Nothing waiting." : "No requests yet."}</p>
        ) : (
          <ul className="divide-y divide-slate-50">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-start justify-between gap-3 py-3.5">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink-800">{r.student_name} · {r.kind_label}</p>
                  <p className="text-xs text-slate-500">
                    {r.route_name ? `Route ${r.route_name}` : ""}
                    {r.kind === "change_stop" ? ` · from ${r.current_stop ?? "no stop"} to ${r.new_stop}` : ""} · from {fmt(r.from_date)}
                  </p>
                  <p className="mt-1 text-sm text-ink-700">{r.reason}</p>
                  {r.decision_note && <p className="mt-1 text-xs text-slate-500">Office: {r.decision_note}</p>}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${STATUS[r.status] ?? STATUS.pending}`}>{r.status === "pending" ? "waiting" : r.status}</span>
                  {r.status === "pending" && declining !== r.id && (
                    <>
                      <button type="button" onClick={() => decide.mutate({ id: r.id, status: "approved" })} disabled={decide.isPending} className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"><Check className="h-3.5 w-3.5" /> Approve</button>
                      <button type="button" onClick={() => { setDeclining(r.id); setNote(""); }} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-ink-700 hover:bg-slate-50"><X className="h-3.5 w-3.5" /> Decline</button>
                    </>
                  )}
                </div>
                {declining === r.id && (
                  <div className="flex w-full flex-wrap items-center gap-2">
                    <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Why (the family sees this)" className="h-9 min-w-[16rem] flex-1 rounded-lg border border-slate-200 px-3 text-sm" />
                    <button type="button" onClick={() => decide.mutate({ id: r.id, status: "declined", note: note.trim() || undefined })} disabled={decide.isPending} className="h-9 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white disabled:opacity-50">Decline</button>
                    <button type="button" onClick={() => setDeclining(null)} className="h-9 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-ink-700">Cancel</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
      <Toast message={toast} />
    </div>
  );
}
