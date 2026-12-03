"use client";

/**
 * A select you can type into. Same value/onChange shape as the plain <select>
 * wrappers around the portal, so it drops into an existing filter bar, but the
 * option list is filtered as you type — the class picker alone runs to 19
 * entries and a school with a full ladder plus streams goes well past that.
 *
 * Deliberately dependency-free: the portal has no combobox library, and a
 * native <select> can't be filtered.
 *
 * Opt-in extras, all off by default so existing pickers behave as before:
 * - `group` on an option draws a heading over each run of that group;
 * - `allowCustom` lets the user keep a value that is not in the list (typed
 *   into the search box, or via the "Other / Custom…" row), and shows a saved
 *   value that is not in the list as itself instead of as the placeholder;
 * - `showUnlisted` does only the second half of that, for a list that must not
 *   grow new entries but may hold an older, free-text value;
 * - `valueClassName` colours the picked value, for a form whose other boxes
 *   write theirs in another colour than the default ink.
 */

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, PencilLine, Search, X } from "lucide-react";

export type Option = { value: string; label: string; group?: string };

const CONTROL =
  "flex w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-left text-sm outline-none transition focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** Room the open panel needs below the control: search row + a 15rem list + borders. */
const PANEL_H = 300;

type Item = { kind: "option"; option: Option } | { kind: "custom"; text: string } | { kind: "other" };

