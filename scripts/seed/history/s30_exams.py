"""Exams, datesheets and marks for three sessions, and the school's grading scheme.

Each examined class (Class 1-12; pre-primary is assessed, not examined) sits a
CBSE-pattern year:

  Unit Test 1        mid-July        25 marks   Term 1
  Half-Yearly        September       80 marks   Term 1
  Unit Test 2        late November   25 marks   Term 2
  Pre-Board          January         80 marks   Term 2   Classes 10 and 12 only
  Annual             late Feb-March  80 marks   Term 2   not Classes 10 and 12 (they sit CBSE boards)

Classes 11-12 study by stream, so each of their exams is set per section
(A Science, B Commerce) with that stream's papers; everyone else's is set for
the class. Every paper falls on a school day. Past exams are marked, published
and locked, as Publish leaves them (exam_papers.py:1345-1355). In the current
session Unit Test 1 and the Half-Yearly are published, Unit Test 2 is being
held this week (the papers already sat are being marked), and the Pre-Board
datesheet is drafted but not yet released to families.

A mark is the pupil's lasting ability, their strength in the subject, how hard
that paper was, and the day; a pupil absent from school on a paper's day is
absent from the paper. Grade letters follow the school's default scheme, the
way the marks screen derives them (exam_papers.py:127-179).
"""
from __future__ import annotations

from datetime import date, time, timedelta

import school_calendar as cal
from ctx import Ctx
from demo import EXAMINED, SUBJECT_NAME
from s30_model import Model

SCHEME_NAME = "CBSE Scholastic (9-point)"
BANDS = [
    {"grade": "A1", "min_pct": 91, "max_pct": 100, "points": 10, "remark": "Outstanding"},
    {"grade": "A2", "min_pct": 81, "max_pct": 90, "points": 9, "remark": "Excellent"},
    {"grade": "B1", "min_pct": 71, "max_pct": 80, "points": 8, "remark": "Very good"},
    {"grade": "B2", "min_pct": 61, "max_pct": 70, "points": 7, "remark": "Good"},
    {"grade": "C1", "min_pct": 51, "max_pct": 60, "points": 6, "remark": "Fair"},
    {"grade": "C2", "min_pct": 41, "max_pct": 50, "points": 5, "remark": "Satisfactory"},
    {"grade": "D", "min_pct": 33, "max_pct": 40, "points": 4, "remark": "Needs improvement"},
    {"grade": "E", "min_pct": 0, "max_pct": 32, "points": 0, "remark": "Needs support"},
]
SENIOR_PAPERS = {"A": ["ENG", "PHY", "CHEM", "MATH", "BIO"], "B": ["ENG", "ACC", "BST", "ECO", "MATH"]}


def grade_for(pct: float | None) -> str | None:
    """exam_papers._grade_for over BANDS."""
    if pct is None:
        return None
    for b in BANDS:
        if b["min_pct"] <= pct <= b["max_pct"]:
            return b["grade"]
    for b in BANDS:
        if pct >= b["min_pct"]:
            return b["grade"]
    return None


# (name, exam_type, term, max, pass, {session: first paper day})
PLAN = [
    ("Unit Test 1", "unit_test", "Term 1", 25, 9,
     {"2024-25": date(2024, 7, 15), "2025-26": date(2025, 7, 14), "2026-27": date(2026, 7, 13)}),
    ("Half-Yearly Examination", "half_yearly", "Term 1", 80, 27,
     {"2024-25": date(2024, 9, 16), "2025-26": date(2025, 9, 8), "2026-27": date(2026, 9, 15)}),
    ("Unit Test 2", "unit_test", "Term 2", 25, 9,
     {"2024-25": date(2024, 11, 25), "2025-26": date(2025, 11, 24), "2026-27": date(2026, 11, 23)}),
    ("Pre-Board Examination", "pre_board", "Term 2", 80, 27,
     {"2024-25": date(2025, 1, 13), "2025-26": date(2026, 1, 12), "2026-27": date(2027, 1, 11)}),
    ("Annual Examination", "final", "Term 2", 80, 27,
     {"2024-25": date(2025, 2, 24), "2025-26": date(2026, 2, 23)}),
]
DIFFICULTY = {"MATH": -3.0, "SCI": -1.0, "PHY": -5.0, "CHEM": -3.5, "ACC": -2.0, "ENG": 2.0, "HIN": 1.0,
              "EVS": 3.0, "SST": 0.0, "BIO": -1.0, "BST": 1.0, "ECO": -1.5}


