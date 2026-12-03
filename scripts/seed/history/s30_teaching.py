"""Who taught what in each past session, as closed teaching assignments.

The current session's assignments are demo_school.py's (from its timetable). A
past section's subject went, mostly, to the teacher who has that class and
section today - teachers keep their classes - but a quarter rotate, and a
teacher who had not joined yet (or had already left) is replaced by a colleague
of the same subject who was on the staff then. Every past row is closed at the
session's end: "current" in this app means ``to_date IS NULL``
(teacher_scope.py), so an open 2024-25 row would hand a teacher their old class.
"""
from __future__ import annotations

from datetime import timedelta

from s30_model import Model, teachers_for


def run(m: Model) -> None:
    ctx = m.ctx
    cur_name = ctx.current.name
    periods: dict = {}
    for sec, sub, staff, ppw in ctx.all("""
            SELECT t.section_id, t.subject_id, t.staff_id, t.periods_per_week FROM teaching_assignments t
              JOIN sections s ON s.id=t.section_id JOIN classes c ON c.id=s.class_id
             WHERE t.school_id=%s AND c.academic_year_id=%s AND t.to_date IS NULL AND t.role='primary'""",
            (ctx.school, ctx.current.id)):
        code = next((c for c, i in m.subject.items() if i == sub), None)
        if code:
            m.teaching[(sec, code)] = staff
            periods[(sec, code)] = ppw
    # Who takes a subject this year (a Sanskrit teacher with Hindi periods counts for Hindi).
    now_teaching: dict = {}
    for (_sec, code), staff in m.teaching.items():
        now_teaching.setdefault(code, set()).add(staff)
    for yr in ctx.years:
        if yr.is_current:
            continue
        for (cname, letter), s in m.by_year[yr.name].items():
            sec_id = s["id"]
            now = m.by_year[cur_name].get((cname, letter))
            for code in m.subjects_of(sec_id):
                rng = ctx.rng(f"ta:{yr.name}:{cname}:{letter}:{code}")
                pool = [t for t in sorted(set(teachers_for(m, code)) | now_teaching.get(code, set()),
                                          key=lambda t: m.staff[t]["employee_no"])
                        if m.employed(t, yr.start + timedelta(days=60))]
                today_teacher = m.teaching.get((now["id"], code)) if now else None
                if today_teacher in pool and rng.random() > 0.25:
                    staff = today_teacher
                elif pool:
                    staff = pool[rng.randrange(len(pool))]
                elif today_teacher:
                    staff = today_teacher
                else:
                    continue
                m.teaching[(sec_id, code)] = staff
                ctx.upsert_by("teaching_assignments", {
                    "school_id": ctx.school, "academic_year_id": yr.id, "section_id": sec_id,
                    "subject_id": m.subject[code], "role": "primary"}, {
                    "staff_id": staff, "periods_per_week": periods.get((now["id"], code)) if now else 5,
                    "from_date": yr.start, "to_date": yr.end, "source": "timetable",
                    "created_by": ctx.principal, "created_at": ctx.at(yr.start - timedelta(days=6), 15)})
                ctx.count("past teaching assignments")
