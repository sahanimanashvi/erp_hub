"use client";

import Link from "@super-admin/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { ApiClientError, apiFetch, fetchAllPages, type MyMembership, type Page, type School } from "@skolar/api";
import { shellIconBtn, shellTopbar } from "@skolar/ui";

import { AlertCircle, Building2, Check, ChevronDown, Globe, Loader2, LogOut, Search, Sparkles, Menu } from "lucide-react";
import { useAuth } from "@super-admin/lib/auth";

/**
 * Which school the super admin is currently acting inside.
 *
 * This used to be a static label reading "Platform Control Plane", which was
 * literally true and operationally useless: a superadmin's token carries no
 * `sch` claim, so every school-scoped page read across all tenants at once and
 * every write failed with "No active school context". Picking a school here
 * exchanges the token for one scoped to it (keeping the superadmin role), so
 * Communication posts into, and lists, that school's notices and the assistant
 * answers inside it. Platform pages (the Dashboard, Reports) ignore the pick.
 */
function SchoolPicker() {
  const { activeSchool, switchSchool, switching } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);

  const [error, setError] = useState("");

  // Every school, not the first 100: the API pages at 100, and a school past
  // that could not be picked at all. Archived ones are not offered, so they
  // are not fetched. Its own key: the Schools page caches another shape.
  const schoolsQ = useQuery({
    queryKey: ["schools", "picker"],
    queryFn: () => fetchAllPages((limit, offset) =>
      apiFetch<Page<School>>(`/api/tenancy/schools?limit=${limit}&offset=${offset}&include_archived=false`)),
    enabled: open,
  });

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (schoolsQ.data?.items ?? [])
      .filter((s) => s.status !== "archived")
      .filter((s) => !needle || [s.name, s.slug].some((v) => v.toLowerCase().includes(needle)));
  }, [schoolsQ.data, q]);

  async function pick(school: MyMembership | null) {
    setOpen(false);
    setError("");
    try {
      await switchSchool(school);
    } catch (e) {
      // A refused or failed switch used to vanish: the picker closed and the
      // old scope stayed, with nothing said. switchSchool leaves the session
      // as it was, so the label is still right; say why it did not change.
      const msg = e instanceof ApiClientError ? e.error.message : e instanceof Error ? e.message : "";
      setError(`${school ? `Could not switch to ${school.school_name}` : "Could not return to platform scope"}${msg ? `: ${msg}` : "."}`);
      return;
    }
    // Everything cached was fetched under the previous scope. `clear()` alone
    // empties the cache but does NOT make already-mounted queries refetch, so
    // the page kept rendering the previous scope's rows — switching schools
    // relabelled the picker while Students still listed every tenant pooled.
    // `resetQueries()` drops the data AND refetches whatever is on screen, now
    // under the new token.
    await qc.resetQueries();
  }

  return (
    <div className="relative" ref={boxRef}>
      <button
        onClick={() => { setError(""); setOpen((v) => !v); }}
        disabled={switching}
        title="Choose which school you are acting inside"
        className="inline-flex h-10 max-w-[16rem] items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm transition hover:bg-slate-50 disabled:opacity-60"
      >
        {switching ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-brand-600" />
          : activeSchool ? <Building2 className="h-4 w-4 shrink-0 text-brand-600" />
          : <Globe className="h-4 w-4 shrink-0 text-slate-400" />}
        <span className={`truncate font-medium ${activeSchool ? "text-ink-900" : "text-slate-500"}`}>
          {activeSchool ? activeSchool.school_name : "All schools (platform)"}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
      </button>

      {error && !open && (
        <div role="alert" className="absolute left-0 top-12 z-50 flex w-80 items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-sm text-rose-700 shadow-lg">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="flex-1">{error}</span>
          <button onClick={() => setError("")} className="text-xs font-semibold text-rose-700 hover:underline">Dismiss</button>
        </div>
      )}

      {open && (
        <div className="absolute left-0 top-12 z-50 w-80 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl">
          <div className="border-b border-slate-100 p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                autoFocus
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search schools…"
                className="w-full rounded-xl border border-slate-200 py-2 pl-9 pr-3 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100"
              />
            </div>
          </div>

          <div className="max-h-72 overflow-y-auto p-1.5">
            <button
              onClick={() => pick(null)}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm transition hover:bg-slate-50"
            >
              <Globe className="h-4 w-4 shrink-0 text-slate-400" />
              <span className="flex-1">
                <span className="block font-medium text-ink-900">All schools (platform)</span>
                <span className="block text-xs text-slate-400">Tenants, billing, audit — no school selected</span>
              </span>
              {!activeSchool && <Check className="h-4 w-4 shrink-0 text-brand-600" />}
            </button>

            <p className="px-3 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400">Act inside a school</p>

            {schoolsQ.isLoading ? (
              <p className="flex items-center justify-center gap-2 py-6 text-sm text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin" /> Loading…
              </p>
            ) : schoolsQ.isError ? (
              <div className="px-3 py-4 text-center text-sm text-rose-600">
                <p>Could not load the schools.</p>
                <button onClick={() => schoolsQ.refetch()} className="mt-1 text-xs font-semibold text-brand-600 hover:underline">Try again</button>
              </div>
            ) : rows.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-500">{q.trim() ? "No school matches that." : "No schools yet."}</p>
            ) : (
              rows.map((s) => (
                <button
                  key={s.id}
                  onClick={() => pick({ school_id: s.id, school_name: s.name, school_slug: s.slug, role: "superadmin", status: "active" })}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-sm transition hover:bg-brand-50"
                >
                  <Building2 className="h-4 w-4 shrink-0 text-brand-600" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-ink-900">{s.name}</span>
                    <span className="block truncate font-mono text-xs text-slate-400">{s.slug}</span>
                  </span>
                  {activeSchool?.school_id === s.id && <Check className="h-4 w-4 shrink-0 text-brand-600" />}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function Topbar({ onMenu }: { onMenu?: () => void } = {}) {
  const { user, logout } = useAuth();
  const initials = (user?.full_name || user?.email || "A")
    .split(" ")
    .map((w) => w.charAt(0))
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <header className={`sticky top-0 z-30 flex h-16 items-center justify-between gap-2 ${shellTopbar} px-4 sm:px-6`}>
      <div className="flex min-w-0 items-center gap-2 text-sm text-slate-500">
          <button
            onClick={onMenu}
            aria-label="Open navigation"
            className={`-ml-1 ${shellIconBtn} lg:hidden`}
          >
            <Menu className="h-5 w-5" />
          </button>
        <SchoolPicker />
      </div>
      <div className="flex items-center gap-4">
        {/* The platform's AI, run from this console — it used to open the
            separate Skolar AI admin app in a new tab. */}
        <Link
          href="/ai/usage"
          title="AI usage across every school"
          className="inline-flex h-10 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-3.5 text-sm font-semibold text-white shadow-sm transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-400 focus-visible:ring-offset-2"
        >
          <Sparkles className="h-4 w-4" />
          <span className="hidden sm:inline">AI Usage</span>
        </Link>
        <div className="hidden text-right sm:block">
          <p className="text-sm font-medium text-ink-900">{user?.full_name ?? "Admin"}</p>
          <p className="text-xs text-slate-500">{user?.email}</p>
        </div>
        <span className="grid h-10 w-10 place-items-center rounded-full bg-brand-100 text-sm font-bold text-brand-700">
          {initials}
        </span>
        <button
          onClick={logout}
          className="grid h-10 w-10 place-items-center rounded-xl text-slate-400 transition hover:bg-slate-50 hover:text-slate-700"
          title="Sign out"
        >
          <LogOut className="h-5 w-5" />
        </button>
      </div>
    </header>
  );
}
