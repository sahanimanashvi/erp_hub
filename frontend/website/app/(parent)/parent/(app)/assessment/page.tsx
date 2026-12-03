"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type StudentRatingCard } from "@skolar/api";
import { CATEGORY_LABEL, RatingTile, bandFor, type RatingCategory } from "@skolar/ui";
import { Loader2 } from "lucide-react";
import { Card, PageHeader } from "@parent/components/ui";
import { useChildren } from "@parent/lib/children";
import { useDates } from "@parent/lib/preferences";

const CATEGORIES: RatingCategory[] = ["academics", "sports", "co_curricular", "behaviour"];

export default function ChildAssessmentPage() {
  // The child comes from the top bar's switcher, like the other parent pages. This
  // page kept its own copy defaulting to the first child, so a parent viewing their
  // third child was told no teacher had assessed anyone, with that child's name
  // in the header above.
  const { activeChild } = useChildren();
  const dates = useDates();
  const active = activeChild?.id ?? "";
  // A term picker: once Term 2 is rated, a family can still read Term 1 on its own (BUG-030).
  const [term, setTerm] = useState("");
  const cardQ = useQuery({
    queryKey: ["child-ratings", active],
    queryFn: () => api.childRatings(active),
    enabled: !!active,
  });

  const card: StudentRatingCard | undefined = cardQ.data;
  const terms = card?.terms ?? [];
  const pickedTerm = terms.includes(term) ? term : "";
  const ratings = useMemo(
    () => (card?.ratings ?? []).filter((r) => !pickedTerm || r.term === pickedTerm),
    [card, pickedTerm],
  );
  // The same arithmetic as the server's card (mean of 1-5, doubled), over the term shown.
  const score = ratings.length ? ratings.reduce((s, r) => s + r.rating, 0) / ratings.length * 2 : null;
  const band = bandFor(pickedTerm ? score : card?.year_score ?? null);
  const averages = useMemo(() => CATEGORIES.map((c) => {
    const rs = ratings.filter((r) => r.category === c);
    return { category: c, average: rs.length ? rs.reduce((s, r) => s + r.rating, 0) / rs.length * 2 : null, count: rs.length };
  }), [ratings]);

  return (
    <>
      <PageHeader title="Assessment" subtitle="How your child's teachers rate them — academics, sports, activities and conduct." />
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
          {terms.length > 0 && (
            <div className="mb-4 flex flex-wrap gap-2" role="tablist" aria-label="Term">
              {["", ...terms].map((t) => (
                <button key={t || "all"} type="button" onClick={() => setTerm(t)} className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${pickedTerm === t ? "bg-brand-600 text-white" : "bg-white text-ink-700 ring-1 ring-slate-200 hover:bg-slate-50"}`}>
                  {t || "Whole year"}
                </button>
              ))}
            </div>
          )}
          <div className="mb-6 flex flex-wrap items-center gap-3">
            <span className={`rounded-full px-4 py-1.5 text-sm font-semibold ${band.cls}`}>
              {band.label}{(pickedTerm ? score : card?.year_score) != null && ` · ${(pickedTerm ? score! : card!.year_score!).toFixed(1)} / 10`}
            </span>
            <span className="text-xs text-slate-500">
              {pickedTerm ? `score for ${pickedTerm}` : "score for the year"}, across {ratings.length} rating{ratings.length === 1 ? "" : "s"}
              {!pickedTerm && terms.length > 0 && ` · ${terms.join(", ")}`}
              {" "}· teachers&apos; ratings, separate from exam marks
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {averages.map((a) => <RatingTile key={a.category} category={a.category} average={a.average} count={a.count} />)}
          </div>

          <Card className="mt-6">
            <h2 className="font-bold text-ink-900">What teachers said</h2>
            <div className="mt-4 space-y-3">
              {ratings.map((r) => (
                <div key={r.id} className="rounded-2xl border border-slate-100 bg-white p-4">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <span className="text-sm font-semibold text-ink-800">
                      {CATEGORY_LABEL[r.category]} · {r.rating * 2}/10 <span className="text-xs font-normal text-slate-400">({r.rating} of 5 stars)</span>
                    </span>
                    <span className="text-xs text-slate-500">
                      {r.rated_by_name ?? "A teacher"}{r.term ? ` · ${r.term}` : ""} · {dates.day(r.created_at)}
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
