"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Loader2, Send } from "lucide-react";

/**
 * The grievance committee's desk: open grievances first, each with its conversation and the committee's actions
 * (acknowledge, assign, reply, resolve, reject). Used by the principal portal and by committee members in the staff
 * portal. Loading and acting are passed in, so this package needs no API client; the thread is also used on its own
 * by the student's page.
 */

export type DeskStatus = "submitted" | "under_review" | "resolved" | "rejected" | "appealed" | "closed";
export interface DeskUpdate { by: string | null; by_role: "student" | "committee"; message: string | null; status: DeskStatus | null; at: string }
export interface DeskGrievance {
  id: string; ref_no: string; student: string; programme: string | null; batch: string | null; category_label: string; subject: string; description: string;
  status: DeskStatus; assigned_staff_id: string | null; assigned_to: string | null; due_on: string; overdue: boolean; resolution: string | null;
  appeal_reason: string | null; lodged_on: string; days_open: number; updates: DeskUpdate[] | null;
}
type ActBody = { action: "acknowledge" | "assign" | "resolve" | "reject"; staff_id?: string | null; message?: string | null };

export const GRIEVANCE_STATUS: Record<DeskStatus, { label: string; tone: string }> = {
  submitted: { label: "New", tone: "bg-amber-50 text-amber-700" }, under_review: { label: "Under review", tone: "bg-sky-50 text-sky-700" },
  resolved: { label: "Resolved", tone: "bg-emerald-50 text-emerald-700" }, rejected: { label: "Rejected", tone: "bg-slate-100 text-slate-700" },
  appealed: { label: "Appealed", tone: "bg-rose-50 text-rose-700" }, closed: { label: "Closed", tone: "bg-slate-100 text-slate-500" },
};
const OPEN: DeskStatus[] = ["submitted", "under_review", "appealed"];
const day = (iso: string) => new Date(iso.length > 10 ? iso : `${iso}T00:00:00`).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
const msgOf = (e: unknown, f: string) => (e && typeof e === "object" && "error" in e ? ((e as { error?: { message?: string } }).error?.message ?? f) : f);

export function GrievanceThread({ g }: { g: DeskGrievance }) {
  return (
    <ol className="space-y-3">
      <li className="rounded-xl bg-slate-50 p-3 text-sm">
        <p className="text-xs text-slate-500">{g.student} · {day(g.lodged_on)}</p>
        <p className="mt-1 whitespace-pre-wrap text-ink-800">{g.description}</p>
      </li>
      {(g.updates ?? []).filter((u) => u.message || (u.status && u.status !== "submitted")).map((u, i) => (
        <li key={i} className={`rounded-xl p-3 text-sm ${u.by_role === "committee" ? "ml-6 border border-brand-100 bg-brand-50/40" : "mr-6 bg-slate-50"}`}>
          <p className="text-xs text-slate-500">{u.by ?? (u.by_role === "committee" ? "Grievance committee" : g.student)} · {day(u.at)}
            {u.status && <span className={`ml-2 rounded-full px-2 py-0.5 font-semibold ${GRIEVANCE_STATUS[u.status].tone}`}>{GRIEVANCE_STATUS[u.status].label}</span>}</p>
          {u.message && <p className="mt-1 whitespace-pre-wrap text-ink-800">{u.message}</p>}
        </li>
      ))}
    </ol>
  );
}

