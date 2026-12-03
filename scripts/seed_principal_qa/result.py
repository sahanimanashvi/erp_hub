"""QA fixtures for the Result Management cases (group H_result, TC-RES-002..023).

Creates, idempotently (every row is prefixed ``QA-`` and looked up before insert):

* ``QA-Result Grading Scheme`` — a non-default grading scheme with whole-number
  bands (E 0-39, D 40-59, C 60-69, B 70-79, A 80-89, A+ 90-100) attached to the
  two exams below, so grade derivation can be checked at an exact boundary
  without moving the school's own default (TC-RES-005).
* ``QA-Result Unit Test (Class 10 A)`` — a three-paper exam for Class 10 A (the
  section of the demo student ``student@demo.skolarbot.com`` / Aarav Sharma,
  whose guardian is ``parent@demo.skolarbot.com``), deliberately left UNMARKED
  and unpublished so marks entry, validation, absence, partial save and the
  publish gate all have something to act on (TC-RES-002..009, 014, 015, 023).
  Re-running never clears marks that have since been entered.
* ``QA-Result Final (Class 10 A)`` — a two-paper exam of a different
  ``exam_type`` (``final``), fully marked and ready to publish, so the
  consolidated sheets and the report-card exam-type filter have data of two
  types to separate (TC-RES-010, 011, 017, 018).
* ``QA-Newjoiner Ira Qadri`` — a student admitted into Class 10 B with no marks
  and no gradebook rows at all, for the "report card for a student with no
  results" case (TC-RES-020). Class 10 B is used rather than 10 A so the
  Exam-Management group's roster counts for 10 A stay as they were.
"""
from __future__ import annotations

import json
import uuid
from datetime import date, time

import psycopg

SCHEME_NAME = "QA-Result Grading Scheme"
# Ordered high → low, non-overlapping (the API refuses touching bands).
BANDS = [
    {"grade": "A+", "min_pct": 90, "max_pct": 100, "points": 10, "remark": "Outstanding"},
    {"grade": "A", "min_pct": 80, "max_pct": 89, "points": 9, "remark": "Excellent"},
    {"grade": "B", "min_pct": 70, "max_pct": 79, "points": 8, "remark": "Very good"},
    {"grade": "C", "min_pct": 60, "max_pct": 69, "points": 7, "remark": "Good"},
    {"grade": "D", "min_pct": 40, "max_pct": 59, "points": 5, "remark": "Needs improvement"},
    {"grade": "E", "min_pct": 0, "max_pct": 39, "points": 0, "remark": "Unsatisfactory"},
]

UNIT_EXAM = "QA-Result Unit Test (Class 10 A)"
FINAL_EXAM = "QA-Result Final (Class 10 A)"

# subject, date, start, end, room, max, pass
UNIT_PAPERS = [
    ("Mathematics", date(2026, 11, 2), time(9, 0), time(11, 0), "QA-R1", 100, 33),
    ("English", date(2026, 11, 3), time(9, 0), time(11, 0), "QA-R1", 100, 33),
    ("Science", date(2026, 11, 4), time(9, 0), time(11, 0), "QA-R1", 100, 33),
]
FINAL_PAPERS = [
    ("Mathematics", date(2026, 12, 7), time(9, 0), time(12, 0), "QA-R2", 100, 33),
    ("Science", date(2026, 12, 9), time(9, 0), time(12, 0), "QA-R2", 100, 33),
]
# Deterministic marks for QA-Result Final, by roll number: (maths, science).
# Roll 3 sits Science absent, so an absence is present in the seeded sheet too.
FINAL_MARKS = {
    "1": (92, 88), "2": (74, 81), "3": (65, None), "4": (90, 90), "5": (58, 62),
    "6": (41, 47), "7": (35, 30), "8": (77, 72), "9": (83, 79), "10": (69, 66),
}
ABSENT_ROLL = "3"

NEWJOINER = ("QA-Newjoiner", "Ira Qadri", "QA-ADM-RES-001", "11")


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


def _subject(cur, school_id: str, name: str):
    return _one(
        cur,
        "SELECT id FROM subjects WHERE school_id = %s AND name = %s "
        "ORDER BY class_id NULLS FIRST LIMIT 1",
        (school_id, name),
    )


def _grade_for(pct, bands=BANDS):
    if pct is None:
        return None
    for b in bands:
        if b["min_pct"] <= pct <= b["max_pct"]:
            return b["grade"]
    return None


def _scheme(cur, school_id: str) -> str:
    scheme_id = _one(
        cur, "SELECT id FROM grading_schemes WHERE school_id = %s AND name = %s LIMIT 1",
        (school_id, SCHEME_NAME),
    )
    if scheme_id is None:
        scheme_id = uuid.uuid4()
        cur.execute(
            "INSERT INTO grading_schemes (id, school_id, name, description, bands, is_default, is_enabled, "
            "created_at, updated_at) VALUES (%s, %s, %s, %s, %s::jsonb, false, true, now(), now())",
            (scheme_id, school_id, SCHEME_NAME,
             "Whole-number bands used by the Result Management QA fixtures.",
             json.dumps(BANDS)),
        )
    else:
        # Keep the bands authoritative without touching is_default.
        cur.execute("UPDATE grading_schemes SET bands = %s::jsonb, is_enabled = true WHERE id = %s",
                    (json.dumps(BANDS), scheme_id))
    return str(scheme_id)


