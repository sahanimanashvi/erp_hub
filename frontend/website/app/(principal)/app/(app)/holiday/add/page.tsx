"use client";

import { useMemo, useState } from "react";
import Link from "@principal/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarPlus, CalendarDays, Pencil, Trash2, X } from "lucide-react";
import { api, type Holiday } from "@skolar/api";
import { Card, PageHeader, Spinner, ErrorState } from "@principal/components/ui";
import {
  BulkActionBar, BulkDeleteButton, BulkDeleteDialog, FilterBar, FilterSearch, FilterSelect, Pager,
  SelectCheckbox, useBulkSelection,
} from "@skolar/ui";
import { ConfirmModal, Toast, useToast } from "@principal/components/actions";
import { bulkMessage, deleteEach } from "@principal/lib/bulk";
import { distinctOptions, useClampedOffset } from "@principal/lib/ops-filters";
import { todayIso } from "@principal/lib/finance-ledger";

const PER = 25;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** Does the holiday [from, to] touch the window [a, b] (all YYYY-MM-DD)? */
const overlaps = (h: Holiday, a: string, b: string) => h.date <= b && (h.end_date || h.date) >= a;
/** The "YYYY-MM" months from one day to another, inclusive. */
function monthsBetween(a: string, b: string): string[] {
  const out: string[] = [];
  let y = Number(a.slice(0, 4)), m = Number(a.slice(5, 7));
  const endY = Number(b.slice(0, 4)), endM = Number(b.slice(5, 7));
  while (y < endY || (y === endY && m <= endM)) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m += 1; if (m > 12) { m = 1; y += 1; }
  }
  return out;
}
const monthEnd = (ym: string) => {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  return `${ym}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}`;
};

/**
 * Add Event & Holiday.
 *
 * This used to be a `RecordsModule` writing straight into the generic record
 * store, which meant a single `date` field and no rules: nothing stopped an end
 * date before its start, or a second Diwali laid on top of the first. It now
 * talks to `/api/erp/holidays`, which validates a holiday as a holiday and
 * answers 409 naming the entry a new one would collide with — so the message the
 * office sees is the backend's own, not a generic "couldn't save".
 */

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const TYPES = ["Public Holiday", "Restricted", "School Function", "Vacation"];

type Form = { name: string; date: string; end_date: string; type: string; description: string };
const EMPTY: Form = { name: "", date: "", end_date: "", type: TYPES[0]!, description: "" };

function fmt(iso: string) {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
}

function Lbl({ children, req }: { children: React.ReactNode; req?: boolean }) {
  return <label className="mb-1.5 block text-sm font-semibold text-slate-700">{children}{req && <span className="text-rose-500"> *</span>}</label>;
}

