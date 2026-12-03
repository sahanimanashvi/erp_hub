"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, Pencil, Trash2, X, Loader2, type LucideIcon } from "lucide-react";
import { api } from "@skolar/api";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, Pager,
  SelectCheckbox, useBulkSelection,
} from "@skolar/ui";
import { Card, PageHeader, Spinner, EmptyState, ErrorState, StatCard, StatsBar } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";
import { DownloadMenu } from "@principal/components/DownloadMenu";
import { bulkMessage } from "@principal/lib/bulk";

export type Field = {
  key: string;
  label: string;
  /** "image" uploads a picture through the school's media store and keeps the
   *  URL on the record — what the Gallery needs to hold an actual photograph. */
  /** "checks": several of `options` ticked, with Select all; stored as the
   *  ticked options joined by ", " in `options` order ("Students, Parents"). */
  type?: "text" | "number" | "date" | "time" | "textarea" | "select" | "image" | "checks";
  options?: string[];
  required?: boolean;
  placeholder?: string;
  /** For `type: "number"`: the range the field means. A field that says
   *  "Rating (1-5)" and then stores 9, -2 or 3.5 is worse than no label at
   *  all, so a field that declares a range is held to it — on the input, and
   *  again when Save is pressed, where typing past the spinner cannot slip by.
   *  Left out, the field takes any number, as every number field did before. */
  min?: number;
  max?: number;
  /** Whole numbers only: a 1-5 rating is not 3.5. */
  integer?: boolean;
  /** Exactly this many digits (a mobile number): the box takes digits only,
   *  no more than this many, and Save asks for all of them. */
  digits?: number;
  /** For `type: "date"`: not after today, on the picker, on Save, and as the
   *  most the list's date filter offers. */
  notFuture?: boolean;
  /** For `type: "date"`: not before today (a deadline), on the picker and on
   *  Save (sheet round 9, BUG-87). */
  notPast?: boolean;
  /** What a new record starts with (today's date, the time now). */
  defaultValue?: () => string;
  /** Shown only while this holds for what the form has so far. A hidden field
   *  is neither asked for nor saved (an edit clears what it held), so a
   *  "Specific Product" picker goes away when the rule applies to everything. */
  showWhen?: (vals: Record<string, string>) => boolean;
  /** For `type: "select"`: choices read from the form so far, in place of `options`. */
  optionsFrom?: (vals: Record<string, string>) => string[];
  /** For `type: "select"`: its label, read from the form so far, in place of `label`. */
  labelFrom?: (vals: Record<string, string>) => string;
  /** Fields emptied whenever this one changes: a product picked for "Specific
   *  Product" is not a category once Applies To says Product Category. */
  clears?: string[];
};

type Rec = { id: string; module: string; data: Record<string, unknown>; created_at: string | null };
/** A record as RecordsModule lists it, for a module's own `editor` and `rowActions`. */
export type RecordRow = Rec;

const inputCls =
  "w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-100";

function fmt(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  return String(v);
}

/** Whether a stored field holds anything — the same emptiness `fmt` shows as "—". */
function hadValue(v: unknown): boolean {
  return v !== null && v !== undefined && v !== "";
}

/** What is wrong with a number field's value, in words, or "" when nothing is. */
function numberError(f: Field, raw: string): string {
  if (f.type !== "number" || raw.trim() === "") return "";
  const n = Number(raw);
  const whole = f.integer ? "whole " : "";
  const range =
    f.min !== undefined && f.max !== undefined ? ` from ${f.min} to ${f.max}`
    : f.min !== undefined ? ` of ${f.min} or more`
    : f.max !== undefined ? ` of ${f.max} or less`
    : "";
  const must = `${f.label} must be a ${whole}number${range}.`;
  if (!Number.isFinite(n)) return must;
  if (f.integer && !Number.isInteger(n)) return must;
  if (f.min !== undefined && n < f.min) return must;
  if (f.max !== undefined && n > f.max) return must;
  return "";
}

/** The media store's own limit (MAX_MEDIA_BYTES in the ERP's site routes). */
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** A picture in a list cell is worth more than its URL. The media store's own
 *  address is root-relative when it holds the bytes itself, so that form counts. */
