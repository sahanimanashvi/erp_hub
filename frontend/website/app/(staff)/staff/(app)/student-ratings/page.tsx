"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type RatingCategory } from "@skolar/api";
import { CATEGORY_LABEL, RatingTile, bandFor } from "@skolar/ui";
import { Loader2, Save, Star } from "lucide-react";
import { Card, ErrorState, PageHeader } from "@staff/components/ui";
import { useMyClasses } from "@staff/lib/my-classes";
import { Toast, useToast } from "@staff/components/actions";

const inp =
  "w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm text-ink-800 outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-100";

const CATEGORIES: RatingCategory[] = ["academics", "sports", "co_curricular", "behaviour"];
const TERMS = ["Term 1", "Term 2", "Term 3", "Annual"];

type Draft = Record<RatingCategory, { rating: number; remark: string }>;
const emptyDraft = (): Draft =>
  Object.fromEntries(CATEGORIES.map((c) => [c, { rating: 0, remark: "" }])) as Draft;

export default function StudentRatingsPage() {
  const qc = useQueryClient();
  const [toast, notify] = useToast();
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [term, setTerm] = useState("Term 1");
  const [onlyMine, setOnlyMine] = useState(true);
  const [draft, setDraft] = useState<Draft>(emptyDraft);

  /** Only the classes this teacher teaches.
   *
   *  The picker listed all 49 sections in the school when the teacher has 18,
   *  so 31 classes they have nothing to do with were selectable and their
   *  children rateable — an assessment is a judgement about a child you teach.
   *  useMyClasses derives the list from the teacher's own timetable, which is
   *  the same rule the API now enforces, so nothing offered here can 403.
   *
   *  Classes come back in the order a school reads them (numeric, so Class 2
   *  precedes Class 10), and a section is picked under its class: a section's
   *  own name is just a letter, and every class has an A and a B. */
  const { classes: classOptions, sectionsOf, notLinked } = useMyClasses();
  const sectionOptions = useMemo(() => sectionsOf(classId), [sectionsOf, classId]);
  const studentsQ = useQuery({
    queryKey: ["students", sectionId],
    queryFn: () => api.students(sectionId),
    enabled: !!sectionId,
  });

  /** The section's roster, in register order.
   *
   *  By roll number, numerically, so 2 comes before 10 — and students with no
   *  roll number fall to the end by name rather than jumping to the front,
   *  which is what an empty string sorts as. */
  const studentOptions = useMemo(() => {
    const name = (s: { first_name: string; last_name?: string | null }) =>
      `${s.first_name} ${s.last_name ?? ""}`.trim() || "Student";
    return [...(studentsQ.data?.items ?? [])].sort((a, b) => {
      if (!a.roll_no !== !b.roll_no) return a.roll_no ? -1 : 1;
      return a.roll_no && b.roll_no
        ? a.roll_no.localeCompare(b.roll_no, undefined, { numeric: true })
        : name(a).localeCompare(name(b));
    }).map((s) => ({ id: s.id, label: s.roll_no ? `${s.roll_no}. ${name(s)}` : name(s) }));
  }, [studentsQ.data]);
  const cardQ = useQuery({
    queryKey: ["student-ratings", studentId],
    queryFn: () => api.studentRatings(studentId),
    enabled: !!studentId,
  });

  // Who is signed in. `rated_by` on a rating is the user id, not the staff id,
  // so this is the value that says which rows are this teacher's own — the
  // staff record's name is not enough, and on this deployment does not even
  // match the login (the demo teacher's account is linked to Meera Iyer).
  const meQ = useQuery({ queryKey: ["auth-me"], queryFn: () => api.me(), staleTime: Infinity });
  const myUserId = meQ.data?.id ?? null;

  const mine = useMemo(
    () => (cardQ.data?.ratings ?? []).filter((r) => myUserId && r.rated_by === myUserId),
    [cardQ.data, myUserId],
  );
  /** How much of this child's card is this teacher's own work, this term.
   *
   *  Out of the four categories rather than out of some running total: a
   *  teacher may leave exactly one rating per category per term (the table has
   *  a unique constraint saying so), which makes "4 of 4" the whole of what
   *  they can contribute and a real answer to "have I finished this child?". */
  const mineThisTerm = useMemo(
    () => new Set(mine.filter((r) => r.term === term).map((r) => r.category)).size,
    [mine, term],
  );

  // Seed from what THIS teacher already recorded for the chosen term, so saving
  // revises their own view instead of silently starting again.
  useEffect(() => {
    const next = emptyDraft();
    for (const r of cardQ.data?.ratings ?? []) {
      if (r.term !== term || !next[r.category]) continue;
      next[r.category] = { rating: r.rating, remark: r.remark ?? "" };
    }
    setDraft(next);
  }, [cardQ.data, term, studentId]);

  const card = cardQ.data;
  const band = bandFor(card?.year_score ?? null);
  const averages = useMemo(() => {
    const m = new Map((card?.by_category ?? []).map((c) => [c.category, c] as const));
    return CATEGORIES.map((c) => ({ category: c, average: m.get(c)?.average_10 ?? null, count: m.get(c)?.count ?? 0 }));
  }, [card]);

  // Areas this teacher had rated for the term and has now cleared: sent as a
  // null rating, which takes theirs off the card. Left out, the old rating
  // stayed and nothing said so (WEL-117).
  const cleared = CATEGORIES.filter(
    (c) => draft[c].rating === 0 && mine.some((r) => r.term === term && r.category === c),
  );

  const saveMut = useMutation({
    mutationFn: () =>
      api.saveStudentRatings([
        ...CATEGORIES.filter((c) => draft[c].rating > 0).map((c) => ({
          student_id: studentId,
          category: c,
          rating: draft[c].rating,
          term,
          remark: draft[c].remark.trim() || null,
        })),
        ...cleared.map((c) => ({ student_id: studentId, category: c, rating: null, term, remark: null })),
      ]),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["student-ratings", studentId] });
      notify("Assessment saved ✓ — the child and their parents can see it");
    },
    onError: (e) => notify(e instanceof Error ? e.message : "Couldn't save the assessment"),
  });

  const anyRated = CATEGORIES.some((c) => draft[c].rating > 0) || cleared.length > 0;

  return (
    <>
      <PageHeader
        title="Student Assessment"
        subtitle="Rate a child on academics, sports, co-curricular activity and behaviour. Marks say what they scored; this says how they work."
      />

      <Card className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-500">Class</label>
            {/* Changing the class drops the section and the student with it:
                both belong to the class that was showing, and leaving either
                behind would point the form at a child in a class the teacher is
                no longer looking at. */}
            <select
              value={classId}
              onChange={(e) => { setClassId(e.target.value); setSectionId(""); setStudentId(""); }}
              className={inp}
            >
              <option value="">
                {classOptions.length
                  ? "Select class…"
                  : notLinked
                    ? "Your login isn't linked to a staff record"
                    : "No classes assigned to you"}
              </option>
              {classOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-500">Section</label>
            <select
              value={sectionId}
              onChange={(e) => { setSectionId(e.target.value); setStudentId(""); }}
              disabled={!classId}
              className={inp}
            >
              <option value="">{classId ? "Select section…" : "Pick a class first"}</option>
              {sectionOptions.map((o) => <option key={o.sectionId} value={o.sectionId}>{o.sectionName}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-500">Student</label>
            {/* Four states, each said out loud. Without this the control reads
                "Select student…" with nothing under it whether the fetch is
                still in flight or the section is genuinely empty — and a list
                that has not arrived yet looks exactly like a class with no
                children in it. */}
            <select value={studentId} onChange={(e) => setStudentId(e.target.value)} disabled={!sectionId || studentsQ.isLoading} className={inp}>
              <option value="">
                {!sectionId ? "Pick a section first"
                  : studentsQ.isLoading ? "Loading students…"
                  : studentOptions.length === 0 ? "No students in this section"
                  : `Select student… (${studentOptions.length})`}
              </option>
              {studentOptions.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-slate-500">Term</label>
            <select value={term} onChange={(e) => setTerm(e.target.value)} className={inp}>
              {TERMS.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </div>
        </div>
      </Card>

      {!studentId ? null : cardQ.isError ? (
        <Card className="mt-6"><ErrorState message="Couldn't load this child's assessment." /></Card>
      ) : cardQ.isLoading ? (
        <Card className="mt-6"><p className="flex items-center justify-center gap-2 py-10 text-slate-400"><Loader2 className="h-5 w-5 animate-spin" /> Loading…</p></Card>
      ) : (
        <>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {averages.map((a) => <RatingTile key={a.category} category={a.category} average={a.average} count={a.count} />)}
          </div>

          <Card className="mt-6 p-0">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
              <div className="min-w-0">
                <h2 className="font-bold text-ink-900">
                  {card?.student_name ?? "Student"}
                  <span className="ml-2 text-sm font-normal text-slate-400">{term}</span>
                </h2>
                {/* The direct answer to "what have I given this child?", where
                    the teacher is already looking — rather than something to be
                    worked out by reading names off the list further down. */}
                <p className="mt-0.5 text-xs text-slate-500">
                  {mineThisTerm === 0
                    ? `You haven't assessed this child in ${term} yet.`
                    : `You've rated ${mineThisTerm} of ${CATEGORIES.length} areas in ${term}` +
                      (mine.length > mineThisTerm ? ` · ${mine.length} ratings from you in total.` : ".")}
                </p>
              </div>
              <span className={`rounded-full px-3 py-1 text-xs font-semibold ${band.cls}`}>
                {band.label}{card?.year_score != null && ` · ${card.year_score.toFixed(1)}/10`}
              </span>
            </div>

            <p className="border-b border-slate-50 px-5 py-2 text-xs text-slate-500">
              You rate from 1 to 5 stars; students and parents see the same rating out of 10 (4 stars is 8/10).
            </p>
            <div className="divide-y divide-slate-50">
              {CATEGORIES.map((c) => (
                <div key={c} className="grid gap-3 px-5 py-4 sm:grid-cols-[180px_auto_1fr] sm:items-center">
                  <span className="text-sm font-semibold text-ink-800">{CATEGORY_LABEL[c]}</span>
                  <div className="flex items-center gap-1">
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button
                        key={n}
                        onClick={() => setDraft((d) => ({ ...d, [c]: { ...d[c], rating: d[c].rating === n ? 0 : n } }))}
                        title={`${n} out of 5`}
                        className={`grid h-9 w-9 place-items-center rounded-lg transition ${
                          n <= draft[c].rating ? "bg-amber-100 text-amber-600" : "text-slate-300 hover:bg-slate-50"
                        }`}
                      >
                        <Star className={`h-4 w-4 ${n <= draft[c].rating ? "fill-amber-400 text-amber-400" : ""}`} />
                      </button>
                    ))}
                    {/* The family reads ratings out of 10, so say both (Teacher BUG-004). */}
                    <span className="ml-2 w-20 text-sm font-semibold text-ink-700" title="Students and parents see this out of 10">
                      {draft[c].rating ? <>{draft[c].rating}/5 <span className="text-xs font-normal text-slate-400">= {draft[c].rating * 2}/10</span></> : "—"}
                    </span>
                  </div>
                  <input
                    value={draft[c].remark}
                    onChange={(e) => setDraft((d) => ({ ...d, [c]: { ...d[c], remark: e.target.value } }))}
                    placeholder="Why? (the family sees this)"
                    className={inp}
                  />
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-slate-100 p-5">
              <p className="mr-auto text-xs text-slate-400">
                Saving revises your own assessment for this term. Other teachers&apos; ratings are untouched.
              </p>
              <button
                onClick={() => saveMut.mutate()}
                disabled={!anyRated || saveMut.isPending}
                className="inline-flex h-11 items-center gap-2 rounded-xl bg-gradient-to-r from-accent-400 to-accent-500 px-6 text-sm font-semibold text-white transition hover:brightness-95 disabled:opacity-50"
              >
                {saveMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save assessment
              </button>
            </div>
          </Card>

          {(card?.ratings.length ?? 0) > 0 && (
            <Card className="mt-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="font-bold text-ink-900">
                  {onlyMine ? "Your ratings for this child" : "All ratings for this child"}
                </h2>
                {/* Defaults to the teacher's own. The card is shared, but the
                    question being asked on this screen is almost always "what
                    have I said about this child" — and their own rows were
                    previously indistinguishable in a list mixing every teacher. */}
                <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold">
                  {([["Yours", true], ["Everyone", false]] as const).map(([label, v]) => (
                    <button
                      key={label}
                      onClick={() => setOnlyMine(v)}
                      aria-pressed={onlyMine === v}
                      className={`rounded-md px-3 py-1.5 transition ${
                        onlyMine === v ? "bg-white text-ink-800 shadow-sm" : "text-slate-500 hover:text-ink-700"
                      }`}
                    >
                      {label}
                      {v && mine.length > 0 && <span className="ml-1 text-slate-400">{mine.length}</span>}
                    </button>
                  ))}
                </div>
              </div>

              {/* Grouped by term, most recent first. Flat, a child rated over
                  three terms by two teachers is two dozen rows in no order
                  anyone can follow. */}
              {(() => {
                const rows = onlyMine ? mine : card!.ratings;
                if (rows.length === 0) {
                  return (
                    <p className="mt-4 rounded-xl border border-dashed border-slate-200 py-8 text-center text-sm text-slate-400">
                      You haven&apos;t rated this child yet. Set the stars above and save.
                    </p>
                  );
                }
                const terms = [...new Set(rows.map((r) => r.term ?? "No term"))]
                  .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
                return terms.map((t) => (
                  <div key={t} className="mt-4">
                    <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">{t}</p>
                    <div className="space-y-3">
                      {rows.filter((r) => (r.term ?? "No term") === t).map((r) => (
                        <div key={r.id} className="flex flex-wrap items-baseline justify-between gap-2 rounded-2xl border border-slate-100 bg-white p-3">
                          <span className="text-sm font-medium text-ink-800">{CATEGORY_LABEL[r.category]} · {r.rating * 2}/10</span>
                          <span className="flex items-center gap-1.5 text-xs text-slate-500">
                            {/* Marked from the user id, not the name: two staff
                                can share a name, and the name shown is the staff
                                record's rather than the signed-in account's. */}
                            {myUserId && r.rated_by === myUserId && (
                              <span className="rounded-full bg-brand-50 px-1.5 py-0.5 text-[10px] font-bold text-brand-700">You</span>
                            )}
                            {r.rated_by_name ?? "A teacher"}
                          </span>
                          {r.remark && <p className="w-full text-sm text-ink-700">{r.remark}</p>}
                        </div>
                      ))}
                    </div>
                  </div>
                ));
              })()}
            </Card>
          )}
        </>
      )}

      <Toast message={toast} />
    </>
  );
}
