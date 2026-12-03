"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, X, Loader2, Search, ChevronsUpDown, ChevronUp, ChevronDown } from "lucide-react";
import { BulkActionBar, BulkDeleteButton, BulkDeleteDialog, SelectCheckbox, useBulkSelection } from "@skolar/ui";
import { ApiClientError } from "@skolar/api";
import { Card, PageHeader, Spinner, EmptyState, ErrorState, StatCard, StatsBar } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";

export type CrudField = {
  key: string;
  label: string;
  type?: "text" | "number" | "date" | "select" | "checkbox" | "textarea";
  required?: boolean;
  placeholder?: string;
  options?: { value: string; label: string }[];
  /**
   * Value the Add form starts with. Matters most for checkboxes: `coerce` reads
   * an untouched checkbox as false, so an "Enabled" flag that should default to
   * on saved as off unless the user happened to tick it.
   */
  default?: string | number | boolean;
};

export type CrudColumn<T> = { key: string; label: string; render?: (row: T) => ReactNode };

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100";

const PAGE_SIZES = [10, 25, 50, 100] as const;

/** What went wrong, in the server's own words when it gave any. */
function failText(e: unknown): string {
  if (e instanceof ApiClientError && e.error?.message) return e.error.message;
  if (e instanceof Error && e.message) return e.message;
  return "Could not save. Please try again.";
}

/**
 * Typed list + create + delete over a real ERP endpoint (not the generic record
 * store). Give it the api calls and a field schema; it renders KPIs, a searchable
 * table, an Add form and per-row delete with a friendly error on 409 (in use).
 *
 * `layout` picks how the Add form is presented:
 *   "modal"  — an Add button opens a dialog. Right for screens where the list is
 *              the point and creating is occasional.
 *   "inline" — the form sits open above the list, and the list gains a page-size
 *              selector. Right for the Class Management setup screens, where the
 *              form IS the screen and rows are entered in a run.
 */
