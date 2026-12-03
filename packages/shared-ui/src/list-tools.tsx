"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Loader2, Search, Trash2, X } from "lucide-react";
import { cn } from "./lib/cn";
import { useModalA11y } from "./lib/modal-a11y";

/**
 * The pieces every list page shares: a filter bar, row selection with
 * "select all N matching", and a bulk delete that says exactly what it will do.
 *
 * Presentational only. A page owns its data, its filter values and its delete
 * call; these own the look and the rules that should not differ page to page:
 * a filter that depends on another is disabled until that one is picked,
 * "all matching" means the whole filtered list rather than the page on screen,
 * and deleting everything that matches asks for a typed confirmation.
 */

const control =
  "h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400";

/** One filter that is on, named, with its own way off. */
export interface FilterChip {
  /** React key, and what the chip is about — e.g. "gender". */
  key: string;
  /** What the chip reads, e.g. "Girls". The × is the component's. */
  label: string;
  /** Turn this one filter off, leaving the others alone. */
  onClear: () => void;
}

/** The row of filters above a list, with one "Clear filters" for all of them.
 *
 *  `chips` is opt-in: pass it and each filter that is on gets a chip that
 *  clears that one filter. Without it the bar is exactly what it was, which is
 *  how the other list pages keep rendering unchanged.
 *
 *  It exists because "Clear filters" is all-or-nothing. On the staff Students
 *  page a teacher who had picked a class and then a gender could only drop
 *  both at once, and nothing on the bar said which filters were on — the tiles
 *  above were the only clue (TCH-039). */
