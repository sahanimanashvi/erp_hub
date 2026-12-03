"""QA fixtures for the Setup & Configuration and non-functional cases (group M).

Creates, idempotently:

* ``QA-Grading Scale Check`` — an exam with one paper (``QA-Grading``, out of
  50) on a small seeded section, so the grading-scale case can enter a mark and
  read the grade the school's saved scale produced without touching any exam
  another group depends on (TC-SET-008).
* ``QA-Concurrent Edit`` — a student nobody else's fixture points at, for the
  two-tabs-one-record case (TC-NFR-014).
* ``QA-Letterhead Fee`` — an unpaid invoice on that student, addressed to a
  login that is NOT the principal's, so the printed receipt / fee-reminder
  cases have something of their own to print and to remind about — a reminder
  excludes the person who sent it, so an invoice addressed to the principal
  reaches nobody (TC-SET-018, TC-SET-019).

Everything is prefixed ``QA-`` and matched on that name, so re-running updates
in place and never duplicates or overwrites a real row.

Run:
    cd ERP_SMS && .venv/bin/python -c "import psycopg,scripts.seed_principal_qa.setup_nfr as m; \
        c=psycopg.connect('postgresql://skolar:<pw>@127.0.0.1:5432/skolar'); \
        m.run(c,'107462fc-aead-42da-8dfe-31754dc110fa'); c.commit()"
"""
from __future__ import annotations

import datetime

import psycopg

EXAM_NAME = "QA-Grading Scale Check"
PAPER_SUBJECT = "QA-Grading"
STUDENT_ADMISSION_NO = "QA-CONC-001"
INVOICE_TITLE = "QA-Letterhead Fee"


def _section_with_students(cur: psycopg.Cursor, school_id: str) -> str | None:
    """A small section that already has a roster, so the mark sheet is not empty."""
    cur.execute(
        """
        SELECT s.id
          FROM sections s
          JOIN students st ON st.section_id = s.id
         WHERE s.school_id = %s
         GROUP BY s.id
        HAVING count(st.id) BETWEEN 3 AND 12
         ORDER BY count(st.id), s.id
         LIMIT 1
        """,
        (school_id,),
    )
    row = cur.fetchone()
    return str(row[0]) if row else None


def _exam(cur: psycopg.Cursor, school_id: str) -> str | None:
    section_id = _section_with_students(cur, school_id)
    if section_id is None:
        return None
    cur.execute(
        "SELECT id FROM erp_exams WHERE school_id = %s AND name = %s LIMIT 1",
        (school_id, EXAM_NAME),
    )
    row = cur.fetchone()
    if row:
        return str(row[0])
    today = datetime.date.today()
    cur.execute(
        """
        INSERT INTO erp_exams (school_id, section_id, name, exam_type, subject_scope,
                               start_date, end_date, marks_status, result_status,
                               pass_pct, total_students, marks_include, is_enabled)
        VALUES (%s, %s, %s, 'unit_test', 'QA', %s, %s, 'pending', 'pending', 33, 0, true, true)
        RETURNING id
        """,
        (school_id, section_id, EXAM_NAME, today, today),
    )
    return str(cur.fetchone()[0])


def _paper(cur: psycopg.Cursor, school_id: str, exam_id: str) -> None:
    cur.execute(
        "SELECT id FROM exam_papers WHERE exam_id = %s AND subject_name = %s LIMIT 1",
        (exam_id, PAPER_SUBJECT),
    )
    if cur.fetchone():
        return
    cur.execute(
        """
        INSERT INTO exam_papers (school_id, exam_id, subject_name, max_marks, pass_marks, position)
        VALUES (%s, %s, %s, 50, 17, 0)
        """,
        (school_id, exam_id, PAPER_SUBJECT),
    )


def _student(cur: psycopg.Cursor, school_id: str) -> str | None:
    """A student of our own to edit from two tabs at once."""
    cur.execute(
        "SELECT id FROM students WHERE school_id = %s AND admission_no = %s LIMIT 1",
        (school_id, STUDENT_ADMISSION_NO),
    )
    row = cur.fetchone()
    if row:
        return str(row[0])
    section_id = _section_with_students(cur, school_id)
    if section_id is None:
        return None
    cur.execute(
        "SELECT id FROM academic_years WHERE school_id = %s AND is_current LIMIT 1", (school_id,)
    )
    year = cur.fetchone()
    cur.execute(
        """
        INSERT INTO students (school_id, admission_no, first_name, last_name,
                              section_id, academic_year_id, status, gender, profile)
        VALUES (%s, %s, 'QA-Concurrent', 'Edit', %s, %s, 'active', 'male', '{}'::jsonb)
        RETURNING id
        """,
        (school_id, STUDENT_ADMISSION_NO, section_id, year[0] if year else None),
    )
    return str(cur.fetchone()[0])


def _invoice(cur: psycopg.Cursor, school_id: str, student_id: str, principal_user_id: str) -> None:
    cur.execute(
        "SELECT id FROM invoices WHERE school_id = %s AND title = %s LIMIT 1",
        (school_id, INVOICE_TITLE),
    )
    if cur.fetchone():
        return
    cur.execute(
        """
        INSERT INTO invoices (school_id, recipient_user_id, student_id, student_name,
                              title, amount, amount_paid, status, due_date)
        VALUES (%s, %s, %s, 'QA-Concurrent Edit', %s, 4500, 0, 'unpaid', %s)
        """,
        (school_id, principal_user_id, student_id, INVOICE_TITLE,
         datetime.date.today() + datetime.timedelta(days=14)),
    )


def run(conn: psycopg.Connection, school_id: str) -> None:
    with conn.cursor() as cur:
        exam_id = _exam(cur, school_id)
        if exam_id:
            _paper(cur, school_id, exam_id)
        student_id = _student(cur, school_id)
        if student_id:
            # invoices.recipient_user_id is NOT NULL; with no login of their own
            # the QA student's invoice is addressed to the school principal.
            cur.execute(
                "SELECT user_id FROM students WHERE school_id = %s AND user_id IS NOT NULL "
                "ORDER BY admission_no LIMIT 1",
                (school_id,),
            )
            owner = cur.fetchone()
            if owner is None:
                cur.execute(
                    "SELECT user_id FROM memberships WHERE school_id = %s AND role = 'principal' "
                    "ORDER BY created_at LIMIT 1",
                    (school_id,),
                )
                owner = cur.fetchone()
            if owner:
                _invoice(cur, school_id, student_id, str(owner[0]))
