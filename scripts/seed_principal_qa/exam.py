"""QA fixtures for the Exam Management cases (group G_exam, TC-EXM-007..026).

Creates, idempotently (every row is prefixed ``QA-`` and looked up before insert):

* ``QA-Half Yearly (Class 10 A)`` — a section exam for Class 10 A (the section
  of the demo student ``student@demo.skolarbot.com`` / Aarav Sharma, whose
  guardian is ``parent@demo.skolarbot.com``) with a three-paper datesheet and
  ``schedule_published_at`` NULL, so Publish Exam Schedule has a draft to
  release (TC-EXM-012/013/015-018/021-023/026). Re-running never resets the
  publish state.
* ``QA-Datesheet Drill (Class 10 B)`` — a section exam with NO papers, so the
  datesheet editor has a sheet to add to, clash and mistime (TC-EXM-009/010/011)
  without disturbing the hall-ticket fixture above.
* a ``class_year_details`` row for Class 12 (session 2025-26, year 1) plus
  twelve ``QA-Exam Pagination NN`` class-year exams under it, so Manage Exam
  lists more than one page of ten (TC-EXM-007/008). The school had no
  class-year details at all, and that screen lists nothing without one.
* ``QA-Exam Sandbox`` — a class with one section ``A`` that has no students and
  no exams, for the hall-ticket empty states (TC-EXM-019). Nursery A (core seed,
  students but no exams) covers the other empty state.
* two exam halls (``QA-Hall 1`` seats 6, ``QA-Hall 2`` seats 8) and a hall plan
  ``QA-Main Block Plan`` in ``module_records`` (TC-EXM-024..026).
"""
from __future__ import annotations

import json
import uuid
from datetime import date, time

import psycopg

SECTION_EXAM_NAME = "QA-Half Yearly (Class 10 A)"
# An exam with an EMPTY datesheet, so the datesheet editor has somewhere to add
# a paper, clash a paper and mistime a paper without disturbing the hall-ticket
# fixture above (TC-EXM-009/010/011/012).
DRILL_EXAM_NAME = "QA-Datesheet Drill (Class 10 B)"
PAGINATION_PREFIX = "QA-Exam Pagination"
PAGINATION_COUNT = 12
SANDBOX_CLASS = "QA-Exam Sandbox"
HALLS = [
    {"name": "QA-Hall 1", "building": "QA Block A", "address": "Ground floor, main building", "capacity": 6, "enabled": True},
    {"name": "QA-Hall 2", "building": "QA Block B", "address": "First floor, annexe", "capacity": 8, "enabled": True},
]
HALL_PLAN = {"name": "QA-Main Block Plan", "enabled": True}
# subject, date, start, end, room, max, pass
PAPERS = [
    ("Mathematics", date(2026, 10, 5), time(9, 0), time(12, 0), "QA-Hall 1", 100, 33),
    ("English", date(2026, 10, 6), time(9, 0), time(11, 30), "QA-Hall 1", 80, 26),
    ("Science", date(2026, 10, 7), time(13, 0), time(16, 0), "QA-Hall 2", 100, 33),
]


def _one(cur, sql: str, params: tuple):
    cur.execute(sql, params)
    row = cur.fetchone()
    return row[0] if row else None


def _section(cur, school_id: str, class_name: str, section_name: str):
    return _one(
        cur,
        "SELECT s.id FROM sections s JOIN classes c ON c.id = s.class_id "
        "WHERE s.school_id = %s AND c.name = %s AND s.name = %s LIMIT 1",
        (school_id, class_name, section_name),
    )


def _class(cur, school_id: str, name: str):
    return _one(cur, "SELECT id FROM classes WHERE school_id = %s AND name = %s LIMIT 1", (school_id, name))


def _subject(cur, school_id: str, name: str):
    return _one(cur, "SELECT id FROM subjects WHERE school_id = %s AND name = %s ORDER BY class_id NULLS FIRST LIMIT 1", (school_id, name))


def _seed_section_exam(cur, school_id: str) -> None:
    section_id = _section(cur, school_id, "Class 10", "A")
    if section_id is None:
        return
    year_id = _one(cur, "SELECT id FROM academic_years WHERE school_id = %s AND is_current LIMIT 1", (school_id,))
    exam_id = _one(
        cur, "SELECT id FROM erp_exams WHERE school_id = %s AND name = %s AND section_id = %s LIMIT 1",
        (school_id, SECTION_EXAM_NAME, section_id),
    )
    if exam_id is None:
        exam_id = uuid.uuid4()
        cur.execute(
            "INSERT INTO erp_exams (id, school_id, section_id, academic_year_id, name, exam_type, exam_term, "
            " description, hall_plan, marks_include, is_enabled, subject_scope, start_date, end_date, "
            " marks_status, result_status, total_students, instructions, schedule_published_at) "
            "VALUES (%s, %s, %s, %s, %s, 'half_yearly', 'Term 1', %s, 'QA-Main Block', true, true, %s, %s, %s, "
            " 'scheduled', 'upcoming', (SELECT count(*) FROM students WHERE section_id = %s), %s, NULL)",
            (
                exam_id, school_id, section_id, year_id, SECTION_EXAM_NAME,
                "QA fixture: half-yearly exam with a full datesheet, unpublished until the QA run publishes it.",
                ", ".join(p[0] for p in PAPERS), PAPERS[0][1], PAPERS[-1][1], section_id,
                "1. Reach the hall 30 minutes early.\n2. Carry this hall ticket and the school ID card.",
            ),
        )
    for i, (subject, d, start, end, room, mx, ps) in enumerate(PAPERS):
        exists = _one(
            cur, "SELECT id FROM exam_papers WHERE school_id = %s AND exam_id = %s AND subject_name = %s LIMIT 1",
            (school_id, exam_id, subject),
        )
        if exists:
            continue
        cur.execute(
            "INSERT INTO exam_papers (id, school_id, exam_id, subject_id, subject_name, paper_date, start_time, "
            " end_time, room, max_marks, pass_marks, position) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)",
            (uuid.uuid4(), school_id, exam_id, _subject(cur, school_id, subject), subject, d, start, end, room, mx, ps, i),
        )


