"use client";

import { useState } from "react";
import { ChevronDown, Loader2, Newspaper } from "lucide-react";

/**
 * The school's newsletters, for the teacher, parent and student portals
 * (sheet round 11, BUG-162). The principal publishes them on Communication >
 * School Newsletter; until now nobody else could read one.
 *
 * Structural (no @skolar/api import), like NotificationBell: each portal page
 * fetches the list and hands it over.
 */
export type NewsletterItem = {
  id: string;
  title: string;
  publish_date: string | null;
  body: string;
  created_at: string | null;
};

function fmtDay(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

export function NewsletterFeed({ items, loading, error }: { items: NewsletterItem[]; loading?: boolean; error?: boolean }) {
  // The newest issue opens unfolded; the rest open on a click.
  const [open, setOpen] = useState<string | null>(null);
  const current = open ?? items[0]?.id ?? null;
  if (loading) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border border-slate-100 bg-white p-10 text-sm text-slate-400 shadow-sm">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading newsletters…
      </div>
    );
  }
  if (error) {
    return <div className="rounded-2xl border border-rose-100 bg-rose-50 p-6 text-sm text-rose-700">Couldn&apos;t load the newsletters. Please try again.</div>;
  }
  if (items.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-100 bg-white p-10 text-center shadow-sm">
        <Newspaper className="mx-auto h-8 w-8 text-slate-300" />
        <p className="mt-2 text-sm font-semibold text-ink-800">No newsletters yet</p>
        <p className="mt-1 text-sm text-slate-500">When the school publishes a newsletter it appears here, and your bell rings.</p>
      </div>
    );
  }
  return (
    <ul className="space-y-3" data-testid="newsletter-feed">
      {items.map((n) => {
        const isOpen = n.id === current;
        const when = fmtDay(n.publish_date ?? n.created_at);
        return (
          <li key={n.id} className="overflow-hidden rounded-2xl border border-slate-100 bg-white shadow-sm">
            <button type="button" onClick={() => setOpen(isOpen ? "" : n.id)} aria-expanded={isOpen}
              className="flex w-full items-center gap-3 px-5 py-4 text-left hover:bg-slate-50/60">
              <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-600"><Newspaper className="h-4 w-4" /></span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-ink-900">{n.title}</span>
                {when && <span className="block text-xs text-slate-400">{when}</span>}
              </span>
              <ChevronDown className={`h-4 w-4 shrink-0 text-slate-400 transition ${isOpen ? "rotate-180" : ""}`} />
            </button>
            {isOpen && <div className="whitespace-pre-wrap border-t border-slate-100 px-5 py-4 text-sm leading-relaxed text-ink-700">{n.body}</div>}
          </li>
        );
      })}
    </ul>
  );
}
