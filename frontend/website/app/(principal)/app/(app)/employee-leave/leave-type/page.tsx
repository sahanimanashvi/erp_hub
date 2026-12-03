"use client";

import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, DEFAULT_LEAVE_TYPES, LEAVE_TYPES_SETTING, leaveTypeCode, type LeaveTypeDef } from "@skolar/api";
import { Loader2, Pencil, Trash2 } from "lucide-react";
import { ConfirmModal, ModalShell, Toast, useToast } from "@principal/components/actions";
import { PageTitle } from "@principal/components/shell/PageTitle";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const VALIDITIES = ["Monthly", "Yearly", "Session", "On Occassion"];

type Stored = { types: LeaveTypeDef[] };

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500">*</span>}</label>;
}
function Radio({ label, checked, onChange }: { label: string; checked: boolean; onChange: () => void }) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
      <span className={`grid h-5 w-5 place-items-center rounded-full border transition ${checked ? "border-emerald-500" : "border-slate-300 bg-white"}`}>
        {checked && <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />}
      </span>
      <input type="radio" checked={checked} onChange={onChange} className="sr-only" />
      {label}
    </label>
  );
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

export default function LeaveTypePage() {
  const [toast, notify] = useToast();
  const qc = useQueryClient();

  // Types live in a school setting rather than React state — the staff portal
  // reads the same key, so anything added here appears in their Apply for
  // Leave dropdown. 404 means the school has never opened this screen.
  const typesQ = useQuery({
    queryKey: ["setting", LEAVE_TYPES_SETTING],
    queryFn: async () => {
      try {
        return await api.getSetting<Stored>(LEAVE_TYPES_SETTING);
      } catch {
        return null;
      }
    },
  });
  const rows = useMemo(
    () => typesQ.data?.value?.types ?? DEFAULT_LEAVE_TYPES,
    [typesQ.data],
  );

  const saveMut = useMutation({
    mutationFn: (types: LeaveTypeDef[]) => api.putSetting<Stored>(LEAVE_TYPES_SETTING, { types }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["setting", LEAVE_TYPES_SETTING] });
      notify("Leave type saved \u2713");
    },
    onError: () => notify("Couldn't save the leave type \u2014 try again."),
  });

  const [name, setName] = useState("");
  const [validity, setValidity] = useState("Monthly");
  const [type, setType] = useState("Paid");
  const [count, setCount] = useState("0");
  const [enabled, setEnabled] = useState(true);
  // The row being edited in the modal, or null when the modal is closed.
  const [editRow, setEditRow] = useState<LeaveTypeDef | null>(null);
  const [pendingDelete, setPendingDelete] = useState<LeaveTypeDef | null>(null);

  // Field-level validation messages, cleared as the offending field is typed in.
  const [errors, setErrors] = useState<{ name?: string; count?: string }>({});

  const [pageSize, setPageSize] = useState(10);
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => !q || [r.name, r.validity, r.paid ? "Paid" : "Unpaid", r.code].some((x) => x.toLowerCase().includes(q)));
  }, [rows, query]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);

  async function submit() {
    if (saveMut.isPending) return;
    // Validate before anything is sent: a blank name, a negative or
    // non-numeric quota and a name that already exists each used to slip
    // through — the last one silently OVERWROTE the existing type.
    const trimmed = name.trim();
    const days = Number(count);
    const next: typeof errors = {};
    if (!trimmed) next.name = "Name is required.";
    if (count.trim() === "" || !Number.isFinite(days)) next.count = "Default leave count must be a number.";
    else if (days < 0) next.count = "Default leave count can't be negative.";
    const code = trimmed ? leaveTypeCode(trimmed) : "";
    if (!next.name && rows.some((r) => r.code === code || r.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      next.name = `A leave type called “${trimmed}” already exists — edit it from the list below.`;
    }
    if (next.name || next.count) {
      setErrors(next);
      return notify(next.name ?? next.count ?? "Please fix the highlighted fields");
    }
    setErrors({});
    const row: LeaveTypeDef = {
      code, name: trimmed, validity,
      paid: type === "Paid", default_days: days, enabled,
    };
    saveMut.mutate([row, ...rows]);
    setName(""); setValidity("Monthly"); setType("Paid"); setCount("0"); setEnabled(true);
  }

  // The edited row keeps its original code even when the name changes, so
  // leave already applied for under it keeps resolving to this type.
  function saveEdit(next: LeaveTypeDef) {
    saveMut.mutate(rows.map((r) => (r.code === next.code ? next : r)));
    setEditRow(null);
  }

  function confirmDelete() {
    if (!pendingDelete) return;
    const code = pendingDelete.code;
    saveMut.mutate(rows.filter((r) => r.code !== code));
    setPendingDelete(null);
  }

  function toggleEnabled(code: string) {
    saveMut.mutate(rows.map((r) => (r.code === code ? { ...r, enabled: !r.enabled } : r)));
  }

  return (
    <div className="w-full space-y-6">
      <PageTitle>{"Leave Types"}</PageTitle>

      {/* Add / Update */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Add/Update Leave Type</h2>
        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <Lbl req>Name</Lbl>
            <input
              value={name}
              onChange={(e) => { setName(e.target.value); setErrors((p) => ({ ...p, name: undefined })); }}
              placeholder="Enter Name"
              aria-invalid={!!errors.name}
              className={`${inp} ${errors.name ? "border-rose-300 focus:border-rose-400 focus:ring-rose-100" : ""}`}
            />
            {errors.name && <p role="alert" className="mt-1.5 text-sm font-medium text-rose-600">{errors.name}</p>}
          </div>
          <div>
            <Lbl req>Leave Validity</Lbl>
            <div className="flex flex-wrap items-center gap-6 pt-2.5">
              {VALIDITIES.map((v) => <Radio key={v} label={v} checked={validity === v} onChange={() => setValidity(v)} />)}
            </div>
          </div>
        </div>

        <div className="mt-4 grid items-end gap-4 lg:grid-cols-3">
          <div>
            <Lbl req>Leave Type</Lbl>
            <div className="flex flex-wrap items-center gap-6 pt-2.5">
              {["Paid", "Unpaid"].map((t) => <Radio key={t} label={t} checked={type === t} onChange={() => setType(t)} />)}
            </div>
          </div>
          <div>
            <Lbl>Default Leave Count</Lbl>
            <input
              value={count}
              onChange={(e) => { setCount(e.target.value); setErrors((p) => ({ ...p, count: undefined })); }}
              type="number"
              min={0}
              aria-invalid={!!errors.count}
              className={`${inp} ${errors.count ? "border-rose-300 focus:border-rose-400 focus:ring-rose-100" : ""}`}
            />
            {errors.count && <p role="alert" className="mt-1.5 text-sm font-medium text-rose-600">{errors.count}</p>}
          </div>
          <div className="pb-2.5"><Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} /></div>
        </div>

        <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} disabled={saveMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60">
            {saveMut.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            {saveMut.isPending ? "Saving\u2026" : "Submit"}
          </button>
        </div>
      </section>

      {/* List */}
      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Leave Type List</h2>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <label className="flex items-center gap-2 text-sm text-slate-500">Show
            <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded-lg border border-slate-200 px-2 py-1.5 text-sm">{[10, 25, 50].map((n) => <option key={n} value={n}>{n}</option>)}</select> entries
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-500">Search:<input value={query} onChange={(e) => { setQuery(e.target.value); setPage(1); }} className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm" /></label>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-100">
          <table className="w-full min-w-[1000px] text-sm">
            <thead>
              <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                <th className="px-4 py-3">Name</th><th className="px-4 py-3">Code</th><th className="px-4 py-3">Leave Validity</th><th className="px-4 py-3">Leave Type</th><th className="px-4 py-3">Default Leave</th><th className="px-4 py-3">Enabled</th><th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">No data available in table</td></tr>
              ) : pageRows.map((r) => (
                <tr key={r.code} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                  <td className="px-4 py-3 font-medium text-ink-800">{r.name}</td>
                  {/* The code is what a leave request stores, so it is worth showing. */}
                  <td className="px-4 py-3 font-mono text-xs text-slate-500">{r.code}</td>
                  <td className="px-4 py-3 text-ink-700">{r.validity}</td>
                  <td className="px-4 py-3 text-ink-700">{r.paid ? "Paid" : "Unpaid"}</td>
                  <td className="px-4 py-3 text-ink-700">{r.default_days}</td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => toggleEnabled(r.code)}
                      title={r.enabled ? "Disable — hides it from Apply for Leave" : "Enable"}
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold transition ${r.enabled ? "bg-emerald-50 text-emerald-700 hover:bg-emerald-100" : "bg-slate-100 text-slate-500 hover:bg-slate-200"}`}
                    >
                      {r.enabled ? "Yes" : "No"}
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => setEditRow(r)}
                        title="Edit"
                        aria-label={`Edit ${r.name}`}
                        className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:border-brand-200 hover:bg-brand-50 hover:text-brand-600"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        onClick={() => setPendingDelete(r)}
                        title="Delete"
                        aria-label={`Delete ${r.name}`}
                        className="grid h-8 w-8 place-items-center rounded-lg border border-slate-200 text-slate-500 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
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
        <EditModal
          row={editRow}
          saving={saveMut.isPending}
          onClose={() => setEditRow(null)}
          onSave={saveEdit}
        />
      )}

      {pendingDelete && (
        <ConfirmModal
          title="Delete leave type"
          message={<>Delete <strong>{pendingDelete.name}</strong>? Staff will no longer see it when applying for leave. Leave already applied for under this type is not removed.</>}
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

function EditModal({
  row, saving, onClose, onSave,
}: {
  row: LeaveTypeDef;
  saving: boolean;
  onClose: () => void;
  onSave: (next: LeaveTypeDef) => void;
}) {
  // Seeded once from the row: edits stay local until Update, so closing the
  // modal leaves the saved type untouched.
  const [name, setName] = useState(row.name);
  const [validity, setValidity] = useState(row.validity);
  const [type, setType] = useState(row.paid ? "Paid" : "Unpaid");
  const [count, setCount] = useState(String(row.default_days));
  const [enabled, setEnabled] = useState(row.enabled);
  const [error, setError] = useState("");

  function save() {
    if (!name.trim()) return setError("Name is required.");
    const days = Number(count);
    if (count.trim() === "" || !Number.isFinite(days)) return setError("Default leave count must be a number.");
    if (days < 0) return setError("Default leave count can't be negative.");
    if (saving) return;
    onSave({
      code: row.code, name: name.trim(), validity,
      paid: type === "Paid", default_days: days, enabled,
    });
  }

  return (
    <ModalShell title="Edit Leave Type" subtitle={row.code} onClose={onClose}>
      <div className="space-y-4 px-6 py-5">
        <div>
          <Lbl req>Name</Lbl>
          <input value={name} onChange={(e) => { setName(e.target.value); setError(""); }} placeholder="Enter Name" className={inp} />
        </div>

        <div>
          <Lbl req>Leave Validity</Lbl>
          <div className="flex flex-wrap items-center gap-6 pt-1">
            {VALIDITIES.map((v) => <Radio key={v} label={v} checked={validity === v} onChange={() => setValidity(v)} />)}
          </div>
        </div>

        <div className="grid items-end gap-4 sm:grid-cols-2">
          <div>
            <Lbl req>Leave Type</Lbl>
            <div className="flex flex-wrap items-center gap-6 pt-1">
              {["Paid", "Unpaid"].map((t) => <Radio key={t} label={t} checked={type === t} onChange={() => setType(t)} />)}
            </div>
          </div>
          <div><Lbl>Default Leave Count</Lbl><input value={count} onChange={(e) => setCount(e.target.value)} type="number" min={0} className={inp} /></div>
        </div>

        <Check label="Enabled" checked={enabled} onChange={() => setEnabled((v) => !v)} />

        {error && <p className="text-sm font-medium text-rose-600">{error}</p>}

        <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
          <button onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">
            Cancel
          </button>
          <button onClick={save} disabled={saving} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-6 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-60">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {saving ? "Saving\u2026" : "Update"}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}
