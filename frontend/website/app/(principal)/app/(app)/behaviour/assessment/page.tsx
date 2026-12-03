"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type StudentRatingCard } from "@skolar/api";
import { CATEGORY_LABEL, Stars, bandFor, type RatingCategory } from "@skolar/ui";
import { ChevronDown, Loader2, Search } from "lucide-react";
import { Card, ErrorState, PageHeader } from "@principal/components/ui";
import { compareClasses } from "@principal/lib/class-order";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const CATEGORIES: RatingCategory[] = ["academics", "sports", "co_curricular", "behaviour"];

/** One child's average for an area, out of 10, or null when nobody has rated it. */
function avg(card: StudentRatingCard, c: RatingCategory) {
  return card.by_category.find((x) => x.category === c)?.average_10 ?? null;
}

export default function BehaviourAssessmentPage() {
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(null);

  const classesQ = useQuery({ queryKey: ["classes"], queryFn: () => api.classes() });
  const sectionsQ = useQuery({ queryKey: ["sections"], queryFn: () => api.sections() });
  const cardsQ = useQuery({
    queryKey: ["section-ratings", sectionId],
    queryFn: () => api.sectionRatings(sectionId),
    enabled: !!sectionId,
  });

  const classes = useMemo(
    () => [...(classesQ.data?.items ?? [])].sort(compareClasses),
    [classesQ.data],
  );
  const sections = useMemo(
    () => (sectionsQ.data?.items ?? []).filter((s) => !classId || s.class_id === classId),
    [sectionsQ.data, classId],
  );

  const cards = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (cardsQ.data ?? []).filter((c) => !needle || (c.student_name ?? "").toLowerCase().includes(needle));
  }, [cardsQ.data, q]);

  // Class-level reading, so a principal can see where the cohort stands without
  // opening every child. Only rated children count — averaging in the unrated as
  // zero would make a half-filled class look like a failing one.
  const cohort = useMemo(() => {
    const rated = (cardsQ.data ?? []).filter((c) => c.year_score != null);
    return {
      rated: rated.length,
      total: (cardsQ.data ?? []).length,
      mean: rated.length ? rated.reduce((s, c) => s + (c.year_score ?? 0), 0) / rated.length : null,
    };
  }, [cardsQ.data]);

  return (
    <>
      <PageHeader
        title="Student Assessment"
      />

      <Card className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-500">Class</label>
            <select value={classId} onChange={(e) => { setClassId(e.target.value); setSectionId(""); }} className={inp}>
              <option value="">Select class…</option>
              {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-500">Section</label>
            <select value={sectionId} onChange={(e) => setSectionId(e.target.value)} disabled={!classId} className={inp}>
              <option value="">{classId ? "Select section…" : "Pick a class first"}</option>
              {sections.map((s) => <option key={s.id} value={s.id}>Section {s.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-500">Search</label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Child's name…" className={`${inp} pl-9`} />
            </div>
          </div>
        </div>
      </Card>

      {!sectionId ? null : cardsQ.isError ? (
        <Card className="mt-6"><ErrorState message="Couldn't load assessments for this section." /></Card>
      ) : cardsQ.isLoading ? (
        <Card className="mt-6"><p className="flex items-center justify-center gap-2 py-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p></Card>
      ) : (
        <>
          <Card className="mt-6 flex flex-wrap items-center gap-4">
            <span className={`rounded-full px-4 py-1.5 text-sm font-semibold ${bandFor(cohort.mean).cls}`}>
              Class average {cohort.mean == null ? "—" : `${cohort.mean.toFixed(1)} / 10`}
            </span>
            <span className="text-sm text-slate-500">
              {cohort.rated} of {cohort.total} children assessed
              {cohort.rated < cohort.total && " — the rest have no rating from any teacher yet"}
            </span>
          </Card>

          <Card className="mt-6 p-0">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead>
                  <tr className="text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                    <th className="rounded-l-xl bg-slate-50/80 px-4 py-2.5">Child</th>
                    {CATEGORIES.map((c) => <th key={c} className="bg-slate-50/80 px-4 py-2.5">{CATEGORY_LABEL[c]}</th>)}
                    <th className="bg-slate-50/80 px-4 py-2.5">Year score</th>
                    <th className="rounded-r-xl bg-slate-50/80 px-4 py-2.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-50">
                  {cards.length === 0 ? (
                    <tr><td colSpan={7} className="px-4 py-12 text-center text-sm text-slate-400">
                      {q ? "No child matches that search." : "No students in this section."}
                    </td></tr>
                  ) : cards.map((card) => {
                    const band = bandFor(card.year_score);
                    const isOpen = open === card.student_id;
                    return (
                      <>
                        <tr key={card.student_id} className="hover:bg-brand-50/40">
                          <td className="px-4 py-3 font-medium text-ink-800">{card.student_name ?? "—"}</td>
                          {CATEGORIES.map((c) => {
                            const a = avg(card, c);
                            return (
                              <td key={c} className="px-4 py-3">
                                {a == null ? <span className="text-xs text-slate-300">—</span> : (
                                  <span className="inline-flex items-center gap-1.5">
                                    <span className="font-semibold text-slate-700">{a.toFixed(1)}</span>
                                    <Stars value={a / 2} className="text-xs" />
                                  </span>
                                )}
                              </td>
                            );
                          })}
                          <td className="px-4 py-3">
                            <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${band.cls}`}>
                              {card.year_score == null ? "Not rated" : `${card.year_score.toFixed(1)} / 10 · ${band.label}`}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right">
                            {card.ratings.length > 0 && (
                              <button
                                onClick={() => setOpen(isOpen ? null : card.student_id)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-brand-600 hover:text-brand-700"
                              >
                                {card.ratings.length} remark{card.ratings.length === 1 ? "" : "s"}
                                <ChevronDown className={`h-3.5 w-3.5 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                              </button>
                            )}
                          </td>
                        </tr>
                        {isOpen && (
                          <tr key={`${card.student_id}-detail`}>
                            <td colSpan={7} className="bg-slate-50/60 px-4 py-4">
                              <div className="space-y-2">
                                {card.ratings.map((r) => (
                                  <div key={r.id} className="rounded-xl border border-slate-100 bg-white p-3">
                                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                                      <span className="text-sm font-semibold text-ink-800">{CATEGORY_LABEL[r.category]} · {r.rating * 2}/10</span>
                                      <span className="text-xs text-slate-500">{r.rated_by_name ?? "A teacher"}{r.term ? ` · ${r.term}` : ""}</span>
                                    </div>
                                    {r.remark && <p className="mt-1 text-sm text-ink-700">{r.remark}</p>}
                                  </div>
                                ))}
                              </div>
                            </td>
                          </tr>
                        )}
                      </>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </>
  );
}
