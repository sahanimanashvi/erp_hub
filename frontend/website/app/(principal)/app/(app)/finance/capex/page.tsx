"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type CapexCategory, type CapexFunding, type CapexInput, type CapexItem, type CapexStatus } from "@skolar/api";
import { FileSpreadsheet, Plus, X } from "lucide-react";
import { Toast, useToast } from "@principal/components/actions";
import { btnGhost, btnPrimary, downloadCsv, errText, Failed, Field, fyStart, Heading, inp, Loading, money, Panel, Select } from "@principal/lib/ledger-ui";

/**
 * Capex Plan: the capital purchases and projects planned for a year (a new lab, buses, smart boards, a building).
 * Each is proposed with an estimate, priority, month and funding; the principal approves, rejects or defers it (a
 * deferred item moves to next year's plan); it is then ordered and completed at what it actually cost.
 */

const CATEGORY_LABEL: Record<CapexCategory, string> = {
  building: "Building & civil", furniture: "Furniture", it: "Computers & IT", lab: "Lab equipment", vehicle: "Vehicles",
  sports: "Sports", library: "Library", equipment: "Other equipment", other: "Other",
};
const FUNDING_LABEL: Record<CapexFunding, string> = { own_funds: "School funds", loan: "Loan", grant: "Grant", donation: "Donation", fee_reserve: "Fee reserve" };
const STATUS_STYLE: Record<CapexStatus, string> = {
  proposed: "bg-amber-50 text-amber-700", approved: "bg-sky-50 text-sky-700", ordered: "bg-brand-50 text-brand-700",
  completed: "bg-emerald-50 text-emerald-700", rejected: "bg-rose-50 text-rose-700", deferred: "bg-slate-100 text-slate-500",
};
const fyLabel = (iso: string) => `${iso.slice(0, 4)}-${String(Number(iso.slice(0, 4)) + 1).slice(2)}`;
const shift = (iso: string, years: number) => `${Number(iso.slice(0, 4)) + years}-04-01`;
const monthName = (ym: string | null) => (ym ? new Date(`${ym}-01`).toLocaleDateString("en-IN", { month: "short", year: "numeric" }) : "—");

