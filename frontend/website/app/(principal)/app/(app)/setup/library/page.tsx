"use client";

import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@skolar/api";
import { BookOpen, Layers, Library, Loader2, Plus, Save, Trash2, X } from "lucide-react";
import { Card, PageHeader, StatCard, StatsBar } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";
import { useSchools } from "@principal/lib/schools";

/**
 * Library Setup — one per-school settings row (`library:library_settings`).
 *
 * Only what something reads is edited here:
 *  - `finePerDay` — charged on every late return (backend routes/library.py).
 *  - `loanDays`   — the Issue Book dialog's default due date (library/page.tsx).
 *  - `cats`       — the Add Book dialog's category list (library/page.tsx).
 * The document may hold other keys (older rules, the app's member types); a save
 * merges into it so none of them is dropped.
 */
const SETTING_KEY = "library_settings";
/** What the server charges per overdue day when the school has set nothing. */
const SERVER_DEFAULT_FINE = "5";
const DEFAULT_LOAN_DAYS = "14";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none placeholder:text-slate-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const money = (n: number) => `₹${n.toLocaleString("en-IN")}`;

type Category = { id: number; name: string; code: string };
type SavedSettings = Record<string, unknown> & {
  cats?: Category[]; finePerDay?: string | number; loanDays?: string | number;
  members?: Array<{ type?: string; maxDays?: number }>;
};