def _sits(name: str, cname: str) -> bool:
    if name == "Pre-Board Examination":
        return cname in ("Class 10", "Class 12")
    if name == "Annual Examination":
        return cname not in ("Class 10", "Class 12")
    return True


def _paper_days(first: date, n: int, gap: int) -> list[date]:
    days, d = [], cal.next_school_day(first)
    while len(days) < n:
        days.append(d)
        for _ in range(gap):
            d = cal.next_school_day(d + timedelta(days=1))
    return days


def _working_days_after(d: date, n: int) -> date:
    for _ in range(n):
        d = cal.next_school_day(d + timedelta(days=1))
    return d


def scheme(ctx: Ctx):
    sid = ctx.upsert_by("grading_schemes", {"school_id": ctx.school, "name": SCHEME_NAME}, {
        "description": "CBSE nine-point grading for scholastic areas, used on every exam and report card.",
        "bands": BANDS, "is_enabled": True, "is_default": True,
        "created_at": ctx.at(date(2024, 3, 25), 12)})
    ctx.cur.execute("UPDATE grading_schemes SET is_default=false WHERE school_id=%s AND id<>%s AND is_default",
                    (ctx.school, sid))
    return sid


def run(m: Model) -> list[dict]:
    """Write the exams; returns [{exam, term, section_ids, papers, published_at}] for report cards."""
    ctx, cur = m.ctx, m.ctx.cur
    scheme_id = scheme(ctx)
    coordinators = [r[0] for r in ctx.all("""SELECT id FROM staff WHERE school_id=%s AND designation='Academic Coordinator'
                                              ORDER BY employee_no""", (ctx.school,))]
    done: list[dict] = []
    mark_rows: list[tuple] = []
    keep_marks: dict = {}                      # paper id -> student ids that should have a row
    for yr in ctx.years:
        secs = m.by_year[yr.name]
        classes: dict[str, list[dict]] = {}
        for (cname, letter), s in secs.items():
            classes.setdefault(cname, []).append({**s, "letter": letter})
        for name, etype, term, max_m, pass_m, starts in PLAN:
            if yr.name not in starts:
                continue
            first = starts[yr.name]
            for cname, sec_list in classes.items():
                info = m.sections[sec_list[0]["id"]]
                stage = info["stage"]
                if stage not in EXAMINED or not _sits(name, cname):
                    continue
                senior = cname in ("Class 11", "Class 12")
                groups = ([(s["id"], SENIOR_PAPERS[s["letter"]], [s["id"]]) for s in sorted(sec_list, key=lambda s: s["letter"])]
                          if senior else [(None, EXAMINED[stage], [s["id"] for s in sec_list])])
                gap = 1 if (etype == "unit_test" or stage == "primary") else 2
                for section_id, codes, sec_ids in groups:
                    days = _paper_days(first, len(codes), gap)
                    exam = _upsert_exam(ctx, m, yr, info["class_id"], section_id, name, etype, term, days,
                                        scheme_id, coordinators[0 if stage in ("primary", "middle") else -1]
                                        if coordinators else None, cname, codes)
                    papers = _papers(ctx, m, exam, codes, days, max_m, pass_m, section_id, stage, etype)
                    state = _state(ctx, days)
                    # The result sheet lists the pupils on the roll for the whole exam: one who
                    # joins or leaves between its first and last paper sits none of it on paper.
                    rolls = [{e.student_id: e for sid_ in sec_ids for e in m.roster(sid_, min(d, ctx.today))}
                             for _pid, _code, d in papers]
                    roster_ids = set(rolls[0]).intersection(*rolls[1:]) if rolls else set()
                    for pid, code, d in papers:
                        on_roll = [e for e in rolls[0].values() if e.student_id in roster_ids]
                        keep_marks[pid] = set()
                        if d > ctx.today or state == "planned":
                            continue
                        frac = _marked_share(ctx, d, state)
                        mrng = ctx.rng(f"marks:{pid}")
                        diff = DIFFICULTY.get(code, 0) + ctx.rng(f"paperdiff:{yr.name}:{cname}:{name}:{code}").gauss(0, 3)
                        for e in sorted(on_roll, key=lambda e: e.adm):
                            if mrng.random() >= frac:
                                continue
                            entered = ctx.at(_working_days_after(d, mrng.randint(1, 4)), 15, mrng.randint(0, 59))
                            if entered.date() > ctx.today:
                                continue                  # this week's paper: the teacher hasn't entered it yet
                            keep_marks[pid].add(e.student_id)
                            absent = m.attendance.get(e.student_id, {}).get(d) == "absent"
                            if absent:
                                score, letter = None, None
                            else:
                                pct = (67 + 12 * m.ability(e.student_id) + 9 * m.strength(e.student_id, code) + diff
                                       + (2 if etype == "unit_test" else 0) - (4 if senior else 0)
                                       + mrng.gauss(0, 6))
                                pct = max(6.0, min(99.0, pct))
                                score = min(max_m, max(0, round(pct * max_m / 100)))
                                letter = grade_for(score / max_m * 100)
                            mark_rows.append((ctx.school, pid, e.student_id, score, absent, letter,
                                              _remark(mrng, score, max_m, absent), entered))
                    done.append({"exam": exam, "name": name, "term": term, "year": yr, "section_ids": sec_ids,
                                 "papers": papers, "roster": roster_ids, "state": state, "days": days,
                                 "class": cname})
    n = ctx.bulk("exam_marks", ["school_id", "paper_id", "student_id", "marks_obtained", "is_absent", "grade_letter",
                                "remarks", "created_at"], mark_rows, conflict="(paper_id, student_id)",
                 update=["marks_obtained", "is_absent", "grade_letter", "remarks", "created_at"])
    ctx.count("exam marks", n)
    # Our exams' papers carry exactly the marks above (an older seed marked whole
    # classes on papers a stream does not sit, and marked a paper not yet sat).
    removed = 0
    for pid, keep in keep_marks.items():
        cur.execute("DELETE FROM exam_marks WHERE paper_id=%s AND student_id <> ALL(%s)", (pid, list(keep)))
        removed += cur.rowcount
    ctx.count("stray marks removed", removed)
    for x in done:
        _status(ctx, x)
    # Any mark anywhere in the school whose letter disagrees with the default scheme.
    cur.execute("""
        UPDATE exam_marks k SET grade_letter = NULL WHERE k.school_id=%s AND (k.is_absent OR k.marks_obtained IS NULL)
           AND k.grade_letter IS NOT NULL""", (ctx.school,))
    return done


