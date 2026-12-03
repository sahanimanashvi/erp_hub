"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type ExaminerStatus } from "@skolar/api";
import { Check, X } from "lucide-react";
import { Toast, useToast } from "@staff/components/actions";
import { Badge, Card, EmptyState, ErrorState, PageHeader, Spinner } from "@staff/components/ui";

const TONE: Record<ExaminerStatus, "slate" | "green" | "amber" | "brand"> = { invited: "amber", accepted: "green", declined: "slate", completed: "brand" };

/** The exam duties the college has given this staff member: setting, moderating, examining, evaluating. */
export default function ExamDutiesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const q = useQuery({ queryKey: ["college", "exam-duties"], queryFn: api.myExamDuties });
  const respond = useMutation({
    mutationFn: ({ id, accept }: { id: string; accept: boolean }) => api.respondExamDuty(id, accept),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["college", "exam-duties"] }); notify(`${r.role_label} for ${r.code}: ${r.status}`); },
    onError: (e) => notify(e instanceof ApiClientError ? e.error.message : "Could not answer"),
  });
  const list = q.data ?? [];
  return (
    <div className="space-y-6">
      <PageHeader title="Exam Duties" subtitle="Papers to set, exams to conduct or evaluate. Accept or decline each one so the office can plan." />
      {q.isLoading ? <Spinner /> : q.isError ? <ErrorState message="Your duties could not be loaded." /> : list.length === 0 ? (
        <EmptyState title="No exam duties yet" hint="The principal appoints examiners in College → Examiners." />
      ) : (
        <div className="space-y-3">
          {list.map((d) => (
            <Card key={d.id}>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-brand-700">{d.role_label}</p>
                  <p className="text-base font-bold text-ink-900"><span className="font-mono text-sm">{d.code}</span> {d.title}</p>
                  <p className="text-sm text-slate-500">{d.session} · {d.programme}, semester {d.semester_no}{d.fee ? ` · fee ₹${d.fee.toLocaleString("en-IN")}` : ""}</p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={TONE[d.status]}>{d.status[0]!.toUpperCase() + d.status.slice(1)}</Badge>
                  {d.status !== "completed" && d.status !== "accepted" && (
                    <button type="button" disabled={respond.isPending} onClick={() => respond.mutate({ id: d.id, accept: true })} className="inline-flex h-9 items-center gap-1 rounded-xl bg-brand-600 px-3 text-sm font-semibold text-white hover:bg-brand-700"><Check className="h-4 w-4" /> Accept</button>
                  )}
                  {d.status !== "completed" && d.status !== "declined" && (
                    <button type="button" disabled={respond.isPending} onClick={() => respond.mutate({ id: d.id, accept: false })} className="inline-flex h-9 items-center gap-1 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-600 hover:border-rose-300 hover:text-rose-600"><X className="h-4 w-4" /> Decline</button>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      <Toast message={toast} />
    </div>
  );
}