function NumField({ label, hint, value, onChange }: { label: string; hint?: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-medium text-slate-500">{label}</label>
      <input value={value} onChange={(e) => onChange(e.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" className={inp} />
      {hint && <p className="mt-1.5 text-xs text-slate-400">{hint}</p>}
    </div>
  );
}

export default function LibrarySetupPage() {
  const { active } = useSchools();
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const savedQ = useQuery({
    queryKey: ["setting", SETTING_KEY],
    queryFn: () => api.getLibrary<SavedSettings>(SETTING_KEY),
    retry: false,
  });
  const [cats, setCats] = useState<Category[]>([]);
  const [modal, setModal] = useState(false);
  const [finePerDay, setFinePerDay] = useState(SERVER_DEFAULT_FINE);
  const [loanDays, setLoanDays] = useState(DEFAULT_LOAN_DAYS);

  // Hydrate from the server once it answers. A school that has never saved
  // starts with no categories and the server's own defaults. Once only: a
  // category saved below refreshes the query, and that must not put back a
  // fine or loan period somebody has typed and not saved yet.
  const saved = savedQ.data?.value;
  const hydrated = useRef(false);
  useEffect(() => {
    if (!saved || hydrated.current) return;
    hydrated.current = true;
    if (Array.isArray(saved.cats)) setCats(saved.cats);
    if (saved.finePerDay !== undefined && saved.finePerDay !== "") setFinePerDay(String(saved.finePerDay));
    if (saved.loanDays !== undefined && saved.loanDays !== "") setLoanDays(String(saved.loanDays));
    else {
      // An older document kept the loan period on the Student member type.
      const student = Array.isArray(saved.members) ? saved.members.find((m) => m?.type === "Student") : undefined;
      if (student?.maxDays) setLoanDays(String(student.maxDays));
    }
  }, [saved]);

  const saveMut = useMutation({
    mutationFn: async () => {
      // Merge into the latest stored document so keys this page no longer edits survive.
      // Re-read rather than trust the page: a failed read must stop the save,
      // not fall back to an empty document and write defaults over the school's.
      const latest = await api.getLibrary<SavedSettings>(SETTING_KEY);
      const rest = (latest?.value ?? {}) as SavedSettings;
      return api.putLibrary(SETTING_KEY, { ...rest, cats, finePerDay, loanDays });
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["setting", SETTING_KEY] });
      notify(`Library settings saved — fine ₹${Number(finePerDay) || 0}/day`);
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't save the settings"),
  });

  // A category is saved the moment it is added or removed (Principal TEST 2
  // BUG-046). It used to wait for Save Settings, so one added and left
  // unsaved never reached the book forms, which read the saved list.
  const catsMut = useMutation({
    mutationFn: async ({ next }: { next: Category[]; before: Category[]; done: string }) => {
      const latest = await api.getLibrary<SavedSettings>(SETTING_KEY);
      const rest = (latest?.value ?? {}) as SavedSettings;
      return api.putLibrary(SETTING_KEY, { ...rest, cats: next });
    },
    onSuccess: (_r, v) => {
      qc.invalidateQueries({ queryKey: ["setting", SETTING_KEY] });
      notify(v.done);
    },
    onError: (e, v) => {
      setCats(v.before);
      notify(e instanceof Error ? e.message : "Couldn't save the categories");
    },
  });
  function addCategory(c: Omit<Category, "id">) {
    const next = [...cats, { ...c, id: Math.max(0, ...cats.map((x) => Number(x.id) || 0)) + 1 }];
    catsMut.mutate({ next, before: cats, done: `Category "${c.name}" added` });
    setCats(next);
    setModal(false);
  }
  function removeCategory(id: number) {
    const gone = cats.find((c) => c.id === id);
    const next = cats.filter((c) => c.id !== id);
    catsMut.mutate({ next, before: cats, done: `Category "${gone?.name ?? ""}" removed. Books filed under it keep it.` });
    setCats(next);
  }

  // Copies in the real catalogue; this tile used to read "4,820" for every school.
  const booksQ = useQuery({ queryKey: ["lib-books"], queryFn: () => api.libBooks() });
  const totalCopies = (booksQ.data ?? []).reduce((n, b) => n + (b.total_copies || 0), 0);
  const stats = [
    { label: "Book Categories", value: cats.length },
    { label: "Loan Period", value: `${Number(loanDays) || 0} days` },
    { label: "Fine / Day", value: money(Number(finePerDay) || 0) },
    { label: "Total Copies", value: booksQ.isLoading ? "…" : totalCopies.toLocaleString("en-IN") },
  ];

  return (
    <>
      <PageHeader title="Library Setup" subtitle={`Configure catalogue and circulation rules for ${active.name || "your school"}.`} />

      {/* KPIs, with the page's actions beside them */}
      <StatsBar
        actions={
          <div className="flex items-center gap-2">
            <button data-feedback="off" onClick={() => setModal(true)} disabled={!savedQ.isSuccess || catsMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"><Plus className="h-4 w-4" /> Add Category</button>
            <button data-feedback="off" onClick={() => saveMut.mutate()} disabled={saveMut.isPending || !savedQ.isSuccess} title={savedQ.isError ? "The saved settings didn't load — reload before saving" : undefined} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-60">{saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save Settings</button>
          </div>
        }
      >
        {stats.map((s) => <StatCard key={s.label} label={s.label} value={s.value} />)}
      </StatsBar>

      <div className="mt-6 grid gap-5 lg:grid-cols-2">
        {/* Book Categories */}
        <Card>
          <div className="mb-4 flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-50 text-brand-600"><Library className="h-5 w-5" /></span>
            <div>
              <h2 className="font-semibold text-ink-900">Book Categories</h2>
              <p className="text-xs text-slate-500">Offered when a book is added to the catalogue.</p>
            </div>
          </div>
          {cats.length === 0 ? (
            <div className="flex flex-col items-center gap-3 py-10 text-center">
              <span className="grid h-12 w-12 place-items-center rounded-2xl bg-brand-50 text-brand-600"><Layers className="h-5 w-5" /></span>
              <p className="font-semibold text-ink-800">{savedQ.isLoading ? "Loading categories…" : "No categories yet"}</p>
              {!savedQ.isLoading && (
                <>
                  <p className="max-w-xs text-sm text-slate-500">Add the categories your library shelves books under, then save.</p>
                  <button data-feedback="off" onClick={() => setModal(true)} disabled={!savedQ.isSuccess || catsMut.isPending} className="inline-flex h-10 items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"><Plus className="h-4 w-4" /> Add Category</button>
                </>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[360px] text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                    <th className="py-3 pr-3">Name</th><th className="py-3 pr-3">Code</th><th className="py-3 pr-1 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {cats.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/60">
                      <td className="py-3.5 pr-3 font-medium text-ink-800">{c.name}</td>
                      <td className="py-3.5 pr-3 text-ink-700">{c.code}</td>
                      <td className="py-3.5 pr-1">
                        <div className="flex items-center justify-end">
                          <button data-feedback="off" onClick={() => removeCategory(c.id)} disabled={catsMut.isPending} className="disabled:opacity-50 grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-red-50 hover:text-red-600" title="Remove"><Trash2 className="h-4 w-4" /></button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* Circulation Rules */}
        <Card>
          <div className="mb-5 flex items-center gap-2.5 border-b border-slate-100 pb-3">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-emerald-50 text-emerald-600"><BookOpen className="h-5 w-5" /></span>
            <h2 className="font-semibold text-ink-900">Circulation Rules</h2>
          </div>
          <div className="grid gap-5 sm:grid-cols-2">
            <NumField label="Fine per day (₹)" hint="Charged per day late when a book is returned. 0 waives late charges." value={finePerDay} onChange={setFinePerDay} />
            <NumField label="Loan period (days)" hint="The default due date when a book is issued." value={loanDays} onChange={setLoanDays} />
          </div>
        </Card>
      </div>

      {modal && <AddCategoryModal existing={cats} onClose={() => setModal(false)} onSave={addCategory} />}

      <Toast message={toast} />
    </>
  );
}

function AddCategoryModal({ existing, onClose, onSave }: { existing: Category[]; onClose: () => void; onSave: (c: Omit<Category, "id">) => void }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return setError("Category name is required.");
    if (!code.trim()) return setError("A short code is required.");
    if (existing.some((c) => String(c.name ?? "").trim().toLowerCase() === name.trim().toLowerCase())) return setError("That category already exists.");
    onSave({ name: name.trim(), code: code.trim().toUpperCase() });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-slate-900/50 backdrop-blur-sm" onClick={onClose} />
      <form onSubmit={submit} className="relative z-10 w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-6 py-5">
          <div>
            <h2 className="text-lg font-bold text-ink-900">Add Book Category</h2>
            <p className="mt-0.5 text-sm text-slate-500">A new catalogue classification, saved straight away and offered when a book is added.</p>
          </div>
          <button type="button" onClick={onClose} className="grid h-9 w-9 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4 px-6 py-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Category Name <span className="text-red-500">*</span></label>
            <input autoFocus value={name} onChange={(e) => { setName(e.target.value); setError(""); }} placeholder="e.g. Biography" className={inp} />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-500">Code <span className="text-red-500">*</span></label>
            <input value={code} onChange={(e) => { setCode(e.target.value); setError(""); }} placeholder="e.g. BIO" className={inp} />
          </div>
          {error && <p className="text-sm font-medium text-red-600">{error}</p>}
        </div>
        <div className="flex items-center justify-end gap-3 border-t border-slate-100 px-6 py-4">
          <button type="button" onClick={onClose} className="h-11 rounded-xl border border-slate-200 bg-white px-5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50">Cancel</button>
          <button type="submit" className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-5 text-sm font-semibold text-white transition hover:brightness-95"><Plus className="h-4 w-4" /> Add Category</button>
        </div>
      </form>
    </div>
  );
}