export function SearchSelect({
  value,
  onChange,
  options,
  placeholder,
  disabled = false,
  emptyText = "No matches",
  clearable = true,
  allowCustom = false,
  showUnlisted = false,
  customLabel = "Other / Custom…",
  searchPlaceholder = "Type to search…",
  valueClassName = "text-ink-800",
}: {
  value: string;
  onChange: (v: string) => void;
  options: Option[];
  placeholder: string;
  disabled?: boolean;
  emptyText?: string;
  clearable?: boolean;
  allowCustom?: boolean;
  showUnlisted?: boolean;
  customLabel?: string;
  searchPlaceholder?: string;
  valueClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const [customMode, setCustomMode] = useState(false);
  // Open upwards when the control sits near the bottom of the screen: a panel
  // hanging below the fold made the browser scroll the page down to show its
  // search box, which read as the page jumping to the bottom (Principal BUG-001).
  const [upward, setUpward] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const listed = options.find((o) => o.value === value) ?? null;
  // A saved value the list does not carry (an older free-text entry, or one
  // typed through "Other / Custom") is still the value: show it as itself.
  const selected: Option | null =
    listed ?? ((allowCustom || showUnlisted) && value ? { value, label: value } : null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    // Prefix matches first: typing "1" should offer "Class 1" before "Class 11".
    // Grouped lists keep their groups in order, prefix matches first within each.
    const groups: string[] = [];
    for (const o of options) if (!groups.includes(o.group ?? "")) groups.push(o.group ?? "");
    const out: Option[] = [];
    for (const g of groups) {
      const starts: Option[] = [];
      const contains: Option[] = [];
      for (const o of options) {
        if ((o.group ?? "") !== g) continue;
        const l = o.label.toLowerCase();
        if (l.startsWith(q)) starts.push(o);
        else if (l.includes(q)) contains.push(o);
      }
      out.push(...starts, ...contains);
    }
    return out;
  }, [options, query]);

  // What the list shows, in keyboard order: the matches, then (when custom
  // values are allowed) either "Use “what you typed”" or the Other row.
  const items = useMemo<Item[]>(() => {
    const list: Item[] = filtered.map((option) => ({ kind: "option", option }));
    if (!allowCustom) return list;
    const typed = query.trim();
    if (typed) {
      const exact = options.some((o) => o.label.toLowerCase() === typed.toLowerCase());
      if (!exact) list.push({ kind: "custom", text: typed });
    } else if (!customMode) {
      list.push({ kind: "other" });
    }
    return list;
  }, [filtered, allowCustom, query, options, customMode]);

  // Close on outside click and on Escape, so the panel never strands itself open.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  useEffect(() => {
    if (open) {
      setQuery("");
      setCustomMode(false);
      setCursor(Math.max(0, filtered.findIndex((o) => o.value === value)));
      const r = boxRef.current?.getBoundingClientRect();
      setUpward(!!r && window.innerHeight - r.bottom < PANEL_H && r.top > window.innerHeight - r.bottom);
      // Focus after paint, otherwise the click that opened us steals it back.
      // preventScroll: moving focus into the panel must never move the page.
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const commit = (v: string) => {
    onChange(v);
    setOpen(false);
  };

  const pickItem = (it: Item) => {
    if (it.kind === "option") return commit(it.option.value);
    if (it.kind === "custom") return commit(it.text);
    // "Other / Custom…": the search box becomes the place to type the value.
    setCustomMode(true);
    setQuery(listed ? "" : value);
    setCursor(0);
    requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") return setOpen(false);
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!items.length) return;
      const step = e.key === "ArrowDown" ? 1 : -1;
      setCursor((c) => (c + step + items.length) % items.length);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      const pick = items[cursor];
      if (pick) pickItem(pick);
    }
  };

  return (
    <div ref={boxRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        className={`${CONTROL} ${disabled ? "cursor-not-allowed bg-slate-50 text-slate-400" : "cursor-pointer"} ${
          open ? "border-brand-500 ring-2 ring-brand-100" : ""
        }`}
      >
        <span className={`flex-1 truncate ${selected ? valueClassName : "text-slate-400"}`}>
          {selected?.label ?? placeholder}
        </span>
        {clearable && selected && !disabled && (
          <span
            role="button"
            tabIndex={-1}
            aria-label="Clear selection"
            onClick={(e) => {
              e.stopPropagation();
              onChange("");
            }}
            className="rounded p-0.5 text-slate-400 transition hover:bg-slate-100 hover:text-ink-700"
          >
            <X className="h-3.5 w-3.5" />
          </span>
        )}
        <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${open ? "rotate-180" : ""}`} />
      </button>

      {open && !disabled && (
        <div className={`absolute z-30 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg ${upward ? "bottom-full mb-1.5" : "mt-1.5"}`}>
          <div className="flex items-center gap-2 border-b border-slate-100 px-3 py-2">
            {customMode ? <PencilLine className="h-3.5 w-3.5 shrink-0 text-slate-400" /> : <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setCursor(0);
              }}
              onKeyDown={onKeyDown}
              placeholder={customMode ? "Type it here, then press Enter" : searchPlaceholder}
              className="w-full bg-transparent text-sm text-ink-800 outline-none placeholder:text-slate-400"
            />
          </div>
          {/* overscroll-contain: the wheel at the end of the list stops there
              instead of scrolling the page behind it (Principal BUG-001). */}
          <ul role="listbox" className="max-h-60 overflow-y-auto overscroll-contain py-1">
            {items.length === 0 ? (
              <li className="px-3.5 py-6 text-center text-sm text-slate-400">{emptyText}</li>
            ) : (
              items.map((it, i) => {
                const rowClass = `flex w-full items-center justify-between px-3.5 py-2 text-left text-sm transition ${
                  i === cursor ? "bg-brand-50 text-brand-700" : "text-slate-700"
                }`;
                if (it.kind !== "option") {
                  return (
                    <li key={`__${it.kind}`} role="option" aria-selected={false} className={i > 0 ? "border-t border-slate-100" : ""}>
                      <button type="button" onMouseEnter={() => setCursor(i)} onClick={() => pickItem(it)} className={rowClass}>
                        <span className="flex min-w-0 items-center gap-2">
                          <PencilLine className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          <span className="truncate">{it.kind === "custom" ? <>Use &ldquo;{it.text}&rdquo;</> : customLabel}</span>
                        </span>
                      </button>
                    </li>
                  );
                }
                const o = it.option;
                const active = o.value === value;
                const prev = items[i - 1];
                const heading =
                  o.group && (!prev || prev.kind !== "option" || prev.option.group !== o.group) ? o.group : null;
                return (
                  <Fragment key={o.value}>
                    {heading && (
                      <li role="presentation" className="px-3.5 pb-1 pt-2 text-[11px] font-bold uppercase tracking-wide text-slate-400">{heading}</li>
                    )}
                    <li role="option" aria-selected={active}>
                      <button
                        type="button"
                        onMouseEnter={() => setCursor(i)}
                        onClick={() => commit(o.value)}
                        className={rowClass}
                      >
                        <span className="truncate">{o.label}</span>
                        {active && <Check className="h-3.5 w-3.5 shrink-0 text-brand-600" />}
                      </button>
                    </li>
                  </Fragment>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