export function FilterBar({
  children, active, onClear, className, chips,
}: {
  children: React.ReactNode;
  /** How many filters are set (search included); shows Clear when above 0. */
  active: number;
  onClear: () => void;
  className?: string;
  /** One per filter that is on. Omit for a bar with no chips. */
  chips?: FilterChip[];
}) {
  const shown = chips?.filter((c) => !!c.label) ?? [];
  return (
    <div className={cn("flex flex-wrap items-end gap-3", className)} role="search">
      {children}
      {shown.length > 0 && (
        <div className="flex h-10 flex-wrap items-center gap-2">
          {shown.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={c.onClear}
              aria-label={`Clear the ${c.key} filter: ${c.label}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand-50 px-3 text-xs font-semibold text-brand-700 transition hover:bg-brand-100"
            >
              {c.label} <X className="h-3.5 w-3.5" />
            </button>
          ))}
        </div>
      )}
      {active > 0 && (
        <button
          type="button"
          onClick={onClear}
          className="inline-flex h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-slate-500 transition hover:bg-slate-100 hover:text-ink-800"
        >
          <X className="h-4 w-4" /> Clear filters
        </button>
      )}
    </div>
  );
}

export interface FilterOption {
  value: string;
  label: string;
}

/**
 * One filter. `dependsOn` names the filter it narrows (e.g. Section on Class):
 * until that is picked the select is disabled and says what to pick first, so
 * a list of every section in the school is never offered as if it were one class's.
 */
export function FilterSelect({
  label, value, onChange, options, allLabel = "All", dependsOn, loading, className,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: FilterOption[];
  allLabel?: string;
  /** Label of the filter this one needs first; disables it while that is empty. */
  dependsOn?: { label: string; value: string };
  loading?: boolean;
  className?: string;
}) {
  const waiting = !!dependsOn && !dependsOn.value;
  const id = React.useId();
  return (
    <div className={cn("w-full min-w-[140px] sm:w-44", className)}>
      <label htmlFor={id} className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} disabled={waiting} className={control}>
        <option value="">{waiting ? `Pick ${dependsOn!.label.toLowerCase()} first` : loading ? "Loading…" : allLabel}</option>
        {!waiting && options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </div>
  );
}

/** A search box that reports its value after the user stops typing. */
export function FilterSearch({
  value, onChange, placeholder = "Search", delay = 300, className,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  delay?: number;
  className?: string;
}) {
  const [text, setText] = React.useState(value);
  // Follow the caller when it changes the value itself (Clear filters).
  React.useEffect(() => setText(value), [value]);
  React.useEffect(() => {
    if (text === value) return;
    const t = setTimeout(() => onChange(text.trim()), delay);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);
  return (
    <div className={cn("relative w-full min-w-[200px] sm:w-64", className)}>
      <label className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-slate-500">Search</label>
      <Search className="pointer-events-none absolute bottom-3 left-3 h-4 w-4 text-slate-400" />
      <input value={text} onChange={(e) => setText(e.target.value)} placeholder={placeholder} aria-label={placeholder} className={cn(control, "pl-9")} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Selection
// ---------------------------------------------------------------------------

export interface BulkSelection {
  /** Ticked row ids (on any page). */
  ids: string[];
  /** Every row matching the current filter, not just those ticked. */
  allMatching: boolean;
  isSelected: (id: string) => boolean;
  toggle: (id: string) => void;
  /** Tick or untick every row on the current page. */
  togglePage: () => void;
  pageState: "none" | "some" | "all";
  selectAllMatching: () => void;
  clear: () => void;
  /** How many rows an action would touch, given the filtered total. */
  count: (total: number) => number;
}

/**
 * Which rows are selected. `pageIds` are the rows on screen; `resetKey` is
 * anything that changes the filtered list (the filter values), and a change
 * clears the selection: a selection made under one filter must never be
 * acted on under another.
 */
export function useBulkSelection(pageIds: string[], resetKey: string): BulkSelection {
  const [ids, setIds] = React.useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = React.useState(false);
  React.useEffect(() => { setIds(new Set()); setAllMatching(false); }, [resetKey]);
  const onPage = pageIds.filter((id) => allMatching || ids.has(id)).length;
  const pageState: BulkSelection["pageState"] =
    pageIds.length > 0 && onPage === pageIds.length ? "all" : onPage > 0 ? "some" : "none";
  return {
    ids: Array.from(ids),
    allMatching,
    isSelected: (id) => allMatching || ids.has(id),
    toggle: (id) => {
      if (allMatching) {
        // Unticking one row of "all matching" turns it back into the page's rows.
        setAllMatching(false);
        setIds(new Set(pageIds.filter((x) => x !== id)));
        return;
      }
      setIds((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
      });
    },
    togglePage: () => {
      if (allMatching || pageState === "all") {
        setAllMatching(false);
        setIds((prev) => { const next = new Set(prev); pageIds.forEach((id) => next.delete(id)); return next; });
      } else {
        setIds((prev) => new Set([...prev, ...pageIds]));
      }
    },
    pageState,
    selectAllMatching: () => setAllMatching(true),
    clear: () => { setIds(new Set()); setAllMatching(false); },
    count: (total) => (allMatching ? total : ids.size),
  };
}

/** A row or header checkbox; `indeterminate` for a partly ticked page. */
export function SelectCheckbox({
  checked, indeterminate, onChange, label,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: () => void;
  label: string;
}) {
  const ref = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { if (ref.current) ref.current.indeterminate = !!indeterminate && !checked; }, [indeterminate, checked]);
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      onChange={onChange}
      aria-label={label}
      className="h-4 w-4 cursor-pointer rounded border-slate-300 text-brand-600 focus:ring-brand-500"
    />
  );
}

/**
 * Shown while anything is selected: how many, the offer to widen to every
 * matching row, and the actions (Delete and whatever else the page does in bulk).
 */
export function BulkActionBar({
  selection, total, noun, children,
}: {
  selection: BulkSelection;
  /** Rows matching the current filter, across all pages. */
  total: number;
  /** Plural noun for the rows, e.g. "students". */
  noun: string;
  children: React.ReactNode;
}) {
  const n = selection.count(total);
  if (n === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-brand-100 bg-brand-50/70 px-4 py-2.5 text-sm" role="status">
      <span className="font-semibold text-ink-900">
        {selection.allMatching ? `All ${total} matching ${noun} selected` : `${n} selected`}
      </span>
      {!selection.allMatching && selection.pageState === "all" && total > n && (
        <button type="button" onClick={selection.selectAllMatching} className="font-semibold text-brand-700 hover:underline">
          Select all {total} matching {noun}
        </button>
      )}
      <button type="button" onClick={selection.clear} className="font-semibold text-slate-500 hover:text-ink-800">Clear selection</button>
      <div className="ml-auto flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

/** The red "Delete selected" button for a BulkActionBar. */
export function BulkDeleteButton({ onClick, label = "Delete selected" }: { onClick: () => void; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 text-sm font-semibold text-white transition hover:bg-rose-700"
    >
      <Trash2 className="h-4 w-4" /> {label}
    </button>
  );
}

/**
 * Confirm a bulk delete. States the count and what deleting means for these
 * rows; deleting every matching row (or a large batch) asks the user to type
 * DELETE, because one click there can empty a whole roster.
 */
export function BulkDeleteDialog({
  count, noun, consequence, allMatching, busy, onCancel, onConfirm,
}: {
  count: number;
  noun: string;
  /** What deleting does to one of these, e.g. "They are marked inactive and can no longer sign in; their records are kept." */
  consequence: string;
  allMatching: boolean;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [mounted, setMounted] = React.useState(false);
  React.useEffect(() => setMounted(true), []);
  const ref = useModalA11y<HTMLDivElement>(() => { if (!busy) onCancel(); }, { enabled: mounted });
  const strict = allMatching || count > 25;
  const [typed, setTyped] = React.useState("");
  const ready = !strict || typed.trim().toUpperCase() === "DELETE";
  if (!mounted) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/50 p-4 backdrop-blur-sm">
      <div ref={ref} role="dialog" aria-modal="true" aria-label={`Delete ${count} ${noun}`} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-rose-50 text-rose-600"><Trash2 className="h-5 w-5" /></span>
          <div>
            <h2 className="text-lg font-bold text-ink-900">Delete {count} {noun}?</h2>
            <p className="mt-1.5 text-sm text-slate-600">
              {allMatching ? `All ${count} ${noun} matching the current filters, on every page. ` : ""}
              {consequence}
            </p>
          </div>
        </div>
        {strict && (
          <label className="mt-4 block text-sm font-semibold text-slate-700">
            Type DELETE to confirm
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus className={cn(control, "mt-1.5")} />
          </label>
        )}
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className="h-10 rounded-xl px-4 text-sm font-semibold text-slate-600 hover:bg-slate-100 disabled:opacity-50">Cancel</button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={!ready || busy}
            className="inline-flex h-10 items-center gap-2 rounded-xl bg-rose-600 px-4 text-sm font-semibold text-white transition hover:bg-rose-700 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Delete {count}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Previous / next for a server-paged list, with "41–80 of 368". */
export function Pager({
  offset, limit, total, onOffset,
}: {
  offset: number;
  limit: number;
  total: number;
  onOffset: (o: number) => void;
}) {
  if (total <= limit) return null;
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-slate-500">
      <span>{offset + 1}–{Math.min(offset + limit, total)} of {total}</span>
      <div className="flex gap-2">
        <button type="button" onClick={() => onOffset(Math.max(0, offset - limit))} disabled={offset === 0} className="h-9 rounded-lg border border-slate-200 px-3 font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40">Previous</button>
        <button type="button" onClick={() => onOffset(offset + limit)} disabled={offset + limit >= total} className="h-9 rounded-lg border border-slate-200 px-3 font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-40">Next</button>
      </div>
    </div>
  );
}