export function AcademicList<T extends { id: string }>({
  qkey, title, list, create, remove, update, fields, columns,
  addLabel = "Add", toBody, rowExtra, layout = "modal", submitLabel = "Submit",
  filters, filtersTitle = "Search", paginate, addDisabledReason, nouns, deleteConsequence, validate,
}: {
  /** Array form when the list is scoped — the scope belongs in the cache key. */
  qkey: string | readonly unknown[];
  title: string;
  list: () => Promise<{ items: T[] }>;
  create: (body: Record<string, unknown>) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
  update?: (id: string, body: Record<string, unknown>) => Promise<unknown>;
  fields: CrudField[];
  columns: CrudColumn<T>[];
  addLabel?: string;
  toBody?: (vals: Record<string, string>) => Record<string, unknown>;
  rowExtra?: (row: T) => ReactNode;
  layout?: "modal" | "inline";
  /** Verb on the inline form's button — the screens name it differently ("Submit", "Add"). */
  submitLabel?: string;
  /** Scope pickers rendered in their own card above the list (the Search card). */
  filters?: ReactNode;
  filtersTitle?: string;
  /** Page-size selector and footer count. Defaults on for the inline layout. */
  paginate?: boolean;
  /**
   * Why the record cannot be created yet — disables Add and says so.
   *
   * For a screen whose filters ARE the new record's scope. Manage Subject
   * takes the session and class from the search bar, so adding with the bar
   * empty quietly filed the subject under no session at all: it vanished the
   * moment a session was picked, and looked for all the world like the add
   * having failed.
   */
  addDisabledReason?: string;
  /** What the rows are called in the bulk bar and delete dialog, e.g. { one: "class", many: "classes" }. */
  nouns?: { one: string; many: string };
  /**
   * What deleting one of these really does, from the backend's delete handler
   * and the foreign keys under it. Shown in the delete dialogs.
   */
  deleteConsequence?: string;
  /**
   * Checks the form before it is sent: the reason it cannot be saved, or null.
   * `editingId` is the row being edited (null on Add), so a duplicate check can
   * leave the row itself out.
   */
  validate?: (vals: Record<string, string>, editingId: string | null) => string | null;
}) {
  const qc = useQueryClient();
  const inline = layout === "inline";
  const paged$ = paginate ?? inline;
  const key = useMemo(() => (Array.isArray(qkey) ? [...qkey] : [qkey]), [qkey]);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [delRow, setDelRow] = useState<T | null>(null);
  const [delErr, setDelErr] = useState("");
  const [editRow, setEditRow] = useState<T | null>(null);
  const [sort, setSort] = useState<{ key: string; dir: "asc" | "desc" } | null>(null);
  const [pageSize, setPageSize] = useState<number>(10);
  const [page, setPage] = useState(1);
  // Remounts the inline form after a successful save so it clears back to its
  // defaults — the screen is built for entering several rows in a row.
  const [formKey, setFormKey] = useState(0);
  // Proper singular label (addLabel is "Add Class" → "Class", avoiding "New Classe").
  const singular = addLabel.replace(/^Add\s+/i, "").trim() || title.replace(/s$/, "");

  const one = nouns?.one ?? singular.replace(/^New\s+/i, "").toLowerCase();
  const many = nouns?.many ?? (/(s|x|ch|sh)$/.test(one) ? `${one}es` : `${one}s`);
  const consequence = deleteConsequence ?? "They are deleted permanently. Any the server refuses because they are still in use are kept, and the message says so.";
  const [toast, notify] = useToast();

  const listQ = useQuery({ queryKey: key, queryFn: list });
  const rows = useMemo(() => listQ.data?.items ?? [], [listQ.data]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return rows;
    return rows.filter((r) => JSON.stringify(r).toLowerCase().includes(s));
  }, [rows, q]);

  const sorted = useMemo(() => {
    if (!sort) return filtered;
    const { key, dir } = sort;
    // Sort the raw row values, not the rendered cell: dates arrive ISO, which
    // orders correctly as text, while "01 Jan, 2020" would not.
    return [...filtered].sort((a, b) => {
      const d = cmp((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]);
      return dir === "asc" ? d : -d;
    });
  }, [filtered, sort]);

  // A shrinking result set can strand the viewer on a page that no longer exists.
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  useEffect(() => { if (page > pageCount) setPage(1); }, [page, pageCount]);
  useEffect(() => { setPage(1); }, [q, pageSize]);
  const paged = useMemo(
    () => (paged$ ? sorted.slice((page - 1) * pageSize, page * pageSize) : sorted),
    [paged$, sorted, page, pageSize],
  );

  const create$ = useMutation({
    mutationFn: (body: Record<string, unknown>) => create(body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: key });
      setOpen(false);
      setFormKey((k) => k + 1);
      notify(`${singular} saved`);
    },
    // A create that half-succeeded (a class saved, one of its sections refused)
    // still changed the list, so it is re-read either way.
    onError: () => { qc.invalidateQueries({ queryKey: key }); },
  });
  const del$ = useMutation({
    mutationFn: (id: string) => remove(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: key }); setDelRow(null); setDelErr(""); },
    onError: (e: unknown) => setDelErr(e instanceof Error ? e.message : "Could not delete."),
  });
  // Selection for bulk delete. A new search or scope clears it, so a selection
  // made under one filter is never deleted under another.
  const selection = useBulkSelection(paged.map((r) => r.id), JSON.stringify([key, q]));
  const [bulkOpen, setBulkOpen] = useState(false);
  const bulk$ = useMutation({
    // The list's own single delete, one row at a time: whatever it refuses
    // ("still in use") is reported, the rest is deleted.
    mutationFn: () => deleteEach(selection.allMatching ? sorted.map((r) => r.id) : selection.ids, remove),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: key });
      setBulkOpen(false); selection.clear();
      notify(bulkMessage(r.done === 1 ? one : many, r));
    },
    onError: (e) => { setBulkOpen(false); notify(e instanceof Error ? e.message : "Could not delete."); },
  });
  const bulkCount = selection.count(sorted.length);

  const update$ = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => update!(id, body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: key }); setEditRow(null); notify("Changes saved"); },
    onError: () => { qc.invalidateQueries({ queryKey: key }); },
  });

  const submitCreate = (vals: Record<string, string>) => {
    if (addDisabledReason) return;
    create$.mutate(toBody ? toBody(vals) : coerce(vals, fields));
  };

  if (listQ.isLoading) return <Spinner />;
  if (listQ.isError) return <ErrorState message={`Could not load ${title}.`} />;

  const toggleSort = (key: string) =>
    setSort((s) => (s?.key !== key ? { key, dir: "asc" } : s.dir === "asc" ? { key, dir: "desc" } : null));

  return (
    <>
      <PageHeader title={title} />
      {/* With a filter card the Add button belongs on the list itself, next to
          the rows it adds to, rather than floating above the search. */}
      {!inline && !filters && (
        <StatsBar
          actions={
            <button onClick={() => setOpen(true)} disabled={!!addDisabledReason} title={addDisabledReason} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50">
              <Plus className="h-4 w-4" /> {addLabel}
            </button>
          }
        >
          <StatCard label={`Total ${title}`} value={rows.length} />
        </StatsBar>
      )}

      {filters && (
        <Card className="mt-6 p-0">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="text-base font-bold text-ink-900">{filtersTitle}</h2>
          </div>
          <div className="px-5 py-5">{filters}</div>
        </Card>
      )}

      {inline && (
        <Card className="mt-6 p-0">
          <div className="border-b border-slate-100 px-5 py-4">
            <h2 className="text-base font-bold text-ink-900">{addLabel}</h2>
          </div>
          <FormBody
            key={formKey}
            fields={fields}
            cols={3}
            busy={create$.isPending}
            error={create$.isError ? failText(create$.error) : ""}
            onEdit={() => { if (create$.isError) create$.reset(); }}
            validate={validate ? (v) => validate(v, null) : undefined}
            submitLabel={submitLabel}
            onSubmit={submitCreate}
          />
        </Card>
      )}

      <Card className="mt-6 p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <h2 className="font-semibold text-ink-900">
            {inline ? `All ${singular} List` : filters ? `${singular} List` : `${title} list`}
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            {filters && !inline && (
              <div className="flex items-center gap-2">
                {addDisabledReason && <span className="text-xs text-slate-500">{addDisabledReason}</span>}
                <button onClick={() => setOpen(true)} disabled={!!addDisabledReason} title={addDisabledReason} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 px-3.5 text-sm font-semibold text-white transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50">
                  <Plus className="h-4 w-4" /> {addLabel}
                </button>
              </div>
            )}
            {paged$ && (
              <label className="flex items-center gap-2 text-sm text-slate-500">
                Show
                <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-sm text-slate-700 outline-none focus:border-brand-400">
                  {PAGE_SIZES.map((n) => <option key={n} value={n}>{n}</option>)}
                </select>
                entries
              </label>
            )}
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search…" className="w-48 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-sm outline-none focus:border-brand-400 focus:bg-white" />
            </div>
          </div>
        </div>
        {paged.length === 0 ? (
          <EmptyState
            title={rows.length === 0 ? `No ${title.toLowerCase()} yet` : "No matches"}
            hint={rows.length === 0 ? (inline ? `Use the ${addLabel} form above to create the first one.` : `Click “${addLabel}” to create the first one.`) : "Try a different search."}
          />
        ) : (
          <>
            {bulkCount > 0 && (
              <div className="px-5 pt-3">
                <BulkActionBar selection={selection} total={sorted.length} noun={many}>
                  <BulkDeleteButton onClick={() => setBulkOpen(true)} />
                </BulkActionBar>
              </div>
            )}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                    <th className="w-10 py-3 pl-5">
                      <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label={`Select every ${one} on this page`} />
                    </th>
                    {columns.map((c) => {
                      const active = sort?.key === c.key;
                      const Arrow = !active ? ChevronsUpDown : sort.dir === "asc" ? ChevronUp : ChevronDown;
                      return (
                        <th key={c.key} className="px-5 py-3 font-semibold">
                          <button
                            type="button"
                            onClick={() => toggleSort(c.key)}
                            className={`inline-flex items-center gap-1 uppercase tracking-wide transition hover:text-ink-700 ${active ? "text-ink-700" : ""}`}
                          >
                            {c.label}
                            <Arrow className={`h-3.5 w-3.5 ${active ? "text-brand-500" : "text-slate-300"}`} />
                          </button>
                        </th>
                      );
                    })}
                    <th className="px-5 py-3"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paged.map((r) => (
                    <tr key={r.id} className="hover:bg-slate-50/50">
                      <td className="py-3 pl-5">
                        <SelectCheckbox checked={selection.isSelected(r.id)} onChange={() => selection.toggle(r.id)} label={`Select this ${one}`} />
                      </td>
                      {columns.map((c, i) => (
                        <td key={c.key} className={`px-5 py-3 ${i === 0 ? "font-semibold text-ink-800" : "text-ink-700"}`}>
                          {c.render ? c.render(r) : String((r as Record<string, unknown>)[c.key] ?? "—")}
                        </td>
                      ))}
                      <td className="px-5 py-3">
                        <div className="flex items-center justify-end gap-1">
                          {rowExtra?.(r)}
                          {update && <button onClick={() => setEditRow(r)} title="Edit" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>}
                          <button onClick={() => { setDelErr(""); setDelRow(r); }} title="Delete" className="rounded-lg p-1.5 text-rose-500 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {paged$ && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-3 text-sm text-slate-500">
                <p>
                  Showing {(page - 1) * pageSize + 1} to {Math.min(page * pageSize, sorted.length)} of {sorted.length} entries
                </p>
                <div className="flex items-center gap-2">
                  <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-ink-700 transition hover:bg-slate-50 disabled:opacity-40">Previous</button>
                  <span className="text-slate-400">Page {page} of {pageCount}</span>
                  <button onClick={() => setPage((p) => Math.min(pageCount, p + 1))} disabled={page >= pageCount} className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-ink-700 transition hover:bg-slate-50 disabled:opacity-40">Next</button>
                </div>
              </div>
            )}
          </>
        )}
      </Card>

      {open && <FormModal singular={singular} fields={fields} busy={create$.isPending} error={create$.isError ? failText(create$.error) : ""} onEdit={() => { if (create$.isError) create$.reset(); }} validate={validate ? (v) => validate(v, null) : undefined} onClose={() => { setOpen(false); create$.reset(); }} onSubmit={submitCreate} />}
      {editRow && <FormModal singular={singular} mode="edit" initial={editRow as Record<string, unknown>} fields={fields} busy={update$.isPending} error={update$.isError ? failText(update$.error) : ""} onEdit={() => { if (update$.isError) update$.reset(); }} validate={validate ? (v) => validate(v, editRow.id) : undefined} onClose={() => { setEditRow(null); update$.reset(); }} onSubmit={(vals) => update$.mutate({ id: editRow.id, body: toBody ? toBody(vals) : coerce(vals, fields) })} />}
      {delRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setDelRow(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-ink-900">Delete this {singular.toLowerCase()}?</h3>
            <p className="mt-1 text-sm text-slate-500">{deleteConsequence ?? "This removes it permanently."}</p>
            {delErr && <p className="mt-3 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">{delErr}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setDelRow(null)} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button onClick={() => del$.mutate(delRow.id)} disabled={del$.isPending} className="inline-flex h-10 items-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60">{del$.isPending ? "Deleting…" : "Delete"}</button>
            </div>
          </div>
        </div>
      )}
      {bulkOpen && (
        <BulkDeleteDialog
          count={bulkCount}
          noun={bulkCount === 1 ? one : many}
          consequence={consequence}
          allMatching={selection.allMatching}
          busy={bulk$.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => bulk$.mutate()}
        />
      )}
      <Toast message={toast} />
    </>
  );
}