export default function AddHolidayPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const listQ = useQuery({ queryKey: ["holidays"], queryFn: () => api.holidays() });
  const holidays = useMemo<Holiday[]>(() => listQ.data ?? [], [listQ.data]);

  const [form, setForm] = useState<Form>(EMPTY);
  const [editing, setEditing] = useState<Holiday | null>(null);
  const [error, setError] = useState("");
  const [confirmDel, setConfirmDel] = useState<Holiday | null>(null);
  // A holiday starts today or later (the API refuses an earlier one). A past
  // holiday being edited keeps its own date as the floor, so it can still be
  // renamed without being moved.
  const today = todayIso();
  const minStart = editing && editing.date < today ? editing.date : today;

  // ---- List filters: Session -> Month (a month of that session), Type, search.
  const yearsQ = useQuery({ queryKey: ["academic-years"], queryFn: () => api.academicYears() });
  const years = useMemo(() => (yearsQ.data?.items ?? []).filter((y) => y.start_date && y.end_date), [yearsQ.data]);
  const [fq, setFq] = useState("");
  const [fYear, setFYearRaw] = useState("");
  const [fMonth, setFMonth] = useState("");
  const setFYear = (v: string) => { setFYearRaw(v); setFMonth(""); };
  const [fType, setFType] = useState("");
  const year = years.find((y) => y.id === fYear);
  const passes = (h: Holiday, skipType = false) => {
    const t = fq.trim().toLowerCase();
    if (t && ![h.name, h.description, h.type].some((v) => (v ?? "").toLowerCase().includes(t))) return false;
    if (year && !overlaps(h, year.start_date!, year.end_date!)) return false;
    if (fMonth && !overlaps(h, `${fMonth}-01`, monthEnd(fMonth))) return false;
    if (!skipType && fType && (h.type || "") !== fType) return false;
    return true;
  };
  const shown = holidays.filter((h) => passes(h));
  const typeOptions = distinctOptions(holidays.filter((h) => passes(h, true)), (h) => h.type, { keep: fType });
  const monthOptions = year
    ? monthsBetween(year.start_date!, year.end_date!).map((ym) => {
        const n = holidays.filter((h) => overlaps(h, `${ym}-01`, monthEnd(ym)) && (!fType || h.type === fType)).length;
        return { value: ym, label: `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)} (${n})` };
      })
    : [];
  const activeFilters = [fq, fYear, fMonth, fType].filter(Boolean).length;
  const clearFilters = () => { setFq(""); setFYear(""); setFType(""); };
  const filterKey = [fq, fYear, fMonth, fType].join("|");
  const [offset, setOffset] = useClampedOffset(shown.length, PER, filterKey);
  const pageRows = shown.slice(offset, offset + PER);
  const selection = useBulkSelection(pageRows.map((h) => h.id), filterKey);
  const [bulkOpen, setBulkOpen] = useState(false);

  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setForm((p) => ({ ...p, [k]: e.target.value }));
    setError("");
  };
  const done = (msg: string) => {
    qc.invalidateQueries({ queryKey: ["holidays"] });
    setForm(EMPTY); setEditing(null); setError("");
    notify(msg);
  };

  const save = useMutation({
    mutationFn: () => {
      const body = {
        name: form.name.trim(),
        date: form.date,
        end_date: form.end_date || form.date,
        type: form.type,
        description: form.description.trim(),
      };
      return editing ? api.updateHoliday(editing.id, body) : api.createHoliday(body);
    },
    onSuccess: () => done(editing ? "Holiday updated ✓" : "Holiday added ✓"),
    onError: (e) => setError(e instanceof Error ? e.message : "Couldn't save the holiday."),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.deleteHoliday(id),
    onSuccess: () => { setConfirmDel(null); done("Holiday deleted ✓"); },
    onError: (e) => { setConfirmDel(null); setError(e instanceof Error ? e.message : "Couldn't delete the holiday."); },
  });

  const removeMany = useMutation({
    mutationFn: () => deleteEach(selection.allMatching ? shown.map((h) => h.id) : selection.ids, api.deleteHoliday),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ["holidays"] });
      setBulkOpen(false); selection.clear();
      notify(bulkMessage(r.done === 1 ? "holiday" : "holidays", r));
    },
    onError: (e) => { setBulkOpen(false); setError(e instanceof Error ? e.message : "Couldn't delete the holidays."); },
  });

  function submit() {
    setError("");
    if (!form.name.trim()) return setError("Holiday name is required.");
    if (!form.date) return setError("A start date is required.");
    // The backend is the authority on the range, but saying it here saves a
    // round trip for the mistake people actually make.
    // A past holiday keeps its own start date on an edit; moving it is the add rule.
    if (form.date < today && form.date !== editing?.date) return setError("A holiday cannot start in the past. Pick today or a later date.");
    if (form.end_date && form.end_date < form.date) return setError("The end date cannot be before the start date.");
    save.mutate();
  }

  function startEdit(h: Holiday) {
    setEditing(h);
    setForm({ name: h.name, date: h.date, end_date: h.end_date === h.date ? "" : h.end_date, type: h.type || TYPES[0]!, description: h.description });
    setError("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Holidays"
        action={
          // This screen adds holidays; an event is added on Events, and both
          // show on the Academic Calendar.
          <div className="flex flex-wrap gap-2">
            <Link href="/events" className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50">
              <CalendarPlus className="h-4 w-4" /> Add Event
            </Link>
            <Link href="/academic-calendar" className="inline-flex h-11 items-center gap-2 rounded-xl border border-brand-200 bg-white px-4 text-sm font-semibold text-brand-700 transition hover:bg-brand-50">
              <CalendarDays className="h-4 w-4" /> Academic Calendar
            </Link>
          </div>
        }
      />

      <section className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-4 flex items-center justify-between border-b border-slate-100 pb-3">
          <h2 className="text-base font-bold text-ink-900">{editing ? `Edit “${editing.name}”` : "Add a Holiday"}</h2>
          {editing && (
            <button onClick={() => { setEditing(null); setForm(EMPTY); setError(""); }} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-500 hover:text-slate-700">
              <X className="h-4 w-4" /> Cancel edit
            </button>
          )}
        </div>
        <div className="grid gap-4 lg:grid-cols-4">
          <div className="lg:col-span-2"><Lbl req>Holiday Name</Lbl><input value={form.name} onChange={set("name")} placeholder="e.g. Diwali" className={inp} /></div>
          <div><Lbl req>Start Date</Lbl><input type="date" value={form.date} min={minStart} onChange={set("date")} className={inp} /></div>
          <div><Lbl>End Date</Lbl><input type="date" value={form.end_date} min={form.date || minStart} onChange={set("end_date")} className={inp} /></div>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-4">
          <div>
            <Lbl>Type</Lbl>
            <select value={form.type} onChange={set("type")} className={inp}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select>
          </div>
          <div className="lg:col-span-3"><Lbl>Description</Lbl><input value={form.description} onChange={set("description")} placeholder="Optional note" className={inp} /></div>
        </div>
        {error && <p role="alert" className="mt-4 rounded-xl bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700">{error}</p>}
        <div className="mt-5 flex justify-end border-t border-slate-100 pt-5">
          <button onClick={submit} disabled={save.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-emerald-600 px-8 text-sm font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-60">
            <CalendarPlus className="h-4 w-4" /> {save.isPending ? "Saving…" : editing ? "Save Changes" : "Add Holiday"}
          </button>
        </div>
      </section>

      <Card>
        <h2 className="mb-4 border-b border-slate-100 pb-3 text-base font-bold text-ink-900">All Holidays <span className="text-sm font-normal text-slate-400">· {shown.length} of {holidays.length}</span></h2>
        <div className="mb-4 space-y-3">
          <FilterBar active={activeFilters} onClear={clearFilters}>
            <FilterSearch value={fq} onChange={setFq} placeholder="Search holidays" />
            <FilterSelect label="Session" value={fYear} onChange={setFYear} allLabel="All sessions" loading={yearsQ.isLoading} options={years.map((y) => ({ value: y.id, label: y.is_current ? `${y.name} (current)` : y.name }))} />
            <FilterSelect label="Month" value={fMonth} onChange={setFMonth} allLabel="All months" options={monthOptions} dependsOn={{ label: "Session", value: fYear }} />
            <FilterSelect label="Holiday type" value={fType} onChange={setFType} allLabel="All types" options={typeOptions} />
          </FilterBar>
          <BulkActionBar selection={selection} total={shown.length} noun="holidays">
            <BulkDeleteButton onClick={() => setBulkOpen(true)} />
          </BulkActionBar>
        </div>
        {listQ.isLoading ? (
          <Spinner />
        ) : listQ.isError ? (
          <ErrorState message="Couldn't load the holiday list." />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-100">
            <table className="w-full min-w-[720px] text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                  <th className="w-10 px-4 py-3"><SelectCheckbox checked={selection.pageState === "all"} indeterminate={selection.pageState === "some"} onChange={selection.togglePage} label="Select every holiday on this page" /></th>
                  <th className="px-4 py-3">Name</th><th className="px-4 py-3">From</th><th className="px-4 py-3">To</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Description</th><th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 ? (
                  <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-400">{holidays.length ? "No holidays match your filters." : "No holidays yet."}</td></tr>
                ) : pageRows.map((h) => (
                  <tr key={h.id} data-holiday={h.name} className="border-b border-slate-50 last:border-0 hover:bg-slate-50/60">
                    <td className="px-4 py-3"><SelectCheckbox checked={selection.isSelected(h.id)} onChange={() => selection.toggle(h.id)} label={`Select ${h.name}`} /></td>
                    <td className="px-4 py-3 font-medium text-ink-800">{h.name}</td>
                    <td className="px-4 py-3 text-ink-700">{fmt(h.date)}</td>
                    <td className="px-4 py-3 text-ink-700">{fmt(h.end_date || h.date)}</td>
                    <td className="px-4 py-3 text-ink-700">{h.type || "—"}</td>
                    <td className="px-4 py-3 text-slate-500">{h.description || "—"}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => startEdit(h)} title={`Edit ${h.name}`} aria-label={`Edit ${h.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-brand-500 transition hover:bg-brand-50"><Pencil className="h-4 w-4" /></button>
                        <button onClick={() => setConfirmDel(h)} title={`Delete ${h.name}`} aria-label={`Delete ${h.name}`} className="grid h-8 w-8 place-items-center rounded-lg text-rose-400 transition hover:bg-rose-50 hover:text-rose-600"><Trash2 className="h-4 w-4" /></button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pager offset={offset} limit={PER} total={shown.length} onOffset={setOffset} />
          </div>
        )}
      </Card>

      {bulkOpen && (
        <BulkDeleteDialog
          count={selection.count(shown.length)}
          noun={selection.count(shown.length) === 1 ? "holiday" : "holidays"}
          consequence="Each is removed from the Holiday Calendar and the Planner permanently, and the school counts those days as working days again."
          allMatching={selection.allMatching}
          busy={removeMany.isPending}
          onCancel={() => setBulkOpen(false)}
          onConfirm={() => removeMany.mutate()}
        />
      )}

      {confirmDel && (
        <ConfirmModal
          title="Delete this holiday?"
          message={<>“{confirmDel.name}” will be removed from the calendar and the school will count those days as working days again.</>}
          confirmLabel="Delete"
          tone="danger"
          onClose={() => setConfirmDel(null)}
          onConfirm={() => remove.mutate(confirmDel.id)}
        />
      )}

      <Toast message={toast} />
    </div>
  );
}