def _state(ctx: Ctx, days: list[date]) -> str:
    """published | marking | planned"""
    if days[0] > ctx.today:
        return "planned"
    if _working_days_after(days[-1], 9) <= ctx.today:
        return "published"
    return "marking"


def _marked_share(ctx: Ctx, d: date, state: str) -> float:
    if state == "published":
        return 1.0
    age = len(cal.school_days(d + timedelta(days=1), ctx.today))
    return 1.0 if age >= 3 else (0.6 if age == 2 else 0.0)


def _remark(rng, score, max_m, absent) -> str | None:
    if absent:
        return "Absent - medical" if rng.random() < 0.4 else None
    pct = score / max_m * 100
    if pct >= 95 and rng.random() < 0.3:
        return "Excellent work"
    if pct < 33 and rng.random() < 0.6:
        return rng.choice(["Needs remedial classes", "Revise basics", "Parent meeting advised"])
    return None


def _upsert_exam(ctx: Ctx, m: Model, yr, class_id, section_id, name, etype, term, days, scheme_id,
                 coordinator, cname, codes):
    cur = ctx.cur
    if section_id is not None:
        # The older seed set Classes 11-12 exams for the whole class; section A adopts that row.
        if m.sections[section_id]["letter"] == "A":
            cur.execute("""UPDATE erp_exams SET section_id=%s WHERE school_id=%s AND class_id=%s AND academic_year_id=%s
                             AND name=%s AND section_id IS NULL
                             AND NOT EXISTS (SELECT 1 FROM erp_exams x WHERE x.school_id=%s AND x.class_id=%s
                                              AND x.academic_year_id=%s AND x.name=%s AND x.section_id=%s)""",
                        (section_id, ctx.school, class_id, yr.id, name, ctx.school, class_id, yr.id, name, section_id))
    created = _planned(ctx, days[0])
    sched = ctx.at(days[0] - timedelta(days=15), 13) if not (etype == "pre_board" and days[0] > ctx.today) else None
    if sched and sched.date() > ctx.today:
        sched = None                                    # the datesheet goes out a fortnight before
    scope = ", ".join(SUBJECT_NAME[c] for c in codes)
    return ctx.upsert_by("erp_exams", {"school_id": ctx.school, "class_id": class_id, "academic_year_id": yr.id,
                                       "name": name, "section_id": section_id}, {
        "exam_type": etype, "exam_term": term, "subject_scope": scope, "start_date": days[0], "end_date": days[-1],
        "grading_scheme_id": scheme_id, "coordinator_id": coordinator, "marks_include": True, "is_enabled": True,
        "instructions": "Reach school by 8:30 AM. Carry your admit card, geometry box and two blue pens."
                        if etype != "unit_test" else "Unit test in the first two periods; regular classes after.",
        "description": f"{name} {yr.name} - {cname}", "schedule_published_at": sched, "created_at": created})


