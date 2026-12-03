"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type GradeBand, type GradingScheme } from "@skolar/api";
import { Check, Loader2, Plus, Star, Trash2 } from "lucide-react";
import { Card, PageHeader } from "@principal/components/ui";
import { Toast, useToast } from "@principal/components/actions";

const inp = "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

/** The CBSE-style ladder most schools start from — editable once created. */
const STARTER: GradeBand[] = [
  { grade: "A+", min_pct: 91, max_pct: 100, points: 10, remark: "Outstanding" },
  { grade: "A", min_pct: 81, max_pct: 90, points: 9, remark: "Excellent" },
  { grade: "B+", min_pct: 71, max_pct: 80, points: 8, remark: "Very good" },
  { grade: "B", min_pct: 61, max_pct: 70, points: 7, remark: "Good" },
  { grade: "C+", min_pct: 51, max_pct: 60, points: 6, remark: "Fair" },
  { grade: "C", min_pct: 41, max_pct: 50, points: 5, remark: "Satisfactory" },
  { grade: "D", min_pct: 33, max_pct: 40, points: 4, remark: "Needs improvement" },
  { grade: "E", min_pct: 0, max_pct: 32, points: 0, remark: "Unsatisfactory" },
];

export default function GradingSetupPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const schemesQ = useQuery({ queryKey: ["grading-schemes"], queryFn: () => api.gradingSchemes() });
  const schemes = useMemo(() => schemesQ.data ?? [], [schemesQ.data]);

  const [selId, setSelId] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ name: string; description: string; is_default: boolean; bands: GradeBand[] } | null>(null);

  const selected: GradingScheme | undefined = schemes.find((s) => s.id === selId);

  useEffect(() => {
    if (!selId && schemes[0]) setSelId(schemes[0].id);
  }, [schemes, selId]);
  useEffect(() => {
    if (selected) setDraft({ name: selected.name, description: selected.description, is_default: selected.is_default, bands: selected.bands });
  }, [selected]);

  const invalidate = () => qc.invalidateQueries({ queryKey: ["grading-schemes"] });

  const createMut = useMutation({
    mutationFn: () => api.createGradingScheme({
      name: `Grading Scheme ${schemes.length + 1}`, description: "",
      bands: STARTER, is_default: schemes.length === 0, is_enabled: true,
    }),
    onSuccess: (s) => { invalidate(); setSelId(s.id); notify("Scheme created ✓"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't create the scheme"),
  });

  const saveMut = useMutation({
    mutationFn: () => api.updateGradingScheme(selId!, {
      name: draft!.name, description: draft!.description,
      bands: draft!.bands, is_default: draft!.is_default,
    }),
    onSuccess: () => { invalidate(); notify("Grading scheme saved ✓"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't save"),
  });

  const delMut = useMutation({
    mutationFn: (id: string) => api.deleteGradingScheme(id),
    onSuccess: () => { invalidate(); setSelId(null); setDraft(null); notify("Scheme deleted"); },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't delete"),
  });

  function setBand(i: number, patch: Partial<GradeBand>) {
    setDraft((d) => (d ? { ...d, bands: d.bands.map((b, j) => (j === i ? { ...b, ...patch } : b)) } : d));
  }
  function addBand() {
    setDraft((d) => (d ? { ...d, bands: [...d.bands, { grade: "", min_pct: 0, max_pct: 0, points: null, remark: null }] } : d));
  }

  // The same rule the API enforces, checked here so the message lands next to the row.
  const problem = useMemo(() => {
    const bands = draft?.bands ?? [];
    for (const b of bands) {
      if (!b.grade.trim()) return "Every band needs a grade letter.";
      if (b.min_pct > b.max_pct) return `${b.grade}: the lower bound is above the upper bound.`;
    }
    const sorted = [...bands].sort((a, b) => a.min_pct - b.min_pct);
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i]!.min_pct <= sorted[i - 1]!.max_pct) return `${sorted[i - 1]!.grade} and ${sorted[i]!.grade} overlap.`;
    }
    return null;
  }, [draft]);

  return (
    <div className="w-full space-y-6">
      <PageHeader
        title="Grading System"
      />

      <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
        {/* Schemes */}
        <Card className="p-0">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <h2 className="font-semibold text-ink-900">Schemes</h2>
            <button onClick={() => createMut.mutate()} disabled={createMut.isPending} title="New scheme" className="grid h-8 w-8 place-items-center rounded-lg bg-gradient-to-r from-accent-400 to-accent-500 text-white transition hover:brightness-95 disabled:opacity-60">
              {createMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
            </button>
          </div>
          {schemesQ.isLoading ? (
            <p className="flex items-center justify-center gap-2 py-10 text-sm text-slate-400"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
          ) : schemes.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-slate-400">No scheme yet. Create one to start — it comes pre-filled with a standard ladder you can edit.</p>
          ) : (
            <ul className="divide-y divide-slate-50">
              {schemes.map((s) => (
                <li key={s.id}>
                  <button onClick={() => setSelId(s.id)} className={`flex w-full items-center gap-2 px-4 py-3 text-left text-sm transition ${s.id === selId ? "bg-brand-50 font-semibold text-brand-700" : "text-slate-700 hover:bg-slate-50"}`}>
                    <span className="min-w-0 flex-1 truncate">{s.name}</span>
                    {s.is_default && <Star className="h-3.5 w-3.5 shrink-0 fill-amber-400 text-amber-400" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {/* Bands */}
        <Card className="p-0">
          {!draft || !selected ? (
            <p className="px-5 py-16 text-center text-sm text-slate-400">Select a scheme to edit its bands.</p>
          ) : (
            <>
              <div className="grid gap-4 border-b border-slate-100 p-5 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-500">Scheme name</label>
                  <input value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={inp} />
                </div>
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-500">Description</label>
                  <input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="e.g. Classes 9–12" className={inp} />
                </div>
                <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-medium text-slate-700">
                  <input type="checkbox" checked={draft.is_default} onChange={(e) => setDraft({ ...draft, is_default: e.target.checked })} className="h-4 w-4 rounded border-slate-300 text-brand-600" />
                  Use this by default
                  <span className="text-xs font-normal text-slate-400">— applied to exams with no scheme of their own</span>
                </label>
              </div>

              <div className="overflow-x-auto p-5">
                <table className="w-full min-w-[600px] text-sm">
                  <thead>
                    <tr className="border-b border-slate-100 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">
                      <th className="py-2 pr-3">Grade</th>
                      <th className="py-2 pr-3">From %</th>
                      <th className="py-2 pr-3">To %</th>
                      <th className="py-2 pr-3">Points</th>
                      <th className="py-2 pr-3">Remark</th>
                      <th className="py-2"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {draft.bands.map((b, i) => (
                      <tr key={i} className="border-b border-slate-50">
                        <td className="py-2 pr-3"><input value={b.grade} onChange={(e) => setBand(i, { grade: e.target.value })} className={`${inp} w-20`} /></td>
                        <td className="py-2 pr-3"><input type="number" min={0} max={100} value={b.min_pct} onChange={(e) => setBand(i, { min_pct: Number(e.target.value) })} className={`${inp} w-24`} /></td>
                        <td className="py-2 pr-3"><input type="number" min={0} max={100} value={b.max_pct} onChange={(e) => setBand(i, { max_pct: Number(e.target.value) })} className={`${inp} w-24`} /></td>
                        <td className="py-2 pr-3"><input type="number" min={0} max={10} step={0.1} value={b.points ?? ""} onChange={(e) => setBand(i, { points: e.target.value === "" ? null : Number(e.target.value) })} className={`${inp} w-24`} /></td>
                        <td className="py-2 pr-3"><input value={b.remark ?? ""} onChange={(e) => setBand(i, { remark: e.target.value || null })} className={inp} /></td>
                        <td className="py-2 text-right">
                          <button onClick={() => setDraft({ ...draft, bands: draft.bands.filter((_, j) => j !== i) })} aria-label="Remove band" className="grid h-8 w-8 place-items-center rounded-lg text-rose-500 transition hover:bg-rose-50"><Trash2 className="h-4 w-4" /></button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <button onClick={addBand} className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl border border-dashed border-slate-300 px-4 text-sm font-semibold text-ink-700 transition hover:border-brand-400 hover:text-brand-700">
                  <Plus className="h-4 w-4" /> Add band
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 p-5">
                {problem && <p className="mr-auto text-sm font-medium text-rose-600">{problem}</p>}
                {!problem && <p className="mr-auto text-xs text-slate-400">Bands must not overlap — every mark lands in exactly one.</p>}
                <button onClick={() => { if (window.confirm(`Delete "${selected.name}"?`)) delMut.mutate(selected.id); }} className="h-11 rounded-xl border border-slate-200 px-5 text-sm font-semibold text-rose-600 transition hover:bg-rose-50">Delete</button>
                <button onClick={() => saveMut.mutate()} disabled={!!problem || saveMut.isPending} className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50">
                  {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Save scheme
                </button>
              </div>
            </>
          )}
        </Card>
      </div>

      <Toast message={toast} />
    </div>
  );
}
