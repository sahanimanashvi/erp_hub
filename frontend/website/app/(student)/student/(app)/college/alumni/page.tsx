"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError } from "@skolar/api";
import { AlumnusFields, fromAlumnusValue, toAlumnusValue, type AlumnusValue } from "@skolar/ui";
import { Card } from "@student/components/ui";

/** A graduate's alumni record: what they do now and how the college may reach them. */
export default function MyAlumniRecordPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["alumni", "me"], queryFn: api.myAlumniRecord, retry: false });
  const [v, setV] = useState<AlumnusValue | null>(null);
  useEffect(() => { if (q.data?.record) setV(toAlumnusValue(q.data.record)); }, [q.data]);
  const m = useMutation({ mutationFn: () => api.saveMyAlumniRecord(fromAlumnusValue(v!)), onSuccess: () => qc.invalidateQueries({ queryKey: ["alumni"] }) });
  const r = q.data?.record;
  return (
    <>
      <div className="mb-6">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900">Alumni</h1>
        <p className="mt-1 text-sm text-slate-500">Tell the college what you are doing now, and whether it may contact you about alumni events, mentoring and placements.</p>
      </div>
      {q.isLoading ? <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p></Card>
        : q.isError ? <Card><p className="py-12 text-center text-sm text-slate-500">{q.error instanceof ApiClientError ? q.error.error.message : "Your record could not be loaded."}</p></Card>
        : !q.data?.graduated ? <Card><p className="py-12 text-center text-sm text-slate-500">Your alumni record opens when your batch graduates.</p></Card>
        : r && v && (
          <Card>
            <p className="mb-4 text-sm text-slate-600">{r.programme} · {r.batch} · graduated {r.graduated}</p>
            <AlumnusFields value={v} onChange={setV} self />
            {m.isError && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{m.error instanceof ApiClientError ? m.error.error.message : "Could not save"}</p>}
            {m.isSuccess && !m.isPending && <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-700">Saved. Thank you for keeping in touch.</p>}
            <div className="mt-4 flex justify-end">
              <button type="button" disabled={m.isPending} onClick={() => m.mutate()} className="h-10 rounded-xl bg-brand-600 px-5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">Save</button>
            </div>
          </Card>
        )}
    </>
  );
}
