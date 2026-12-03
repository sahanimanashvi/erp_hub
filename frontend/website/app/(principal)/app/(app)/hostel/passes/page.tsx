"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type GatePass, type GatePassKind, type StudentRecord } from "@skolar/api";
import { FileSpreadsheet, LogIn, LogOut, Plus, X } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { StudentPicker } from "@principal/components/StudentPicker";
import { btnGhost, btnPrimary, downloadCsv, errText, Failed, Field, Heading, inp, Loading, Panel, today } from "@principal/lib/ledger-ui";

/**
 * Gate Passes: the hostel's in / out register. An outing (back the same day) or home leave (taken by a named
 * escort) is requested, approved or refused, then marked out at the gate and back in. Anyone past their return
 * time shows as overdue; the Leave register lists every home leave.
 */

type View = "requested" | "out" | "open" | "today" | "leave" | "history";
const VIEWS: Array<[View, string]> = [
  ["requested", "To approve"], ["out", "Out now"], ["open", "All open"], ["today", "Today's register"], ["leave", "Leave register"], ["history", "History"],
];
const STATUS_STYLE: Record<GatePass["status"], string> = {
  requested: "bg-amber-50 text-amber-700", approved: "bg-sky-50 text-sky-700", out: "bg-brand-50 text-brand-700",
  returned: "bg-emerald-50 text-emerald-700", refused: "bg-rose-50 text-rose-700", cancelled: "bg-slate-100 text-slate-500",
};
const when = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—";

