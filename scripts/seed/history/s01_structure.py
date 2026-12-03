"""Sessions 2024-25 and 2025-26, with their own classes and sections.

Classes belong to one session in this ERP (unique on school, session, name), and
sections, exams, homework and timetables hang off a section. So a school that
has run two sessions before this one has three sets of Nursery-to-Class-12, as a
real roll-over leaves behind. The current session's set is demo_school.py's.

Past sections carry no class teacher and no timetable: the teacher-scope query
(skolar_common/teacher_scope.py) counts every section a teacher is class teacher
of, of any year, so a 2024-25 class-teacher link would hand a teacher their old
class to mark today. Who taught what in a past year lives in its closed
teaching assignments instead (s10_academics).

Classes 11 and 12 run two streams: section A is Science (PCM/PCB), section B is
Commerce. Streams are rows per class, so per session.
"""
from __future__ import annotations

from datetime import date

from ctx import SESSIONS, Ctx
from demo import CLASSES, THREE_SECTIONS

STREAMS = {"A": "Science", "B": "Commerce"}
ORDER = [c[0] for c in CLASSES]


def letters_for(session: str, cname: str) -> list[str]:
    """The sections a class had in ``session``.

    A batch keeps its number of sections as it moves up: this year's three-section
    Class 9 was a three-section Class 8 last year. So a past class takes the
    letters of the class its batch is in today (Class 12 for batches that have
    passed out).
    """
    years_back = [n for n, _ in SESSIONS].index(SESSIONS[-1][0]) - [n for n, _ in SESSIONS].index(session)
    today_class = ORDER[min(ORDER.index(cname) + years_back, len(ORDER) - 1)]
    return ["A", "B", "C"] if today_class in THREE_SECTIONS else ["A", "B"]


def run(ctx: Ctx) -> None:
    cur = ctx.cur
    for name, y in SESSIONS:
        current = name == SESSIONS[-1][0]
        ctx.one("""
            INSERT INTO academic_years (school_id, name, code, start_date, end_date, is_current, is_enabled,
                                        description, created_at)
            VALUES (%s,%s,%s,%s,%s,%s,true,%s,%s)
            ON CONFLICT (school_id, name) DO UPDATE
              SET start_date=EXCLUDED.start_date, end_date=EXCLUDED.end_date, code=EXCLUDED.code,
                  description=EXCLUDED.description, is_enabled=true
            RETURNING id""",
            (ctx.school, name, f"AY{y % 100:02d}{(y + 1) % 100:02d}", date(y, 4, 1), date(y + 1, 3, 31), current,
             f"Academic session April {y} - March {y + 1}", ctx.at(date(y, 3, 1) if y > 2024 else date(2024, 3, 18))))
    # Exactly one current session: the newest. (demo_school.py does the same.)
    cur.execute("""UPDATE academic_years SET is_current = (name = %s)
                    WHERE school_id=%s AND is_current IS DISTINCT FROM (name = %s)""",
                (SESSIONS[-1][0], ctx.school, SESSIONS[-1][0]))
    ctx.load_years()

    for yr in ctx.years:
        for cname, level, ccode, _age in CLASSES:
            if yr.is_current:
                class_id = ctx.one("SELECT id FROM classes WHERE school_id=%s AND academic_year_id=%s AND name=%s",
                                   (ctx.school, yr.id, cname))
                if class_id is None:
                    raise SystemExit(f"{cname} {yr.name} missing - run scripts/seed/demo_school.py first")
                cur.execute("UPDATE classes SET code=%s WHERE id=%s AND code IS NULL", (ccode, class_id))
            else:
                class_id = ctx.one("""
                    INSERT INTO classes (school_id, name, level, academic_year_id, code, created_at)
                    VALUES (%s,%s,%s,%s,%s,%s)
                    ON CONFLICT (school_id, academic_year_id, name) DO UPDATE SET level=EXCLUDED.level
                    RETURNING id""", (ctx.school, cname, level, yr.id, ccode, ctx.at(yr.start - _days(10))))
                ctx.count("past classes")
            letters = letters_for(yr.name, cname)
            stream_ids = {}
            if level >= 11:
                for order, (letter, stream) in enumerate(STREAMS.items()):
                    stream_ids[letter] = ctx.one("""
                        INSERT INTO streams (school_id, class_id, name, academic_year_id, display_order, created_at)
                        VALUES (%s,%s,%s,%s,%s,%s)
                        ON CONFLICT (school_id, class_id, name) DO UPDATE SET academic_year_id=EXCLUDED.academic_year_id
                        RETURNING id""", (ctx.school, class_id, stream, yr.id, order, ctx.at(yr.start - _days(10))))
            for i, letter in enumerate(letters):
                if yr.is_current:
                    cur.execute("UPDATE sections SET stream_id=%s WHERE school_id=%s AND class_id=%s AND name=%s",
                                (stream_ids.get(letter), ctx.school, class_id, letter))
                    continue
                ctx.one("""
                    INSERT INTO sections (school_id, class_id, name, capacity, room, stream_id, created_at)
                    VALUES (%s,%s,%s,40,%s,%s,%s)
                    ON CONFLICT (school_id, class_id, name) DO UPDATE SET stream_id=EXCLUDED.stream_id
                    RETURNING id""",
                    (ctx.school, class_id, letter, f"{'G' if level < 6 else 'F'}-{level:02d}{letter}",
                     stream_ids.get(letter), ctx.at(yr.start - _days(10))))
                ctx.count("past sections")


def _days(n: int):
    from datetime import timedelta
    return timedelta(days=n)


def sections_by_year(ctx: Ctx) -> dict[str, dict[tuple[str, str], dict]]:
    """{session name: {(class name, letter): {id, class_id, level, stream}}} for every session."""
    out: dict[str, dict] = {}
    for r in ctx.dicts("""
            SELECT y.name AS year, c.name AS class, c.level, c.id AS class_id, s.id, s.name AS letter,
                   st.name AS stream
              FROM sections s JOIN classes c ON c.id=s.class_id JOIN academic_years y ON y.id=c.academic_year_id
              LEFT JOIN streams st ON st.id=s.stream_id
             WHERE s.school_id=%s AND c.name NOT LIKE 'QA%%'""", (ctx.school,)):
        out.setdefault(r["year"], {})[(r["class"], r["letter"])] = r
    return out
