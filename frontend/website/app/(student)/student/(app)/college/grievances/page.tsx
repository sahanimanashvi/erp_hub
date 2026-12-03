"use client";

import { useState } from "react";
import { Loader2, Plus } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiClientError, type CollegeGrievance } from "@skolar/api";
import { GRIEVANCE_STATUS, GrievanceThread, type DeskGrievance } from "@skolar/ui";
import { Card } from "@student/components/ui";

const err = (e: unknown, f: string) => (e instanceof ApiClientError ? e.error.message : f);
const day = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const inp = "w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** A student's grievances: lodge one with the grievance committee, follow it, answer, and accept or appeal the outcome. */
export default function MyGrievancesPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["grievances", "mine"], queryFn: api.myGrievances, retry: false });
  const [lodging, setLodging] = useState(false);
  const d = q.data;
  return (
    <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink-900">Grievances</h1>
          <p className="mt-1 text-sm text-slate-500">Raise a concern with the college&apos;s Student Grievance Redressal Committee{d ? `, which answers within ${d.response_days} days` : ""}.</p>
        </div>
        {d && !lodging && <button type="button" onClick={() => setLodging(true)} className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700"><Plus className="h-4 w-4" /> New grievance</button>}
      </div>
      {q.isLoading ? <Card><p className="flex items-center justify-center gap-2 py-16 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p></Card>
        : q.isError ? <Card><p className="py-12 text-center text-sm text-slate-500">{err(q.error, "Grievances could not be loaded.")}</p></Card>
        : d && (
          <div className="space-y-4">
            {lodging && <LodgeForm categories={d.categories} onClose={() => setLodging(false)} onDone={() => { setLodging(false); qc.invalidateQueries({ queryKey: ["grievances"] }); }} />}
            {d.grievances.length === 0 && !lodging ? <Card><p className="py-12 text-center text-sm text-slate-500">You have not raised a grievance.</p></Card>
              : d.grievances.map((g) => <GrievanceCard key={g.id} g={g} onChange={() => qc.invalidateQueries({ queryKey: ["grievances"] })} />)}
          </div>
        )}
    </>
  );
}

function LodgeForm({ categories, onClose, onDone }: { categories: Array<{ key: string; label: string }>; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ category: "", subject: "", description: "" });
  const m = useMutation({ mutationFn: () => api.lodgeGrievance({ ...f, subject: f.subject.trim(), description: f.description.trim() }), onSuccess: onDone });
  return (
    <Card>
      <h2 className="mb-3 text-base font-bold text-ink-900">New grievance</h2>
      <div className="space-y-3">
        <label className="block"><span className="mb-1 block text-sm font-medium text-ink-700">About</span>
          <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} className={`${inp} h-11`}>
            <option value="">Choose…</option>{categories.map((c) => <option key={c.key} value={c.key}>{c.label}</option>)}
          </select></label>
        <label className="block"><span className="mb-1 block text-sm font-medium text-ink-700">Subject</span>
          <input value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} maxLength={200} placeholder="Internal marks missing for CO101" className={`${inp} h-11`} /></label>
        <label className="block"><span className="mb-1 block text-sm font-medium text-ink-700">What happened <span className="font-normal text-slate-400">· at least 20 characters</span></span>
          <textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} rows={5} maxLength={5000} className={inp} /></label>
        {m.isError && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err(m.error, "Could not submit")}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="h-10 rounded-xl border border-slate-200 px-4 text-sm font-semibold text-slate-600">Cancel</button>
          <button type="button" disabled={!f.category || f.subject.trim().length < 5 || f.description.trim().length < 20 || m.isPending} onClick={() => m.mutate()}
            className="h-10 rounded-xl bg-brand-600 px-4 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50">Submit</button>
        </div>
      </div>
    </Card>
  );
}

function GrievanceCard({ g, onChange }: { g: CollegeGrievance; onChange: () => void }) {
  const [text, setText] = useState("");
  const [appealing, setAppealing] = useState(false);
  const run = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: () => { setText(""); setAppealing(false); onChange(); } });
  const s = GRIEVANCE_STATUS[g.status];
  const decided = g.status === "resolved" || g.status === "rejected";
  return (
    <Card>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-mono text-xs text-slate-500">{g.ref_no} · {g.category_label}</p>
          <h2 className="text-base font-bold text-ink-900">{g.subject}</h2>
          <p className="text-xs text-slate-500">Lodged {day(g.lodged_on)}{["submitted", "under_review", "appealed"].includes(g.status) ? ` · response due ${day(g.due_on)}` : ""}</p>
        </div>
        <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${s.tone}`}>{s.label}</span>
      </div>
      <GrievanceThread g={g as DeskGrievance} />
      {run.isError && <p className="mt-3 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{err(run.error, "That did not work")}</p>}
      {g.status !== "closed" && (
        <div className="mt-4 space-y-2 border-t border-slate-100 pt-3">
          <textarea value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={3000} aria-label={appealing ? "Why you appeal" : "Your reply"}
            placeholder={appealing ? "Why the outcome is not right (at least 10 characters)" : "Reply to the committee"} className={inp} />
          <div className="flex flex-wrap gap-2">
            {!appealing && <button type="button" disabled={run.isPending || text.trim().length < 2} onClick={() => run.mutate(() => api.grievanceReply(g.id, text.trim()))}
              className="h-9 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-ink-800 disabled:opacity-50">Send</button>}
            {decided && !appealing && <button type="button" disabled={run.isPending} onClick={() => run.mutate(() => api.acceptGrievanceOutcome(g.id))}
              className="h-9 rounded-xl bg-emerald-600 px-3 text-sm font-semibold text-white disabled:opacity-50">Accept the outcome</button>}
            {decided && !g.appeal_reason && !appealing && <button type="button" onClick={() => setAppealing(true)} className="h-9 rounded-xl border border-rose-200 px-3 text-sm font-semibold text-rose-700">Appeal</button>}
            {appealing && <>
              <button type="button" disabled={run.isPending || text.trim().length < 10} onClick={() => run.mutate(() => api.appealGrievance(g.id, text.trim()))}
                className="h-9 rounded-xl bg-rose-600 px-3 text-sm font-semibold text-white disabled:opacity-50">Submit appeal</button>
              <button type="button" onClick={() => setAppealing(false)} className="h-9 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-slate-600">Cancel</button>
            </>}
          </div>
        </div>
      )}
    </Card>
  );
}