def _planned(ctx: Ctx, first_day: date):
    """An exam and its papers are set up about three weeks ahead; one further off
    than that (the Pre-Board in January) was set up already, a week ago."""
    return ctx.at(min(first_day - timedelta(days=24), ctx.today - timedelta(days=7)), 11)


def _papers(ctx: Ctx, m: Model, exam, codes, days, max_m, pass_m, section_id, stage, etype):
    cur = ctx.cur
    long_paper = etype != "unit_test"
    start, end = ((time(9, 30), time(12, 30)) if long_paper and stage in ("secondary", "senior", "middle")
                  else (time(9, 30), time(11, 30)) if long_paper else (time(9, 0), time(10, 0)))
    room = None
    if section_id is not None:
        room = ctx.one("SELECT room FROM sections WHERE id=%s", (section_id,))
    out = []
    for pos, (code, d) in enumerate(zip(codes, days)):
        pid = ctx.upsert_by("exam_papers", {"school_id": ctx.school, "exam_id": exam, "subject_id": m.subject[code]}, {
            "subject_name": SUBJECT_NAME[code], "paper_date": d, "start_time": start, "end_time": end,
            "max_marks": max_m, "pass_marks": pass_m, "position": pos, "room": room,
            "created_at": _planned(ctx, days[0])})
        out.append((pid, code, d))
    keep = [p for p, _, _ in out]
    cur.execute("DELETE FROM exam_papers WHERE exam_id=%s AND id <> ALL(%s)", (exam, keep))
    return out


def _status(ctx: Ctx, x: dict) -> None:
    """marks_status, pass_pct, total_students and publication, from the rows (exam_papers._recompute)."""
    cur = ctx.cur
    papers = [p for p, _, _ in x["papers"]]
    roster = x["roster"]
    marks = ctx.all("""SELECT paper_id, student_id, is_absent, marks_obtained, p.pass_marks
                         FROM exam_marks k JOIN exam_papers p ON p.id=k.paper_id
                        WHERE k.paper_id = ANY(%s) AND (k.is_absent OR k.marks_obtained IS NOT NULL)""", (papers,))
    if not marks or not roster:
        marks_status, pass_pct = "scheduled", None
    else:
        marks_status = "completed" if len(marks) >= len(papers) * len(roster) else "in_progress"
        by: dict = {}
        for _p, s, absent, got, pm in marks:
            by.setdefault(s, []).append((absent, got, pm))
        passed = sum(1 for s in roster if len(by.get(s, [])) >= len(papers)
                     and all((not a) and g is not None and float(g) >= float(pm) for a, g, pm in by[s]))
        pass_pct = round(passed / len(roster) * 100, 2)
    published = x["state"] == "published"
    pub_at = ctx.at(_working_days_after(x["days"][-1], 8), 16, 30) if published else None
    result_status = "published" if published else ("not_published" if marks else "upcoming")
    cur.execute("""UPDATE erp_exams SET marks_status=%s, pass_pct=%s, total_students=%s, result_status=%s,
                          published_at=%s, marks_locked_at=%s, marks_locked_by=%s, updated_at=coalesce(%s, now())
                    WHERE id=%s""",
                (marks_status, pass_pct, len(roster), result_status, pub_at, pub_at,
                 ctx.principal if published else None, pub_at, x["exam"]))
    x["published_at"] = pub_at
    ctx.count("exams", 1)