export function GrievanceDesk({ loadList, loadOne, act, reply, committee, refreshKey = 0, onChanged }: {
  loadList: () => Promise<DeskGrievance[]>;
  loadOne: (id: string) => Promise<DeskGrievance>;
  act: (id: string, body: ActBody) => Promise<DeskGrievance>;
  reply: (id: string, message: string) => Promise<DeskGrievance>;
  committee: Array<{ id: string; name: string }>;
  refreshKey?: number;
  onChanged?: (message: string) => void;
}) {
  const [list, setList] = useState<DeskGrievance[] | null>(null);
  const [error, setError] = useState("");
  const [openId, setOpenId] = useState("");
  const [g, setG] = useState<DeskGrievance | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [showClosed, setShowClosed] = useState(false);

  const reload = useCallback(async () => {
    try {
      const l = await loadList();
      setList(l);
      setOpenId((cur) => cur || l.find((x) => OPEN.includes(x.status))?.id || l[0]?.id || "");
    } catch (e) { setError(msgOf(e, "Grievances could not be loaded")); }
  }, [loadList]);
  useEffect(() => { void reload(); }, [reload, refreshKey]);
  useEffect(() => {
    if (!openId) { setG(null); return; }
    let live = true;
    loadOne(openId).then((x) => { if (live) setG(x); }).catch((e) => setError(msgOf(e, "This grievance could not be loaded")));
    return () => { live = false; };
  }, [openId, loadOne]);

  const run = async (fn: () => Promise<DeskGrievance>, done: string) => {
    setBusy(true); setError("");
    try { const x = await fn(); setG(x); setText(""); await reload(); onChanged?.(done); } catch (e) { setError(msgOf(e, "That did not work")); } finally { setBusy(false); }
  };

  if (list === null) return error ? <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p> : <div className="grid place-items-center py-16"><Loader2 className="h-6 w-6 animate-spin text-slate-400" /></div>;
  const shown = list.filter((x) => showClosed || OPEN.includes(x.status) || x.id === openId);
  const isOpen = g ? OPEN.includes(g.status) : false;

  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_1.6fr]">
      <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-sm font-bold text-ink-900">{list.filter((x) => OPEN.includes(x.status)).length} open</p>
          <label className="flex items-center gap-1.5 text-xs text-slate-500"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show settled</label>
        </div>
        {shown.length === 0 ? <p className="py-10 text-center text-sm text-slate-500">No open grievances.</p> : (
          <ul className="divide-y divide-slate-100">
            {shown.map((x) => (
              <li key={x.id}>
                <button type="button" onClick={() => setOpenId(x.id)} className={`w-full rounded-xl px-3 py-2.5 text-left ${openId === x.id ? "bg-brand-50/60" : "hover:bg-slate-50"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-xs text-slate-500">{x.ref_no}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${GRIEVANCE_STATUS[x.status].tone}`}>{GRIEVANCE_STATUS[x.status].label}</span>
                  </div>
                  <p className="truncate font-medium text-ink-900">{x.subject}</p>
                  <p className="text-xs text-slate-500">{x.student} · {x.category_label}{x.overdue ? <span className="ml-1 font-semibold text-rose-600">· overdue</span> : OPEN.includes(x.status) ? ` · due ${day(x.due_on)}` : ""}</p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
        {!g ? <p className="py-10 text-center text-sm text-slate-500">Choose a grievance.</p> : (
          <div className="space-y-4">
            <div>
              <p className="font-mono text-xs text-slate-500">{g.ref_no} · {g.category_label}</p>
              <h2 className="text-lg font-bold text-ink-900">{g.subject}</h2>
              <p className="text-sm text-slate-500">{g.student}{g.programme ? ` · ${g.programme}` : ""}{g.batch ? ` · ${g.batch}` : ""} · lodged {day(g.lodged_on)} · {g.days_open} day{g.days_open === 1 ? "" : "s"} open</p>
              <p className="mt-1 text-sm">{g.assigned_to ? <>With <b>{g.assigned_to}</b></> : "Not assigned yet"}{isOpen && <> · response due <b className={g.overdue ? "text-rose-600" : ""}>{day(g.due_on)}</b></>}</p>
              {g.overdue && <p className="mt-2 flex items-center gap-1.5 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700"><AlertTriangle className="h-4 w-4" /> Past the date a response was due.</p>}
            </div>
            <GrievanceThread g={g} />
            {error && <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
            {g.status !== "closed" && (
              <div className="space-y-2 border-t border-slate-100 pt-4">
                <textarea value={text} onChange={(e) => setText(e.target.value)} rows={3} maxLength={3000} aria-label="Message to the student"
                  placeholder={isOpen ? "Write to the student, or the outcome and its reasons" : "Write to the student"}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100" />
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={busy || text.trim().length < 2} onClick={() => run(() => reply(g.id, text.trim()), "Message sent")}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-ink-800 hover:border-brand-300 disabled:opacity-50"><Send className="h-4 w-4" /> Send</button>
                  {g.status === "submitted" && <button type="button" disabled={busy} onClick={() => run(() => act(g.id, { action: "acknowledge", message: text.trim() || null }), "Acknowledged")}
                    className="h-9 rounded-xl border border-slate-200 px-3 text-sm font-semibold text-ink-800 hover:border-brand-300 disabled:opacity-50">Acknowledge</button>}
                  {isOpen && committee.length > 0 && (
                    <select value="" aria-label="Assign to a committee member" disabled={busy} onChange={(e) => e.target.value && run(() => act(g.id, { action: "assign", staff_id: e.target.value }), "Assigned")}
                      className="h-9 rounded-xl border border-slate-200 px-2 text-sm">
                      <option value="">Assign to…</option>
                      {committee.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  )}
                  {isOpen && <>
                    <button type="button" disabled={busy || text.trim().length < 10} onClick={() => run(() => act(g.id, { action: "resolve", message: text.trim() }), "Resolved")} title="Write the outcome first"
                      className="h-9 rounded-xl bg-emerald-600 px-3 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">Resolve</button>
                    <button type="button" disabled={busy || text.trim().length < 10} onClick={() => run(() => act(g.id, { action: "reject", message: text.trim() }), "Rejected")} title="Write the reasons first"
                      className="h-9 rounded-xl border border-rose-200 px-3 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">Reject</button>
                  </>}
                </div>
                {isOpen && <p className="text-xs text-slate-400">Resolve or reject needs the outcome and its reasons written above; the student can accept it or appeal once.</p>}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
