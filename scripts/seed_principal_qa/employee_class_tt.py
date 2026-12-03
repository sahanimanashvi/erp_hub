"""QA fixtures for the Employee, Class Management and Time Table cases (group C).

Creates, idempotently (re-running never duplicates or touches non-QA rows):

* ``QA-No Sections`` (level 103) — a class with deliberately NO sections, so the
  Time Table page can be put in its "no section selected" state (AI Generate /
  Add Slot / Export must stay disabled rather than error).
* ``QA-Class TT`` (level 104) with sections ``A`` and ``B`` — empty timetable and
  no students, so the teacher double-booking check (same teacher, same day +
  period, two sections), class-teacher assignment and the per-section student
  count (0 → 1 after enrolling) can be exercised without disturbing Green
  Valley's real classes.
* ``QA-Priya Clash`` (employee ``QA-EMP-CLASH``, designation Teacher) — a
  teacher with no periods anywhere, so the clash fixture starts from a known
  free state every run.
* ``QA-Robotics`` (subject code ``QA-ROB``) — a subject no class is taught yet,
  so an Employee Subject Mapping created against it is provably new and its
  teacher can be shown appearing in the Time Table slot picker afterwards.
* ``QA-Ilaa Cardholder`` and ``QA-Omar Cardholder`` (``QA-EMP-ID1`` /
  ``QA-EMP-ID2``, department ``QA-ID Department``) — two employees carrying a
  photograph on their profile, which is what Employee ID Print needs in order
  to render a card with a picture rather than initials.
"""
from __future__ import annotations

import json

import psycopg

NO_SECTION_CLASS = ("QA-No Sections", 103)
TT_CLASS = ("QA-Class TT", 104)
TT_SECTIONS = ("A", "B")
CLASH_TEACHER = {"employee_no": "QA-EMP-CLASH", "first_name": "QA-Priya", "last_name": "Clash",
                 "email": "qa.priya.clash@example.com", "phone": "9810000777", "designation": "Teacher"}
QA_SUBJECT = ("QA-Robotics", "QA-ROB")
ID_DEPARTMENT = "QA-ID Department"
# A 1x1 PNG is enough to prove the card renders a photograph rather than initials,
# and keeps the fixture a few bytes rather than a few hundred kilobytes.
QA_PHOTO = ("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAA"
            "DUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==")
ID_CARD_STAFF = [
    {"employee_no": "QA-EMP-ID1", "first_name": "QA-Ilaa", "last_name": "Cardholder",
     "email": "qa.ilaa.cardholder@example.com", "phone": "9810000781", "designation": "Teacher"},
    {"employee_no": "QA-EMP-ID2", "first_name": "QA-Omar", "last_name": "Cardholder",
     "email": "qa.omar.cardholder@example.com", "phone": "9810000782", "designation": "Lab Assistant"},
]


def _class(cur: psycopg.Cursor, school_id: str, name: str, level: int) -> str:
    cur.execute("SELECT id FROM classes WHERE school_id = %s AND name = %s", (school_id, name))
    row = cur.fetchone()
    if row:
        return str(row[0])
    cur.execute(
        "INSERT INTO classes (school_id, name, level, class_type, no_of_sessions, code, description, is_enabled) "
        "VALUES (%s, %s, %s, 'Yearly', 1, %s, 'Principal-portal QA fixture', true) RETURNING id",
        (school_id, name, level, name.upper().replace(" ", "-")[:16]),
    )
    return str(cur.fetchone()[0])


def _section(cur: psycopg.Cursor, school_id: str, class_id: str, name: str) -> str:
    cur.execute("SELECT id FROM sections WHERE school_id = %s AND class_id = %s AND name = %s", (school_id, class_id, name))
    row = cur.fetchone()
    if row:
        return str(row[0])
    cur.execute(
        "INSERT INTO sections (school_id, class_id, name, capacity) VALUES (%s, %s, %s, 40) RETURNING id",
        (school_id, class_id, name),
    )
    return str(cur.fetchone()[0])


def _staff(cur: psycopg.Cursor, school_id: str, s: dict) -> str:
    cur.execute("SELECT id FROM staff WHERE school_id = %s AND employee_no = %s", (school_id, s["employee_no"]))
    row = cur.fetchone()
    if row:
        return str(row[0])
    cur.execute(
        "INSERT INTO staff (school_id, employee_no, first_name, last_name, email, phone, designation, status, profile) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, 'active', '{\"department\": \"QA-Department\", \"qa\": true}'::jsonb) RETURNING id",
        (school_id, s["employee_no"], s["first_name"], s["last_name"], s["email"], s["phone"], s["designation"]),
    )
    return str(cur.fetchone()[0])


def _subject(cur: psycopg.Cursor, school_id: str, name: str, code: str) -> str:
    cur.execute("SELECT id FROM subjects WHERE school_id = %s AND name = %s", (school_id, name))
    row = cur.fetchone()
    if row:
        return str(row[0])
    cur.execute(
        "INSERT INTO subjects (school_id, name, code, sort_order, is_elective, is_enabled) "
        "VALUES (%s, %s, %s, 900, false, true) RETURNING id",
        (school_id, name, code),
    )
    return str(cur.fetchone()[0])


def _photo_staff(cur: psycopg.Cursor, school_id: str, s: dict) -> str:
    """An employee who carries a photograph and a department, for ID Print."""
    profile = json.dumps({"department": ID_DEPARTMENT, "photoUrl": QA_PHOTO, "qa": True})
    cur.execute("SELECT id FROM staff WHERE school_id = %s AND employee_no = %s", (school_id, s["employee_no"]))
    row = cur.fetchone()
    if row:
        # Keep the photo and department in step without touching anything else.
        cur.execute("UPDATE staff SET profile = profile || %s::jsonb WHERE id = %s", (profile, row[0]))
        return str(row[0])
    cur.execute(
        "INSERT INTO staff (school_id, employee_no, first_name, last_name, email, phone, designation, status, profile) "
        "VALUES (%s, %s, %s, %s, %s, %s, %s, 'active', %s::jsonb) RETURNING id",
        (school_id, s["employee_no"], s["first_name"], s["last_name"], s["email"], s["phone"], s["designation"], profile),
    )
    return str(cur.fetchone()[0])


def run(conn: psycopg.Connection, school_id: str) -> None:
    with conn.cursor() as cur:
        _class(cur, school_id, *NO_SECTION_CLASS)
        tt_class = _class(cur, school_id, *TT_CLASS)
        for name in TT_SECTIONS:
            _section(cur, school_id, tt_class, name)
        _staff(cur, school_id, CLASH_TEACHER)
        _subject(cur, school_id, *QA_SUBJECT)
        for s in ID_CARD_STAFF:
            _photo_staff(cur, school_id, s)
