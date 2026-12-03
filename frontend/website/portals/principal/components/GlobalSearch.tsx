"use client";

/**
 * The one search box (master spec §41).
 *
 * Students, staff, classes, subjects, certificates, issued documents and invoices
 * in one query. What comes back is whatever the caller is allowed to see: the
 * server decides, and a group the caller has no permission for is absent rather
 * than empty — an empty "Invoices" heading tells a teacher that invoices exist and
 * they cannot see them.
 *
 * It sits in the top bar beside the page title (RPT-110); the 21 Oct top-bar
 * redesign had dropped it, which left /api/erp/search with no way in.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "@principal/navigation";
import { useQuery } from "@tanstack/react-query";
import { Loader2, Search, X } from "lucide-react";
import { api } from "@skolar/api";

/** Long enough not to return the roster, short enough to be a typo. */
const MIN_QUERY = 2;
const DEBOUNCE_MS = 250;

export function GlobalSearch() {
  const router = useRouter();
  const [raw, setRaw] = useState("");
  const [term, setTerm] = useState("");
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);

  // Debounced, because this searches six tables and a person types faster than
  // any of them answer.
  useEffect(() => {
    const t = setTimeout(() => setTerm(raw.trim()), DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [raw]);

  useEffect(() => {
    const away = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, []);

  // "/" focuses it from anywhere, the way every other admin tool does — but not
  // while somebody is typing in a form, which would eat the character.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = document.activeElement;
      const typing = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        || el instanceof HTMLSelectElement || (el as HTMLElement | null)?.isContentEditable;
      if (e.key === "/" && !typing) {
        e.preventDefault();
        input.current?.focus();
        setOpen(true);
      }
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  const results = useQuery({
    queryKey: ["search", term],
    queryFn: () => api.globalSearch(term),
    enabled: term.length >= MIN_QUERY,
    staleTime: 15_000,
  });

  const go = (href: string) => {
    setOpen(false);
    setRaw("");
    router.push(href);
  };

  const groups = results.data?.groups ?? [];

  return (
    <div ref={box} className="relative hidden min-w-0 flex-1 max-w-md lg:block">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          ref={input}
          value={raw}
          onChange={(e) => { setRaw(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          placeholder="Search students, staff, invoices…  /"
          aria-label="Search the school"
          className="h-10 w-full rounded-xl border border-slate-200 bg-white pl-9 pr-9 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
        />
        {raw && (
          <button
            onClick={() => { setRaw(""); setTerm(""); }}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {open && raw.trim().length > 0 && (
        <div className="absolute left-0 right-0 top-12 z-40 max-h-[70vh] overflow-y-auto rounded-2xl border border-slate-100 bg-white p-2 shadow-2xl">
          {raw.trim().length < MIN_QUERY && (
            <p className="px-3 py-3 text-sm text-slate-400">Keep typing — at least {MIN_QUERY} letters.</p>
          )}
          {raw.trim().length >= MIN_QUERY && results.isLoading && (
            <p className="flex items-center gap-2 px-3 py-3 text-sm text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin" /> Searching…
            </p>
          )}
          {results.isError && (
            <p className="px-3 py-3 text-sm text-red-600">Could not search just now. Try again.</p>
          )}
          {results.data && results.data.total === 0 && (
            <p className="px-3 py-3 text-sm text-slate-500">
              Nothing matches “{results.data.query}”.
            </p>
          )}
          {groups.map((g) => (
            <div key={g.kind} className="mb-1 last:mb-0">
              <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                {g.label}
              </p>
              {g.items.map((hit) => (
                <button
                  key={`${hit.kind}:${hit.id}`}
                  data-feedback="off"
                  onClick={() => go(hit.href)}
                  className="flex w-full flex-col items-start rounded-xl px-3 py-2 text-left transition hover:bg-slate-50"
                >
                  <span className="text-sm font-medium text-ink-800">{hit.title}</span>
                  {hit.subtitle && <span className="text-xs text-slate-500">{hit.subtitle}</span>}
                </button>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