def _exam(cur, school_id: str, *, name: str, section_id, year_id, scheme_id: str,
          exam_type: str, exam_term: str, papers, start: date, end: date) -> str:
    exam_id = _one(
        cur, "SELECT id FROM erp_exams WHERE school_id = %s AND name = %s AND section_id = %s LIMIT 1",
        (school_id, name, section_id),
    )
    if exam_id is None:
        exam_id = uuid.uuid4()
        cur.execute(
            "INSERT INTO erp_exams (id, school_id, section_id, academic_year_id, name, exam_type, "
            "exam_term, subject_scope, description, start_date, end_date, marks_status, result_status, "
            "total_students, grading_scheme_id, instructions, marks_include, is_enabled, "
            "created_at, updated_at) "
            "VALUES (%s, %s, %s, %s, %s, %s, %s, 'All Subjects', "
            "'Seeded for the Result Management QA pass.', %s, %s, 'scheduled', 'upcoming', 0, %s, "
            "'', true, true, now(), now())",
            (exam_id, school_id, section_id, year_id, name, exam_type, exam_term, start, end, scheme_id),
        )
    else:
        # The scheme must stay attached (grade derivation depends on it); the
        # publish state is the test's to change, so it is never reset here.
        cur.execute("UPDATE erp_exams SET grading_scheme_id = %s, exam_type = %s, exam_term = %s WHERE id = %s",
                    (scheme_id, exam_type, exam_term, exam_id))
    for pos, (subject, day, start_t, end_t, room, max_m, pass_m) in enumerate(papers):
        paper_id = _one(
            cur, "SELECT id FROM exam_papers WHERE exam_id = %s AND subject_name = %s LIMIT 1",
            (exam_id, subject),
        )
        if paper_id is None:
            cur.execute(
                "INSERT INTO exam_papers (id, school_id, exam_id, subject_id, subject_name, paper_date, "
                "start_time, end_time, room, max_marks, pass_marks, position, created_at, updated_at) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now(), now())",
                (uuid.uuid4(), school_id, exam_id, _subject(cur, school_id, subject), subject, day,
                 start_t, end_t, room, max_m, pass_m, pos),
            )
    return str(exam_id)


def _mark_final(cur, school_id: str, exam_id: str, section_id) -> None:
    """Fill QA-Result Final's sheet. Existing rows are corrected, not duplicated."""
    cur.execute("SELECT id, subject_name, max_marks, pass_marks FROM exam_papers WHERE exam_id = %s", (exam_id,))
    papers = {r[1]: (r[0], float(r[2]), float(r[3])) for r in cur.fetchall()}
    cur.execute("SELECT id, roll_no FROM students WHERE section_id = %s", (section_id,))
    roster = cur.fetchall()
    for student_id, roll in roster:
        want = FINAL_MARKS.get(str(roll or ""))
        if want is None:
            continue
        for subject, score in zip(("Mathematics", "Science"), want):
            paper = papers.get(subject)
            if paper is None:
                continue
            paper_id, max_marks, _pass = paper
            absent = score is None
            pct = None if absent else round(score / max_marks * 100, 2)
            existing = _one(
                cur, "SELECT id FROM exam_marks WHERE paper_id = %s AND student_id = %s LIMIT 1",
                (paper_id, student_id),
            )
            if existing is None:
                cur.execute(
                    "INSERT INTO exam_marks (id, school_id, paper_id, student_id, marks_obtained, "
                    "is_absent, grade_letter, remarks, created_at, updated_at) "
                    "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, now(), now())",
                    (uuid.uuid4(), school_id, paper_id, student_id, score, absent,
                     _grade_for(pct), "QA seeded" if not absent else "Absent — QA seeded"),
                )
    # marks_status/pass_pct are derived by the API on the next save; set a sane
    # starting point so the publish screen offers the exam straight away.
    cur.execute(
        "UPDATE erp_exams SET marks_status = 'completed', "
        "result_status = CASE WHEN result_status = 'published' THEN 'published' ELSE 'not_published' END, "
        "total_students = %s WHERE id = %s",
        (len(roster), exam_id),
    )


def _newjoiner(cur, school_id: str, section_id, year_id) -> None:
    first, last, adm, roll = NEWJOINER
    existing = _one(cur, "SELECT id FROM students WHERE school_id = %s AND admission_no = %s LIMIT 1",
                    (school_id, adm))
    if existing is not None:
        return
    cur.execute(
        "INSERT INTO students (id, school_id, admission_no, first_name, last_name, gender, "
        "date_of_birth, roll_no, section_id, academic_year_id, status, created_at, updated_at, profile) "
        "VALUES (%s, %s, %s, %s, %s, 'female', %s, %s, %s, %s, 'active', now(), now(), '{}'::jsonb)",
        (uuid.uuid4(), school_id, adm, first, last, date(2010, 4, 12), roll, section_id, year_id),
    )


def run(conn: psycopg.Connection, school_id: str) -> None:
    with conn.cursor() as cur:
        section_a = _section(cur, school_id, "Class 10", "A")
        section_b = _section(cur, school_id, "Class 10", "B")
        if section_a is None:
            return
        year_id = _one(cur, "SELECT id FROM academic_years WHERE school_id = %s AND is_current LIMIT 1",
                       (school_id,))
        scheme_id = _scheme(cur, school_id)
        _exam(cur, school_id, name=UNIT_EXAM, section_id=section_a, year_id=year_id,
              scheme_id=scheme_id, exam_type="unit_test", exam_term="Term 1",
              papers=UNIT_PAPERS, start=date(2026, 11, 2), end=date(2026, 11, 4))
        final_id = _exam(cur, school_id, name=FINAL_EXAM, section_id=section_a, year_id=year_id,
                         scheme_id=scheme_id, exam_type="final", exam_term="Annual",
                         papers=FINAL_PAPERS, start=date(2026, 12, 7), end=date(2026, 12, 9))
        _mark_final(cur, school_id, final_id, section_a)
        if section_b is not None:
            _newjoiner(cur, school_id, section_b, year_id)
