"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Loader2, Pencil, Trash2 } from "lucide-react";
import { ConfirmModal, ModalShell, Toast, useToast } from "@principal/components/actions";
import { fmtCreated, useModuleRecords } from "@principal/lib/records";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const HEAD_TYPES = ["Earning", "Deduction"];

type HeadData = { name: string; type: string; code: string; date: string; enabled: boolean };
/** A stored head plus the record id the edit/delete calls need. */
type Head = HeadData & { id: string; created: string };
function todayLabel() {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, "0")} ${d.toLocaleString("en-US", { month: "short" })}, ${d.getFullYear()}`;
}

function Sel({ value, onChange, options, placeholder }: { value: string; onChange: (v: string) => void; options: string[]; placeholder: string }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={`${inp} appearance-none pr-9 ${value ? "" : "text-slate-400"}`}>
        <option value="">{placeholder}</option>
        {options.map((o) => <option key={o} value={o} className="text-ink-800">{o}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
    </div>
  );
}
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

export default function SalaryHeadPage() {
  const [toast, notify] = useToast();
  // Persisted per school — Submit used to push into local state only.
  const store = useModuleRecords<HeadData>("hr-salary-head");
  const rows = useMemo(
    () => store.rows.map((r) => ({ id: r.id, created: fmtCreated(r.created_at), ...r.data })),
    [store.rows],
  );

  const [type, setType] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [enabled, setEnabled] = useState(true);

  // The row open in the edit modal, and the row awaiting delete confirmation.
  const [editRow, setEditRow] = useState<Head | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Head | null>(null);

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.type, r.code, r.date].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  // A duplicate code would make two heads indistinguishable in a structure. The
  // same rule on Add and on Edit, case-insensitive (HR-064). An edit that keeps
  // the head's own code is never refused, so a pair saved before Edit checked
  // can still be renamed apart.
  const codeTaken = (value: string, exceptId?: string) => {
    const want = value.trim().toLowerCase();
    const own = rows.find((r) => r.id === exceptId);
    if (own && own.code.trim().toLowerCase() === want) return false;
    return rows.some((r) => r.id !== exceptId && r.code.trim().toLowerCase() === want);
  };

  async function submit() {
    if (!type) return notify("Please select a head type");
    if (!name.trim()) return notify("Salary head name is required");
    if (!code.trim()) return notify("Salary head code is required");
    if (codeTaken(code)) {
      return notify(`A salary head with code ${code.trim()} already exists`);
    }
    try {
      await store.create({ name: name.trim(), type, code: code.trim(), date: todayLabel(), enabled });
      notify("Salary head saved ✓");
  setType(""); setName(""); setCode(""); setEnabled(true);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't save");
    }
  }

  async function saveEdit(next: Head) {
    if (codeTaken(next.code, next.id)) return notify(`A salary head with code ${next.code} already exists`);
    try {
      await store.update({ id: next.id, data: { name: next.name, type: next.type, code: next.code, date: next.date, enabled: next.enabled } });
      setEditRow(null);
      notify("Salary head updated ✓");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't update");
    }
  }

  async function confirmDelete() {
    if (!pendingDelete) return;
    const gone = pendingDelete;
    setPendingDelete(null);
    try {
      await store.remove(gone.id);
      notify(`${gone.name} deleted ✓`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Couldn't delete");
    }
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Salary Components"}</PageTitle>

      {/* Add */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Add Salary Head</h2>
        <div className="grid gap-4 lg:grid-cols-3">
          <div><Lbl req>Head Type(Earning/Deduction)</Lbl><Sel value={type} onChange={setType} options={HEAD_TYPES} placeholder="Select…" /></div>
          <div><Lbl req>Salary Head Name</Lbl><input value={name} onChange={(e) => setName(e.target.value)} placeholder="Enter Name" className={inp} /></div>
          <div><Lbl req>Salary Head Code</Lbl><input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Enter Code Eg : 001" className={inp} /></div>
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-slate-100 pt-5">
          <Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} />
          <button onClick={submit} className="inline-flex h-11 items-center rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700">Submit</button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Salary Head (Earning/Deduction) List</h2>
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
                <th className="px-4 py-3">Salary Head Name</th><th className="px-4 py-3">Head Type</th><th className="px-4 py-3">Salary Head Code</th><th className="px-4 py-3">Create Date</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">{store.isLoading ? "Loading…" : store.isError ? "Couldn\'t load." : "No data available in table"}</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.id} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  <td className="px-4 py-3 text-ink-700">{r.type}</td>
                  <td className="px-4 py-3 text-ink-700">{r.code}</td>
                  <td className="px-4 py-3 text-ink-700">{r.date}</td>
                  <td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${r.enabled ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-500"}`}>{r.enabled ? "Yes" : "No"}</span></td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-2">
                      <button onClick={() => setEditRow(r)} title="Edit" aria-label={`Edit ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                      <button onClick={() => setPendingDelete(r)} title="Delete" aria-label={`Delete ${r.name}`} className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                    </div>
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

      {editRow && (
        <EditModal row={editRow} saving={store.saving} codeTaken={(c) => codeTaken(c, editRow.id)} onClose={() => setEditRow(null)} onSave={saveEdit} />
      )}

      {pendingDelete && (
        <ConfirmModal
          title="Delete salary head"
          message={<>Delete <strong>{pendingDelete.name}</strong> ({pendingDelete.type})? Structure templates that already list it keep their own copy of the name.</>}
          confirmLabel="Delete"
          tone="danger"
          onClose={() => setPendingDelete(null)}
          onConfirm={confirmDelete}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}

/* ---------------- Edit modal ---------------- */

function EditModal({ row, saving, codeTaken, onClose, onSave }: { row: Head; saving: boolean; codeTaken: (code: string) => boolean; onClose: () => void; onSave: (next: Head) => void }) {
  // Seeded once from the row: edits stay local until Update, so closing the
  // modal leaves the saved head untouched.
  const [type, setType] = useState(row.type);
  const [name, setName] = useState(row.name);
  const [code, setCode] = useState(row.code);
  const [enabled, setEnabled] = useState(row.enabled);
  const [error, setError] = useState("");

  function save() {
    if (saving) return;
    if (!type) return setError("Head type is required.");
    if (!name.trim()) return setError("Salary head name is required.");
    if (!code.trim()) return setError("Salary head code is required.");
    if (codeTaken(code)) return setError(`A salary head with code ${code.trim()} already exists`);
    onSave({ ...row, type, name: name.trim(), code: code.trim(), enabled });
  }

  return (
    <ModalShell compact title="Edit Salary Head" subtitle={row.code} onClose={onClose}>
      <div className="space-y-4 px-6 py-5">
        <div><Lbl req>Head Type(Earning/Deduction)</Lbl><Sel value={type} onChange={(v) => { setType(v); setError(""); }} options={HEAD_TYPES} placeholder="Select…" /></div>
        <div><Lbl req>Salary Head Name</Lbl><input value={name} onChange={(e) => { setName(e.target.value); setError(""); }} className={inp} /></div>
        <div><Lbl req>Salary Head Code</Lbl><input value={code} onChange={(e) => { setCode(e.target.value); setError(""); }} className={inp} /></div>
        <Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} />
        {error && <p role="alert" className="text-sm font-medium text-rose-600">{error}</p>}
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
          <button onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button onClick={save} disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-6 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}{saving ? "Saving…" : "Update"}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
