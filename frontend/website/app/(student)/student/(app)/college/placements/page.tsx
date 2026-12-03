"use client";

import { Briefcase, Loader2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type ApplicationStatus } from "@skolar/api";
import { Card } from "@student/components/ui";

const STATUS: Record<ApplicationStatus, { label: string; tone: string }> = {
  applied: { label: "Applied", tone: "bg-slate-100 text-slate-700" }, shortlisted: { label: "Shortlisted", tone: "bg-amber-50 text-amber-700" },
  selected: { label: "Selected", tone: "bg-emerald-50 text-emerald-700" }, rejected: { label: "Not selected", tone: "bg-rose-50 text-rose-700" },
  withdrawn: { label: "Withdrawn", tone: "bg-slate-100 text-slate-500" },
};
const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const err = (e: unknown, f: string) => (e instanceof ApiClientError ? e.error.message : f);

/** Placement drives the student may apply to, and how their applications stand. */
export default function PlacementsPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["placements", "mine"], queryFn: api.myPlacements, retry: false });
  const act = useMutation({
    mutationFn: ({ id, apply }: { id: string; apply: boolean }) => (apply ? api.applyToDrive(id) : api.withdrawFromDrive(id)),
    onSettled: () => qc.invalidateQueries({ queryKey: ["placements"] }),
  });
  const d = q.data;
  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Placements</h1>
        <p className="mt-1 text-sm text-slate-500">Companies recruiting from your college. Apply to the drives you are eligible for, and follow your applications.</p>
      </div>
      {q.isLoading ? (
        <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading placements…</p></Card>
      ) : q.isError ? (
        <Card><p className="py-12 text-center text-sm text-slate-500">{err(q.error, "Placements could not be loaded.")}</p></Card>
      ) : d && (
        <div className="space-y-4">
          {d.me.programme && <p className="text-sm text-slate-600">{d.me.programme} · {d.me.batch} · CGPA <b className="text-ink-900">{d.me.cgpa?.toFixed(2) ?? "—"}</b> · {d.me.backlogs} backlog{d.me.backlogs === 1 ? "" : "s"}</p>}
          {act.isError && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err(act.error, "That did not work.")}</p>}
          {d.drives.length === 0 ? <Card><p className="py-12 text-center text-sm text-slate-500">No drives are open right now.</p></Card> : d.drives.map((x) => {
            const a = x.application;
            const active = a && a.status !== "withdrawn";
            return (
              <Card key={x.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex min-w-0 gap-3">
                    <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700"><Briefcase className="h-5 w-5" /></div>
                    <div className="min-w-0">
                      <p className="text-base font-bold text-ink-900">{x.company} · {x.role}</p>
                      <p className="text-sm text-slate-600">{[x.ctc_lpa ? `${x.ctc_lpa} LPA` : null, x.location, x.drive_date ? `on ${day(x.drive_date)}` : null, x.apply_by ? `apply by ${day(x.apply_by)}` : null].filter(Boolean).join(" · ")}</p>
                      {x.description && <p className="mt-1 line-clamp-2 text-sm text-slate-500">{x.description}</p>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {a && <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS[a.status].tone}`}>{STATUS[a.status].label}{a.status === "selected" && a.offer_ctc_lpa ? ` · ${a.offer_ctc_lpa} LPA` : ""}</span>}
                    {active && (a.status === "applied" || a.status === "shortlisted") && (
                      <button type="button" disabled={act.isPending} onClick={() => act.mutate({ id: x.id, apply: false })} className="h-9 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-600 hover:border-rose-300 hover:text-rose-600">Withdraw</button>
                    )}
                    {!active && (x.eligible
                      ? <button type="button" disabled={act.isPending} onClick={() => act.mutate({ id: x.id, apply: true })} className="h-9 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700">Apply</button>
                      : <span className="text-xs text-slate-500">{x.reason}</span>)}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </>
  );
}
