"""The daily register: every school day of every enrollment, in that year's section.

One row per pupil per school day the school was open (school_calendar), from the
day they joined the section to the day they left it, never after today - so the
parent month calendar has no "not marked" holes and the report card's attendance
line is real. Late counts as attended everywhere in the app (attendance.py,
report_cards.py), so it is a small share of the present days.

A pupil's habit is lasting: most attend 93-99%, one in eight is a frequent
absentee, a few are chronic; nearly everyone has a short illness in a year, a
few a long one; absences double on the day either side of a festival.
"""
from __future__ import annotations

from datetime import timedelta

import school_calendar as cal
from s30_model import Model


def _habit(m: Model, sid) -> float:
    r = m.ctx.rng(f"att-habit:{sid}").random()
    if r < 0.04:
        return m.ctx.rng(f"att-rate:{sid}").uniform(0.74, 0.84)
    if r < 0.16:
        return m.ctx.rng(f"att-rate:{sid}").uniform(0.86, 0.92)
    return m.ctx.rng(f"att-rate:{sid}").uniform(0.93, 0.995)


def run(m: Model) -> None:
    ctx = m.ctx
    cur = ctx.cur
    # Class teachers who sign in mark their own register; the office marks the rest.
    marker = {sid: user for sid, user in ctx.all("""
        SELECT s.id, st.user_id FROM sections s JOIN staff st ON st.id = s.class_teacher_id
         WHERE s.school_id=%s AND st.user_id IS NOT NULL""", (ctx.school,))}
    near_holiday = set()
    for d in cal.ALL_CLOSED:
        near_holiday |= {d - timedelta(days=1), d + timedelta(days=1)}
    rows = []
    for e in m.enrollments:
        yr = ctx.year(e.year)
        start = max(e.enrolled_on, yr.start)
        end = min(yr.end, ctx.today)
        if e.left_on:
            end = min(end, e.left_on if e.status != "promoted" else e.left_on - timedelta(days=1))
        days = cal.school_days(start, end)
        if not days:
            continue
        rng = ctx.rng(f"att:{e.student_id}:{e.year}")
        rate = min(0.997, max(0.6, _habit(m, e.student_id) + rng.uniform(-0.02, 0.02)))
        sick: set = set()
        for _ in range(rng.choice([0, 1, 1, 1, 2])):                 # short illnesses
            i = rng.randrange(len(days))
            sick |= set(days[i:i + rng.randint(2, 4)])
        if rng.random() < 0.04:                                        # a long one
            i = rng.randrange(len(days))
            sick |= set(days[i:i + rng.randint(7, 14)])
        marks = m.attendance.setdefault(e.student_id, {})
        for d in days:
            if d in sick:
                status = "absent"
            else:
                p_abs = (1 - rate) * (2.0 if d in near_holiday else 1.0)
                r = rng.random()
                status = "absent" if r < p_abs else ("late" if r < p_abs + 0.025 else "present")
            marks[d] = status
            rows.append((ctx.school, "student", e.student_id, d, status, e.section_id,
                         marker.get(e.section_id, ctx.principal), ctx.at(d, 9, 20 + rng.randint(0, 25))))
    n = ctx.bulk("attendance", ["school_id", "person_type", "person_id", "date", "status", "section_id",
                                "marked_by", "created_at"], rows,
                 conflict="(school_id, person_type, person_id, date)",
                 update=["status", "section_id", "marked_by", "created_at"])
    ctx.count("student attendance rows", n)
    # An older seed marked a fixed window of weekdays, holidays included; a register
    # on a closed day, or outside the pupil's enrollment, is not one a school keeps.
    # Only rows written by a seed (created on a different day than the one marked).
    cur.execute("""
        DELETE FROM attendance a USING students s
         WHERE a.person_id=s.id AND a.person_type='student' AND a.school_id=%s
           AND s.admission_no NOT LIKE 'QA%%' AND a.date = ANY(%s)
           AND (a.created_at AT TIME ZONE 'Asia/Kolkata')::date <> a.date""",
        (ctx.school, sorted(cal.ALL_CLOSED)))
    ctx.count("register rows on closed days removed", cur.rowcount)
