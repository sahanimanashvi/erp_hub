"""Homework and assignments, set and handed in, every week the school was open.

Each examined section gets about three pieces a week across its main subjects
(less in exam weeks), set by the teacher who taught that subject to that section
that year, due two to four school days later. One piece in five is a marked
assignment (out of 20). Pupils hand in according to their lasting diligence: on
time, late, or not at all. Teachers have reviewed everything from past weeks
and most of this fortnight's; the counters on each task are recomputed from the
submission rows, as the app does after every submit or review (homework.py:79-92).

Past sessions' tasks are closed (publish_status 'closed'), so the parent view
reads an unsubmitted one as closed rather than overdue (people.py:1531-1544).

The two newest tasks of each section carry the titles an older seed used, so a
database that has them is upgraded in place (matched on section, subject, title).
"""
from __future__ import annotations

from datetime import date, timedelta

import school_calendar as cal
from demo import STAGE_SUBJECTS, SUBJECT_NAME
from s30_model import Model

CORE = {"primary": ["ENG", "MATH", "EVS", "HIN"], "middle": ["MATH", "SCI", "ENG", "SST", "HIN"],
        "secondary": ["MATH", "SCI", "ENG", "SST", "HIN"]}
SENIOR_CORE = {"A": ["PHY", "CHEM", "MATH", "BIO", "ENG"], "B": ["ACC", "BST", "ECO", "MATH", "ENG"]}
OLD_TOPICS = {"ENG": "Comprehension", "HIN": "Nibandh", "MATH": "Practice set", "EVS": "Our surroundings",
              "SCI": "Lab record", "PHY": "Numericals", "COMP": "Typing practice", "ART": "Colouring sheet"}
TOPICS = {
    "MATH": ["Exercise {n} - textbook problems", "Worksheet: word problems", "Practice set {n}",
             "Revision: previous year questions", "Mental maths drill"],
    "SCI": ["Diagram practice - label and explain", "Lab record write-up", "Questions at the end of the chapter",
            "Activity report: observe and record"],
    "ENG": ["Comprehension passage {n}", "Letter writing", "Grammar worksheet: tenses", "Book review",
            "Vocabulary - new words from the lesson"],
    "HIN": ["Nibandh lekhan", "Patra lekhan", "Vyakaran abhyas {n}", "Path ke prashn-uttar"],
    "SST": ["Map work", "Questions and answers - chapter {n}", "Timeline chart", "Project: local history"],
    "EVS": ["Our surroundings - observe and draw", "Plants around us worksheet", "Water conservation chart"],
    "PHY": ["Numericals - chapter {n}", "Derivations practice", "Lab record: experiment {n}"],
    "CHEM": ["Balancing equations", "Numericals - mole concept", "Lab record: salt analysis"],
    "BIO": ["Diagram practice", "Long answers - chapter {n}", "Lab record"],
    "ACC": ["Journal entries - set {n}", "Ledger posting practice", "Trial balance problem"],
    "BST": ["Case study {n}", "Short answers - principles of management"],
    "ECO": ["Numericals - elasticity", "Long answers - chapter {n}", "Data interpretation"],
}
FEEDBACK = ["Neat work.", "Good effort - check your calculations.", "Well done.", "Incomplete - finish the last part.",
            "Show all the steps.", "Excellent presentation.", "Revise the concept and redo question 3.",
            "Handwriting needs improvement.", "Good, but submit on time."]


