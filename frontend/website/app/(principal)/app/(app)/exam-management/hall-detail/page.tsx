"use client";

import { useMemo, useState } from "react";
import { Toast, useToast } from "@principal/components/actions";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { PageTitle } from "@principal/components/shell/PageTitle";
import { Pencil, Trash2 } from "lucide-react";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

type HallDetailData = { name: string; building: string; address?: string; capacity: number; enabled: boolean };
/** The shape `exam-sitting-plan` records carry (see sitting-plan/page.tsx). */
type PlanData = { exam_name: string; section_label: string; allocations: Array<{ hall_id: string }> };

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}
function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-md border transition ${checked ? "border-emerald-500 bg-emerald-500 text-white" : "border-slate-300 bg-white"}`}>
        {checked && <svg viewBox="0 0 20 20" className="h-3.5 w-3.5" fill="currentColor"><path d="M8 13.5l-3.5-3.5 1.4-1.4L8 10.7l6.1-6.1 1.4 1.4z" /></svg>}
      </span>
      <input type="checkbox" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
}

export default function ExamHallDetailPage() {
  const [toast, notify] = useToast();
  // Persisted per school — Submit used to push into local state only.
  const store = useModuleRecords<HallDetailData>("exam-hall-detail");
  // What each hall has been given by the sitting plans, so the list shows
  // where a hall stands rather than only what it could hold.
  const plans = useModuleRecords<PlanData>("exam-sitting-plan");
  const allocation = useMemo(() => {
    const out: Record<string, { seats: number; exams: string[] }> = {};
    for (const r of plans.rows) {
      const label = `${r.data.exam_name} (${r.data.section_label})`;
      for (const a of r.data.allocations ?? []) {
        const slot = (out[a.hall_id] ??= { seats: 0, exams: [] });
        slot.seats += 1;
        if (!slot.exams.includes(label)) slot.exams.push(label);
      }
    }
    return out;
  }, [plans.rows]);
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), address: "", ...r.data })),
    [store.rows],
  );

  const [name, setName] = useState("");
  const [capacity, setCapacity] = useState("");
  const [building, setBuilding] = useState("");
  const [address, setAddress] = useState("");
  const [enabled, setEnabled] = useState(true);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.building, r.address ?? "", r.created].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  // The hall being edited, if any: the form above is Add and Edit (Principal BUG-85).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const reset = () => { setEditingId(null); setName(""); setCapacity(""); setBuilding(""); setAddress(""); setEnabled(true); };

  async function submit() {
    if (!name.trim()) return notify("Name is required");
    if (!capacity.trim()) return notify("Sitting capacity is required");
    // A number of seats: whole, from 1 to 2000 (Principal BUG-83: words were taken).
    if (!/^\d+$/.test(capacity.trim()) || Number(capacity) < 1 || Number(capacity) > 2000) return notify("Sitting capacity is a whole number of seats, from 1 to 2000");
    if (rows.some((r) => r.id !== editingId && r.name.trim().toLowerCase() === name.trim().toLowerCase())) return notify("There is already a hall with that name");
    const data = { name: name.trim(), building: building.trim(), address: address.trim(), capacity: Number(capacity), enabled };
    try {
      if (editingId) await store.update({ id: editingId, data });
      else await store.create(data);
      notify(editingId ? "Exam hall updated" : "Exam hall saved");
      reset();
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }
  function startEdit(r: (typeof rows)[number]) {
    setEditingId(r.id); setName(r.name); setCapacity(String(r.capacity ?? "")); setBuilding(r.building ?? ""); setAddress(r.address ?? ""); setEnabled(r.enabled !== false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  async function remove(id: string) {
    setConfirmDel(null);
    if (allocation[id]?.seats) return notify("Sitting plans seat students in this hall. Regenerate them without it first, or mark the hall not enabled.");
    try { await store.remove(id); notify("Exam hall deleted"); if (editingId === id) reset(); }
    catch (e) { notify(e instanceof Error ? e.message : "Couldn't delete"); }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Exam Rooms"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Add/Edit Exam Rooms</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Name</Lbl><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter Name" className={inp} /></div>
          <div><Lbl req>Sitting Capacity</Lbl><input value={capacity} onChange={(e) => setCapacity(e.target.value.replace(/\D/g, "").slice(0, 4))} inputMode="numeric" placeholder="Number of seats" className={inp} /></div>
          <div><Lbl>Building Name</Lbl><input value={building} onChange={(e) => setBuilding(e.target.value)} placeholder="Enter Building Name" className={inp} /></div>
        </div>
        <div className="mt-4">
          <Lbl>Exam Hall Address</Lbl>
          <textarea value={address} onChange={(e) => setAddress(e.target.value)} rows={3} placeholder="Enter Address" className={inp} />
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
          <Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} />
          <div className="flex gap-2">
            {editingId && <button onClick={reset} className="inline-flex h-11 items-center rounded-xl border border-slate-200 px-5 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel edit</button>}
            <button onClick={submit} disabled={store.saving} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">{editingId ? "Save changes" : "Submit"}</button>
          </div>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Exam Rooms</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[800px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Name</th><th className="px-4 py-3">Building Name</th><th className="px-4 py-3">Address</th><th className="px-4 py-3">Sitting Capacity</th><th className="px-4 py-3">Allocated</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={8} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn\'t load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 text-ink-700">{r.building || "—"}</td>
                  <td className="px-4 py-3 text-ink-700">{r.address || "—"}</td>
                  <td className="px-4 py-3 text-ink-700">{r.capacity}</td>
                  <td className="px-4 py-3 text-ink-700" data-testid="hall-allocation">
                    {allocation[r.id] ? (
                      <>
                        <span className={`font-semibold ${allocation[r.id]!.seats > r.capacity ? "text-rose-600" : "text-ink-800"}`}>{allocation[r.id]!.seats} / {r.capacity}</span>
                        <span className="text-slate-500"> seats</span>
                        <ul className="mt-0.5 text-xs text-slate-500">
                          {allocation[r.id]!.exams.map((e) => <li key={e}>{e}</li>)}
                        </ul>
                      </>
                    ) : (
                      <span className="text-slate-400">No sitting plan yet</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-ink-700">{r.created}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Yes" : "No"}</span></td>
                  <td className="px-4 py-3 text-right">
                    {confirmDel === r.id ? (
                      <span className="inline-flex items-center gap-2 text-xs">Delete?
                        <button onClick={() => remove(r.id)} className="font-semibold text-rose-600 hover:underline">Yes</button>
                        <button onClick={() => setConfirmDel(null)} className="font-semibold text-slate-500 hover:underline">No</button>
                      </span>
                    ) : (
                      <span className="inline-flex gap-1">
                        <button onClick={() => startEdit(r)} title="Edit" aria-label={`Edit ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                        <button onClick={() => setConfirmDel(r.id)} title="Delete" aria-label={`Delete ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-500">
          <span>Showing {filtered.length === 0 ? 0 : start + 1} to {Math.min(start + pageSize, filtered.length)} of {filtered.length} entries</span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={safePage === 1} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Previous</button>
            {Array.from({ length: pageCount }, (_, i) => i + 1).slice(Math.max(0, safePage - 3), safePage + 2).map((n) => (
              <button key={n} onClick={() => setPage(n)} className={n === safePage ? "rounded-lg bg-brand-600 px-3 py-1.5 font-semibold text-white" : "rounded-lg border border-slate-200 px-3 py-1.5 hover:bg-slate-50"}>{n}</button>
            ))}
            <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={safePage === pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Next</button>
          </div>
        </div>
      </section>

      <Toast message={toast} />
    </div>
  );
}