function isImageUrl(v: unknown): v is string {
  return typeof v === "string" && (v.startsWith("data:image/") || /^https?:\/\//.test(v) || v.startsWith("/api/erp/site/media/"));
}

/**
 * Full CRUD module over the generic /api/erp/records/{module} store. Give it a
 * module key + a field schema and it renders KPIs, a filtered, paged list, an
 * Add modal (create), per-row and bulk delete — all persisted server-side.
 *
 * Filters come from the schema: every select field (plus any named in
 * `filterKeys`) is a filter, and a date range runs on the first date field, or
 * on when the record was created. They depend on each other: each filter offers
 * only the values found among the rows the OTHER filters leave, with counts, so
 * picking one narrows the rest to what actually exists.
 */
export function RecordsModule({
  module, title, subtitle, fields, columns, addLabel = "Add",
  extraKpis, filter, defaultOpen = false, quickAction, derive, filterKeys, uniqueBy, cell, dateFilter = true, validate, downloads = false,
  editor, rowActions, columnLabels, facetValue,
}: {
  module: string;
  title: string;
  /** The line under the heading, saying what this list is for. */
  subtitle?: string;
  fields: Field[];
  columns?: string[]; // field keys to show as table columns (default: first 4)
  addLabel?: string;
  extraKpis?: (rows: Rec[]) => { label: string; value: string | number }[];
  filter?: (r: Rec) => boolean; // scope which records this view shows
  defaultOpen?: boolean; // open the Add modal on mount (entry-first pages)
  /** One-click row action that patches the record (e.g. "Fulfill" → status Delivered).
   *  Shown only for rows `when` accepts; the patch is merged over the row's data. */
  quickAction?: { label: string; icon?: LucideIcon; when?: (r: Rec) => boolean; patch: (r: Rec) => Record<string, unknown> };
  /** Fields computed from what was typed, stored alongside it — a line total, a
   *  tax amount. Runs on create and on edit, so a corrected quantity re-prices
   *  the record instead of leaving a stale total behind. */
  derive?: (data: Record<string, unknown>) => Record<string, unknown>;
  /** Text fields to filter by as well as the select fields (e.g. a host, a route). */
  filterKeys?: string[];
  /** Field key that must be unique in this module — a second "Newspaper" in a
   *  list of enquiry sources is not a second source, it is the same one typed
   *  twice, and everything downstream then has two ids for one thing. Compared
   *  trimmed and without case. Left unset, duplicates are allowed as before. */
  uniqueBy?: string;
  /** Show a table cell differently from what is stored (a past date reading Overdue).
   *  Return undefined to show the stored value. */
  cell?: (r: Rec, key: string) => React.ReactNode | undefined;
  /** The From/To date filter. Off for a short settings list (rules, devices),
   *  where when a row was created is not something anyone looks it up by. */
  dateFilter?: boolean;
  /** The module's own rule on what was typed, checked on Save; returns what is
   *  wrong, or "". `rows` is every record of the module, less the one edited.
   *  The API holds the same rules (app/record_rules.py). */
  /** `changed(key)`: whether this save changes that field (always true when
   *  adding). An edit is checked on what it changes, so an old record is not
   *  refused for a value nobody touched, the same as the API. */
  validate?: (vals: Record<string, string>, rows: Rec[], changed: (key: string) => boolean) => string;
  /** A Download button (PDF, Excel, image) for the list as filtered (sheet round 9, BUG-60). */
  downloads?: boolean;
  /** The module's own add / edit form, in place of the one built from `fields`, for a
   *  record a flat form cannot hold (a purchase order with several items, sheet round 11
   *  BUG-146). It saves the record itself; `record` is null when adding. `fields` still
   *  name the columns and the filters. */
  editor?: (p: { record: Rec | null; rows: Rec[]; close: () => void }) => React.ReactNode;
  /** Buttons of the module's own for a row (Approve, Receive), before Edit and Delete. */
  rowActions?: (r: Rec) => React.ReactNode;
  /** Headings for columns the form does not collect (a reference number). */
  columnLabels?: Record<string, string>;
  /** What a filter and the search read for a field, when it is not the stored value
   *  (an old status read in today's words). Undefined: the stored value. */
  facetValue?: (r: Rec, key: string) => string | undefined;
}) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(defaultOpen);
  const [q, setQ] = useState("");
  const [delId, setDelId] = useState<string | null>(null);
  const [editRec, setEditRec] = useState<Rec | null>(null);

  const listQ = useQuery({ queryKey: ["records", module], queryFn: () => api.moduleRecords(module) });
  const rows = useMemo(() => {
    const all = (listQ.data as Rec[] | undefined) ?? [];
    return filter ? all.filter(filter) : all;
  }, [listQ.data, filter]);

  /** Is this value already a record's `uniqueBy` field? `exceptId` lets an edit
   *  keep its own name. Every row in the module counts, including any the
   *  `filter` above hides — a name is taken whether or not this view shows it. */
  const taken = (value: string, exceptId?: string) => {
    if (!uniqueBy) return false;
    const want = value.trim().toLowerCase();
    if (!want) return false;
    const all = (listQ.data as Rec[] | undefined) ?? [];
    return all.some(
      (r) => r.id !== exceptId && String((r.data ?? {})[uniqueBy] ?? "").trim().toLowerCase() === want,
    );
  };

  const cols = columns ?? fields.slice(0, 4).map((f) => f.key);
  // A column can name a field the form does not collect (a derived line total),
  // so an unknown key is title-cased rather than shown raw as "tax_amount".
  const colLabel = (k: string) =>
    columnLabels?.[k] ?? fields.find((f) => f.key === k)?.label ?? k.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  const valueOf = (r: Rec, k: string) => facetValue?.(r, k) ?? String(r.data[k] ?? "");

  // ---- Filters: select fields (+ filterKeys) and a date range.
  const facetKeys = useMemo(
    () => Array.from(new Set([...fields.filter((f) => f.type === "select").map((f) => f.key), ...(filterKeys ?? [])])),
    [fields, filterKeys],
  );
  const dateField = fields.find((f) => f.type === "date");
  const dateKey = dateField?.key ?? null;
  // A list of things that happened offers no future dates to filter by.
  const filterMax = dateField?.notFuture ? new Date().toLocaleDateString("en-CA") : undefined;
  const dateLabel = dateKey ? colLabel(dateKey) : "Created";
  const [facet, setFacet] = useState<Record<string, string>>({});
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const dateOf = (r: Rec) => String((dateKey ? r.data[dateKey] : r.created_at) ?? "").slice(0, 10);
  const passes = (r: Rec, skip?: string) => {
    const s = q.trim().toLowerCase();
    if (s && !Object.values(r.data).some((v) => String(v ?? "").toLowerCase().includes(s))
      && !(facetValue && cols.some((c) => (facetValue(r, c) ?? "").toLowerCase().includes(s)))) return false;
    for (const k of facetKeys) {
      if (k === skip || !facet[k]) continue;
      if (valueOf(r, k) !== facet[k]) return false;
    }
    if (from || to) {
      const d = dateOf(r);
      if (!d || (from && d < from) || (to && d > to)) return false;
    }
    return true;
  };
  const filtered = useMemo(() => rows.filter((r) => passes(r)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, q, facet, from, to, facetKeys, dateKey]);
  // Each filter's choices: the values among rows that pass every OTHER filter.
  const facetOptions = useMemo(() => {
    const out: Record<string, { value: string; label: string }[]> = {};
    for (const k of facetKeys) {
      const counts = new Map<string, number>();
      for (const r of rows) {
        if (!passes(r, k)) continue;
        const v = valueOf(r, k).trim();
        if (v) counts.set(v, (counts.get(v) ?? 0) + 1);
      }
      if (facet[k] && !counts.has(facet[k])) counts.set(facet[k], 0);
      out[k] = Array.from(counts.entries()).sort((a, b) => a[0].localeCompare(b[0])).map(([v, n]) => ({ value: v, label: `${v} (${n})` }));
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q, facet, from, to, facetKeys, dateKey]);
  const activeFilters = (q.trim() ? 1 : 0) + Object.values(facet).filter(Boolean).length + (from ? 1 : 0) + (to ? 1 : 0);
  const clearFilters = () => { setQ(""); setFacet({}); setFrom(""); setTo(""); };
  // A search alone has no filters to clear, so the empty list says what will help.
  const searchOnly = !!q.trim() && !from && !to && !Object.values(facet).some(Boolean);

  // ---- Paging and selection (a filter change clears the selection).
  const PER = 25;
  const [offset, setOffset] = useState(0);
  const filterKey = JSON.stringify([q, facet, from, to]);
  useEffect(() => setOffset(0), [filterKey]);
  const pageRows = filtered.slice(offset, offset + PER);
  const selection = useBulkSelection(pageRows.map((r) => r.id), filterKey);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [toast, notify] = useToast();
  const bulkDel = useMutation({
    mutationFn: () => api.bulkDeleteModuleRecords(module, selection.allMatching ? filtered.map((r) => r.id) : selection.ids),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["records", module] });
      setBulkOpen(false); selection.clear();
      notify(bulkMessage(r.affected === 1 ? "entry" : "entries", r));
    },
    onError: (e) => { setBulkOpen(false); notify(e instanceof Error ? e.message : "Could not delete the entries"); },
  });

  const create = useMutation({
    mutationFn: (data: Record<string, unknown>) => api.createModuleRecord(module, derive ? { ...data, ...derive(data) } : data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["records", module] }); setOpen(false); },
  });
  const update = useMutation({
    mutationFn: ({ id, data }: { id: string; data: Record<string, unknown> }) => api.updateModuleRecord(module, id, derive ? { ...data, ...derive(data) } : data),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["records", module] }); setEditRec(null); },
  });
  const del = useMutation({
    mutationFn: (id: string) => api.deleteModuleRecord(module, id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["records", module] }); setDelId(null); },
  });

  if (listQ.isLoading) return <Spinner />;
  if (listQ.isError) return <ErrorState message={`Could not load ${title}.`} />;

  const kpis = [{ label: `Total ${title}`, value: rows.length }, ...(extraKpis?.(rows) ?? [])];

  return (
    <>
      <PageHeader title={title} subtitle={subtitle} />
      <StatsBar
        actions={
          <>
            {downloads && (
              <DownloadMenu
                title={title}
                subtitle={`${filtered.length} of ${rows.length} ${title.toLowerCase()}`}
                disabled={filtered.length === 0}
                onDone={notify}
                sections={() => [{ header: cols.map(colLabel), rows: filtered.map((r) => cols.map((c) => fmt(r.data[c]))) }]}
              />
            )}
            <button onClick={() => setOpen(true)} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95">
              <Plus className="h-4 w-4" /> {addLabel}
            </button>
          </>
        }
      >
        {kpis.map((k) => <StatCard key={k.label} label={k.label} value={k.value} />)}
      </StatsBar>

      <Card className="mt-6 p-0">
        <div className="space-y-3 border-b border-slate-100 px-5 py-4">
          <h2 className="font-semibold text-ink-900">{title} list <span className="text-sm font-normal text-slate-400">· {filtered.length} of {rows.length}</span></h2>
          <FilterBar active={activeFilters} onClear={clearFilters}>
            <FilterSearch value={q} onChange={setQ} placeholder={`Search ${title.toLowerCase()}`} />
            {facetKeys.map((k) => (
              <FilterSelect
                key={k}
                label={colLabel(k)}
                value={facet[k] ?? ""}
                onChange={(v) => setFacet((f) => ({ ...f, [k]: v }))}
                options={facetOptions[k] ?? []}
              />
            ))}
            {dateFilter && (<>
            <div className="w-full min-w-[140px] sm:w-40">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">{dateLabel} from</label>
              <input type="date" value={from} max={to || filterMax} onChange={(e) => setFrom(e.target.value)} className={`${inputCls} h-10 py-0`} />
            </div>
            <div className="w-full min-w-[140px] sm:w-40">
              <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">{dateLabel} to</label>
              <input type="date" value={to} min={from || undefined} max={filterMax} onChange={(e) => setTo(e.target.value)} className={`${inputCls} h-10 py-0`} />
            </div>
            </>)}
          </FilterBar>
          <BulkActionBar selection={selection} total={filtered.length} noun="entries">
            <BulkDeleteButton onClick={() => setBulkOpen(true)} />
          </BulkActionBar>
        </div>
        {filtered.length === 0 ? (
          <EmptyState title={rows.length === 0 ? `No ${title.toLowerCase()} yet` : "No matches"} hint={rows.length === 0 ? `Click “${addLabel}” to create the first entry.` : searchOnly ? "Try a different search." : "Try other filters, or clear them."} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wide text-slate-400">
                  <th className="w-10 py-3 pl-5">
                    <SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every entry on this page" />
                  </th>
                  {cols.map((c) => <th key={c} className="px-5 py-3 font-semibold">{colLabel(c)}</th>)}
                  {/* Labelled, not blank: edit and delete live here and an
                      unnamed column reads as padding, so they go unnoticed. */}
                  <th className="px-5 py-3 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {pageRows.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50/50">
                    <td className="py-3 pl-5">
                      <SelectCheckbox checked={selection.isSelected(r.id)} onChange={() => selection.toggle(r.id)} label={`Select ${fmt(r.data[cols[0] ?? ""])}`} />
                    </td>
                    {cols.map((c, i) => (
                      <td key={c} className={`px-5 py-3 ${i === 0 ? "font-semibold text-ink-800" : "text-ink-700"}`}>
                        {fields.find((f) => f.key === c)?.type === "image" && isImageUrl(r.data[c]) ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={r.data[c] as string} alt="" className="h-12 w-16 rounded-lg border border-slate-200 object-cover" />
                        ) : cell?.(r, c) ?? fmt(r.data[c])}
                      </td>
                    ))}
                    <td className="px-5 py-3">
                      <div className="flex items-center justify-end gap-1">
                        {quickAction && (quickAction.when?.(r) ?? true) && (
                          <button
                            onClick={() => update.mutate({ id: r.id, data: { ...r.data, ...quickAction.patch(r) } })}
                            disabled={update.isPending}
                            className="mr-1 inline-flex h-8 items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 disabled:opacity-60"
                          >
                            {quickAction.icon && <quickAction.icon className="h-3.5 w-3.5" />} {quickAction.label}
                          </button>
                        )}
                        {rowActions?.(r)}
                        <button onClick={() => setEditRec(r)} aria-label="Edit" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-brand-50 hover:text-brand-600"><Pencil className="h-4 w-4" /></button>
                        <button onClick={() => setDelId(r.id)} aria-label="Delete" className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-500"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager offset={offset} limit={PER} total={filtered.length} onOffset={setOffset} />
          </div>
        )}
      </Card>

      {bulkOpen && (
        <BulkDeleteDialog
          count={selection.count(filtered.length)}
          noun={selection.count(filtered.length) === 1 ? "entry" : "entries"}
          consequence="They are removed permanently."
          allMatching={selection.allMatching}
          busy={bulkDel.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => bulkDel.mutate()}
        />
      )}
      <Toast message={toast} />

      {editor && open && editor({ record: null, rows: (listQ.data as Rec[] | undefined) ?? [], close: () => setOpen(false) })}
      {editor && editRec && editor({ record: editRec, rows: ((listQ.data as Rec[] | undefined) ?? []).filter((r) => r.id !== editRec.id), close: () => setEditRec(null) })}
      {!editor && open && <AddModal title={title} fields={fields} busy={create.isPending} error={create.isError ? errText(create.error) : ""} onClose={() => { create.reset(); setOpen(false); }} onSubmit={(d) => create.mutate(d)} uniqueBy={uniqueBy} isTaken={(v) => taken(v)} check={validate ? (v, changed) => validate(v, (listQ.data as Rec[] | undefined) ?? [], changed) : undefined} />}
      {!editor && editRec && <AddModal mode="edit" title={title} fields={fields} initial={editRec.data} busy={update.isPending} error={update.isError ? errText(update.error) : ""} onClose={() => { update.reset(); setEditRec(null); }} onSubmit={(d) => update.mutate({ id: editRec.id, data: d })} uniqueBy={uniqueBy} isTaken={(v) => taken(v, editRec.id)} check={validate ? (v, changed) => validate(v, ((listQ.data as Rec[] | undefined) ?? []).filter((r) => r.id !== editRec.id), changed) : undefined} />}
      {delId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={() => setDelId(null)}>
          <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-base font-bold text-ink-900">Delete entry?</h3>
            <p className="mt-1 text-sm text-slate-500">This removes the record permanently.</p>
            <div className="mt-5 flex justify-end gap-2">
              <button onClick={() => setDelId(null)} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50">Cancel</button>
              <button onClick={() => del.mutate(delId)} disabled={del.isPending} className="inline-flex h-10 items-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60">{del.isPending ? "Deleting…" : "Delete"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

/** The ticked options of a "checks" field, in `options` order. */
export function checkedOptions(value: string, options: string[]): string[] {
  const picked = value.split(",").map((x) => x.trim()).filter(Boolean);
  return options.filter((o) => picked.includes(o));
}

function ChecksInput({ label, options, value, onChange }: {
  label: string; options: string[]; value: string; onChange: (v: string) => void;
}) {
  const picked = checkedOptions(value, options);
  const all = options.length > 0 && picked.length === options.length;
  const set = (next: string[]) => onChange(options.filter((o) => next.includes(o)).join(", "));
  const box = (on: boolean) =>
    `grid h-4 w-4 shrink-0 place-items-center rounded border ${on ? "border-brand-600 bg-brand-600 text-white" : "border-slate-300 bg-white"}`;
  const tick = <svg viewBox="0 0 20 20" className="h-3 w-3" fill="currentColor" aria-hidden="true"><path d="M8 13.5l-3.5-3.5 1.4-1.4L8 10.7l6.1-6.1 1.4 1.4z" /></svg>;
  return (
    <div role="group" aria-label={label} className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
      <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-semibold text-ink-800">
        <input type="checkbox" className="sr-only" checked={all} onChange={() => set(all ? [] : options)} />
        <span className={box(all)}>{all && tick}</span> Select all
      </label>
      {options.map((o) => {
        const on = picked.includes(o);
        return (
          <label key={o} className="inline-flex cursor-pointer items-center gap-2 text-sm text-ink-700">
            <input type="checkbox" className="sr-only" checked={on} onChange={() => set(on ? picked.filter((x) => x !== o) : [...picked, o])} />
            <span className={box(on)}>{on && tick}</span> {o}
          </label>
        );
      })}
    </div>
  );
}

/** The server's own words for a refused save (a rule in record_rules), else a plain fallback. */
function errText(e: unknown): string {
  const m = (e as { error?: { message?: string } } | null)?.error?.message;
  return m || "Could not save. Please try again.";
}

function AddModal({ title, fields, busy, error, onClose, onSubmit, initial, mode = "create", uniqueBy, isTaken, check }: {
  title: string; fields: Field[]; busy: boolean; error: string;
  onClose: () => void; onSubmit: (data: Record<string, unknown>) => void;
  initial?: Record<string, unknown>; mode?: "create" | "edit";
  uniqueBy?: string; isTaken?: (value: string) => boolean;
  check?: (vals: Record<string, string>, changed: (key: string) => boolean) => string;
}) {
  const [vals, setVals] = useState<Record<string, string>>(() => {
    const o: Record<string, string> = {};
    if (initial) for (const [k, v] of Object.entries(initial)) o[k] = v == null ? "" : String(v);
    else for (const f of fields) if (f.defaultValue) o[f.key] = f.defaultValue();
    return o;
  });
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
    const f = fields.find((x) => x.key === k);
    const raw = f?.digits ? e.target.value.replace(/\D/g, "").slice(0, f.digits) : e.target.value;
    setVals((v) => {
      const next = { ...v, [k]: raw };
      if (f?.clears && raw !== (v[k] ?? "")) for (const c of f.clears) next[c] = "";
      return next;
    });
  };
  // What the form shows and asks for right now (`showWhen`).
  const shown = fields.filter((f) => !f.showWhen || f.showWhen(vals));
  const optionsOf = (f: Field) => (f.optionsFrom ? f.optionsFrom(vals) : f.options ?? []);
  const labelOf = (f: Field) => f.labelFrom?.(vals) ?? f.label;
  const today = new Date().toLocaleDateString("en-CA");
  const [missing, setMissing] = useState(false);
  const [duplicate, setDuplicate] = useState("");
  const [badNumber, setBadNumber] = useState("");
  const [uploading, setUploading] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState("");

  /** Put a picture in the school's media store and keep the URL on the record.
   *  The `accept` attribute only filters the file chooser — a drag, a paste or a
   *  driven browser can still hand over a PDF — so the type is checked here and
   *  again by the server, which answers with the message shown below. */
  async function upload(key: string, file: File) {
    setUploadError("");
    if (!file.type.startsWith("image/")) {
      setUploadError(`${file.name} is not an image. Use a PNG, JPEG, WebP, GIF or SVG.`);
      return;
    }
    // Checked before sending too: a file this size can be turned away by the proxy
    // in front of the server, which never gets to answer with its own message.
    if (file.size > MAX_IMAGE_BYTES) {
      setUploadError(`That image is ${Math.floor(file.size / (1024 * 1024))} MB. The limit is 8 MB — try a smaller one.`);
      return;
    }
    setUploading(key);
    try {
      const data_b64 = await new Promise<string>((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(String(fr.result));
        fr.onerror = () => reject(new Error("That file could not be read."));
        fr.readAsDataURL(file);
      });
      const media = await api.uploadSiteMedia({ filename: file.name, content_type: file.type, data_b64 });
      setVals((v) => ({ ...v, [key]: media.url }));
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "That image could not be uploaded.");
    } finally {
      setUploading(null);
    }
  }

  function submit() {
    const req = shown.filter((f) => f.required);
    // A message left from an earlier Save would otherwise show in place of this one.
    if (req.some((f) => !(vals[f.key] ?? "").trim())) { setMissing(true); setBadNumber(""); setDuplicate(""); return; }
    setMissing(false);
    // Saving a name this module already holds makes two records for one thing,
    // and nothing downstream can tell which of them anybody meant.
    const unique = uniqueBy ? (vals[uniqueBy] ?? "").trim() : "";
    if (unique && isTaken?.(unique)) {
      const label = fields.find((f) => f.key === uniqueBy)?.label ?? uniqueBy;
      setDuplicate(`“${unique}” is already on the list. Pick a different ${String(label).toLowerCase()}.`);
      return;
    }
    setDuplicate("");
    // A number field that declares a range is held to it here as well as on the
    // input: the spinner's min/max do not stop a typed or pasted 9.
    // On an edit, only what the save changes is checked: an office correcting
    // one field of an old record is not refused for another it left alone.
    const changed = (k: string) => mode !== "edit" || (vals[k] ?? "").trim() !== (initial?.[k] == null ? "" : String(initial[k])).trim();
    const outOfRange = fields.filter((f) => changed(f.key)).map((f) => numberError(f, vals[f.key] ?? "")).find(Boolean) ?? "";
    // Digit counts, dates that cannot be ahead of today, then the module's own rule.
    const shortDigits = fields.find((f) => changed(f.key) && f.digits && (vals[f.key] ?? "") !== "" && (vals[f.key] ?? "").length !== f.digits);
    const future = fields.find((f) => changed(f.key) && f.type === "date" && f.notFuture && (vals[f.key] ?? "") > today);
    const past = fields.find((f) => changed(f.key) && f.type === "date" && f.notPast && (vals[f.key] ?? "") !== "" && (vals[f.key] ?? "") < today);
    const problem = outOfRange
      || (shortDigits ? `${shortDigits.label} needs all ${shortDigits.digits} digits.` : "")
      || (future ? `${future.label} cannot be in the future.` : "")
      || (past ? `${past.label} cannot be in the past.` : "")
      || check?.(vals, changed) || "";
    setBadNumber(problem);
    if (problem) return;
    const data: Record<string, unknown> = {};
    for (const f of fields) {
      // A field the form is not showing holds nothing: on an edit, a value it held is cleared.
      if (!shown.includes(f)) {
        if (mode === "edit" && hadValue(initial?.[f.key])) data[f.key] = null;
        continue;
      }
      const raw = vals[f.key];
      if (raw === undefined) continue;
      if (raw === "") {
        // An emptied field has to be SENT as empty, not left out. The server
        // merges an update into the stored record (so a partial save keeps the
        // fields it did not mention), which meant a key left out here came
        // straight back: clearing a Schedule and saving redisplayed the old
        // one. Only a field that actually held something is cleared — creating
        // a record still stores no empty keys at all.
        if (mode === "edit" && hadValue(initial?.[f.key])) data[f.key] = null;
        continue;
      }
      data[f.key] = f.type === "number" ? Number(raw) : raw;
    }
    onSubmit(data);
  }

  return (
    <div className={fields.length <= 4 ? "fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" : "fixed inset-0 top-[var(--top-h,0px)] left-[var(--nav-w,0px)] z-50 flex bg-slate-900/50"} onClick={busy ? undefined : onClose}>
      <div className={fields.length <= 4 ? "max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white shadow-xl" : "h-full w-full overflow-y-auto bg-white shadow-xl"} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h3 className="text-base font-bold text-ink-900">{mode === "edit" ? "Edit" : "New"} {title.replace(/^New /, "").replace(/s$/, "")}</h3>
          <button onClick={onClose} disabled={busy} className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 hover:bg-slate-100 disabled:opacity-40"><X className="h-4 w-4" /></button>
        </div>
        <div className="grid gap-4 px-5 py-5 sm:grid-cols-2">
          {shown.map((f) => (
            <div key={f.key} className={f.type === "textarea" ? "sm:col-span-2" : ""}>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">{labelOf(f)}{f.required && <span className="text-rose-500"> *</span>}</label>
              {f.type === "textarea" ? (
                <textarea value={vals[f.key] ?? ""} onChange={set(f.key)} rows={2} placeholder={f.placeholder} className={inputCls} />
              ) : f.type === "checks" ? (
                <ChecksInput
                  label={f.label}
                  options={f.options ?? []}
                  value={vals[f.key] ?? ""}
                  onChange={(v) => setVals((cur) => ({ ...cur, [f.key]: v }))}
                />
              ) : f.type === "select" ? (
                <select value={vals[f.key] ?? ""} onChange={set(f.key)} className={inputCls}>
                  <option value="">Select…</option>
                  {/* A stored value the list no longer offers (a name typed before the
                      field became a picker) still shows, rather than reading as unset. */}
                  {vals[f.key] && !optionsOf(f).includes(vals[f.key] ?? "") && <option value={vals[f.key]}>{vals[f.key]}</option>}
                  {optionsOf(f).map((o) => <option key={o} value={o}>{o}</option>)}
                </select>
              ) : f.type === "image" ? (
                <div className="space-y-2">
                  <input
                    type="file"
                    accept="image/*"
                    aria-label={f.label}
                    onChange={(e) => { const file = e.target.files?.[0]; if (file) void upload(f.key, file); e.target.value = ""; }}
                    className="block w-full cursor-pointer rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-ink-800 file:mr-3 file:rounded-lg file:border-0 file:bg-brand-50 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-brand-700"
                  />
                  {uploading === f.key && <p className="text-xs text-slate-500">Uploading…</p>}
                  {isImageUrl(vals[f.key]) && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={vals[f.key]} alt="" data-testid={`preview-${f.key}`} className="h-28 w-full rounded-lg border border-slate-200 object-cover" />
                  )}
                </div>
              ) : (
                <input type={f.type ?? "text"} value={vals[f.key] ?? ""} onChange={set(f.key)} placeholder={f.placeholder}
                  inputMode={f.digits ? "numeric" : undefined} maxLength={f.digits}
                  min={f.type === "date" && f.notPast ? today : f.min} max={f.type === "date" && f.notFuture ? today : f.max} step={f.type === "number" && f.integer ? 1 : undefined} className={inputCls} />
              )}
            </div>
          ))}
          {uploadError && <p className="sm:col-span-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600" data-testid="upload-error">{uploadError}</p>}
          {(missing || duplicate || badNumber || error) && <p className="sm:col-span-2 rounded-lg bg-rose-50 px-3 py-2 text-xs text-rose-600">{error || badNumber || duplicate || "Please fill the required fields."}</p>}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          <button onClick={onClose} disabled={busy} className="inline-flex h-10 items-center rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">Cancel</button>
          <button onClick={submit} disabled={busy || uploading !== null} className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-4 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-60">{busy ? <><Loader2 className="h-4 w-4 animate-spin" /> Saving…</> : "Save"}</button>
        </div>
      </div>
    </div>
  );
}