def run(m: Model) -> None:
    ctx, cur = m.ctx, m.ctx.cur
    tasks: list[dict] = []
    for yr in ctx.years:
        end = min(yr.end, ctx.today)
        for (cname, letter), s in m.by_year[yr.name].items():
            sec = m.sections[s["id"]]
            stage = sec["stage"]
            if stage == "pre_primary":
                continue
            core = SENIOR_CORE[letter] if stage == "senior" else CORE[stage]
            days = cal.school_days(date(yr.y, 6, 3), end)            # from the first week after summer
            rng = ctx.rng(f"hw:{yr.name}:{cname}:{letter}")
            k = 0
            seen: set = set()
            for d in days:
                if d.weekday() not in (0, 2, 4) or _exam_week(d):
                    continue
                code = core[k % len(core)]
                k += 1
                n = k // len(core) + 1
                title = f"{SUBJECT_NAME[code]} - {rng.choice(TOPICS.get(code, ['Worksheet {n}'])).format(n=n)}"
                if (code, title) in seen:
                    title = f"{title} ({d.strftime('%d %b')})"
                seen.add((code, title))
                due = d
                for _ in range(rng.randint(2, 4)):
                    due = cal.next_school_day(due + timedelta(days=1))
                tasks.append({"year": yr, "section": s["id"], "code": code, "title": title, "assigned": d,
                              "due": due, "kind": "assignment" if rng.random() < 0.2 else "homework"})
            if yr.is_current:
                # The older seed's two current tasks, kept as this week's.
                for i, code in enumerate(STAGE_SUBJECTS[stage][:2]):
                    tasks.append({"year": yr, "section": s["id"], "code": code,
                                  "title": f"{SUBJECT_NAME[code]} — {OLD_TOPICS.get(code, 'Worksheet')} {i + 1}",
                                  "assigned": cal.prev_school_day(ctx.today - timedelta(days=2)),
                                  "due": cal.next_school_day(ctx.today + timedelta(days=3 + i)), "kind": "homework"})
    subs: list[tuple] = []
    task_ids: list = []
    for t in tasks:
        yr, sid, code = t["year"], t["section"], t["code"]
        teacher = m.teaching.get((sid, code))
        roster = m.roster(sid, t["assigned"])
        rng = ctx.rng(f"hwt:{sid}:{t['title']}:{t['assigned']}")
        assignment = t["kind"] == "assignment"
        tid = ctx.upsert_by("homework_tasks", {"school_id": ctx.school, "section_id": sid,
                                               "subject_id": m.subject[code], "title": t["title"]}, {
            "teacher_id": teacher, "task_type": t["kind"], "assigned_date": t["assigned"], "due_date": t["due"],
            "last_submission_date": cal.next_school_day(t["due"] + timedelta(days=2)),
            "description": (f"Complete in your {SUBJECT_NAME[code].lower()} notebook and bring it to class."
                            if not assignment else "Submit on A4 sheets. Marks out of 20 count towards internal assessment."),
            "academic_year_id": yr.id, "max_marks": 20 if assignment else None,
            "publish_status": "published" if yr.is_current else "closed",
            "created_at": ctx.at(t["assigned"], 14, rng.randint(0, 59))})
        task_ids.append(tid)
        teacher_user = m.user_of(teacher)
        for e in roster:
            p = 0.55 + 0.42 * m.diligence(e.student_id)
            r = rng.random()
            if t["due"] > ctx.today and r > 0.5:
                continue                                  # not yet due; half are in already
            if m.attendance.get(e.student_id, {}).get(t["assigned"]) == "absent":
                p -= 0.2
            if r >= p:
                continue
            late = r > p - 0.07
            sub_day = (cal.next_school_day(t["due"] + timedelta(days=1)) if late else
                       cal.prev_school_day(t["due"] - timedelta(days=rng.randint(0, 1))))
            if sub_day < t["assigned"]:
                sub_day = t["assigned"]
            if sub_day > ctx.today:
                continue
            reviewed = (ctx.today - sub_day).days > 6 or (rng.random() < 0.5 and sub_day < ctx.today)
            score = max(4, min(20, round(10 + 4 * m.ability(e.student_id) + rng.gauss(0, 2.5) + 4)))
            grade = (f"{score}/20" if assignment else f"{max(4, min(10, round(score / 2)))}/10") if reviewed else None
            review_at = ctx.at(cal.next_school_day(sub_day + timedelta(days=rng.randint(1, 4))), 16, 30) if reviewed else None
            if review_at and review_at.date() > ctx.today:
                review_at = ctx.at(ctx.today, 13, 0)
            submitted_at = ctx.at(sub_day, 7 if not late else 18, rng.randint(0, 59))
            subs.append((ctx.school, tid, e.student_id,
                         "Done in notebook." if not assignment else "Assignment attached as photos of A4 sheets.",
                         submitted_at, late, "reviewed" if reviewed else "submitted", grade,
                         rng.choice(FEEDBACK) if reviewed and rng.random() < 0.6 else None,
                         review_at, teacher_user if reviewed else None, submitted_at))
    n = ctx.bulk("homework_submissions", ["school_id", "task_id", "student_id", "content", "submitted_at", "is_late",
                                          "status", "grade", "feedback", "reviewed_at", "reviewed_by", "created_at"],
                 subs, conflict="(task_id, student_id)",
                 update=["content", "submitted_at", "is_late", "status", "grade", "feedback", "reviewed_at",
                         "reviewed_by", "created_at"])
    ctx.count("homework tasks", len(task_ids))
    ctx.count("homework submissions", n)
    from s30_model import drop_unwritten
    ctx.count("stale submissions removed",
              drop_unwritten(ctx, "homework_submissions", "task_id", task_ids, [(r[1], r[2]) for r in subs]))
    # Counters from the rows (homework.py:79-92); total = who was on the register when it was set.
    totals = {}
    for t, tid in zip(tasks, task_ids):
        totals[tid] = len(m.roster(t["section"], t["assigned"]))
    cur.execute("CREATE TEMP TABLE _hw_tot (id uuid, total int) ON COMMIT DROP")
    with cur.copy("COPY _hw_tot (id, total) FROM STDIN") as cp:
        for tid, tot in totals.items():
            cp.write_row((tid, tot))
    cur.execute("""
        UPDATE homework_tasks t SET total_students = x.total,
               submissions_count = coalesce(s.n, 0), late_count = coalesce(s.late, 0), reviewed_count = coalesce(s.rev, 0)
          FROM _hw_tot x LEFT JOIN (SELECT task_id, count(*) n, count(*) FILTER (WHERE is_late) late,
                                           count(*) FILTER (WHERE status='reviewed') rev
                                      FROM homework_submissions GROUP BY 1) s ON s.task_id = x.id
         WHERE t.id = x.id""")
    cur.execute("DROP TABLE _hw_tot")


def _exam_week(d: date) -> bool:
    from s30_exams import PLAN
    for _name, _t, _term, _mx, _pm, starts in PLAN:
        for first in starts.values():
            if first <= d < first + timedelta(days=12):
                return True
    return False