export default function CapexPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [fy, setFy] = useState(fyStart());
  const [view, setView] = useState<"" | CapexStatus>("");
  const [editing, setEditing] = useState<CapexItem | "new" | null>(null);
  const [deciding, setDeciding] = useState<CapexItem | null>(null);
  const [progressing, setProgressing] = useState<{ c: CapexItem; to: "ordered" | "completed" } | null>(null);
  const q = useQuery({ queryKey: ["capex", fy], queryFn: () => api.capexPlan(fy) });
  const d = q.data;
  const items = (d?.items ?? []).filter((x) => !view || x.status === view);
  const done = (m: string) => { qc.invalidateQueries({ queryKey: ["capex"] }); qc.invalidateQueries({ queryKey: ["budget"] }); notify(m); };
  const years = [shift(fyStart(), -1), fyStart(), shift(fyStart(), 1), shift(fyStart(), 2)];

  return (
    <div className="w-full space-y-5">
      <Heading
        title="Capital Expense Plan"
        action={
          <div className="flex gap-2">
            <Select value={fy} onChange={setFy} className="w-36">{years.map((y) => <option key={y} value={y}>{fyLabel(y)}</option>)}</Select>
            <button type="button" onClick={() => setEditing("new")} className={btnPrimary}><Plus className="h-4 w-4" /> Propose</button>
          </div>
        }
      />
      {d && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {[
            ["Awaiting a decision", d.summary.proposed],
            ["Approved", d.summary.approved],
            ["Approved, not yet completed", d.summary.committed],
            ["Spent", d.summary.spent],
          ].map(([k, v]) => (
            <div key={k as string} className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
              <p className="text-xs font-medium text-slate-500">{k}</p>
              <p className="mt-1 text-xl font-bold text-ink-900">{money(v as number)}</p>
            </div>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {(["", "proposed", "approved", "ordered", "completed", "rejected", "deferred"] as const).map((k) => (
          <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={`h-10 rounded-xl border px-4 text-sm font-medium capitalize ${view === k ? "border-brand-500 bg-brand-50/50 text-brand-700" : "border-slate-200 text-slate-600 hover:border-brand-300"}`}>
            {k || "All"}
          </button>
        ))}
        {items.length > 0 && (
          <button type="button" className={`${btnGhost} ml-auto`} onClick={() => downloadCsv(`capex-${d!.fy_label}`, ["Item", "Category", "Department", "Priority", "Month", "Funding", "Estimate", "Status", "Vendor", "Actual", "Completed", "Note"],
            items.map((x) => [x.title, CATEGORY_LABEL[x.category], x.department, x.priority, x.planned_month, FUNDING_LABEL[x.funding], x.est_cost, x.status, x.vendor, x.actual_cost, x.completed_on, x.decision_note]))}>
            <FileSpreadsheet className="h-4 w-4" /> Excel
          </button>
        )}
      </div>
      <Panel>
        {q.isLoading ? <Loading /> : q.isError ? <Failed error={q.error} /> : items.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">Nothing planned here for {d?.fy_label}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-sm">
              <thead>
                <tr className="bg-slate-50 text-left text-xs font-semibold text-slate-500">
                  <th className="rounded-l-xl px-3 py-3">Item</th>
                  <th className="px-3 py-3">Category</th>
                  <th className="px-3 py-3">When · funding</th>
                  <th className="px-3 py-3 text-right">Estimate</th>
                  <th className="px-3 py-3 text-right">Actual</th>
                  <th className="px-3 py-3">Status</th>
                  <th className="rounded-r-xl px-3 py-3 text-right">Next</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((x) => (
                  <tr key={x.id}>
                    <td className="max-w-[300px] px-3 py-2.5">
                      <span className="font-medium text-ink-900">{x.title}</span>
                      <span className={`ml-2 text-[11px] font-semibold uppercase ${x.priority === "high" ? "text-rose-600" : x.priority === "medium" ? "text-amber-600" : "text-slate-400"}`}>{x.priority}</span>
                      <span className="block truncate text-xs text-slate-400">{[x.department, x.justification].filter(Boolean).join(" · ")}</span>
                    </td>
                    <td className="px-3 py-2.5">{CATEGORY_LABEL[x.category]}</td>
                    <td className="px-3 py-2.5">{monthName(x.planned_month)}<span className="block text-xs text-slate-400">{FUNDING_LABEL[x.funding]}</span></td>
                    <td className="px-3 py-2.5 text-right tabular-nums">{money(x.est_cost)}</td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {x.actual_cost !== null ? money(x.actual_cost) : "—"}
                      {x.over_by !== null && x.over_by !== 0 && <span className={`block text-[11px] ${x.over_by > 0 ? "text-rose-600" : "text-emerald-700"}`}>{x.over_by > 0 ? "over" : "under"} by {money(Math.abs(x.over_by))}</span>}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className={`rounded-md px-2 py-0.5 text-xs font-medium capitalize ${STATUS_STYLE[x.status]}`}>{x.status}</span>
                      {(x.decision_note || x.vendor) && <span className="block max-w-[200px] truncate text-xs text-slate-400">{[x.vendor, x.decision_note].filter(Boolean).join(" · ")}</span>}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-right">
                      {x.status === "proposed" && (
                        <>
                          <button type="button" onClick={() => setEditing(x)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100">Edit</button>
                          <button type="button" onClick={() => setDeciding(x)} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">Decide</button>
                        </>
                      )}
                      {x.status === "approved" && <button type="button" onClick={() => setProgressing({ c: x, to: "ordered" })} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50">Ordered</button>}
                      {(x.status === "approved" || x.status === "ordered") && <button type="button" onClick={() => setProgressing({ c: x, to: "completed" })} className="rounded-lg px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50">Completed</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {d && d.by_category.length > 0 && (
        <Panel title="Approved spending by category">
          <ul className="space-y-2">
            {d.by_category.map((c) => {
              const max = d.by_category[0]!.amount || 1;
              return (
                <li key={c.category} className="flex items-center gap-3 text-sm">
                  <span className="w-36 shrink-0 text-slate-600">{CATEGORY_LABEL[c.category]}</span>
                  <span className="h-4 flex-1 rounded bg-slate-50"><span className="block h-4 rounded bg-brand-500" style={{ width: `${(c.amount / max) * 100}%` }} /></span>
                  <span className="w-28 text-right font-semibold tabular-nums">{money(c.amount)}</span>
                </li>
              );
            })}
          </ul>
        </Panel>
      )}
      {editing && <CapexForm fy={fy} item={editing === "new" ? null : editing} onClose={() => setEditing(null)} onDone={(m) => { setEditing(null); done(m); }} />}
      {deciding && <Decide c={deciding} onClose={() => setDeciding(null)} onDone={(m) => { setDeciding(null); done(m); }} />}
      {progressing && <Progress {...progressing} onClose={() => setProgressing(null)} onDone={(m) => { setProgressing(null); done(m); }} />}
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
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-slate-400 hover:bg-slate-100"><X className="h-5 w-5" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

function CapexForm({ fy, item, onClose, onDone }: { fy: string; item: CapexItem | null; onClose: () => void; onDone: (m: string) => void }) {
  const [f, setF] = useState({
    title: item?.title ?? "", category: item?.category ?? ("it" as CapexCategory), department: item?.department ?? "", priority: item?.priority ?? "medium",
    est_cost: item ? String(item.est_cost) : "", planned_month: item?.planned_month ?? "", funding: item?.funding ?? ("own_funds" as CapexFunding), justification: item?.justification ?? "",
  });
  const [err, setErr] = useState("");
  const yr = item?.fy_start ?? fy;
  const save = useMutation({
    mutationFn: () => {
      const body: CapexInput = { fy_start: yr, title: f.title.trim(), category: f.category, department: f.department.trim() || null, priority: f.priority as CapexInput["priority"],
        est_cost: Number(f.est_cost), planned_month: f.planned_month ? `${f.planned_month}-01` : null, funding: f.funding, justification: f.justification.trim() || null };
      return item ? api.editCapex(item.id, body) : api.proposeCapex(body);
    },
    onSuccess: (x) => onDone(item ? `${x.title} updated` : `${x.title} proposed; it waits for the principal's decision`),
    onError: (e) => setErr(errText(e, "Could not save")),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  // Propose stayed enabled with a cost of 1e15 or a month outside the year,
  // and the server's refusal was the first word on it (Principal BUG-246).
  const monthMin = yr.slice(0, 7);
  const monthMax = `${Number(yr.slice(0, 4)) + 1}-03`;
  const cost = Number(f.est_cost);
  const problem =
    f.title.trim().length < 3 ? "Say what it is, in 3 characters or more"
    : f.est_cost.trim() === "" ? "Give the estimated cost"
    : !Number.isFinite(cost) || cost <= 0 ? "The estimated cost is an amount above 0"
    : cost > 1e9 ? "The estimated cost can be at most ₹100 crore"
    : !/^\d+(\.\d{1,2})?$/.test(f.est_cost.trim()) ? "The estimated cost has at most 2 decimal places"
    : f.planned_month && (f.planned_month < monthMin || f.planned_month > monthMax) ? `The planned month is within ${fyLabel(yr)}`
    : "";
  return (
    <Shell title={item ? "Edit proposal" : `Propose for ${fyLabel(yr)}`} onClose={onClose}>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="What"><input value={f.title} onChange={set("title")} maxLength={200} placeholder="e.g. Smart boards for classes 6 to 10" className={inp} /></Field></div>
        <Field label="Category"><select value={f.category} onChange={set("category")} className={inp}>{(Object.keys(CATEGORY_LABEL) as CapexCategory[]).map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</select></Field>
        <Field label="Department"><input value={f.department} onChange={set("department")} maxLength={80} placeholder="e.g. Science" className={inp} /></Field>
        <Field label="Estimated cost (₹)"><input type="number" min={1} max={1000000000} step="0.01" value={f.est_cost} onChange={set("est_cost")} className={inp} /></Field>
        <Field label="Planned month" hint={`Within ${fyLabel(yr)}`}><input type="month" value={f.planned_month} min={monthMin} max={monthMax} onChange={set("planned_month")} className={inp} /></Field>
        <Field label="Priority"><select value={f.priority} onChange={set("priority")} className={inp}><option value="high">High</option><option value="medium">Medium</option><option value="low">Low</option></select></Field>
        <Field label="Funded by"><select value={f.funding} onChange={set("funding")} className={inp}>{(Object.keys(FUNDING_LABEL) as CapexFunding[]).map((c) => <option key={c} value={c}>{FUNDING_LABEL[c]}</option>)}</select></Field>
        <div className="sm:col-span-2"><Field label="Why it is needed"><textarea value={f.justification} onChange={set("justification")} rows={3} maxLength={2000} className={inp} /></Field></div>
      </div>
      {(err || problem) && <p className={`mt-3 text-sm ${err ? "text-rose-600" : "text-slate-500"}`}>{err || problem}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={save.isPending || !!problem} onClick={() => save.mutate()} className={btnPrimary}>{item ? "Save" : "Propose"}</button>
      </div>
    </Shell>
  );
}

function Decide({ c, onClose, onDone }: { c: CapexItem; onClose: () => void; onDone: (m: string) => void }) {
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const go = useMutation({
    mutationFn: (d: "approve" | "reject" | "defer") => api.decideCapex(c.id, d, note.trim() || undefined),
    onSuccess: (x) => onDone(x.status === "deferred" ? `${x.title} deferred to next year's plan` : `${x.title} ${x.status}`),
    onError: (e) => setErr(errText(e, "Could not record the decision")),
  });
  return (
    <Shell compact title={c.title} onClose={onClose}>
      <p className="mt-1 text-sm text-slate-500">{CATEGORY_LABEL[c.category]} · {money(c.est_cost)} · {monthName(c.planned_month)} · {FUNDING_LABEL[c.funding]}</p>
      {c.justification && <p className="mt-3 whitespace-pre-line rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{c.justification}</p>}
      <div className="mt-4"><Field label="Note" hint="Needed to reject or defer"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} className={inp} /></Field></div>
      {err && <p className="mt-3 text-sm text-rose-600">{err}</p>}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <button type="button" disabled={go.isPending || note.trim().length < 2} onClick={() => go.mutate("reject")} className="inline-flex h-11 items-center rounded-xl border border-rose-200 px-4 text-sm font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50">Reject</button>
        <button type="button" disabled={go.isPending || note.trim().length < 2} onClick={() => go.mutate("defer")} className={btnGhost}>Defer to next year</button>
        <button type="button" disabled={go.isPending} onClick={() => go.mutate("approve")} className={btnPrimary}>Approve</button>
      </div>
    </Shell>
  );
}

function Progress({ c, to, onClose, onDone }: { c: CapexItem; to: "ordered" | "completed"; onClose: () => void; onDone: (m: string) => void }) {
  const [vendor, setVendor] = useState(c.vendor ?? "");
  const [cost, setCost] = useState(to === "completed" ? String(c.est_cost) : "");
  const todayIso = new Date().toLocaleDateString("en-CA");
  const [on, setOn] = useState(todayIso);
  const [err, setErr] = useState("");
  const n = Number(cost);
  const problem = to !== "completed" ? ""
    : cost.trim() === "" ? "Give what it actually cost"
    : !Number.isFinite(n) || n < 0 ? "The actual cost is an amount of 0 or more"
    : n > 1e9 ? "The actual cost can be at most ₹100 crore"
    : !on ? "Give the date it was completed"
    : on > todayIso ? "The completion date cannot be in the future"
    : "";
  const go = useMutation({
    mutationFn: () => api.progressCapex(c.id, { status: to, vendor: vendor.trim() || null, actual_cost: to === "completed" ? Number(cost) : null, completed_on: to === "completed" ? on : null }),
    onSuccess: (x) => onDone(`${x.title} ${x.status}`),
    onError: (e) => setErr(errText(e, "Could not update")),
  });
  return (
    <Shell compact title={`${c.title}: ${to}`} onClose={onClose}>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Vendor / contractor"><input value={vendor} onChange={(e) => setVendor(e.target.value)} maxLength={160} className={inp} /></Field></div>
        {to === "completed" && (
          <>
            <Field label="Actual cost (₹)" hint={`Estimate ${money(c.est_cost)}`}><input type="number" min={0} max={1000000000} step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} className={inp} /></Field>
            <Field label="Completed on"><input type="date" value={on} max={todayIso} onChange={(e) => setOn(e.target.value)} className={inp} /></Field>
          </>
        )}
      </div>
      {to === "completed" && <p className="mt-3 text-xs text-slate-500">Record the payment itself as a voucher in Finance so it reaches the books.</p>}
      {(err || problem) && <p className={`mt-3 text-sm ${err ? "text-rose-600" : "text-slate-500"}`}>{err || problem}</p>}
      <div className="mt-6 flex justify-end gap-2">
        <button type="button" onClick={onClose} className={btnGhost}>Cancel</button>
        <button type="button" disabled={go.isPending || !!problem} onClick={() => go.mutate()} className={btnPrimary}>Save</button>
      </div>
    </Shell>
  );
}
