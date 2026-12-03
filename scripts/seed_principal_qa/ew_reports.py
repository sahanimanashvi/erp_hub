"""QA fixtures for the Early-Warning page and the Reports module (group B_ew_reports).

Additive and idempotent: every row is prefixed ``QA-EW`` and looked up before it
is inserted, so re-running changes nothing. Nothing outside these rows is
touched.

What it seeds (Green Valley):

* Five students, created now — the early-warning scan lists the roster newest
  first and stops at 150, so these are always inside the scanned window:
    QA-EW-001 High   — attendance 41.7 %, average 27.5 %, ₹3,500 due  → HIGH (3 flags)
    QA-EW-002 Watch  — attendance 66.7 %, average 72 %, nothing due     → WATCH
    QA-EW-003 Ok     — attendance 100 %, average 85 %, fees paid        → OK (not listed)
    QA-EW-004 Receipt — a reverted receipt (Receipt Revert Report) and a live
                        receipt the tester can revert from Payments → Receipts
    QA-EW-005 Newadmit — admitted 2026-09-12 (New Admission Report)
* 12 attendance days (31 Aug – 15 Sep 2026), two LMS unit tests with results,
  invoices and payments as above.
"""
from __future__ import annotations

import uuid
from datetime import date, datetime, timezone

import psycopg

ATT_DATES = [
    date(2026, 8, 31), date(2026, 9, 1), date(2026, 9, 2), date(2026, 9, 3), date(2026, 9, 4),
    date(2026, 9, 7), date(2026, 9, 8), date(2026, 9, 9), date(2026, 9, 10), date(2026, 9, 11),
    date(2026, 9, 14), date(2026, 9, 15),
]

# admission_no, first, last, present-days (of 12), marks (test 1, test 2), admission date
STUDENTS = [
    ("QA-EW-001", "QA-Ewan", "Highrisk", 5, (30, 25), date(2026, 9, 10)),
    ("QA-EW-002", "QA-Wren", "Watchlist", 8, (70, 74), date(2026, 9, 10)),
    ("QA-EW-003", "QA-Oakley", "Ontrack", 12, (82, 88), date(2026, 9, 10)),
    ("QA-EW-004", "QA-Rhea", "Receipt", 11, (60, 65), date(2026, 9, 10)),
    ("QA-EW-005", "QA-Nadia", "Newadmit", 12, None, date(2026, 9, 12)),
]

EXAMS = [("QA-EW Unit Test 1", date(2026, 9, 8)), ("QA-EW Unit Test 2", date(2026, 9, 9))]

# admission_no → (title, amount, amount_paid, status, due_date, payments[(reference, amount, status, created_at, updated_at)])
INVOICES = {
    "QA-EW-001": [("QA-EW Term Fee", 3500, 0, "pending", date(2026, 9, 20), [])],
    "QA-EW-003": [("QA-EW Term Fee", 3000, 3000, "paid", date(2026, 9, 20),
                   [("QA-EW-RCPT-OK", 3000, "success", datetime(2026, 9, 4, 10, 0, tzinfo=timezone.utc), None)])],
    "QA-EW-004": [
        ("QA-EW Reverted Fee", 2500, 0, "pending", date(2026, 9, 20),
         [("QA-EW-RCPT-REV", 2500, "reverted",
           datetime(2026, 9, 5, 10, 0, tzinfo=timezone.utc), datetime(2026, 9, 6, 11, 30, tzinfo=timezone.utc))]),
        ("QA-EW Revertable Fee", 1500, 1500, "paid", date(2026, 9, 20),
         [("QA-EW-RCPT-LIVE", 1500, "success", datetime(2026, 9, 7, 10, 0, tzinfo=timezone.utc), None)]),
    ],
}


def _one(cur, q, params):
    cur.execute(q, params)
    row = cur.fetchone()
    return row[0] if row else None