def _seed_drill_exam(cur, school_id: str) -> None:
    """A Class 10 B exam with no papers at all — the datesheet cases build it up."""
    section_id = _section(cur, school_id, "Class 10", "B")
    if section_id is None:
        return
    year_id = _one(cur, "SELECT id FROM academic_years WHERE school_id = %s AND is_current LIMIT 1", (school_id,))
    if _one(
        cur, "SELECT id FROM erp_exams WHERE school_id = %s AND name = %s AND section_id = %s LIMIT 1",
        (school_id, DRILL_EXAM_NAME, section_id),
    ):
        return
    cur.execute(
        "INSERT INTO erp_exams (id, school_id, section_id, academic_year_id, name, exam_type, exam_term, "
        " description, marks_include, is_enabled, subject_scope, marks_status, result_status, total_students, "
        " instructions, schedule_published_at) "
        "VALUES (%s, %s, %s, %s, %s, 'unit_test', 'Term 1', %s, true, true, 'All Subjects', 'scheduled', "
        " 'upcoming', (SELECT count(*) FROM students WHERE section_id = %s), '', NULL)",
        (
            uuid.uuid4(), school_id, section_id, year_id, DRILL_EXAM_NAME,
            "QA fixture: an exam with an empty datesheet, for the Manage Exam Schedule cases.",
            section_id,
        ),
    )


def _seed_pagination_exams(cur, school_id: str) -> None:
    class_id = _class(cur, school_id, "Class 12")
    if class_id is None:
        return
    year_id = _one(cur, "SELECT id FROM academic_years WHERE school_id = %s AND is_current LIMIT 1", (school_id,))
    cyd_id = _one(
        cur,
        "SELECT id FROM class_year_details WHERE school_id = %s AND class_id = %s "
        "AND academic_year_id IS NOT DISTINCT FROM %s AND year_no = 1 LIMIT 1",
        (school_id, class_id, year_id),
    )
    if cyd_id is None:
        cyd_id = uuid.uuid4()
        cur.execute(
            "INSERT INTO class_year_details (id, school_id, class_id, academic_year_id, year_no, name, code, "
            " max_internal_exam, best_internal_count, elective_subject_count, is_enabled) "
            "VALUES (%s, %s, %s, %s, 1, 'Year 1', 'QA-C12-Y1', 40, 2, 0, true)",
            (cyd_id, school_id, class_id, year_id),
        )
    for n in range(1, PAGINATION_COUNT + 1):
        name = f"{PAGINATION_PREFIX} {n:02d}"
        if _one(cur, "SELECT id FROM erp_exams WHERE school_id = %s AND name = %s LIMIT 1", (school_id, name)):
            continue
        d = date(2026, 11, n)
        cur.execute(
            "INSERT INTO erp_exams (id, school_id, section_id, academic_year_id, class_id, class_year_detail_id, "
            " name, exam_type, exam_term, description, marks_include, is_enabled, subject_scope, start_date, "
            " end_date, marks_status, result_status, total_students, instructions, schedule_published_at) "
            "VALUES (%s, %s, NULL, %s, %s, %s, %s, 'test', 'Term 2', 'QA fixture for list pagination.', true, true, "
            " 'All Subjects', %s, %s, 'scheduled', 'upcoming', 0, '', NULL)",
            (uuid.uuid4(), school_id, year_id, class_id, cyd_id, name, d, d),
        )


def _seed_sandbox_class(cur, school_id: str) -> None:
    class_id = _class(cur, school_id, SANDBOX_CLASS)
    if class_id is None:
        class_id = uuid.uuid4()
        cur.execute(
            "INSERT INTO classes (id, school_id, name, level) VALUES (%s, %s, %s, 98)",
            (class_id, school_id, SANDBOX_CLASS),
        )
    if _section(cur, school_id, SANDBOX_CLASS, "A") is None:
        cur.execute(
            "INSERT INTO sections (id, school_id, class_id, name, capacity) VALUES (%s, %s, %s, 'A', 30)",
            (uuid.uuid4(), school_id, class_id),
        )


def _seed_records(cur, school_id: str) -> None:
    for module, rows in (("exam-hall-detail", HALLS), ("exam-hall-plan", [HALL_PLAN])):
        for data in rows:
            exists = _one(
                cur, "SELECT id FROM module_records WHERE school_id = %s AND module = %s AND data->>'name' = %s LIMIT 1",
                (school_id, module, data["name"]),
            )
            if exists:
                continue
            cur.execute(
                "INSERT INTO module_records (id, school_id, module, data) VALUES (%s, %s, %s, %s::jsonb)",
                (uuid.uuid4(), school_id, module, json.dumps(data)),
            )


def run(conn: psycopg.Connection, school_id: str) -> None:
    with conn.cursor() as cur:
        _seed_section_exam(cur, school_id)
        _seed_drill_exam(cur, school_id)
        _seed_pagination_exams(cur, school_id)
        _seed_sandbox_class(cur, school_id)
        _seed_records(cur, school_id)
