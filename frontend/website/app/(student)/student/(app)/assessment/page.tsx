"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type StudentRatingCard } from "@skolar/api";
import { CATEGORY_LABEL, RatingTile, bandFor, type RatingCategory } from "@skolar/ui";
import { Loader2 } from "lucide-react";
import { Card, PageHeader } from "@student/components/ui";


const CATEGORIES: RatingCategory[] = ["academics", "sports", "co_curricular", "behaviour"];

export default function MyAssessmentPage() {
  const cardQ = useQuery({ queryKey: ["my-ratings"], queryFn: () => api.myRatings() });

  const card: StudentRatingCard | undefined = cardQ.data;
  const band = bandFor(card?.year_score ?? null);
  const averages = useMemo(() => {
    const m = new Map((card?.by_category ?? []).map((c) => [c.category, c] as const));
    return CATEGORIES.map((c) => ({ category: c, average: m.get(c)?.average_10 ?? null, count: m.get(c)?.count ?? 0 }));
  }, [card]);

  return (
    <>
      <PageHeader title="My Assessment" subtitle="How your teachers rate you beyond your marks — academics, sports, activities and conduct." />

      {cardQ.isLoading ? (
        <Card><p className="flex items-center justify-center gap-2 py-12 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p></Card>
      ) : cardQ.isError ? (
        <Card><p className="py-10 text-center text-sm text-slate-500">Couldn&apos;t load the assessment just now.</p></Card>
      ) : (card?.ratings.length ?? 0) === 0 ? (
        <Card>
          <p className="py-10 text-center text-sm text-slate-500">
            No teacher has recorded an assessment yet. It appears here as soon as one does.
          </p>
        </Card>
      ) : (
        <>
          <div className="mb-6 flex flex-wrap items-center gap-3">
            <span className={`rounded-full px-4 py-1.5 text-sm font-semibold ${band.cls}`}>
              {band.label}{card?.year_score != null && ` · ${card.year_score.toFixed(1)} / 10`}
            </span>
            <span className="text-xs text-slate-500">
              your score for the year, across {card!.ratings.length} rating{card!.ratings.length === 1 ? "" : "s"}
              {card!.terms.length > 0 && ` · ${card!.terms.join(", ")}`}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {averages.map((a) => <RatingTile key={a.category} category={a.category} average={a.average} count={a.count} />)}
          </div>

          <Card className="mt-6">
            <h2 className="font-bold text-ink-900">What teachers said</h2>
            <div className="mt-4 space-y-3">
              {card!.ratings.map((r) => (
                <div key={r.id} className="rounded-2xl border border-slate-100 bg-white p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-ink-800">
                      {CATEGORY_LABEL[r.category]} · {r.rating * 2}/10 <span className="text-xs font-normal text-slate-400">({r.rating} of 5 stars)</span>
                    </span>
                    <span className="text-xs text-slate-500">
                      {r.rated_by_name ?? "A teacher"}{r.term ? ` · ${r.term}` : ""}
                    </span>
                  </div>
                  {r.remark && <p className="mt-1.5 text-sm text-ink-700">{r.remark}</p>}
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </>
  );
}