export default function GatePassesPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [view, setView] = useState<View>("requested");
  const q = useQuery({
    queryKey: ["hostel", "passes", view],
    queryFn: () => (view === "leave" ? api.gatePasses("all", "leave") : api.gatePasses(view)),
    refetchInterval: 60_000,
  });
  const [adding, setAdding] = useState(false);
  const [refusing, setRefusing] = useState<GatePass | null>(null);
  const act = useMutation({
    mutationFn: (fn: () => Promise<GatePass>) => fn(),
    onSuccess: (p) => {
      qc.invalidateQueries({ queryKey: ["hostel"] });
      setRefusing(null);
      notify(`${p.pass_no ?? "Pass"}: ${p.name} ${{ approved: "approved", refused: "refused", out: "is out", returned: p.late ? "is back, late" : "is back", cancelled: "cancelled", requested: "requested" }[p.status]}`);
    },
    onError: (e) => notify(errText(e, "Could not update the pass")),
  });
  const c = q.data?.counts;
  const items = q.data?.items ?? [];

  return (
    <div className="w-full space-y-5">
      <Heading
        title="Gate Passes"
        action={
          <button type="button" onClick={() => setAdding(true)} className={btnPrimary}>
            <Plus className="h-4 w-4" /> New pass
          </button>
        }
      />
      {c && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["Waiting for approval", c.requested, "text-amber-600"],
            ["Out now", c.out, "text-brand-700"],
            ["Overdue", c.overdue, c.overdue ? "text-rose-600" : "text-ink-900"],
            ["Home on leave", c.on_leave, "text-ink-900"],
          ].map(([k, v, tone]) => (
            <div key={k as string} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">{k}</p>
              <p className={`mt-1 text-xl font-bold ${tone}`}>{v}</p>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {VIEWS.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={`h-10 rounded-xl border px-4 text-sm font-medium ${view === k ? "border-brand-500 bg-brand-50/50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}>
            {l}
          </button>
        ))}
        {items.length > 0 && (
          <button
            type="button"
            onClick={() =>
              downloadCsv(`gate-passes-${view}-${today()}`, ["Pass", "Kind", "Student", "Adm no", "Room", "Reason", "Going to", "Escort", "Relation", "Phone", "Leave from", "Return by", "Out", "In", "Status"],
                items.map((p) => [p.pass_no, p.kind, p.name, p.admission_no, p.room, p.reason, p.going_to, p.escort_name, p.escort_relation, p.escort_phone, when(p.leave_from), when(p.return_by), when(p.out_at), when(p.in_at), p.overdue ? "overdue" : p.late ? "returned late" : p.status]))
            }
            className={`${btnGhost} ml-auto`}
          >
            <FileSpreadsheet className="h-4 w-4" /> Excel
          </button>
        )}
      </div>
      <Panel>
        {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : items.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">No passes here.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Pass</th>
                  <th className="px-3 py-3">Student</th>
                  <th className="px-3 py-3">Where · why</th>
                  <th className="px-3 py-3">Leaves · back by</th>
                  <th className="px-3 py-3">Out · in</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="rounded-r-xl px-3 py-3 text-right">Next</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((p) => (
                  <tr key={p.id} className={p.overdue ? "bg-rose-50/40" : ""}>
                    <td className="px-3 py-2.5">
                      <span className="font-mono text-xs font-semibold text-ink-900">{p.pass_no ?? "—"}</span>
                      <span className="block text-xs capitalize text-slate-400">{p.kind === "leave" ? "Home leave" : "Outing"}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="font-medium text-ink-900">{p.name}</span>
                      <span className="block text-xs text-slate-400">{[p.admission_no, p.room].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td className="max-w-[260px] px-3 py-2.5">
                      <span className="text-ink-800">{p.going_to || p.reason}</span>
                      <span className="block truncate text-xs text-slate-400">
                        {p.going_to ? p.reason : ""}
                        {p.escort_name && ` · with ${p.escort_name}${p.escort_relation ? ` (${p.escort_relation})` : ""}${p.escort_phone ? `, ${p.escort_phone}` : ""}`}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs">
                      {when(p.leave_from)}
                      <span className={`block ${p.overdue ? "font-semibold text-rose-600" : "text-slate-400"}`}>by {when(p.return_by)}</span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs">
                      {when(p.out_at)}
                      <span className={`block ${p.late ? "font-semibold text-amber-700" : "text-slate-400"}`}>{p.in_at ? `${when(p.in_at)}${p.late ? " · late" : ""}` : "—"}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`rounded-md px-2 py-0.5 text-xs font-medium capitalize ${p.overdue ? "bg-rose-50 text-rose-700" : STATUS_STYLE[p.status]}`}>{p.overdue ? "Overdue" : p.status}</span>
                      {p.refusal_reason && <span className="block text-xs text-slate-400">{p.refusal_reason}</span>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      {p.status === "requested" && (
                        <>
                          <button type="button" onClick={() => act.mutate(() => api.decideGatePass(p.id, true))} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50">Approve</button>
                          <button type="button" onClick={() => setRefusing(p)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50">Refuse</button>
                        </>
                      )}
                      {p.status === "approved" && (
                        <button type="button" onClick={() => act.mutate(() => api.gatePassOut(p.id))} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">
                          <LogOut className="h-3.5 w-3.5" /> Out
                        </button>
                      )}
                      {p.status === "out" && (
                        <button type="button" onClick={() => act.mutate(() => api.gatePassIn(p.id))} className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50">
                          <LogIn className="h-3.5 w-3.5" /> Back in
                        </button>
                      )}
                      {(p.status === "requested" || p.status === "approved") && (
                        <button type="button" onClick={() => act.mutate(() => api.cancelGatePass(p.id))} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-500 hover:bg-slate-100">Cancel</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {adding && <NewPass onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); notify(m); qc.invalidateQueries({ queryKey: ["hostel"] }); }} />}
      {refusing && <Refuse p={refusing} pending={act.isPending} onClose={() => setRefusing(null)} onSubmit={(why) => act.mutate(() => api.decideGatePass(refusing.id, false, why))} />}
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

function Refuse({ p, pending, onClose, onSubmit }: { p: GatePass; pending: boolean; onClose: () => void; onSubmit: (why: string) => void }) {
  const [why, setWhy] = useState("");
  return (
    <Shell compact title={`Refuse ${p.pass_no ?? "the pass"}`} onClose={onClose}>
      <p className="mt-1 text-sm text-slate-500">{p.name} · {p.reason}</p>
      <div className="mt-4">
        <Field label="Reason">
          <input value={why} onChange={(e) => setWhy(e.target.value)} maxLength={300} placeholder="e.g. Exams this week" className={inp} />
        </Field>
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Back</button>
        <button type="button" disabled={pending || why.trim().length < 2} onClick={() => onSubmit(why.trim())} className={btnPrimary}>Refuse</button>
      </div>
    </Shell>
  );
}

function NewPass({ onClose, onDone }: { onClose: () => void; onDone: (m: string) => void }) {
  const [student, setStudent] = useState<StudentRecord | null>(null);
  const [kind, setKind] = useState<GatePassKind>("outing");
  const [f, setF] = useState({ reason: "", going_to: "", escort_name: "", escort_relation: "", escort_phone: "", leave_from: `${today()}T16:00`, return_by: `${today()}T19:00` });
  const [err, setErr] = useState("");
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => api.requestGatePass({ student_id: student!.id, kind, ...f, reason: f.reason.trim(), going_to: f.going_to.trim() || null, escort_name: f.escort_name.trim() || null, escort_relation: f.escort_relation.trim() || null, escort_phone: f.escort_phone.trim() || null }),
    onSuccess: (p) => onDone(`${p.pass_no} raised for ${p.name}; it now needs approval`),
    onError: (e) => setErr(errText(e, "Could not raise the pass")),
  });
  return (
    <Shell title="New gate pass" onClose={onClose}>
      <div className="mt-4 space-y-3">
        <Field label="Student" hint="Only students living in the hostel.">
          <StudentPicker value={student} onChange={setStudent} />
        </Field>
        <div className="flex gap-2">
          {(["outing", "leave"] as const).map((k) => (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)} className={`h-10 flex-1 rounded-xl border text-sm font-medium ${kind === k ? "border-brand-500 bg-brand-50/50 text-brand-700" : "border-slate-200 text-slate-600"}`}>
              {k === "outing" ? "Outing (same day)" : "Home leave"}
            </button>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Reason">
            <input value={f.reason} onChange={set("reason")} maxLength={300} className={inp} />
          </Field>
          <Field label="Going to">
            <input value={f.going_to} onChange={set("going_to")} maxLength={200} className={inp} />
          </Field>
          <Field label="Leaves at">
            <input type="datetime-local" value={f.leave_from} onChange={set("leave_from")} className={inp} />
          </Field>
          <Field label="Back by">
            <input type="datetime-local" value={f.return_by} onChange={set("return_by")} className={inp} />
          </Field>
        </div>
        {kind === "leave" && (
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Taken by">
              <input value={f.escort_name} onChange={set("escort_name")} maxLength={120} className={inp} />
            </Field>
            <Field label="Relation">
              <input value={f.escort_relation} onChange={set("escort_relation")} maxLength={40} placeholder="Father" className={inp} />
            </Field>
            <Field label="Phone">
              <input value={f.escort_phone} onChange={set("escort_phone")} maxLength={20} className={inp} />
            </Field>
          </div>
        )}
      </div>
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={save.isPending || !student || f.reason.trim().length < 2} onClick={() => save.mutate()} className={btnPrimary}>Raise pass</button>
      </div>
    </Shell>
  );
}