/** Orders mixed cell values. Booleans rank false < true so "No" groups before "Yes". */
function cmp(a: unknown, b: unknown): number {
  const aEmpty = a === null || a === undefined || a === "";
  const bEmpty = b === null || b === undefined || b === "";
  if (aEmpty || bEmpty) return aEmpty && bEmpty ? 0 : aEmpty ? -1 : 1;
  if (typeof a === "boolean" || typeof b === "boolean") return Number(a) - Number(b);
  if (typeof a === "number" && typeof b === "number") return a - b;
  // numeric:true keeps "Class 2" ahead of "Class 10".
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

function coerce(vals: Record<string, string>, fields: CrudField[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    const raw = vals[f.key];
    if (f.type === "checkbox") { out[f.key] = raw === "true"; continue; }
    if (raw === undefined || raw === "") continue;
    out[f.key] = f.type === "number" ? Number(raw) : raw;
  }
  return out;
}

/**
 * The field grid + submit row, shared by the inline form and the modal so both
 * render a field schema identically. Checkboxes drop to their own row under the
 * inputs — they read as flags on the record, not as another value to fill in.
 */
function FormBody({ fields, cols, busy, error, submitLabel, onSubmit, initial, onCancel, onEdit, validate }: {
  fields: CrudField[];
  cols: 2 | 3;
  busy: boolean;
  /** The server's reason the last save failed; empty when it did not. */
  error: string;
  /** Called on any change, so a stale failure clears once the form is corrected. */
  onEdit?: () => void;
  validate?: (vals: Record<string, string>) => string | null;
  submitLabel: string;
  onSubmit: (vals: Record<string, string>) => void;
  initial?: Record<string, unknown>;
  onCancel?: () => void;
}) {
  const [vals, setVals] = useState<Record<string, string>>(() => {
    const o: Record<string, string> = {};
    // Field defaults first, then the row being edited overrides them — so Add
    // starts from the intended defaults and Edit still shows the saved values.
    for (const f of fields) if (f.default !== undefined) o[f.key] = String(f.default);
    if (initial) for (const [k, v] of Object.entries(initial)) o[k] = v == null ? "" : String(v);
    return o;
  });
  const [problem, setProblem] = useState("");
  const set = (k: string, v: string) => { setVals((s) => ({ ...s, [k]: v })); setProblem(""); onEdit?.(); };

  const inputs = fields.filter((f) => f.type !== "checkbox");
  const flags = fields.filter((f) => f.type === "checkbox");

  function submit() {
    const req = fields.filter((f) => f.required);
    if (req.some((f) => !(vals[f.key] ?? "").trim())) { setProblem("Please fill the required fields."); return; }
    const why = validate?.(vals);
    if (why) { setProblem(why); return; }
    setProblem("");
    onSubmit(vals);
  }

  return (
    <>
      <div className="px-5 py-5">
        <div className={`grid gap-4 sm:grid-cols-2 ${cols === 3 ? "lg:grid-cols-3" : ""}`}>
          {inputs.map((f) => (
            <div key={f.key} className={f.type === "textarea" ? "sm:col-span-2 lg:col-span-1" : ""}>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">
                {f.label}{f.required && <span className="text-rose-500"> *</span>}
              </label>
              {f.type === "select" ? (
                <select value={vals[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} className={inputCls}>
                  <option value="">Select…</option>
                  {(f.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : f.type === "textarea" ? (
                <textarea rows={3} value={vals[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} placeholder={f.placeholder} className={`${inputCls} resize-y`} />
              ) : (
                <input type={f.type ?? "text"} value={vals[f.key] ?? ""} onChange={(e) => set(f.key, e.target.value)} placeholder={f.placeholder} className={inputCls} />
              )}
            </div>
          ))}
        </div>

        {flags.length > 0 && (
          <div className="mt-5 flex flex-wrap items-center gap-x-10 gap-y-3">
            {flags.map((f) => (
              <label key={f.key} className="flex items-center gap-2 text-sm font-medium text-slate-700">
                <input type="checkbox" checked={vals[f.key] === "true"} onChange={(e) => set(f.key, e.target.checked ? "true" : "false")} className="h-4 w-4 rounded border-slate-300 text-brand-600 focus:ring-brand-400" />
                {f.label}
              </label>
            ))}
          </div>
        )}

        {(problem || error) && (
          <p role="alert" className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">
            {problem || error}
          </p>
        )}
      </div>

      <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
        {onCancel && (
          <button onClick={onCancel} disabled={busy} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
        )}
        <button onClick={submit} disabled={busy} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">
          {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : submitLabel}
        </button>
      </div>
    </>
  );
}

function FormModal({ singular, fields, busy, error, onClose, onSubmit, initial, mode = "create", onEdit, validate }: {
  singular: string; fields: CrudField[]; busy: boolean; error: string;
  onEdit?: () => void; validate?: (vals: Record<string, string>) => string | null;
  onClose: () => void; onSubmit: (vals: Record<string, string>) => void;
  initial?: Record<string, unknown>; mode?: "create" | "edit";
}) {
  return (
    <div className={fields.length <= 4 ? "fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50"} onClick={busy ? undefined : onClose}>
      <div className={fields.length <= 4 ? "max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white shadow-xl" : "h-full w-full overflow-y-auto bg-white shadow-xl"} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">{mode === "edit" ? "Edit" : "New"} {singular}</h3>
          <button onClick={onClose} disabled={busy} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"><X className="h-4 w-4" /></button>
        </div>
        <FormBody fields={fields} cols={2} busy={busy} error={error} onEdit={onEdit} validate={validate} submitLabel="Save" onSubmit={onSubmit} initial={initial} onCancel={onClose} />
      </div>
    </div>
  );
}