def run(conn: psycopg.Connection, school_id: str) -> None:
    with conn.cursor() as cur:
        year_id = _one(cur, "SELECT id FROM academic_years WHERE school_id=%s ORDER BY is_current DESC, start_date DESC LIMIT 1", (school_id,))
        section_id = _one(cur, """SELECT s.id FROM sections s JOIN classes c ON c.id = s.class_id
                                  WHERE s.school_id=%s ORDER BY c.level, s.name LIMIT 1""", (school_id,))
        class_id = _one(cur, "SELECT class_id FROM sections WHERE id=%s", (section_id,))
        principal_uid = _one(cur, "SELECT id FROM users WHERE email='principal@greenvalley.edu'", ())
        fee_item_id = _one(cur, "SELECT id FROM fee_items WHERE school_id=%s ORDER BY name LIMIT 1", (school_id,))
        assert year_id and section_id and principal_uid, "Green Valley core data missing"

        # ---- exams (LMS gradebook) ----
        exam_ids = {}
        for title, on in EXAMS:
            eid = _one(cur, "SELECT id FROM exams WHERE school_id=%s AND title=%s", (school_id, title))
            if eid is None:
                eid = uuid.uuid4()
                cur.execute(
                    "INSERT INTO exams (id, school_id, title, exam_type, exam_date, max_marks, section_id, class_id) "
                    "VALUES (%s,%s,%s,'unit',%s,100,%s,%s)",
                    (eid, school_id, title, on, section_id, class_id),
                )
            exam_ids[title] = eid

        for adm, first, last, present_days, marks, admitted in STUDENTS:
            sid = _one(cur, "SELECT id FROM students WHERE school_id=%s AND admission_no=%s", (school_id, adm))
            if sid is None:
                sid = uuid.uuid4()
                cur.execute(
                    "INSERT INTO students (id, school_id, admission_no, first_name, last_name, gender, roll_no, "
                    "section_id, academic_year_id, status, orig_admission_date, profile) "
                    "VALUES (%s,%s,%s,%s,%s,'female',%s,%s,%s,'active',%s,'{}')",
                    (sid, school_id, adm, first, last, adm[-2:], section_id, year_id, admitted),
                )
            # attendance — first `present_days` days present, the rest absent
            for i, d in enumerate(ATT_DATES):
                if _one(cur, "SELECT id FROM attendance WHERE person_type='student' AND person_id=%s AND date=%s", (sid, d)):
                    continue
                cur.execute(
                    "INSERT INTO attendance (id, school_id, person_type, person_id, date, status, section_id, marked_by) "
                    "VALUES (%s,%s,'student',%s,%s,%s,%s,%s)",
                    (uuid.uuid4(), school_id, sid, d, "present" if i < present_days else "absent", section_id, principal_uid),
                )
            # results
            if marks:
                for (title, _on), m in zip(EXAMS, marks):
                    eid = exam_ids[title]
                    if _one(cur, "SELECT id FROM exam_results WHERE exam_id=%s AND student_id=%s", (eid, sid)):
                        continue
                    cur.execute(
                        "INSERT INTO exam_results (id, school_id, exam_id, student_id, marks_obtained, is_absent) "
                        "VALUES (%s,%s,%s,%s,%s,false)",
                        (uuid.uuid4(), school_id, eid, sid, m),
                    )
            # invoices + receipts
            for title, amount, paid, status, due, payments in INVOICES.get(adm, []):
                inv = _one(cur, "SELECT id FROM invoices WHERE school_id=%s AND student_id=%s AND title=%s", (school_id, sid, title))
                if inv is None:
                    inv = uuid.uuid4()
                    cur.execute(
                        "INSERT INTO invoices (id, school_id, recipient_user_id, student_id, student_name, fee_item_id, "
                        "title, amount, amount_paid, due_date, status, issued_by) "
                        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
                        (inv, school_id, principal_uid, sid, f"{first} {last}", fee_item_id, title, amount, paid, due, status, principal_uid),
                    )
                for ref, pamt, pstatus, created, updated in payments:
                    existing = _one(cur, "SELECT id FROM payments WHERE school_id=%s AND reference=%s", (school_id, ref))
                    if existing:
                        # QA-EW-RCPT-LIVE is the receipt the Receipt Revert test
                        # reverts, which consumes it. Put it (and its invoice)
                        # back the way this fixture declares them, so the case
                        # can be run again from its own starting state. Only
                        # these QA- rows are ever rewritten.
                        cur.execute(
                            "UPDATE payments SET status=%s, created_at=%s, updated_at=%s WHERE id=%s AND status<>%s",
                            (pstatus, created, updated or created, existing, pstatus),
                        )
                        if cur.rowcount:
                            cur.execute("UPDATE invoices SET amount_paid=%s, status=%s WHERE id=%s", (paid, status, inv))
                        continue
                    cur.execute(
                        "INSERT INTO payments (id, school_id, invoice_id, amount, method, reference, status, paid_by, created_at, updated_at) "
                        "VALUES (%s,%s,%s,%s,'cash',%s,%s,%s,%s,%s)",
                        (uuid.uuid4(), school_id, inv, pamt, ref, pstatus, principal_uid, created, updated or created),
                    )
