"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarClock, CalendarDays, Plus, Trash2 } from "lucide-react";
import { api, fmtDayRange, type Holiday } from "@skolar/api";
import { holidayTone } from "@skolar/ui";
import { Card, PageHeader, Spinner, ErrorState } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";

/**
 * Planner — the school year at a glance.
 *
 * The month grid on the Academic Calendar answers "what is happening this month".
 * This answers the question the office actually plans against: where the closed
 * days fall across the whole year, and how many working days each month is left
 * with. Same entries, same `/api/erp/holidays` endpoints — a planner with its own
 * store would be a second calendar that disagrees with the first.
 */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";
const TYPES = ["Public Holiday", "Restricted", "School Function", "Vacation"];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Days between two ISO dates, inclusive. */
function spanDays(start: string, end: string): number {
  const a = new Date(`${start}T00:00:00`);
  const b = new Date(`${end || start}T00:00:00`);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 1;
  return Math.max(1, Math.round((b.getTime() - a.getTime()) / 86400000) + 1);
}

/** Weekdays (Mon–Sat) in a month that no holiday covers — what the school can teach on. */
function workingDays(year: number, month: number, closed: Set<string>): number {
  const days = new Date(year, month + 1, 0).getDate();
  let n = 0;
  for (let i = 1; i <= days; i++) {
    const d = new Date(year, month, i);
    if (d.getDay() === 0) continue;             // Sunday
    if (closed.has(iso(d))) continue;
    n++;
  }
  return n;
}

export default function PlannerPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const listQ = useQuery({ queryKey: ["holidays"], queryFn: () => api.holidays() });
  const entries = useMemo<Holiday[]>(() => listQ.data ?? [], [listQ.data]);

  const today = useMemo(() => new Date(), []);
  const [year, setYear] = useState(() => today.getFullYear());
  const [form, setForm] = useState({ name: "", date: "", end_date: "", type: TYPES[0]! });
  const [error, setError] = useState("");

  // Every closed day of the chosen year, expanded from the ranges — the planner
  // counts days, not entries.
  const closed = useMemo(() => {
    const set = new Set<string>();
    entries.forEach((e) => {
      const start = new Date(`${e.date}T00:00:00`);
      const end = new Date(`${e.end_date && e.end_date > e.date ? e.end_date : e.date}T00:00:00`);
      if (Number.isNaN(start.getTime())) return;
      for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) set.add(iso(d));
    });
    return set;
  }, [entries]);

  const byMonth = useMemo(() => {
    const buckets: Holiday[][] = MONTHS.map(() => []);
    entries.forEach((e) => {
      const start = new Date(`${e.date}T00:00:00`);
      const end = new Date(`${e.end_date && e.end_date > e.date ? e.end_date : e.date}T00:00:00`);
      if (Number.isNaN(start.getTime())) return;
      for (let m = 0; m < 12; m++) {
        const first = new Date(year, m, 1);
        const last = new Date(year, m + 1, 0);
        if (start <= last && end >= first) buckets[m]!.push(e);
      }
    });
    return buckets;
  }, [entries, year]);

  const closedThisYear = useMemo(
    () => Array.from(closed).filter((d) => d.startsWith(String(year))).length,
    [closed, year],
  );

  const save = useMutation({
    mutationFn: () =>
      api.createHoliday({
        name: form.name.trim(),
        date: form.date,
        end_date: form.end_date || form.date,
        type: form.type,
        description: "",
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["holidays"] });
      setForm({ name: "", date: "", end_date: "", type: TYPES[0]! });
      setError("");
      notify("Added to the planner ✓");
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't add the entry."),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteHoliday(id),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["holidays"] }); notify("Entry removed ✓"); },
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't remove the entry."),
  });

  function submit() {
    setError("");
    if (!form.name.trim()) return setError("Give the entry a name.");
    if (!form.date) return setError("A start date is required.");
    if (form.date < iso(today)) return setError("A holiday cannot start in the past. Pick today or a later date.");
    if (form.end_date && form.end_date < form.date) return setError("The end date cannot be before the start date.");
    save.mutate();
  }

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Planner"
        action={
          <Link href="/academic-calendar" className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50">
            <CalendarDays className="h-4 w-4" /> Academic Calendar
          </Link>
        }
      />

      <div className="flex flex-wrap items-center gap-3">
        <button onClick={() => setYear((y) => y - 1)} className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">← {year - 1}</button>
        <span className="text-xl font-bold text-ink-900">{year}</span>
        <button onClick={() => setYear((y) => y + 1)} className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">{year + 1} →</button>
        <span className="ml-auto text-sm text-slate-500"><strong className="text-ink-900">{closedThisYear}</strong> closed day(s) planned in {year}</span>
      </div>

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">Add to the Planner</h2>
        <div className="grid gap-4 lg:grid-cols-4">
          <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">Entry Name <span className="text-rose-500">*</span></label><input value={form.name} onChange={(e) => { setForm({ ...form, name: e.target.value }); setError(""); }} placeholder="e.g. Summer Break" className={inp} /></div>
          <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">Start <span className="text-rose-500">*</span></label><input type="date" value={form.date} min={iso(today)} onChange={(e) => { setForm({ ...form, date: e.target.value }); setError(""); }} className={inp} /></div>
          <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">End</label><input type="date" value={form.end_date} min={form.date || iso(today)} onChange={(e) => { setForm({ ...form, end_date: e.target.value }); setError(""); }} className={inp} /></div>
          <div><label className="mb-1.5 block text-sm font-semibold text-slate-700">Type</label><select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className={inp}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></div>
        </div>
        {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</p>}
        <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} disabled={save.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">
            <Plus className="h-4 w-4" /> {save.isPending ? "Saving…" : "Add Entry"}
          </button>
        </div>
      </section>

      {listQ.isLoading ? (
        <Spinner />
      ) : listQ.isError ? (
        <ErrorState message="Couldn't load the planner." />
      ) : (
        <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
          {MONTHS.map((label, m) => {
            const items = byMonth[m] ?? [];
            return (
              <Card key={label} className="p-0">
                <div className="flex items-baseline justify-between border-b border-slate-100 px-5 py-3.5">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-ink-900"><CalendarClock className="h-4 w-4 text-slate-400" /> {label}</h3>
                  <span className="text-xs text-slate-400">{workingDays(year, m, closed)} working days</span>
                </div>
                <div className="space-y-2 px-5 py-4">
                  {items.length === 0 ? (
                    <p className="text-sm text-slate-400">Nothing planned.</p>
                  ) : items.map((e) => (
                    <div key={`${label}-${e.id}`} data-planner-entry={e.name} className="flex items-start justify-between gap-2 rounded-lg bg-slate-50/70 px-3 py-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-ink-800">{e.name}</p>
                        <p className="text-[11px] text-slate-500">
                          {fmtDayRange(e.date, e.end_date)} · {spanDays(e.date, e.end_date)} day(s)
                        </p>
                        {e.type && <span className={`mt-1 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${holidayTone(e.type).chip}`}>{e.type}</span>}
                      </div>
                      <button onClick={() => remove.mutate(e.id)} title={`Remove ${e.name}`} aria-label={`Remove ${e.name}`} className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-rose-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  ))}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <Toast message={toast} />
    </div>
  );
}
