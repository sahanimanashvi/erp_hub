"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type HostelComplaint, type HostelComplaintCategory, type HostelComplaintPriority } from "@skolar/api";
import { Plus, X } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { btnGhost, btnPrimary, errText, Failed, Field, fmtDay, Heading, inp, Loading, Panel } from "@principal/lib/ledger-ui";

/**
 * Hostel Complaints: a broken fan, a leaking tap, food, security. Each is logged against a room, given a priority
 * and someone to fix it, and closed only with a note of what was done.
 */

const CATEGORIES: HostelComplaintCategory[] = ["maintenance", "electrical", "plumbing", "furniture", "cleanliness", "food", "security", "discipline", "other"];
const NO_ROOM: HostelComplaintCategory[] = ["food", "security", "other", "cleanliness"];
const PRIORITY_STYLE: Record<HostelComplaintPriority, string> = {
  urgent: "bg-rose-50 text-rose-700", high: "bg-amber-50 text-amber-700", normal: "bg-slate-100 text-slate-600", low: "bg-slate-50 text-slate-400",
};

export default function HostelComplaintsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [view, setView] = useState<"open" | "resolved" | "all">("open");
  const q = useQuery({ queryKey: ["hostel", "complaints", view], queryFn: () => api.hostelComplaints(view) });
  const [adding, setAdding] = useState(false);
  const [resolving, setResolving] = useState<HostelComplaint | null>(null);
  const upd = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Parameters<typeof api.updateHostelComplaint>[1] }) => api.updateHostelComplaint(id, body),
    onSuccess: (_d, v) => {
      qc.invalidateQueries({ queryKey: ["hostel"] });
      setResolving(null);
      notify(v.body.status === "resolved" ? "Marked resolved" : "Complaint updated");
    },
    onError: (e) => notify(errText(e, "Could not update the complaint")),
  });
  const items = q.data ?? [];

  return (
    <div className="w-full space-y-5">
      <Heading
        title="Hostel Complaints"
        action={
          <button type="button" onClick={() => setAdding(true)} className={btnPrimary}>
            <Plus className="h-4 w-4" /> Log a complaint
          </button>
        }
      />
      <div className="flex flex-wrap gap-2">
        {([["open", "Open"], ["resolved", "Resolved"], ["all", "All"]] as const).map(([k, l]) => (
          <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={`h-10 rounded-xl border px-4 text-sm font-medium ${view === k ? "border-brand-500 bg-brand-50/50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}>
            {l}
          </button>
        ))}
      </div>
      <Panel>
        {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : items.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">{view === "open" ? "Nothing open." : "No complaints here."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Reported</th>
                  <th className="px-3 py-3">Where</th>
                  <th className="px-3 py-3">Complaint</th>
                  <th className="px-3 py-3">Priority</th>
                  <th className="px-3 py-3">With</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="rounded-r-xl px-3 py-3 text-right">Next</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((c) => (
                  <tr key={c.id}>
                    <td className="whitespace-nowrap px-3 py-2.5">
                      {fmtDay(c.raised_on)}
                      <span className="block text-xs text-slate-400">{c.resolved_on ? `fixed in ${c.days_open} d` : `${c.days_open} d open`}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      {c.room ?? "—"}
                      {c.student && <span className="block text-xs text-slate-400">{c.student}</span>}
                    </td>
                    <td className="max-w-[320px] px-3 py-2.5">
                      <span className="text-xs font-semibold capitalize text-slate-500">{c.category}</span>
                      <span className="block text-ink-800">{c.description}</span>
                      {c.resolution && <span className="block text-xs text-emerald-700">{c.resolution}</span>}
                    </td>
                    <td className="px-3 py-2.5">
                      {c.status === "open" || c.status === "in_progress" ? (
                        <select value={c.priority} onChange={(e) => upd.mutate({ id: c.id, body: { priority: e.target.value as HostelComplaintPriority } })} className={`rounded-md border-0 px-2 py-0.5 text-xs font-medium capitalize ${PRIORITY_STYLE[c.priority]}`} aria-label="Priority">
                          {(["urgent", "high", "normal", "low"] as const).map((p) => <option key={p} value={p}>{p}</option>)}
                        </select>
                      ) : (
                        <span className={`rounded-md px-2 py-0.5 text-xs font-medium capitalize ${PRIORITY_STYLE[c.priority]}`}>{c.priority}</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-slate-600">{c.assigned_to ?? "—"}</td>
                    <td className="px-3 py-2.5 text-xs font-medium capitalize text-slate-600">{c.status.replace("_", " ")}</td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      {c.status === "open" && (
                        <button type="button" onClick={() => upd.mutate({ id: c.id, body: { status: "in_progress" } })} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">Being fixed</button>
                      )}
                      {(c.status === "open" || c.status === "in_progress") && (
                        <button type="button" onClick={() => setResolving(c)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50">Resolved</button>
                      )}
                      {c.status === "resolved" && (
                        <button type="button" onClick={() => upd.mutate({ id: c.id, body: { status: "open" } })} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100">Reopen</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {adding && <NewComplaint onClose={() => setAdding(false)} onDone={() => { setAdding(false); notify("Complaint logged"); qc.invalidateQueries({ queryKey: ["hostel"] }); }} />}
      {resolving && <Resolve c={resolving} pending={upd.isPending} onClose={() => setResolving(null)} onSubmit={(resolution) => upd.mutate({ id: resolving.id, body: { status: "resolved", resolution } })} />}
      <Toast message={toast} />
    </div>
  );
}

function Shell({ title, onClose, children, compact }: { title: string; onClose: () => void; children: React.ReactNode; /** A prompt or a short form: a small centred box. Everything else fills the area beside the sidebar. */ compact?: boolean }) {
  return (
    <div className={compact ? "fixed inset-0 z-50 grid place-items-center bg-slate-900/40 p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/40"} role="dialog" aria-modal="true" aria-label={title}>
      <div className={`overflow-y-auto bg-white p-6 shadow-xl ${compact ? "max-h-[90vh] w-full max-w-lg rounded-2xl" : "h-full w-full"}`}>
        <div className="flex items-start justify-between">
          <h2 className="text-lg font-bold text-ink-900">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Resolve({ c, pending, onClose, onSubmit }: { c: HostelComplaint; pending: boolean; onClose: () => void; onSubmit: (s: string) => void }) {
  const [text, setText] = useState("");
  return (
    <Shell compact title="Mark resolved" onClose={onClose}>
      <p className="mt-1 text-sm text-slate-500">{c.room ? `${c.room} · ` : ""}{c.description}</p>
      <div className="mt-4">
        <Field label="What was done">
          <input value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} placeholder="e.g. Washer replaced" className={inp} />
        </Field>
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Back</button>
        <button type="button" disabled={pending || text.trim().length < 2} onClick={() => onSubmit(text.trim())} className={btnPrimary}>Resolved</button>
      </div>
    </Shell>
  );
}

function NewComplaint({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const rooms = useQuery({ queryKey: ["hostel", "rooms"], queryFn: api.hostelRooms });
  const [f, setF] = useState({ room_id: "", category: "maintenance" as HostelComplaintCategory, description: "", priority: "normal" as HostelComplaintPriority, assigned_to: "" });
  const [err, setErr] = useState("");
  const save = useMutation({
    mutationFn: () => api.raiseHostelComplaint({ ...f, room_id: f.room_id || null, description: f.description.trim(), assigned_to: f.assigned_to.trim() || null }),
    onSuccess: onDone,
    onError: (e) => setErr(errText(e, "Could not log the complaint")),
  });
  const needsRoom = !NO_ROOM.includes(f.category);
  return (
    <Shell title="Log a complaint" onClose={onClose}>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <Field label="Kind">
          <select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as HostelComplaintCategory })} className={`${inp} capitalize`}>
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
        <Field label={needsRoom ? "Room" : "Room (if any)"}>
          <select value={f.room_id} onChange={(e) => setF({ ...f, room_id: e.target.value })} className={inp}>
            <option value="">{needsRoom ? "Choose…" : "Not one room"}</option>
            {(rooms.data?.rooms ?? []).map((r) => <option key={r.id} value={r.id}>{r.block} · Room {r.room_no}</option>)}
          </select>
        </Field>
        <div className="sm:col-span-2">
          <Field label="What is wrong">
            <textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={2000} rows={3} className={inp} />
          </Field>
        </div>
        <Field label="Priority">
          <select value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as HostelComplaintPriority })} className={`${inp} capitalize`}>
            {(["urgent", "high", "normal", "low"] as const).map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </Field>
        <Field label="Given to">
          <input value={f.assigned_to} onChange={(e) => setF({ ...f, assigned_to: e.target.value })} maxLength={120} placeholder="e.g. Electrician" className={inp} />
        </Field>
      </div>
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={save.isPending || f.description.trim().length < 3 || (needsRoom && !f.room_id)} onClick={() => save.mutate()} className={btnPrimary}>Log it</button>
      </div>
    </Shell>
  );
}
