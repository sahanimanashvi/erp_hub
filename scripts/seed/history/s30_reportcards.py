"""Report cards for every completed term: released, with remarks and co-scholastic grades.

Report cards are computed live from the published exams of a term
(report_cards.py:292-416); what a school adds is the release, the class
teacher's remark and the co-scholastic grades. Each is one school_settings
document keyed "<sectionId>::<term>" (report_cards.py:75-161), so this merges
into those documents and leaves any key it does not own alone.

Completed terms: both terms of 2024-25 and 2025-26, and Term 1 of 2026-27
(released after the Half-Yearly results). Pre-primary has no examined terms.
"""
from __future__ import annotations

from datetime import timedelta

from psycopg.types.json import Jsonb

import school_calendar as cal
from s30_model import Model

AREAS = ["Work Education", "Art Education", "Health & Physical Education", "Discipline", "Attitude & Values"]
NON_SUBJECTS = [
    ("Work Education", "Co-Curricular", "Gardening, craft and community work."),
    ("Art Education", "Co-Curricular", "Visual and performing arts."),
    ("Health & Physical Education", "Sports", "Games, yoga and fitness."),
    ("Discipline", "Discipline", "Punctuality, uniform and conduct in class."),
    ("Attitude & Values", "Conduct", "Respect for peers, teachers and school property."),
]
REMARKS = {
    "top": ["Outstanding performance - keep up the excellent work.",
            "A diligent and curious learner; consistently excellent results.",
            "Excellent grasp of concepts and a positive attitude in class."],
    "good": ["Very good progress this term; can aim higher with regular revision.",
             "Sincere and attentive; well done.",
             "Good performance. More practice in written answers will help."],
    "mid": ["Satisfactory progress. Needs to revise regularly and complete homework on time.",
            "Capable of doing better with more focus in class.",
            "Steady effort; should practise numericals and spellings daily."],
    "low": ["Needs consistent effort and regular revision at home. Remedial classes recommended.",
            "Must pay more attention in class and attend regularly.",
            "Requires support in basics; parents are requested to meet the class teacher."],
}


def _doc(ctx, key: str) -> dict:
    v = ctx.one("SELECT value FROM school_settings WHERE school_id=%s AND key=%s", (ctx.school, key))
    return dict(v or {})


def _save(ctx, key: str, value: dict) -> None:
    ctx.cur.execute("""INSERT INTO school_settings (school_id, key, value, updated_by) VALUES (%s,%s,%s,%s)
                       ON CONFLICT (school_id, key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()""",
                    (ctx.school, key, Jsonb(value), ctx.principal))


def run(m: Model, exams: list[dict]) -> None:
    ctx = m.ctx
    pubs = _doc(ctx, "report_card_publications")
    pubs.setdefault("published", {})
    rem = _doc(ctx, "report_card_remarks")
    rem.setdefault("byTerm", {})
    co = _doc(ctx, "nonsubject_results")
    co.setdefault("byGroup", {})
    # Percent per student per (section, term), from the published exams of the term.
    terms: dict[tuple, list[dict]] = {}
    for x in exams:
        for sid in x["section_ids"]:
            terms.setdefault((sid, x["term"], x["year"].name), []).append(x)
    pct_of = {}
    for (sid, term, year), xs in terms.items():
        if not all(x["state"] == "published" for x in xs):
            continue
        papers = [p for x in xs for p, _, _ in x["papers"]]
        for st, got, mx in ctx.all("""
                SELECT k.student_id, sum(coalesce(k.marks_obtained,0)), sum(p.max_marks) FROM exam_marks k
                  JOIN exam_papers p ON p.id=k.paper_id WHERE k.paper_id = ANY(%s) GROUP BY 1""", (papers,)):
            pct_of[(sid, term, st)] = float(got) / float(mx) * 100 if mx else None
        release = max(x["published_at"] for x in xs) + timedelta(days=3)
        release = ctx.at(cal.next_school_day(release.date()), 15, 0)
        key = f"{sid}::{term}"
        pubs["published"][key] = {"at": release.isoformat(), "by": str(ctx.principal)}
        on_roll = {e.student_id for e in m.roster(sid, release.date() if release.date() <= ctx.year(year).end
                                                   else ctx.year(year).end)}
        rmap, cmap = {}, {}
        for st in sorted(on_roll, key=str):
            rng = ctx.rng(f"card:{key}:{st}")
            pct = pct_of.get((sid, term, st))
            band = "top" if pct and pct >= 85 else "good" if pct and pct >= 70 else "mid" if pct and pct >= 50 else "low"
            rmap[str(st)] = rng.choice(REMARKS[band])
            grades = {}
            for area in AREAS:
                z = 0.5 * m.diligence(st) + rng.random() * 0.6
                grades[area] = "A" if z > 0.62 else ("B" if z > 0.35 else "C")
            cmap[str(st)] = grades
        rem["byTerm"][key] = rmap
        co["byGroup"][key] = cmap
        ctx.count("report cards released", 1)
    _save(ctx, "report_card_publications", pubs)
    _save(ctx, "report_card_remarks", rem)
    _save(ctx, "nonsubject_results", co)
    for name, category, desc in NON_SUBJECTS:
        ctx.record("non-subjects", {"name": name}, {"category": category, "max_grade": "A",
                                                     "description": desc},
                   created=ctx.at(ctx.years[0].start - timedelta(days=8), 12))
